/**
 * POST /api/engine/install — download and install one engine.
 *
 * Streams Server-Sent Events (`EngineInstallEvent`) so the UI can show a real
 * progress bar for an 80 MB download instead of a frozen button.
 *
 * The URL comes exclusively from the pinned catalog (`lib/engine/manifest.ts`):
 * the browser cannot make the server fetch an arbitrary binary.
 */
import { installEngine } from "@/lib/engine/store";
import type { EngineInstallEvent } from "@/lib/types";
import { guardRequest } from "@/lib/server/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

export async function POST(request: Request): Promise<Response> {
  const denied = guardRequest(request);
  if (denied) return denied;

  let id = "";
  try {
    const body = (await request.json()) as { id?: string };
    id = (body.id ?? "").trim();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!id) return Response.json({ error: "Missing engine id." }, { status: 400 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: EngineInstallEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };
      controller.enqueue(encoder.encode(": open\n\n"));

      try {
        await installEngine(id, send, request.signal);
      } catch (error) {
        if (!request.signal.aborted) {
          send({ type: "error", message: error instanceof Error ? error.message : String(error) });
        }
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {
          /* already closed */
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
