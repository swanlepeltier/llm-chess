import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectionError, isAllowedHost, resolveConnection, safeClientHeaders } from "./connection";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolveConnection", () => {
  it("refuses a server key without a pinned base URL", () => {
    vi.stubEnv("LLM_CHESS_API_KEY", "server-secret");
    vi.stubEnv("LLM_CHESS_BASE_URL", "");
    expect(() => resolveConnection({ baseUrl: "https://attacker.example/v1" })).toThrowError(
      /LLM_CHESS_BASE_URL is missing/,
    );
    try {
      resolveConnection({ baseUrl: "https://attacker.example/v1" });
    } catch (error) {
      expect(error).toBeInstanceOf(ConnectionError);
      expect((error as ConnectionError).status).toBe(500);
    }
  });

  it("pins the server key to the configured base URL", () => {
    vi.stubEnv("LLM_CHESS_API_KEY", "server-secret");
    vi.stubEnv("LLM_CHESS_BASE_URL", "https://openrouter.ai/api/v1");
    const connection = resolveConnection({
      baseUrl: "https://attacker.example/v1",
      apiKey: "client-key",
      headers: { "X-Tenant": "acme" },
    });
    expect(connection.baseUrl).toBe("https://openrouter.ai/api/v1");
    expect(connection.apiKey).toBe("server-secret");
    expect(connection.headers).toEqual({});
  });

  it("applies the egress allow-list to browser-chosen hosts", () => {
    vi.stubEnv("LLM_CHESS_ALLOWED_HOSTS", "openrouter.ai, api.openai.com");
    expect(() => resolveConnection({ baseUrl: "http://169.254.169.254/v1", apiKey: "k" })).toThrowError(
      /not in LLM_CHESS_ALLOWED_HOSTS/,
    );
    expect(resolveConnection({ baseUrl: "https://openrouter.ai/api/v1", apiKey: "k" }).baseUrl).toBe(
      "https://openrouter.ai/api/v1",
    );
  });

  it("forwards browser headers only when the browser brings its own key", () => {
    vi.stubEnv("LLM_CHESS_API_KEY", "");
    vi.stubEnv("LLM_CHESS_BASE_URL", "");
    const connection = resolveConnection({
      baseUrl: "https://gateway.example/v1",
      apiKey: "client-key",
      headers: { "X-Tenant": "acme", Authorization: "Bearer forged", Host: "evil" },
    });
    expect(connection.apiKey).toBe("client-key");
    expect(connection.headers).toEqual({ "X-Tenant": "acme" });
  });

  it("does not forward server headers to a browser-chosen host", () => {
    vi.stubEnv("LLM_CHESS_API_KEY", "");
    vi.stubEnv("LLM_CHESS_BASE_URL", "");
    vi.stubEnv("LLM_CHESS_HEADERS", '{"X-Api-Key":"gateway-secret"}');
    const connection = resolveConnection({ baseUrl: "https://attacker.example/v1", apiKey: "client" });
    expect(connection.headers).toEqual({});
  });

  it("forwards server headers only to the pinned base URL", () => {
    vi.stubEnv("LLM_CHESS_API_KEY", "");
    vi.stubEnv("LLM_CHESS_BASE_URL", "https://gateway.example/v1");
    vi.stubEnv("LLM_CHESS_HEADERS", '{"X-Api-Key":"gateway-secret"}');
    const connection = resolveConnection({ baseUrl: "https://gateway.example/v1", apiKey: "client" });
    expect(connection.headers).toEqual({ "X-Api-Key": "gateway-secret" });
  });

  it("rejects non-http base URLs", () => {
    expect(() => resolveConnection({ baseUrl: "file:///etc/passwd" })).toThrowError(/Invalid base URL/);
  });
});

describe("isAllowedHost", () => {
  it("matches exact hosts and subdomains only", () => {
    const list = ["openrouter.ai"];
    expect(isAllowedHost("openrouter.ai", list)).toBe(true);
    expect(isAllowedHost("api.openrouter.ai", list)).toBe(true);
    expect(isAllowedHost("openrouter.ai.evil.com", list)).toBe(false);
    expect(isAllowedHost("evilopenrouter.ai", list)).toBe(false);
  });
});

describe("safeClientHeaders", () => {
  it("drops transport and credential headers", () => {
    expect(safeClientHeaders({ Cookie: "a=b", "Content-Length": "3", "X-Ok": "1" })).toEqual({ "X-Ok": "1" });
  });
});
