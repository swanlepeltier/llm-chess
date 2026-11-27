/**
 * Minimal OpenAI-compatible client: streaming chat completions with tool calls,
 * reasoning deltas and automatic capability downgrade.
 *
 * No SDK on purpose — the app must talk to *any* `/v1/chat/completions`
 * endpoint, including gateways that deviate from the OpenAI spec.
 */
import type { ConnectionConfig, ReasoningLevel, Usage } from "@/lib/types";

export interface ProviderMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ProviderToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface ProviderToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface StreamOptions {
  connection: ConnectionConfig;
  model: string;
  messages: ProviderMessage[];
  temperature: number;
  maxTokens: number;
  reasoning: ReasoningLevel;
  tools?: ToolDefinition[];
  responseFormat?: Record<string, unknown>;
  signal?: AbortSignal;
  onText?: (delta: string) => void;
  onReasoning?: (delta: string) => void;
}

export interface StreamResult {
  content: string;
  reasoning: string;
  toolCalls: ProviderToolCall[];
  finishReason: string | null;
  usage?: Usage;
  /** Capabilities that had to be dropped to make the request succeed. */
  degraded: string[];
}

function endpoint(baseUrl: string, pathname: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${pathname}`;
}

function headersFor(connection: ConnectionConfig, stream: boolean): HeadersInit {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: stream ? "text/event-stream" : "application/json",
  };
  if (connection.apiKey) headers.Authorization = `Bearer ${connection.apiKey}`;
  for (const [k, v] of Object.entries(connection.headers ?? {})) {
    if (k && v) headers[k] = v;
  }
  return headers;
}

function reasoningPayload(level: ReasoningLevel, baseUrl: string): Record<string, unknown> {
  if (level === "off") return {};
  // OpenRouter and some gateways understand the structured object, everyone
  // else gets the flat OpenAI field. Either way a 400 triggers a retry below.
  if (/openrouter\.ai/i.test(baseUrl)) return { reasoning: { effort: level } };
  return { reasoning_effort: level };
}

interface PayloadVariant {
  payload: Record<string, unknown>;
  dropped?: string;
}

/** Ordered from richest to most compatible; a 400 falls through to the next. */
function payloadVariants(opts: StreamOptions): PayloadVariant[] {
  const base: Record<string, unknown> = {
    model: opts.model,
    messages: opts.messages,
    stream: true,
    stream_options: { include_usage: true },
    temperature: opts.temperature,
    max_tokens: opts.maxTokens,
  };
  const withTools = opts.tools && opts.tools.length > 0 ? { tools: opts.tools, tool_choice: "auto" } : {};
  const withFormat = opts.responseFormat ? { response_format: opts.responseFormat } : {};
  const withReasoning = reasoningPayload(opts.reasoning, opts.connection.baseUrl);

  const variants: PayloadVariant[] = [
    { payload: { ...base, ...withTools, ...withFormat, ...withReasoning } },
  ];
  if (opts.responseFormat) {
    variants.push({ payload: { ...base, ...withTools, ...withReasoning }, dropped: "structured output" });
  }
  if (opts.reasoning !== "off") {
    variants.push({ payload: { ...base, ...withTools, ...withFormat }, dropped: "reasoning effort" });
    variants.push({ payload: { ...base, ...withTools }, dropped: "reasoning effort + structured output" });
  }
  return variants;
}

function isRetryableStatus(status: number): boolean {
  // 400/422 = unsupported parameter. Anything else (401, 404, 429, 5xx) is a
  // real error the user must see.
  return status === 400 || status === 422 || status === 404 || status === 405;
}

async function readError(res: Response): Promise<string> {
  const raw = await res.text().catch(() => "");
  try {
    const json = JSON.parse(raw) as { error?: { message?: string } | string; message?: string };
    if (typeof json.error === "string") return json.error;
    if (json.error?.message) return json.error.message;
    if (json.message) return json.message;
  } catch {
    /* raw text below */
  }
  return raw.slice(0, 400) || `HTTP ${res.status}`;
}

/**
 * Run one streaming completion. Retries with a degraded payload when the
 * endpoint rejects an optional parameter, so a minimal OpenAI clone still works.
 */
export async function streamCompletion(opts: StreamOptions): Promise<StreamResult> {
  const variants = payloadVariants(opts);
  const degraded: string[] = [];
  let lastError: ProviderError | null = null;

  for (let i = 0; i < variants.length; i++) {
    const variant = variants[i];
    try {
      const result = await runOnce(opts, variant);
      result.degraded = [...degraded];
      return result;
    } catch (error) {
      if (error instanceof ProviderError && isRetryableStatus(error.status) && i < variants.length - 1) {
        if (variant.dropped) degraded.push(variant.dropped);
        lastError = error;
        continue;
      }
      throw error;
    }
  }
  throw lastError ?? new ProviderError("Provider request failed", 500);
}

async function runOnce(opts: StreamOptions, variant: PayloadVariant): Promise<StreamResult> {
  const timeout = AbortSignal.timeout(240_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;

  const res = await fetch(endpoint(opts.connection.baseUrl, "/chat/completions"), {
    method: "POST",
    headers: headersFor(opts.connection, true),
    body: JSON.stringify(variant.payload),
    signal,
  });

  if (!res.ok) {
    throw new ProviderError(await readError(res), res.status);
  }

  // Some servers ignore `stream: true` and answer with plain JSON.
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("event-stream") || !res.body) {
    const json = (await res.json()) as CompletionChunk;
    return fromWholeResponse(json);
  }

  const result: StreamResult = {
    content: "",
    reasoning: "",
    toolCalls: [],
    finishReason: null,
    degraded: [],
  };
  const toolAccumulator = new Map<number, ProviderToolCall>();

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    // SSE frames are separated by a blank line; keep the trailing partial frame.
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      handleFrame(frame, result, toolAccumulator, opts);
      boundary = buffer.indexOf("\n\n");
    }
  }
  if (buffer.trim()) handleFrame(buffer, result, toolAccumulator, opts);

  result.toolCalls = [...toolAccumulator.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, call]) => call)
    .filter((call) => call.function.name);

  return result;
}

interface CompletionChunk {
  choices?: {
    delta?: {
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
      reasoning_details?: { text?: string }[];
      tool_calls?: {
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
    message?: {
      content?: string | null;
      reasoning?: string | null;
      tool_calls?: ProviderToolCall[];
    };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  error?: { message?: string };
}

function toUsage(raw: CompletionChunk["usage"]): Usage | undefined {
  if (!raw) return undefined;
  return {
    promptTokens: raw.prompt_tokens ?? 0,
    completionTokens: raw.completion_tokens ?? 0,
    totalTokens: raw.total_tokens ?? (raw.prompt_tokens ?? 0) + (raw.completion_tokens ?? 0),
  };
}

function handleFrame(
  frame: string,
  result: StreamResult,
  toolAccumulator: Map<number, ProviderToolCall>,
  opts: StreamOptions,
): void {
  for (const line of frame.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;

    let chunk: CompletionChunk;
    try {
      chunk = JSON.parse(data) as CompletionChunk;
    } catch {
      continue;
    }
    if (chunk.error?.message) throw new ProviderError(chunk.error.message, 502);
    const choice = chunk.choices?.[0];
    if (!choice) {
      if (chunk.usage) result.usage = toUsage(chunk.usage);
      continue;
    }
    if (choice.finish_reason) result.finishReason = choice.finish_reason;

    const reasoning =
      choice.delta?.reasoning ??
      choice.delta?.reasoning_content ??
      choice.delta?.reasoning_details?.map((d) => d.text ?? "").join("");
    if (reasoning) {
      result.reasoning += reasoning;
      opts.onReasoning?.(reasoning);
    }

    const text = choice.delta?.content;
    if (text) {
      result.content += text;
      opts.onText?.(text);
    }

    for (const delta of choice.delta?.tool_calls ?? []) {
      const index = delta.index ?? 0;
      const current = toolAccumulator.get(index) ?? {
        id: delta.id ?? `call_${index}`,
        type: "function" as const,
        function: { name: "", arguments: "" },
      };
      if (delta.id) current.id = delta.id;
      if (delta.function?.name) current.function.name = current.function.name || delta.function.name;
      if (delta.function?.arguments) current.function.arguments += delta.function.arguments;
      toolAccumulator.set(index, current);
    }

    if (chunk.usage) result.usage = toUsage(chunk.usage);
  }
}

function fromWholeResponse(json: CompletionChunk): StreamResult {
  const choice = json.choices?.[0];
  return {
    content: choice?.message?.content ?? "",
    reasoning: choice?.message?.reasoning ?? "",
    toolCalls: choice?.message?.tool_calls ?? [],
    finishReason: choice?.finish_reason ?? null,
    usage: toUsage(json.usage),
    degraded: [],
  };
}

/** List the models exposed by an endpoint (`GET /models`). */
export async function listModels(connection: ConnectionConfig): Promise<string[]> {
  const res = await fetch(endpoint(connection.baseUrl, "/models"), {
    headers: headersFor(connection, false),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new ProviderError(await readError(res), res.status);
  const json = (await res.json()) as { data?: { id?: string }[] };
  return (json.data ?? [])
    .map((m) => m.id)
    .filter((id): id is string => Boolean(id))
    .sort((a, b) => a.localeCompare(b));
}
