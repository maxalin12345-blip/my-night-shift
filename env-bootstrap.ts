import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SHARED_ENV_NAMES = [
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
  "OPENAI_API_KEY",
  "HF_TOKEN",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_COPILOT_MONTHLY_LIMIT",
  "FCC_BASE_URL",
  "SONAR_HOST_URL",
  "SONAR_PROJECT_KEY",
  "SONAR_TOKEN",
  "NIGHT_SHIFT_TARGET_FILE",
] as const;

const sharedEnvPath = resolve(fileURLToPath(new URL(".", import.meta.url)), ".env");

export function loadSharedEnvironment(): void {
  if (!existsSync(sharedEnvPath)) return;
  const inherited = new Map(
    SHARED_ENV_NAMES.map((name) => [name, process.env[name]] as const)
  );
  for (const name of SHARED_ENV_NAMES) delete process.env[name];
  process.loadEnvFile(sharedEnvPath);
  for (const name of SHARED_ENV_NAMES) {
    if (process.env[name] === undefined && inherited.get(name) !== undefined) {
      process.env[name] = inherited.get(name);
    }
  }
}

loadSharedEnvironment();
