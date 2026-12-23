import { randomUUID } from "node:crypto";
import { DEFAULT_MODEL_REQUEST_TIMEOUT_MS } from "@future-agi/omega-core";
import type {
  ContentPart,
  JsonObject,
  JsonValue,
  Message,
  ModelProvider,
  ModelRequest,
  ModelResponse,
  ModelToolSchema,
  ToolCall
} from "@future-agi/omega-core";

export const FCC_GEMINI_MODEL = "gemini/models/gemini-3.1-flash-lite";
export const FCC_GEMINI_PROVIDER_ID = FCC_GEMINI_MODEL;

const GEMINI_SCHEMA_KEYS = new Set([
  "type",
  "format",
  "description",
  "enum",
  "items",
  "properties",
  "required",
  "nullable",
  "minItems",
  "maxItems",
  "minimum",
  "maximum",
  "minLength",
  "maxLength",
  "pattern"
]);

export class FccGeminiProvider implements ModelProvider {
  readonly id: string;
  readonly requestModel = FCC_GEMINI_MODEL;
  readonly supports = ["text"] as const;
  readonly honorsMaxOutputTokens = true;
  readonly billing = "paid" as const;

  private readonly baseUrl: URL;

  constructor(
    baseUrl = process.env.FCC_BASE_URL ?? "http://127.0.0.1:8082",
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly apiKey?: () => string | undefined,
    providerId = FCC_GEMINI_PROVIDER_ID
  ) {
    this.id = providerId;
    this.baseUrl = new URL(baseUrl);
    const hostname = this.baseUrl.hostname.replace(/^\[|\]$/g, "");
    if (
      (!this.apiKey && !["127.0.0.1", "localhost", "::1"].includes(hostname)) ||
      (this.apiKey && (this.baseUrl.protocol !== "https:" || hostname !== "generativelanguage.googleapis.com")) ||
      this.baseUrl.username ||
      this.baseUrl.password ||
      this.baseUrl.search ||
      this.baseUrl.hash
    ) {
      throw new TypeError("FCC_BASE_URL must be a loopback HTTP(S) URL without credentials or query parameters.");
    }
    this.baseUrl.pathname = trimTrailingSlashes(this.baseUrl.pathname);
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    const contents: JsonObject[] = [];
    const systemParts: string[] = [];

    for (const message of request.messages) {
      if (message.role === "system" || message.role === "developer") {
        const text = messageText(message.content);
        if (text) systemParts.push(text);
        continue;
      }

      if (message.role === "tool") {
        contents.push(toolResponseContent(message));
        continue;
      }

      const parts: JsonValue[] = [];
      const text = messageText(message.content);
      if (text) parts.push({ text });
      if (message.role === "assistant") {
        for (const call of message.toolCalls ?? []) {
          parts.push(functionCallPart(call));
        }
      }
      if (parts.length > 0) {
        contents.push({
          role: message.role === "assistant" ? "model" : "user",
          parts
        });
      }
    }

    const body: JsonObject = { contents };
    if (systemParts.length > 0) {
      body.systemInstruction = { parts: [{ text: systemParts.join("\n\n") }] };
    }
    if (request.maxOutputTokens !== undefined || request.temperature !== undefined || request.topP !== undefined || request.stop?.length) {
      const generationConfig: JsonObject = {};
      if (request.maxOutputTokens !== undefined) generationConfig.maxOutputTokens = request.maxOutputTokens;
      if (request.temperature !== undefined) generationConfig.temperature = request.temperature;
      if (request.topP !== undefined) generationConfig.topP = request.topP;
      if (request.stop?.length) generationConfig.stopSequences = [...request.stop];
      body.generationConfig = generationConfig;
    }
    if (request.tools.length > 0) {
      body.tools = [{ functionDeclarations: request.tools.map(functionDeclaration) }];
      body.toolConfig = toolConfig(request, request.tools);
    }

    const modelResource = this.apiKey
      ? this.requestModel.replace(/^gemini\/models\//, "")
      : this.requestModel;
    const resource = encodeURIComponent(`${modelResource}:generateContent`);
    const endpoint = new URL(`${trimTrailingSlashes(this.baseUrl.href)}/v1beta/models/${resource}`);
    const timeoutSignal = AbortSignal.timeout(DEFAULT_MODEL_REQUEST_TIMEOUT_MS);
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeoutSignal])
      : timeoutSignal;
    const apiKey = this.apiKey?.();
    if (this.apiKey && !apiKey) throw new Error("Gemini fallback key is not configured.");
    const response = await this.fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { "x-goog-api-key": apiKey } : {})
      },
      body: JSON.stringify(body),
      signal
    });
    let payload: unknown;
    if (!response.ok) {
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      throw new Error(geminiFailureMessage(response.status, payload));
    }

    payload = await response.json();
    const apiError = geminiApiError(payload);
    if (apiError) throw new Error(geminiFailureMessage(apiError.code, payload));
    return modelResponse(payload);
  }
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
}

