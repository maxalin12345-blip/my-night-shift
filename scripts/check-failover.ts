import assert from "node:assert/strict";
import type { AgentSpec, ModelProvider, ModelRequest } from "@future-agi/omega-core";
import agentJson from "../omega.agent.json" with { type: "json" };
import { FCC_GEMINI_MODEL, FccGeminiProvider } from "../fcc-gemini-provider.js";
import {
  createConfiguredFailoverProviders,
  createFailoverProvider,
  createOpenRouterFallbackProvider,
  OPENROUTER_FALLBACK_MODEL
} from "../openrouter-failover.js";

const request: ModelRequest = {
  agent: agentJson as AgentSpec,
  messages: [{ role: "user", content: "Check provider failover." }],
  tools: [],
  modalities: ["text"]
};
const calls: string[] = [];
const fallback = createOpenRouterFallbackProvider(
  async (input, init) => {
    calls.push(String(input));
    const body = JSON.parse(String(init?.body)) as { model?: string; reasoning?: unknown };
    assert.equal(body.model, OPENROUTER_FALLBACK_MODEL);
    assert.deepEqual(body.reasoning, { enabled: false, exclude: true });
    return new Response(JSON.stringify({
      choices: [{ message: { role: "assistant", content: "OpenRouter backup response." } }]
    }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  },
  () => "unit-test-only"
);
for (const failure of [
  new Response("rate limited", { status: 429 }),
  new Response(JSON.stringify({
    error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "private details are never logged" }
  }), {
    status: 200,
    headers: { "content-type": "application/json" }
  })
]) {
  calls.length = 0;
  const primary = new FccGeminiProvider("http://127.0.0.1:8082////", async (input) => {
    calls.push(String(input));
    return failure;
  });
  const response = await createFailoverProvider(primary, fallback).generate(request);

  assert.equal(response.content, "OpenRouter backup response.");
  assert.deepEqual(calls, [
    `http://127.0.0.1:8082/v1beta/models/${encodeURIComponent(`${FCC_GEMINI_MODEL}:generateContent`)}`,
    "https://openrouter.ai/api/v1/chat/completions"
  ]);
  assert.ok(response.raw && typeof response.raw === "object");
  assert.equal(
    (response.raw as { modelRouter?: { providerId?: string } }).modelRouter?.providerId,
    "openrouter-fallback"
  );
}

const controller = new AbortController();
controller.abort();
let backupCalled = false;
const cancelledPrimary: ModelProvider = {
  id: "cancelled-primary",
  supports: ["text"],
  async generate() {
    throw new Error("cancelled");
  }
};
const unusedBackup: ModelProvider = {
  id: "unused-backup",
  supports: ["text"],
  async generate() {
    backupCalled = true;
    return { content: "unexpected" };
  }
};
await assert.rejects(
  () => createFailoverProvider(cancelledPrimary, unusedBackup).generate({
    ...request,
    signal: controller.signal
  }),
  /abort/i
);
assert.equal(backupCalled, false);

const keyNames = [
  "GEMINI_API_KEY",
  "GEMINI_API_KEY_2",
  "GEMINI_API_KEY_3",
  "OPENROUTER_API_KEY",
  "OPENROUTER_API_KEY_2",
  "OPENROUTER_API_KEY_3",
  "DEEPSEEK_API_KEY",
  "DEEPSEEK_API_KEY_2",
  "KIMI_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY"
] as const;
const inheritedKeys = new Map(keyNames.map((name) => [name, process.env[name]] as const));
for (const name of keyNames) process.env[name] = "test-only-not-a-real-credential";
process.env.OPENROUTER_API_KEY = "test-only-openrouter-primary";
process.env.OPENROUTER_API_KEY_2 = "test-only-openrouter-secondary";
const routeCalls: string[] = [];
try {
  const configured = createConfiguredFailoverProviders(async (input) => {
    const url = new URL(String(input));
    routeCalls.push(`${url.origin}${url.pathname}`);
    if (url.hostname === "openrouter.ai" && routeCalls.filter((call) => call.includes("openrouter.ai")).length === 2) {
      return new Response(JSON.stringify({
        choices: [{ message: { role: "assistant", content: "Last configured backup." } }]
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("rate limited", { status: 429 });
  });
  const primary = new FccGeminiProvider("http://127.0.0.1:8082", async () =>
    new Response("quota exhausted", { status: 429 })
  );
  const response = await createFailoverProvider(primary, ...configured).generate(request);
  assert.equal(response.content, "Last configured backup.");
  assert.deepEqual(routeCalls, [
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite%3AgenerateContent",
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite%3AgenerateContent",
    "https://openrouter.ai/api/v1/chat/completions",
    "https://openrouter.ai/api/v1/chat/completions"
  ]);
  assert.equal(
    (response.raw as { modelRouter?: { providerId?: string } }).modelRouter?.providerId,
    "openrouter-openrouter_api_key_2"
  );
} finally {
  for (const [name, value] of inheritedKeys) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

console.log("Mocked FCC quota failures rotate through 2 verified Gemini keys and 2 OpenRouter keys; cancellation does not trigger backup.");
