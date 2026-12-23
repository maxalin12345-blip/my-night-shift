import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = resolve(root, ".env");
const stateFile = resolve(root, ".omega", "github-quota-monitor-state.json");
const alertFile = resolve(root, ".omega", "github-quota-alerts.log");
const apiBase = process.env.GITHUB_API_URL ?? "https://api.github.com";
const resources = ["core", "search", "graphql"];
const now = new Date();
export async function checkGithubQuota({
  fetchImpl = fetch,
  token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
  monthlyLimit = Number(process.env.GH_COPILOT_MONTHLY_LIMIT) || undefined,
  clock = () => new Date(),
  persist = true
} = {}) {
  const timestamp = clock().toISOString();
  const alerts = [];
  if (!token) {
    alerts.push({ level: "ERROR", code: "credential-missing", message: "GitHub quota monitor: GH_TOKEN/GITHUB_TOKEN is not configured." });
    return finish(alerts, { checkedAt: timestamp, github: "unavailable" }, persist);
  }

  const headers = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2026-03-10"
  };
  let rateData;
  try {
    const response = await fetchImpl(new URL("/rate_limit", apiBase), {
      headers,
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      alerts.push({ level: "ERROR", code: "rate-limit-status-unavailable", message: `GitHub REST rate-limit check failed (HTTP ${response.status}).` });
    } else {
      rateData = await response.json();
    }
  } catch {
    alerts.push({ level: "ERROR", code: "rate-limit-status-unavailable", message: "GitHub REST rate-limit check could not reach GitHub." });
  }

  const rateLimits = {};
  for (const resource of resources) {
    const rate = rateData?.resources?.[resource];
    if (!rate || !Number.isFinite(rate.remaining) || !Number.isFinite(rate.limit)) continue;
    const resetAt = Number.isFinite(rate.reset) ? new Date(rate.reset * 1000).toISOString() : undefined;
    rateLimits[resource] = { limit: rate.limit, remaining: rate.remaining, resetAt };
    const threshold = Math.max(10, Math.ceil(rate.limit * 0.1));
    if (rate.remaining === 0 || rate.remaining <= threshold) {
      alerts.push({
        level: rate.remaining === 0 ? "ERROR" : "WARN",
        code: `rate-limit-${resource}`,
        message: `GitHub ${resource} API quota is ${rate.remaining}/${rate.limit}; reset ${resetAt ?? "unknown"}.`
      });
    }
  }

  const copilot = await readCopilotUsage(fetchImpl, headers, alerts, clock());
  const previous = readState();
  const currentMonth = `${clock().getUTCFullYear()}-${String(clock().getUTCMonth() + 1).padStart(2, "0")}`;
  if (copilot.status === 200) {
    const premiumKey = `${currentMonth}:premium_request`;
    const total = copilot.premiumRequestQuantity;
    const last = previous.monthlyUsage?.[premiumKey];
    if (Number.isFinite(total) && last !== total) {
      alerts.push({
        level: monthlyLimit && total >= monthlyLimit ? "ERROR" : "INFO",
        code: "copilot-monthly-usage",
        message: monthlyLimit
          ? `GitHub Copilot monthly premium-request usage is ${total}/${monthlyLimit}.`
          : `GitHub Copilot monthly premium-request usage is ${total}; account allowance is not exposed by this usage report.`
      });
    }
    if (monthlyLimit && total >= Math.ceil(monthlyLimit * 0.8) && total < monthlyLimit) {
      alerts.push({
        level: "WARN",
        code: "copilot-monthly-near-limit",
        message: `GitHub Copilot monthly premium-request usage reached ${total}/${monthlyLimit} (80% threshold).`
      });
    }
  }

  const state = {
    checkedAt: timestamp,
    github: rateData ? "ok" : "unavailable",
    rateLimits,
    copilotUsage: {
      premiumRequestStatus: copilot.status,
      premiumRequestQuantity: copilot.status === 200 ? copilot.premiumRequestQuantity : undefined,
      aiCreditStatus: copilot.aiCreditStatus,
      month: currentMonth,
      monthlyLimitConfigured: Boolean(monthlyLimit)
    }
  };
  return finish(alerts, state, persist);
}

