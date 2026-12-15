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
    readonly param?: string,
    readonly retryAfterMs?: number,
    /** True when the failure came from the HTTP status, before any streaming. */
    readonly retryableHttp = false,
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
  /** Epoch milliseconds after which the whole turn must stop. */
  deadline?: number;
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

/** OpenAI reasoning models (o1/o3/o4, GPT-5) reject sampling parameters. */
export function isReasoningModel(model: string): boolean {
  return /(^|\/)(o[1-9]|gpt-5)/i.test(model);
}

export type Payload = Record<string, unknown>;

/**
 * Richest payload the caller asked for. The endpoint may reject individual
 * fields; `degradePayload` removes exactly the one it complained about.
 */
export function buildPayload(opts: StreamOptions): Payload {
  const reasoningModel = isReasoningModel(opts.model);
  const payload: Payload = {
    model: opts.model,
    messages: opts.messages,
    stream: true,
    stream_options: { include_usage: true },
  };
  payload[reasoningModel ? "max_completion_tokens" : "max_tokens"] = opts.maxTokens;
  if (!reasoningModel) payload.temperature = opts.temperature;
  if (opts.tools && opts.tools.length > 0) {
    payload.tools = opts.tools;
    payload.tool_choice = "auto";
  }
  if (opts.responseFormat) payload.response_format = opts.responseFormat;
  Object.assign(payload, reasoningPayload(opts.reasoning, opts.connection.baseUrl));
  return payload;
}

function isRetryableStatus(status: number): boolean {
  // 400/405/422 = the endpoint rejected a parameter or a route variant.
  // 401, 403 and 404 are meaningful errors the user must see.
  return status === 400 || status === 422 || status === 405;
}

/** Transient failures worth retrying with the same payload. */
function isTransientStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ErrorDetail {
  message: string;
  param?: string;
}

async function readError(res: Response): Promise<ErrorDetail> {
  const raw = await res.text().catch(() => "");
  try {
    const json = JSON.parse(raw) as {
      error?: { message?: string; param?: string } | string;
      message?: string;
      param?: string;
    };
    if (typeof json.error === "string") return { message: json.error };
    if (json.error?.message) return { message: json.error.message, param: json.error.param };
    if (json.message) return { message: json.message, param: json.param };
  } catch {
    /* raw text below */
  }
  return { message: raw.slice(0, 400) || `HTTP ${res.status}` };
}

/**
 * Remove (or swap) the single field the endpoint rejected. Returns a label for
 * the change, or `null` when nothing can be degraded any further.
 */
export interface DegradeState {
  /** True once the token field has been swapped, to avoid ping-ponging. */
  tokenFieldSwapped: boolean;
}

export function degradePayload(
  payload: Payload,
  error: ProviderError,
  state: DegradeState = { tokenFieldSwapped: false },
): string | null {
  const text = `${error.param ?? ""} ${error.message}`.toLowerCase();

  if (/response_format|json_schema|structured/.test(text) && "response_format" in payload) {
    delete payload.response_format;
    return "structured output";
  }
  if (/tool_choice/.test(text) && "tool_choice" in payload) {
    delete payload.tool_choice;
    return "tool choice";
  }
  if (/tool/.test(text) && "tools" in payload) {
    delete payload.tools;
    delete payload.tool_choice;
    return "tools";
  }
  if (/stream_options/.test(text) && "stream_options" in payload) {
    delete payload.stream_options;
    return "stream options";
  }
  if (/reasoning/.test(text) && ("reasoning_effort" in payload || "reasoning" in payload)) {
    delete payload.reasoning_effort;
    delete payload.reasoning;
    return "reasoning effort";
  }
  if (/temperature/.test(text) && "temperature" in payload) {
    delete payload.temperature;
    return "temperature";
  }
  if (/max_completion_tokens/.test(text) && "max_completion_tokens" in payload) {
    if (!state.tokenFieldSwapped) {
      payload.max_tokens = payload.max_completion_tokens;
      delete payload.max_completion_tokens;
      state.tokenFieldSwapped = true;
      return "max_tokens";
    }
    delete payload.max_completion_tokens;
    return "max completion tokens";
  }
  if (/max_tokens/.test(text)) {
    if ("max_tokens" in payload) {
      if (!state.tokenFieldSwapped) {
        payload.max_completion_tokens = payload.max_tokens;
        delete payload.max_tokens;
        state.tokenFieldSwapped = true;
        return "max_completion_tokens";
      }
      delete payload.max_tokens;
      return "max tokens";
    }
    if ("max_completion_tokens" in payload) {
      delete payload.max_completion_tokens;
      return "max tokens";
    }
  }

  // Only strip fields when the provider actually complains about a parameter.
  // A missing model or a context-length 400 will never be fixed by this loop.
  if (!/unsupported|not supported|invalid (parameter|field|request)|unrecognized|unknown (parameter|field)|extra (field|input)|does not support/.test(text)) {
    return null;
  }

  // Unknown parameter rejection: drop optional features in decreasing order.
  for (const [field, label] of [
    ["response_format", "structured output"],
    ["tools", "tools"],
    ["reasoning_effort", "reasoning effort"],
    ["reasoning", "reasoning effort"],
    ["stream_options", "stream options"],
    ["temperature", "temperature"],
  ] as const) {
    if (field in payload) {
      delete payload[field];
      if (field === "tools") delete payload.tool_choice;
      return label;
    }
  }
  return null;
}

