/**
 * POST /api/models — list the models of an OpenAI-compatible endpoint.
 *
 * POST (not GET) so the API key never lands in a URL, access log or browser
 * history. Credentials and egress rules are resolved by the same helper as
 * `/api/play`: a server-side key is only sent to the pinned base URL.
 */
import { ConnectionError, resolveConnection } from "@/lib/llm/connection";
import { listModels, ProviderError } from "@/lib/llm/openai";
import { guardRequest } from "@/lib/server/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const denied = guardRequest(request);
  if (denied) return denied;

  let body: { baseUrl?: string; apiKey?: string; headers?: Record<string, string> };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  let connection;
  try {
    connection = resolveConnection(body);
  } catch (error) {
    if (error instanceof ConnectionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    return Response.json(
      { error: error instanceof Error ? error.message : "Invalid connection." },
      { status: 400 },
    );
  }

  try {
    const models = await listModels(connection);
    return Response.json({ models });
  } catch (error) {
    const status = error instanceof ProviderError ? error.status : 502;
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not list models." },
      { status: status >= 400 && status < 600 ? status : 502 },
    );
  }
}