async function readCopilotUsage(fetchImpl, headers, alerts, currentDate) {
  let login;
  try {
    const response = await fetchImpl(new URL("/user", apiBase), {
      headers,
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      alerts.push({ level: "WARN", code: "copilot-usage-unavailable", message: `GitHub Copilot usage check is unavailable (HTTP ${response.status}).` });
      return { status: response.status };
    }
    login = (await response.json()).login;
  } catch {
    alerts.push({ level: "WARN", code: "copilot-usage-unavailable", message: "GitHub Copilot usage check could not identify the authenticated account." });
    return { status: 0 };
  }

  const month = currentDate.toISOString().slice(0, 7).split("-");
  const common = `year=${month[0]}&month=${Number(month[1])}`;
  const getUsage = async (type) => {
    try {
      const url = new URL(`/users/${encodeURIComponent(login)}/settings/billing/${type}/usage?${common}`, apiBase);
      const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(8000) });
      if (!response.ok) return { status: response.status };
      const payload = await response.json();
      const items = Array.isArray(payload.usageItems) ? payload.usageItems : [];
      const unitTypes = new Set(items.map((item) => item.unitType).filter(Boolean));
      const quantity = unitTypes.size <= 1
        ? items.reduce((sum, item) => sum + Number(item.netQuantity ?? item.quantity ?? 0), 0)
        : undefined;
      return { status: response.status, quantity };
    } catch {
      return { status: 0 };
    }
  };

  const [premium, credits] = await Promise.all([
    getUsage("premium_request"),
    getUsage("ai_credit")
  ]);
  if (premium.status !== 200 || credits.status !== 200) {
    alerts.push({
      level: "WARN",
      code: "copilot-usage-report-partial",
      message: `GitHub Copilot billing usage reports are not fully available (premium ${premium.status}, AI credit ${credits.status}); account and enterprise billing access may differ.`
    });
  }
  if (premium.status === 200 && premium.quantity === undefined) {
    alerts.push({
      level: "WARN",
      code: "copilot-usage-units-ambiguous",
      message: "GitHub Copilot premium-request report has mixed usage units; no aggregate threshold was applied."
    });
  }
  return {
    status: premium.status,
    premiumRequestQuantity: premium.quantity,
    aiCreditStatus: credits.status
  };
}

function readState() {
  try {
    return JSON.parse(readFileSync(stateFile, "utf8"));
  } catch {
    return {};
  }
}

function finish(alerts, state, persist) {
  const previous = readState();
  const keyedAlerts = new Set();
  for (const alert of alerts) {
    const key = `${alert.code}:${alert.message}`;
    if (keyedAlerts.has(key)) continue;
    keyedAlerts.add(key);
    console.log(`[${alert.level}] ${alert.message}`);
    if (persist) appendFileSync(alertFile, `${new Date().toISOString()} [${alert.level}] ${alert.message}\n`, "utf8");
  }
  const monthlyUsage = { ...(previous.monthlyUsage ?? {}) };
  if (state.copilotUsage?.premiumRequestStatus === 200 &&
      Number.isFinite(state.copilotUsage.premiumRequestQuantity)) {
    monthlyUsage[`${state.copilotUsage.month}:premium_request`] = state.copilotUsage.premiumRequestQuantity;
  }
  if (persist) {
    mkdirSync(dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, `${JSON.stringify({ ...state, monthlyUsage }, null, 2)}\n`, "utf8");
  }
  return { ...state, alerts };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.loadEnvFile(envFile);
    const once = process.argv.includes("--once");
    if (once) {
      const result = await checkGithubQuota();
      if (result.alerts.length === 0) console.log(`[OK] GitHub REST limits and monthly usage checked at ${result.checkedAt}.`);
    } else {
      while (true) {
        await checkGithubQuota();
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 300_000));
      }
    }
  } catch {
    console.error("[ERROR] GitHub quota monitor failed; check local monitor configuration.");
    process.exitCode = 1;
  }
}
