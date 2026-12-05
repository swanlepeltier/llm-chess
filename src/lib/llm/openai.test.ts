import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildPayload,
  degradePayload,
  isReasoningModel,
  ProviderError,
  streamCompletion,
  type StreamOptions,
} from "./openai";

const options: StreamOptions = {
  connection: { baseUrl: "https://api.openai.com/v1", apiKey: "k" },
  model: "gpt-5-mini",
  messages: [{ role: "user", content: "play" }],
  temperature: 0.2,
  maxTokens: 512,
  reasoning: "medium",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("buildPayload", () => {
  it("omits sampling parameters for reasoning models", () => {
    const payload = buildPayload(options);
    expect(payload.temperature).toBeUndefined();
    expect(payload.max_completion_tokens).toBe(512);
    expect(payload.max_tokens).toBeUndefined();
    expect(payload.reasoning_effort).toBe("medium");
  });

  it("keeps temperature for regular models", () => {
    const payload = buildPayload({ ...options, model: "google/gemini-3-pro" });
    expect(payload.temperature).toBe(0.2);
    expect(payload.max_tokens).toBe(512);
    expect(payload.max_completion_tokens).toBeUndefined();
  });

  it("recognises reasoning model ids", () => {
    expect(isReasoningModel("o3-mini")).toBe(true);
    expect(isReasoningModel("openai/gpt-5")).toBe(true);
    expect(isReasoningModel("anthropic/claude-opus-5")).toBe(false);
    expect(isReasoningModel("qwen/qwen3-235b")).toBe(false);
  });
});

describe("degradePayload", () => {
  it("removes the rejected parameter", () => {
    const payload = buildPayload({ ...options, model: "legacy-model" });
    const error = new ProviderError("temperature is not supported", 400, undefined, "temperature");
    expect(degradePayload(payload, error)).toBe("temperature");
    expect(payload.temperature).toBeUndefined();
    expect(payload.stream_options).toBeDefined();
  });

  it("swaps max_tokens for max_completion_tokens", () => {
    const payload = buildPayload({ ...options, model: "legacy-model" });
    const error = new ProviderError("max_tokens is not supported", 400, undefined, "max_tokens");
    expect(degradePayload(payload, error)).toBe("max_completion_tokens");
    expect(payload.max_completion_tokens).toBe(512);
    expect(payload.max_tokens).toBeUndefined();
  });

  it("drops structured output before reasoning", () => {
    const payload = buildPayload({ ...options, responseFormat: { type: "json_schema" } });
    const error = new ProviderError("unsupported parameter: response_format", 422);
    expect(degradePayload(payload, error)).toBe("structured output");
    expect(payload.response_format).toBeUndefined();
    expect(payload.reasoning_effort).toBe("medium");
  });

  it("does not degrade a non-parameter error", () => {
    const payload = buildPayload({ ...options, model: "legacy-model", responseFormat: { type: "json_schema" } });
    const error = new ProviderError("The model `x` does not exist", 400);
    expect(degradePayload(payload, error)).toBeNull();
    expect(payload.response_format).toBeDefined();
  });

  it("returns null when nothing is left to remove", () => {
    expect(degradePayload({ model: "m" }, new ProviderError("nope", 400))).toBeNull();
  });
});

describe("streamCompletion", () => {
  it("retries once without the rejected parameter", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        if (bodies.length === 1) {
          return new Response(
            JSON.stringify({ error: { message: "temperature is not supported", param: "temperature" } }),
            { status: 400, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"move":"e4"}' }, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    const result = await streamCompletion({ ...options, model: "legacy-model" });
    expect(bodies).toHaveLength(2);
    expect(bodies[0].temperature).toBe(0.2);
    expect(bodies[1].temperature).toBeUndefined();
    expect(result.degraded).toContain("temperature");
    expect(result.content).toContain("e4");
  });

  it("retries a transient 429 after Retry-After", async () => {
    const fetchMock = vi.fn(async () => {
      if (fetchMock.mock.calls.length === 1) {
        return new Response(JSON.stringify({ error: { message: "slow down" } }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "0.01" },
        });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await streamCompletion({ ...options, model: "legacy-model" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.content).toBe("ok");
  });

  it("parses CRLF SSE frames incrementally", async () => {
    const body =
      'data: {"choices":[{"delta":{"content":"he"}}]}\r\n\r\n' +
      'data: {"choices":[{"delta":{"content":"llo"}}]}\r\n\r\n' +
      "data: [DONE]\r\n\r\n";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })),
    );
    const result = await streamCompletion({ ...options, model: "legacy-model" });
    expect(result.content).toBe("hello");
  });

  it("stops before calling the provider when the deadline has passed", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(streamCompletion({ ...options, deadline: Date.now() - 1 })).rejects.toMatchObject({
      status: 408,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not retry a 404", async () => {
    const fetchMock = vi.fn(async () => new Response("missing", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(streamCompletion(options)).rejects.toBeInstanceOf(ProviderError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
