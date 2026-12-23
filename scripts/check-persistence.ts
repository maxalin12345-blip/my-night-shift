import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message, TraceEvent } from "@future-agi/omega-core";
import { NightShiftPersistence } from "../persistence.js";

const directory = mkdtempSync(join(tmpdir(), "my-night-shift-persistence-"));
const databasePath = join(directory, "runtime.sqlite");
const identity = { appId: "persistence-check", sessionId: "check-session" };
let writer: NightShiftPersistence | undefined;
let reader: NightShiftPersistence | undefined;

try {
  writer = new NightShiftPersistence(databasePath);
  await writer.sessionState.set("session", identity, "proof", { persisted: true });
  const message: Message = { role: "user", content: "local persistence check" };
  await writer.threadStore.append("check-session", [message]);
  const trace: TraceEvent = {
    id: "persistence-trace-event",
    traceId: "persistence-trace",
    runId: "check-run",
    kind: "run.started",
    timestamp: new Date(0).toISOString(),
    data: {}
  };
  writer.traceStore.record(trace);
  writer.close();
  writer = undefined;

  reader = new NightShiftPersistence(databasePath);
  assert.deepEqual(await reader.sessionState.get("session", identity, "proof"), { persisted: true });
  assert.deepEqual(await reader.threadStore.load("check-session"), [message]);
  assert.deepEqual(await reader.traceStore.list("persistence-trace"), [trace]);
  console.log("SQLite session state, conversation history, and traces survive reopening.");
} finally {
  writer?.close();
  reader?.close();
  rmSync(directory, { recursive: true, force: true });
}
