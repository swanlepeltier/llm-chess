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
import { ConnectionError, resolveConnection } from "@/lib/llm/connection";
import { isPlausibleRequest } from "@/lib/llm/prompt";
import type { AgentEvent, MoveRequest } from "@/lib/types";
import { guardRequest } from "@/lib/server/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function badRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

export async function POST(request: Request): Promise<Response> {
  const denied = guardRequest(request);
  if (denied) return denied;

  let body: MoveRequest;
  try {
    body = (await request.json()) as MoveRequest;
  } catch {
    return badRequest("Invalid JSON body.");
  }

  const problem = isPlausibleRequest(body);
  if (problem) return badRequest(problem);

  const model = body.player.llm.model || process.env.LLM_CHESS_MODEL || "";
  if (!model) return badRequest("No model selected.");

  let connection;
  try {
    connection = resolveConnection(body.connection);
  } catch (error) {
    if (error instanceof ConnectionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    return badRequest(error instanceof Error ? error.message : "Invalid connection.");
  }

  const payload: MoveRequest = {
    ...body,
    player: { ...body.player, llm: { ...body.player.llm, model } },
    connection,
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
      // Keep proxies (nginx, Cloudflare) from buffering the stream, and send a
      // comment every 15 s so an idle model does not look like a dead socket.
      controller.enqueue(encoder.encode(": open\n\n"));
      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          closed = true;
        }
      }, 15_000);

      try {
        await runMoveAgent(payload, send, request.signal);
      } catch (error) {
        if (!request.signal.aborted) send({ type: "error", message: describeError(error) });
      } finally {
        clearInterval(heartbeat);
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
