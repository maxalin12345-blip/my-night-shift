import "./env-bootstrap.js";
import {
  ChatCompletionsCompatibleProvider,
  modelRouter,
  type ModelProvider,
} from "@future-agi/omega-core";
import { FccGeminiProvider } from "./fcc-gemini-provider.js";

export const OPENROUTER_FALLBACK_MODEL = "deepseek/deepseek-v4.1-flash-1214";

export function createFailoverProvider(primary: ModelProvider, ...fallbacks: ModelProvider[]): ModelProvider {
  return modelRouter({
    id: primary.id,
    providers: [primary, ...fallbacks],
    policy: "ordered",
    fallbackOnError: true
  });
}

export function createConfiguredFailoverProviders(
  fetchImpl: typeof fetch = fetch,
  openRouterToken: () => string | Promise<string> = openRouterTokenFromEnvironment
): ModelProvider[] {
  const providers: ModelProvider[] = [];
  for (const name of ["GEMINI_API_KEY_2", "GEMINI_API_KEY_3"] as const) {
    if (!process.env[name]) continue;
    providers.push(new FccGeminiProvider(
      "https://generativelanguage.googleapis.com",
      fetchImpl,
      () => process.env[name],
      `gemini-api-${name.toLowerCase()}`
    ));
  }
  for (const name of ["OPENROUTER_API_KEY", "OPENROUTER_API_KEY_2"] as const) {
    if (!process.env[name]) continue;
    providers.push(createOpenRouterFallbackProvider(
      fetchImpl,
      name === "OPENROUTER_API_KEY" ? openRouterToken : () => requireEnvironmentValue(name),
      OPENROUTER_FALLBACK_MODEL,
      `openrouter-${name.toLowerCase()}`
    ));
  }
  return providers;
}

function requireEnvironmentValue(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

export function createOpenRouterFallbackProvider(
  fetchImpl: typeof fetch = fetch,
  token: () => string | Promise<string> = openRouterTokenFromEnvironment,
  model = OPENROUTER_FALLBACK_MODEL,
  providerId = "openrouter-fallback"
): ModelProvider {
  return new ChatCompletionsCompatibleProvider({
    id: providerId,
    model,
    baseUrl: "https://openrouter.ai/api/v1",
    token,
    fetch: fetchImpl,
    openRouter: {
      reasoning: { enabled: false, exclude: true },
      provider: { allowFallbacks: true }
    }
  });
}

function openRouterTokenFromEnvironment(): string {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("OPENROUTER_API_KEY is not configured.");
  return apiKey;
}
