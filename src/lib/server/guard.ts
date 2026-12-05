/**
 * Optional API hardening for self-hosted deployments.
 *
 * - `LLM_CHESS_ACCESS_TOKEN`: when set, every API route except `/api/config`
 *   requires `Authorization: Bearer <token>` or `x-llm-chess-token: <token>`.
 * - `LLM_CHESS_RATE_LIMIT`: requests allowed per minute per client IP
 *   (0 disables the limiter). The counter is in-memory and per process: it is
 *   a cheap abuse brake, not a distributed quota.
 */
import { createHash, timingSafeEqual } from "node:crypto";

export function accessToken(): string {
  return (process.env.LLM_CHESS_ACCESS_TOKEN ?? "").trim();
}

export function rateLimitPerMinute(): number {
  const value = Number(process.env.LLM_CHESS_RATE_LIMIT ?? 0);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function tokenMatches(provided: string, expected: string): boolean {
  const left = createHash("sha256").update(provided).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

export function presentedToken(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  return (request.headers.get("x-llm-chess-token") ?? "").trim();
}

/**
 * Rate-limit bucket key. Forwarded headers are attacker-controlled unless the
 * deployment explicitly says it sits behind a trusted proxy, so they are
 * ignored by default (every direct client then shares one bucket).
 */
export function clientKey(request: Request, trustProxy = process.env.LLM_CHESS_TRUST_PROXY === "1"): string {
  if (!trustProxy) return "direct";
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const hops = forwarded.split(",").map((hop) => hop.trim()).filter(Boolean);
    // The right-most entry is the one appended by the trusted proxy.
    return hops.at(-1) || "direct";
  }
  return (request.headers.get("x-real-ip") ?? "direct").trim() || "direct";
}

interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_BUCKETS = 10_000;

export class RateLimiter {
  private buckets = new Map<string, Bucket>();
  private lastPrune = 0;

  check(key: string, limit: number, now = Date.now(), windowMs = 60_000): { ok: boolean; retryAfter: number } {
    if (limit <= 0) return { ok: true, retryAfter: 0 };

    if (now - this.lastPrune > windowMs) {
      this.prune(now);
      this.lastPrune = now;
    }

    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (this.buckets.size >= MAX_BUCKETS) {
        this.prune(now);
        if (this.buckets.size >= MAX_BUCKETS) {
          const oldest = this.buckets.keys().next().value;
          if (oldest !== undefined) this.buckets.delete(oldest);
        }
      }
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return { ok: true, retryAfter: 0 };
    }
    if (bucket.count >= limit) {
      return { ok: false, retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
    }
    bucket.count += 1;
    return { ok: true, retryAfter: 0 };
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}

export const limiter = new RateLimiter();

/** Returns a ready-to-send error response, or `null` when the request may proceed. */
export function guardRequest(request: Request, now = Date.now()): Response | null {
  const limit = rateLimitPerMinute();
  if (limit > 0) {
    // Count every request, including failed authentication: otherwise an
    // attacker can brute-force the access token at full speed.
    const result = limiter.check(clientKey(request), limit, now);
    if (!result.ok) {
      return Response.json(
        { error: `Too many requests: limit is ${limit} per minute.` },
        { status: 429, headers: { "Retry-After": String(result.retryAfter) } },
      );
    }
  }

  const expected = accessToken();
  if (expected && !tokenMatches(presentedToken(request), expected)) {
    return Response.json(
      { error: "Unauthorized: a valid access token is required." },
      { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="llm-chess"' } },
    );
  }

  return null;
}
