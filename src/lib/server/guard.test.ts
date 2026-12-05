import { afterEach, describe, expect, it, vi } from "vitest";
import { guardRequest, presentedToken, RateLimiter } from "./guard";

afterEach(() => {
  vi.unstubAllEnvs();
});

function request(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/play", { method: "POST", headers });
}

describe("guardRequest", () => {
  it("lets requests through when no token is configured", () => {
    vi.stubEnv("LLM_CHESS_ACCESS_TOKEN", "");
    expect(guardRequest(request())).toBeNull();
  });

  it("rejects a missing or wrong token", () => {
    vi.stubEnv("LLM_CHESS_ACCESS_TOKEN", "s3cret");
    expect(guardRequest(request())?.status).toBe(401);
    expect(guardRequest(request({ authorization: "Bearer nope" }))?.status).toBe(401);
  });

  it("accepts the bearer token and the dedicated header", () => {
    vi.stubEnv("LLM_CHESS_ACCESS_TOKEN", "s3cret");
    expect(guardRequest(request({ authorization: "Bearer s3cret" }))).toBeNull();
    expect(guardRequest(request({ "x-llm-chess-token": "s3cret" }))).toBeNull();
  });

  it("rate limits per client key", () => {
    vi.stubEnv("LLM_CHESS_RATE_LIMIT", "2");
    const ip = { "x-forwarded-for": "203.0.113.250, 10.0.0.1" };
    expect(guardRequest(request(ip), 1_000)).toBeNull();
    expect(guardRequest(request(ip), 1_001)).toBeNull();
    const limited = guardRequest(request(ip), 1_002);
    expect(limited?.status).toBe(429);
    expect(limited?.headers.get("retry-after")).toBe("60");
  });
});

describe("rate-limit identity", () => {
  it("ignores spoofed X-Forwarded-For without a trusted proxy", () => {
    vi.stubEnv("LLM_CHESS_RATE_LIMIT", "1");
    vi.stubEnv("LLM_CHESS_TRUST_PROXY", "0");
    expect(guardRequest(request({ "x-forwarded-for": "198.51.100.1" }), 100_000)).toBeNull();
    expect(guardRequest(request({ "x-forwarded-for": "198.51.100.2" }), 100_001)?.status).toBe(429);
  });

  it("throttles failed authentication attempts", () => {
    vi.stubEnv("LLM_CHESS_ACCESS_TOKEN", "s3cret");
    vi.stubEnv("LLM_CHESS_RATE_LIMIT", "1");
    vi.stubEnv("LLM_CHESS_TRUST_PROXY", "1");
    const ip = { authorization: "Bearer wrong", "x-forwarded-for": "203.0.113.77" };
    expect(guardRequest(request(ip), 120_000)?.status).toBe(401);
    expect(guardRequest(request(ip), 120_001)?.status).toBe(429);
  });
});

describe("RateLimiter", () => {
  it("resets the window", () => {
    const limiter = new RateLimiter();
    expect(limiter.check("ip", 1, 0, 1_000).ok).toBe(true);
    expect(limiter.check("ip", 1, 500, 1_000).ok).toBe(false);
    expect(limiter.check("ip", 1, 1_001, 1_000).ok).toBe(true);
  });
});

describe("presentedToken", () => {
  it("reads both accepted headers", () => {
    expect(presentedToken(request({ authorization: "Bearer abc" }))).toBe("abc");
    expect(presentedToken(request({ "x-llm-chess-token": "xyz" }))).toBe("xyz");
  });
});
