/**
 * POST /api/models — list the models of an OpenAI-compatible endpoint.
 *
 * POST (not GET) so the API key never lands in a URL, access log or browser
 * history.
 */
import { listModels, ProviderError } from "@/lib/llm/openai";
import { isHttpUrl } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  let body: { baseUrl?: string; apiKey?: string; headers?: Record<string, string> };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const baseUrl = (process.env.LLM_CHESS_BASE_URL || body.baseUrl || "").trim();
  const apiKey = process.env.LLM_CHESS_API_KEY || body.apiKey || "";
  if (!isHttpUrl(baseUrl)) {
    return Response.json({ error: "Invalid base URL — expected http(s)://…/v1" }, { status: 400 });
  }

  try {
    const models = await listModels({ baseUrl, apiKey, headers: body.headers });
    return Response.json({ models });
  } catch (error) {
    const status = error instanceof ProviderError ? error.status : 502;
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not list models." },
      { status: status >= 400 && status < 600 ? status : 502 },
    );
  }
}
