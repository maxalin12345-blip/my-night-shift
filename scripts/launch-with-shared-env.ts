import "../env-bootstrap.js";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const target = process.argv[2];
const args = process.argv.slice(3);
const command = target === "claude"
  ? join(homedir(), ".local", "bin", "fcc-claude.exe")
  : target === "tirion"
    ? join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Programs", "Tirion", "tirion.exe")
    : undefined;

if (target === "tirion") {
  const aliases: Record<string, string> = {
    TIRION_GOOGLE_KEY: "GEMINI_API_KEY_2",
    TIRION_OPENROUTER_KEY: "OPENROUTER_API_KEY",
    TIRION_DEEPSEEK_KEY: "DEEPSEEK_API_KEY",
    TIRION_KIMI_CODE_KEY: "KIMI_API_KEY",
    TIRION_ANTHROPIC_KEY: "ANTHROPIC_API_KEY",
    TIRION_OPENAI_KEY: "OPENAI_API_KEY"
  };
  for (const [name, source] of Object.entries(aliases)) {
    if (process.env[source]) process.env[name] = process.env[source];
  }
}

if (!command) {
  console.error("Usage: npm run launch:claude -- [args...] | npm run launch:tirion -- [args...]");
  process.exitCode = 2;
} else {
  const child = spawn(command, args, { stdio: "inherit", env: process.env, windowsHide: false });
  child.once("error", () => {
    console.error(`Could not start ${target} with the shared environment.`);
    process.exitCode = 1;
  });
  child.once("exit", (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exitCode = code ?? 1;
  });
}