const MAX_DEGRADATIONS = 6;

/**
 * Run one streaming completion. When the endpoint rejects an optional
 * parameter, remove exactly that parameter and retry, so a minimal OpenAI clone
 * still works without guessing a fixed list of payload variants.
 */
export async function streamCompletion(opts: StreamOptions): Promise<StreamResult> {
  const payload = buildPayload(opts);
  const degraded: string[] = [];
  let degradations = 0;
  let transportRetries = 0;
  const degradeState: DegradeState = { tokenFieldSwapped: false };

  while (true) {
    try {
      const result = await runOnce(opts, payload);
      result.degraded = [...degraded];
      return result;
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;

      if (error.retryableHttp && isTransientStatus(error.status) && transportRetries < 2) {
        transportRetries += 1;
        const backoff = error.retryAfterMs ?? 700 * 2 ** (transportRetries - 1);
        await sleep(Math.min(backoff, 10_000));
        continue;
      }

      if (!isRetryableStatus(error.status) || degradations >= MAX_DEGRADATIONS) throw error;
      const change = degradePayload(payload, error, degradeState);
      if (!change) throw error;
      degraded.push(change);
      degradations += 1;
    }
  }
}

async function runOnce(opts: StreamOptions, payload: Payload): Promise<StreamResult> {
  const remaining = opts.deadline ? opts.deadline - Date.now() : 240_000;
  if (remaining <= 0) throw new ProviderError("The turn exceeded its time budget.", 408);
  const timeout = AbortSignal.timeout(remaining);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;

  const res = await fetch(endpoint(opts.connection.baseUrl, "/chat/completions"), {
    method: "POST",
    headers: headersFor(opts.connection, true),
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const detail = await readError(res);
    const retryAfter = Number(res.headers.get("retry-after"));
    throw new ProviderError(
      detail.message,
      res.status,
      undefined,
      detail.param,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined,
      true,
    );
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

    // SSE frames are separated by a blank line, LF or CRLF; keep the trailing
    // partial frame.
    let boundary = nextBoundary(buffer);
    while (boundary) {
      const frame = buffer.slice(0, boundary.index);
      buffer = buffer.slice(boundary.index + boundary.length);
      handleFrame(frame, result, toolAccumulator, opts);
      boundary = nextBoundary(buffer);
    }
  }
  if (buffer.trim()) handleFrame(buffer, result, toolAccumulator, opts);

  result.toolCalls = [...toolAccumulator.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, call]) => call)
    .filter((call) => call.function.name);

  return result;
}

function nextBoundary(buffer: string): { index: number; length: number } | null {
  const lf = buffer.indexOf("\n\n");
  const crlf = buffer.indexOf("\r\n\r\n");
  if (crlf !== -1 && (lf === -1 || crlf < lf)) return { index: crlf, length: 4 };
  if (lf !== -1) return { index: lf, length: 2 };
  return null;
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
    if (typeof reasoning === "string" && reasoning) {
      result.reasoning += reasoning;
      opts.onReasoning?.(reasoning);
    }

    const text = choice.delta?.content;
    if (typeof text === "string") result.content += text;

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
  const choice = json?.choices?.[0];
  const message = choice?.message;
  return {
    content: typeof message?.content === "string" ? message.content : "",
    reasoning: typeof message?.reasoning === "string" ? message.reasoning : "",
    toolCalls: Array.isArray(message?.tool_calls) ? message.tool_calls : [],
    finishReason: choice?.finish_reason ?? null,
    usage: toUsage(json?.usage),
    degraded: [],
  };
}

/** List the models exposed by an endpoint (`GET /models`). */
export async function listModels(connection: ConnectionConfig): Promise<string[]> {
  const res = await fetch(endpoint(connection.baseUrl, "/models"), {
    headers: headersFor(connection, false),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const detail = await readError(res);
    const retryAfter = Number(res.headers.get("retry-after"));
    throw new ProviderError(
      detail.message,
      res.status,
      undefined,
      detail.param,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined,
      true,
    );
  }
  const json = (await res.json()) as { data?: { id?: string }[] };
  return (json.data ?? [])
    .map((m) => m.id)
    .filter((id): id is string => Boolean(id))
    .sort((a, b) => a.localeCompare(b));
}
