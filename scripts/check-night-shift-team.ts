import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  executeStages,
  parseJsonObject,
  PipelineRunStore,
  type RunState,
  type Stage
} from "./night-shift-team.js";

assert.deepEqual(
  parseJsonObject('Agent output:\n```json\n{"nested":{"text":"brace } and quote \\""},"ok":true}\n```'),
  { nested: { text: 'brace } and quote "' }, ok: true }
);
assert.throws(() => parseJsonObject('{"incomplete": true'), /invalid structured output/);

const temp = await mkdtemp(join(tmpdir(), "night-shift-resume-"));
const runsDirectory = join(temp, "runs");
const calls = new Map<Stage, number>();
let crashedAfterAnalysis = false;
let crashedAtHandoffStart = false;

const handler = async (stage: Stage, _state: RunState) => {
  calls.set(stage, (calls.get(stage) ?? 0) + 1);
  return { status: "completed" as const, detail: "test stage" };
};

try {
  let store = await PipelineRunStore.create("scripts/check-failover.ts", runsDirectory);
  await assert.rejects(
    executeStages(store, handler, {
      afterFinish(stage) {
        if (stage === "analyze" && !crashedAfterAnalysis) {
          crashedAfterAnalysis = true;
          throw new Error("simulated process termination");
        }
      }
    }),
    /simulated process termination/
  );
  assert.equal((await readFile(store.statePath, "utf8")).includes('"analyze": "completed"'), true);

  store = await PipelineRunStore.open(store.directory);
  await assert.rejects(
    executeStages(store, handler, {
      afterStart(stage) {
        if (stage === "handoff" && !crashedAtHandoffStart) {
          crashedAtHandoffStart = true;
          throw new Error("simulated process termination");
        }
      }
    }),
    /simulated process termination/
  );
  assert.equal(store.state.stages.handoff, "running");

  store = await PipelineRunStore.open(store.directory);
  const resumed = await executeStages(store, handler);
  assert.equal(resumed.status, "completed");
  assert.ok(Object.values(resumed.stages).every((status) => status === "completed"));
  assert.equal(calls.get("analyze"), 1, "completed work must not repeat after restart");
  assert.equal(calls.get("handoff"), 1, "interrupted in-progress work must resume once");
  for (const [stage, count] of calls) {
    assert.equal(count, 1, `${stage} should execute exactly once`);
  }
  const events = (await readFile(store.eventsPath, "utf8"))
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line) as { timestamp: string; stage: string; status: string });
  assert.ok(events.some((event) => event.stage === "analyze" && event.status === "completed"));
  assert.ok(events.some((event) => event.stage === "handoff" && event.status === "running"));
  assert.ok(events.every((event) => !Number.isNaN(Date.parse(event.timestamp))));
  console.log("Night Shift checkpoints resume from the last durable stage without replaying completed work.");
} finally {
  await rm(temp, { recursive: true, force: true });
}
