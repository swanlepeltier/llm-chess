/**
 * GET /api/config — what this server already knows.
 *
 * The UI uses it to pre-fill the endpoint when the deployment provides one, to
 * hide the API-key field when a server-side key exists, and to show whether the
 * external chess-theory corpus is installed.
 */
import { kbStats } from "@/lib/knowledge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const kb = kbStats();
  return Response.json({
    serverKeyConfigured: Boolean(process.env.LLM_CHESS_API_KEY),
    defaultBaseUrl: process.env.LLM_CHESS_BASE_URL ?? "",
    defaultModel: process.env.LLM_CHESS_MODEL ?? "",
    knowledge: {
      available: kb.available,
      topics: kb.topics,
      dir: kb.dir,
      titles: kb.titles,
    },
  });
}
