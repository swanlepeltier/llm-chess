/**
 * GET    /api/engine — the catalog + what is installed on this machine.
 * DELETE /api/engine?id=stockfish — remove an installed engine.
 *
 * Nothing is bundled: this route only reports the state of the engines
 * directory (see `lib/engine/store.ts`).
 */
import { engineCatalog, removeEngine } from "@/lib/engine/store";
import { guardRequest } from "@/lib/server/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const denied = guardRequest(request);
  if (denied) return denied;
  try {
    return Response.json(engineCatalog());
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not read the engines directory." },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const denied = guardRequest(request);
  if (denied) return denied;
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!id) return Response.json({ error: "Missing engine id." }, { status: 400 });
  try {
    const removed = await removeEngine(id);
    return Response.json({ removed, ...engineCatalog() });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not remove the engine." },
      { status: 400 },
    );
  }
}
