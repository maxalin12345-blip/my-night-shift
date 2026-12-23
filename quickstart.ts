import "./env-bootstrap.js";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { FileMemoryStore, SkillRegistry, type OmegaAppOptions, type AgentSpec } from "@future-agi/omega-core";
import { createOmega } from "@future-agi/omega-sdk";
import agentJson from "./omega.agent.json" with { type: "json" };
import workflowJson from "./omega.workflow.json" with { type: "json" };
import { FCC_GEMINI_MODEL, FccGeminiProvider } from "./fcc-gemini-provider.js";
import { createConfiguredFailoverProviders, createFailoverProvider } from "./openrouter-failover.js";
import { NightShiftPersistence } from "./persistence.js";
import { scaffoldTools } from "./tools.js";
import { scaffoldSkills } from "./skills.js";

const agent = agentJson as AgentSpec;
const persistence = new NightShiftPersistence(resolve(".omega/night-shift.sqlite"));
const provider = createFailoverProvider(
  new FccGeminiProvider(),
  ...createConfiguredFailoverProviders()
);
const memory = new FileMemoryStore(resolve(".omega/memory.json"));
const skills = scaffoldSkills.reduce(
  (registry, skill) => registry.register(skill),
  new SkillRegistry()
);

export const workflow = workflowJson;

export function createNightShiftApp(studioHooks: Partial<OmegaAppOptions> = {}) {
  return createOmega({
    ...studioHooks,
    agents: [agent],
    providers: [provider],
    tools: scaffoldTools,
    skills,
    memory,
    trace: persistence.traceStore,
    sessionState: persistence.sessionState,
    sessionStateAppId: agent.id,
    threadStore: persistence.threadStore,
    autoTracing: false
  });
}

export const app = (studioHooks: Partial<OmegaAppOptions> = {}) => createNightShiftApp(studioHooks);

export async function runNightShiftWithReceipt(input: string): Promise<{
  content: string;
  traceId: string;
  model: string;
}> {
  const session = createNightShiftApp().session({
    id: "night-shift-cli",
    userId: "local-user",
    workspaceId: "my-night-shift"
  });
  const output = await session.run(input);
  return {
    content: typeof output.content === "string"
      ? output.content
      : output.content.filter((part) => part.type === "text").map((part) => part.text).join(""),
    traceId: output.traceId,
    model: provider.requestModel ?? FCC_GEMINI_MODEL
  };
}

export async function runNightShift(input: string): Promise<string> {
  return (await runNightShiftWithReceipt(input)).content;
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const input = process.argv.slice(2).join(" ").trim();
  if (!input) {
    console.error('Usage: npm run night-shift -- "your request"');
    process.exitCode = 2;
  } else {
    console.log((await runNightShiftWithReceipt(input)).content);
  }
}
