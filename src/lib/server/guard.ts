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

export function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return (request.headers.get("x-real-ip") ?? "unknown").trim() || "unknown";
}

interface Bucket {
  count: number;
  resetAt: number;
}

export class RateLimiter {
  private buckets = new Map<string, Bucket>();

  check(key: string, limit: number, now = Date.now(), windowMs = 60_000): { ok: boolean; retryAfter: number } {
    if (limit <= 0) return { ok: true, retryAfter: 0 };
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      if (this.buckets.size > 5000) this.prune(now);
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
  const expected = accessToken();
  if (expected && !tokenMatches(presentedToken(request), expected)) {
    return Response.json(
      { error: "Unauthorized: a valid access token is required." },
      { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="llm-chess"' } },
    );
  }

  const limit = rateLimitPerMinute();
  if (limit > 0) {
    const result = limiter.check(clientKey(request), limit, now);
    if (!result.ok) {
      return Response.json(
        { error: `Too many requests: limit is ${limit} per minute.` },
        { status: 429, headers: { "Retry-After": String(result.retryAfter) } },
      );
    }
  }

  return null;
}
