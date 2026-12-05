/**
 * Server-side connection resolution.
 *
 * The browser may choose the endpoint when it brings its own key (the
 * "pass-through proxy" mode). It must never be able to redirect a *server*
 * key: `LLM_CHESS_API_KEY` is only sent to the base URL pinned by
 * `LLM_CHESS_BASE_URL`.
 *
 * `LLM_CHESS_ALLOWED_HOSTS` is an optional egress allow-list applied to every
 * outbound model call, including model discovery.
 */
import type { ConnectionConfig } from "@/lib/types";
import { isHttpUrl } from "@/lib/utils";

export class ConnectionError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 500 = 400,
  ) {
    super(message);
    this.name = "ConnectionError";
  }
}

/** Headers a client may never set: they change the meaning of the request. */
const FORBIDDEN_HEADERS = new Set([
  "authorization",
  "connection",
  "content-length",
  "cookie",
  "host",
  "proxy-authorization",
  "set-cookie",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

type Secret = string;

export interface ResolvedConnection {
  baseUrl: string;
  apiKey: Secret;
  headers: Record<string, string>;
}

export function allowedHosts(): string[] {
  return (process.env.LLM_CHESS_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
}

/** True when `host` is exactly an allowed host or one of its subdomains. */
export function isAllowedHost(host: string, allowList = allowedHosts()): boolean {
  if (allowList.length === 0) return true;
  const value = host.toLowerCase();
  return allowList.some((allowed) => value === allowed || value.endsWith(`.${allowed}`));
}

export function assertAllowedHost(baseUrl: string): void {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new ConnectionError("Invalid base URL — expected http(s)://…/v1");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConnectionError("Invalid base URL — expected http(s)://…/v1");
  }
  if (!isAllowedHost(url.host)) {
    throw new ConnectionError(`Host ${url.host} is not in LLM_CHESS_ALLOWED_HOSTS.`);
  }
}

/** Server-configured extra headers (`LLM_CHESS_HEADERS`), malformed JSON is ignored. */
export function serverHeaders(): Record<string, string> {
  const raw = process.env.LLM_CHESS_HEADERS?.trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed)
        .filter(([key, value]) => typeof key === "string" && typeof value === "string")
        .map(([key, value]) => [key, String(value)]),
    );
  } catch {
    return {};
  }
}

/** Drop sensitive or transport-level headers coming from the browser. */
export function safeClientHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  if (!headers) return {};
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([key, value]) =>
        typeof key === "string" &&
        typeof value === "string" &&
        !FORBIDDEN_HEADERS.has(key.toLowerCase()) &&
        !key.toLowerCase().startsWith("proxy-"),
    ),
  );
}

/**
 * Resolve the endpoint and credentials for one request.
 *
 * Rules, in order:
 * 1. `LLM_CHESS_BASE_URL` always wins over the browser setting.
 * 2. A server key (`LLM_CHESS_API_KEY`) is only valid together with that
 *    pinned base URL; otherwise the request is refused instead of leaking the
 *    key to an arbitrary host.
 * 3. Browser headers are only forwarded when the browser brings its own key.
 * 4. Every outbound host must pass `LLM_CHESS_ALLOWED_HOSTS`.
 */
export function resolveConnection(requested?: Partial<ConnectionConfig>): ResolvedConnection {
  const configuredBaseUrl = (process.env.LLM_CHESS_BASE_URL ?? "").trim();
  const serverKey = (process.env.LLM_CHESS_API_KEY ?? "").trim();
  const requestedBaseUrl = (requested?.baseUrl ?? "").trim();
  const baseUrl = configuredBaseUrl || requestedBaseUrl;

  if (!baseUrl) throw new ConnectionError("No API base URL configured.");
  if (!isHttpUrl(baseUrl)) throw new ConnectionError("Invalid base URL — expected http(s)://…/v1");
  assertAllowedHost(baseUrl);

  if (serverKey && !configuredBaseUrl) {
    throw new ConnectionError(
      "LLM_CHESS_API_KEY is set but LLM_CHESS_BASE_URL is missing: refusing to send the server key to a browser-chosen host.",
      500,
    );
  }

  const apiKey = serverKey || (requested?.apiKey ?? "").trim();
  // Server headers may contain a second credential (tenant key, gateway token).
  // They are only attached when the request actually goes to the pinned URL.
  const pinned = Boolean(configuredBaseUrl) && baseUrl === configuredBaseUrl;
  const headers = serverKey
    ? serverHeaders()
    : {
        ...(pinned ? serverHeaders() : {}),
        ...safeClientHeaders(requested?.headers),
      };

  return { baseUrl: baseUrl.replace(/\/+$/, ""), apiKey, headers };
}