function geminiFailureMessage(status: number | undefined, payload: unknown): string {
  const apiError = geminiApiError(payload);
  const code = status ?? apiError?.code;
  const reason = apiError?.status;
  return `FCC Gemini request failed${code === undefined ? "" : ` with HTTP ${code}`}${reason ? ` (${reason})` : ""}.`;
}

function geminiApiError(value: unknown): { code?: number; status?: string } | undefined {
  if (!isJsonObject(value) || !isJsonObject(value.error)) return undefined;
  const error = value.error;
  const code = numberField(error, "code");
  const status = typeof error.status === "string" && /^[A-Z_]{1,60}$/.test(error.status)
    ? error.status
    : undefined;
  return { ...(code === undefined ? {} : { code }), ...(status ? { status } : {}) };
}

function messageText(content: Message["content"]): string {
  if (typeof content === "string") return content;
  return content.map(partText).filter(Boolean).join("\n");
}

function partText(part: ContentPart): string {
  switch (part.type) {
    case "text":
      return part.text;
    case "event":
      return `${part.name}: ${JSON.stringify(part.payload)}`;
    case "search_result":
      return `${part.title}\n${part.content.map((block) => block.text).join("\n")}\n${part.source}`;
    default:
      throw new TypeError(`The FCC Gemini text route does not support ${part.type} content.`);
  }
}

function toolResponseContent(message: Message): JsonObject {
  if (!message.name) throw new TypeError("Gemini tool responses require a tool name.");
  const text = messageText(message.content);
  let response: JsonValue = { result: text };
  try {
    const parsed: unknown = JSON.parse(text);
    if (isJsonObject(parsed)) response = parsed;
    else if (parsed !== null) response = { result: parsed as JsonValue };
  } catch {
    // Plain-text tool results are wrapped in Gemini's required response object.
  }
  const functionResponse: JsonObject = { name: message.name, response: asJsonObject(response) };
  if (message.toolCallId) functionResponse.id = message.toolCallId;
  return { role: "user", parts: [{ functionResponse }] };
}

function functionCallPart(call: ToolCall): JsonObject {
  const functionCall: JsonObject = { name: call.name, args: call.arguments };
  if (call.id) functionCall.id = call.id;
  const part: JsonObject = { functionCall };
  const metadata = call.providerMetadata;
  if (isJsonObject(metadata) && typeof metadata.thoughtSignature === "string") {
    part.thoughtSignature = metadata.thoughtSignature;
  }
  return part;
}

function functionDeclaration(tool: ModelToolSchema): JsonObject {
  return {
    name: tool.name,
    description: tool.description,
    parameters: geminiSchema(tool.inputSchema)
  };
}

