import assert from "node:assert/strict";
import { checkGithubQuota } from "./github-quota-monitor.mjs";

const calls = [];
const result = await checkGithubQuota({
  token: "mock-only",
  monthlyLimit: 10,
  clock: () => new Date("2026-12-22T00:00:00.000Z"),
  persist: false,
  fetchImpl: async (input) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname === "/rate_limit") {
      return Response.json({
        resources: {
          core: { limit: 5000, remaining: 400, reset: 1797901413 },
          search: { limit: 30, remaining: 30, reset: 1797901413 },
          graphql: { limit: 5000, remaining: 5000, reset: 1797901413 }
        }
      });
    }
    if (url.pathname === "/user") return Response.json({ login: "mock-user" });
    if (url.pathname.endsWith("/premium_request/usage")) {
      return Response.json({ usageItems: [{ unitType: "requests", netQuantity: 8 }] });
    }
    if (url.pathname.endsWith("/ai_credit/usage")) return Response.json({ usageItems: [] });
    return new Response(null, { status: 404 });
  }
});

assert.equal(result.github, "ok");
assert.equal(result.copilotUsage.premiumRequestQuantity, 8);
assert.ok(result.alerts.some((alert) => alert.code === "rate-limit-core"));
assert.ok(result.alerts.some((alert) => alert.code === "copilot-monthly-near-limit"));
assert.deepEqual(calls, [
  "/rate_limit",
  "/user",
  "/users/mock-user/settings/billing/premium_request/usage",
  "/users/mock-user/settings/billing/ai_credit/usage"
]);

console.log("GitHub rate-limit and monthly usage alert thresholds passed with deterministic mocked responses.");
