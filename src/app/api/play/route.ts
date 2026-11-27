/**
 * POST /api/play — one LLM turn.
 *
 * Streams Server-Sent Events (`AgentEvent` then `[DONE]`) so the UI can show
 * the model thinking, calling tools and finally committing its move.
 *
 * Credentials: a server-side key (`LLM_CHESS_API_KEY`) always wins, so a
 * self-hosted deployment never exposes its key to the browser. Otherwise the
 * key sent by the client is used as a pass-through proxy.
 */
import { describeError, runMoveAgent } from "@/lib/llm/agent";
import { isPlausibleRequest } from "@/lib/llm/prompt";
import type { AgentEvent, MoveRequest } from "@/lib/types";
import { isHttpUrl } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

/**
 * Optional egress allow-list: when `LLM_CHESS_ALLOWED_HOSTS` is set, the browser
 * cannot make the server call arbitrary hosts (basic SSRF protection).
 */
function assertAllowed(baseUrl: string): void {
  if (!isHttpUrl(baseUrl)) throw new Error("Invalid base URL — expected http(s)://…/v1");
  const allowList = (process.env.LLM_CHESS_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (allowList.length === 0) return;
  const host = new URL(baseUrl).host.toLowerCase();
  if (!allowList.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))) {
    throw new Error(`Host ${host} is not in LLM_CHESS_ALLOWED_HOSTS.`);
  }
}

function extraHeaders(): Record<string, string> {
  const raw = process.env.LLM_CHESS_HEADERS?.trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed)
        .filter(([, v]) => typeof v === "string")
        .map(([k, v]) => [k, String(v)]),
    );
  } catch {
    return {};
  }
}

export async function POST(request: Request): Promise<Response> {
  let body: MoveRequest;
  try {
    body = (await request.json()) as MoveRequest;
  } catch {
    return badRequest("Invalid JSON body.");
  }

  const problem = isPlausibleRequest(body);
  if (problem) return badRequest(problem);

  const baseUrl = (process.env.LLM_CHESS_BASE_URL || body.connection?.baseUrl || "").trim();
  const apiKey = process.env.LLM_CHESS_API_KEY || body.connection?.apiKey || "";
  const model = body.player.llm.model || process.env.LLM_CHESS_MODEL || "";

  if (!baseUrl) return badRequest("No API base URL configured.");
  if (!model) return badRequest("No model selected.");
  try {
    assertAllowed(baseUrl);
  } catch (error) {
    return badRequest(error instanceof Error ? error.message : "Invalid base URL.");
  }

  const payload: MoveRequest = {
    ...body,
    player: { ...body.player, llm: { ...body.player.llm, model } },
    connection: {
      baseUrl,
      apiKey,
      headers: { ...extraHeaders(), ...(body.connection?.headers ?? {}) },
    },
  };

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: AgentEvent | "[DONE]") => {
        if (closed) return;
        const data = event === "[DONE]" ? "[DONE]" : JSON.stringify(event);
        controller.enqueue(encoder.encode(`data: ${data}\n\n`));
      };
      // Keep proxies (nginx, Cloudflare) from buffering the stream.
      controller.enqueue(encoder.encode(": open\n\n"));

      try {
        await runMoveAgent(payload, send, request.signal);
      } catch (error) {
        if (!request.signal.aborted) send({ type: "error", message: describeError(error) });
      } finally {
        send("[DONE]");
        closed = true;
        try {
          controller.close();
        } catch {
          /* already closed by the client */
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
