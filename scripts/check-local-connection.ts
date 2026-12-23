import "../env-bootstrap.js";
import assert from "node:assert/strict";
import agentJson from "../omega.agent.json" with { type: "json" };
import { FCC_GEMINI_MODEL, FccGeminiProvider } from "../fcc-gemini-provider.js";

const provider = new FccGeminiProvider();
assert.equal(agentJson.model, FCC_GEMINI_MODEL);

const baseUrl = process.env.FCC_BASE_URL ?? "http://127.0.0.1:8082";
const healthUrl = new URL("/health", baseUrl);
const response = await fetch(healthUrl, { signal: AbortSignal.timeout(5000) });
assert.ok(response.ok, `FCC health check failed with HTTP ${response.status}.`);

console.log(JSON.stringify({
  model: FCC_GEMINI_MODEL,
  localEndpoint: healthUrl.origin,
  localConnection: "healthy",
  openRouterFallbackConfigured: Boolean(process.env.OPENROUTER_API_KEY)
}, null, 2));