function geminiSchema(schema: JsonObject): JsonObject {
  const result: JsonObject = {};
  for (const [key, value] of Object.entries(schema)) {
    if (!GEMINI_SCHEMA_KEYS.has(key)) continue;
    if (key === "type" && typeof value === "string") {
      result.type = value.toUpperCase();
    } else if (key === "properties" && isJsonObject(value)) {
      result.properties = Object.fromEntries(
        Object.entries(value).map(([name, child]) => [name, isJsonObject(child) ? geminiSchema(child) : child])
      );
    } else if (key === "items" && isJsonObject(value)) {
      result.items = geminiSchema(value);
    } else {
      result[key] = value;
    }
  }
  return result;
}

function toolConfig(request: ModelRequest, tools: ModelToolSchema[]): JsonObject {
  const choice = request.toolChoice;
  const mode = choice === "none" ? "NONE" : choice === "required" || typeof choice === "object" ? "ANY" : "AUTO";
  const config: JsonObject = { mode };
  if (typeof choice === "object") config.allowedFunctionNames = [choice.name];
  else if (choice === "required") config.allowedFunctionNames = tools.map((tool) => tool.name);
  return { functionCallingConfig: config };
}

function modelResponse(value: unknown): ModelResponse {
  if (!isJsonObject(value)) throw new Error("FCC Gemini returned an invalid response.");
  const candidates = value.candidates;
  const candidate = Array.isArray(candidates) && isJsonObject(candidates[0]) ? candidates[0] : undefined;
  const content = candidate && isJsonObject(candidate.content) ? candidate.content : undefined;
  const parts = content && Array.isArray(content.parts) ? content.parts.filter(isJsonObject) : [];
  const text = parts.flatMap((part) => typeof part.text === "string" ? [part.text] : []).join("");
  const toolCalls = parts.flatMap((part, index) => {
    if (!isJsonObject(part.functionCall)) return [];
    const call = part.functionCall;
    if (typeof call.name !== "string" || !call.name) return [];
    const args = isJsonObject(call.args) ? call.args : {};
    const result: ToolCall = {
      id: typeof call.id === "string" && call.id ? call.id : randomUUID(),
      name: call.name,
      arguments: args,
      ...(typeof part.thoughtSignature === "string"
        ? { providerMetadata: { thoughtSignature: part.thoughtSignature } }
        : {})
    };
    return [result];
  });
  const usageMetadata = isJsonObject(value.usageMetadata) ? value.usageMetadata : undefined;
  const usage = usageMetadata
    ? {
        ...(numberField(usageMetadata, "promptTokenCount") !== undefined
          ? { inputTokens: numberField(usageMetadata, "promptTokenCount") }
          : {}),
        ...(numberField(usageMetadata, "candidatesTokenCount") !== undefined
          ? { outputTokens: numberField(usageMetadata, "candidatesTokenCount") }
          : {}),
        ...(numberField(usageMetadata, "thoughtsTokenCount") !== undefined
          ? { reasoningTokens: numberField(usageMetadata, "thoughtsTokenCount") }
          : {}),
        ...(numberField(usageMetadata, "totalTokenCount") !== undefined
          ? { totalTokens: numberField(usageMetadata, "totalTokenCount") }
          : {})
      }
    : undefined;
  const finishReason = typeof candidate?.finishReason === "string" ? candidate.finishReason : undefined;
  const blockedReason = isJsonObject(value.promptFeedback) && typeof value.promptFeedback.blockReason === "string"
    ? value.promptFeedback.blockReason
    : undefined;
  const blocked = blockedReason !== undefined || ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST"].includes(finishReason ?? "");
  return {
    content: text,
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    ...(usage ? { usage } : {}),
    ...(blocked
      ? {
          decline: {
            kind: "content_blocked" as const,
            providerReason: blockedReason ?? finishReason ?? "SAFETY"
          }
        }
      : {})
  };
}

function numberField(value: JsonObject, key: string): number | undefined {
  const field = value[key];
  return typeof field === "number" && Number.isFinite(field) ? field : undefined;
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asJsonObject(value: JsonValue): JsonObject {
  return isJsonObject(value) ? value : { result: value };
}
