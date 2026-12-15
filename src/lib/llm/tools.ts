/**
 * Tools the model can call while it thinks.
 *
 * Everything here is read-only and bounded: the goal is to let the model fetch
 * the exact piece of chess theory it needs (opening, structure, technique)
 * instead of stuffing a corpus into every prompt.
 */
import { readTheory, searchTheory } from "@/lib/knowledge";
import type { ProviderToolCall, ToolDefinition } from "./openai";
export interface ToolContext {
  fen: string;
  signal?: AbortSignal;
}

export interface ToolResult {
  ok: boolean;
  /** Text handed back to the model as the tool message. */
  content: string;
  /** One-line summary for the UI trace. */
  summary: string;
}

export const THEORY_TOOLS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "search_chess_theory",
      description:
        "Full-text search over the chess theory corpus (tactics, strategy, openings, pawn structures, endgame technique). " +
        "Use it when the position hinges on a named motif or structure you are unsure about. Returns matching topics and snippets.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Keywords, e.g. 'isolated queen pawn attack', 'rook endgame Lucena', 'Greek gift sacrifice'.",
          },
          limit: { type: "integer", description: "Maximum number of topics to return (default 4)." },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_chess_theory",
      description:
        "Read one theory document in full. Use an id returned by search_chess_theory. " +
        "Do not read more than two documents per move.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Topic id, e.g. 'pin' or 'passed-pawn'." },
        },
        required: ["id"],
        additionalProperties: false,
      },
    },
  },
];

export const OPENING_BOOK_TOOL: ToolDefinition = {
  type: "function",
  function: {
    name: "get_opening_book",
    description:
      "Look up the current position in the Lichess masters database: opening name plus the moves strong players chose " +
      "with win/draw/loss rates. Use it to confirm opening theory or transpose into a line you know.",
    parameters: {
      type: "object",
      properties: {
        fen: { type: "string", description: "FEN of the position to look up. Defaults to the current position." },
      },
      required: [],
      additionalProperties: false,
    },
  },
};

export function toolsFor(options: { docsAccess: boolean; openingBook: boolean }): ToolDefinition[] {
  const tools: ToolDefinition[] = [];
  if (options.docsAccess) tools.push(...THEORY_TOOLS);
  if (options.openingBook) tools.push(OPENING_BOOK_TOOL);
  return tools;
}

function parseArgs(call: ProviderToolCall): Record<string, unknown> {
  try {
    const args: unknown = JSON.parse(call.function.arguments || "{}");
    return args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** Execute one tool call, never throwing: failures become readable tool output. */
export async function executeTool(
  call: ProviderToolCall,
  ctx: ToolContext,
): Promise<{ call: ProviderToolCall; result: ToolResult; args: Record<string, unknown> }> {
  const args = parseArgs(call);
  let result: ToolResult;

  try {
    switch (call.function.name) {
      case "search_chess_theory": {
        const query = String(args.query ?? "").slice(0, 200);
        const limit = Math.min(6, Math.max(1, Number(args.limit ?? 4)));
        const hits = searchTheory(query, limit);
        result = hits.length
          ? {
              ok: true,
              summary: `“${query}” → ${hits.length} topic(s)`,
              content: hits
                .map(
                  (h) =>
                    `### ${h.title} (id: ${h.id})\n${h.snippet}${h.source ? `\nSource: ${h.source}` : ""}`,
                )
                .join("\n\n"),
            }
          : {
              ok: false,
              summary: `“${query}” → no match`,
              content: "No document matched. Try broader keywords (e.g. 'fork', 'pawn structure', 'rook endgame').",
            };
        break;
      }
      case "read_chess_theory": {
        const id = String(args.id ?? "");
        const doc = readTheory(id);
        result = {
          ok: doc.ok,
          summary: doc.ok ? `read “${doc.title}”` : `unknown topic “${id}”`,
          content: doc.ok ? `# ${doc.title}\n\n${doc.content}` : doc.content,
        };
        break;
      }
      case "get_opening_book": {
        const fen = typeof args.fen === "string" && args.fen.includes("/") ? args.fen : ctx.fen;
        result = await openingBook(fen, ctx.signal);
        break;
      }
      default:
        result = { ok: false, summary: `unknown tool ${call.function.name}`, content: "Unknown tool." };
    }
  } catch (error) {
    result = {
      ok: false,
      summary: `tool error: ${call.function.name}`,
      content: `The tool failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  return { call, result, args };
}

interface ExplorerMove {
  san?: string;
  uci?: string;
  white?: number;
  draws?: number;
  black?: number;
  averageRating?: number;
}

async function openingBook(fen: string, signal?: AbortSignal): Promise<ToolResult> {
  const timeout = AbortSignal.timeout(9_000);
  const url = `https://explorer.lichess.ovh/masters?topGames=0&moves=6&fen=${encodeURIComponent(fen)}`;
  const res = await fetch(url, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    return {
      ok: false,
      summary: "opening book unavailable",
      content: `The opening database could not be reached (HTTP ${res.status}). Rely on your own knowledge.`,
    };
  }
  const data = (await res.json()) as {
    opening?: { eco?: string; name?: string };
    white?: number;
    draws?: number;
    black?: number;
    moves?: ExplorerMove[];
  };
  const total = (data.white ?? 0) + (data.draws ?? 0) + (data.black ?? 0);
  if (!data.moves?.length || total === 0) {
    return {
      ok: true,
      summary: "opening book: no games",
      content: "No master game reached this position — you are on your own.",
    };
  }
  const pct = (n: number) => `${Math.round((n / total) * 100)}%`;
  const lines = data.moves.slice(0, 6).map((m) => {
    const games = (m.white ?? 0) + (m.draws ?? 0) + (m.black ?? 0);
    return `- ${m.san} (${m.uci}): ${games} games — white ${pct(m.white ?? 0)}, draw ${pct(
      m.draws ?? 0,
    )}, black ${pct(m.black ?? 0)}${m.averageRating ? `, avg Elo ${Math.round(m.averageRating)}` : ""}`;
  });
  const name = data.opening ? `${data.opening.eco ?? ""} ${data.opening.name ?? ""}`.trim() : "unknown opening";
  const summary = data.opening ? `${data.opening.eco ?? ""} ${data.opening.name ?? ""}`.trim() : "unknown";
  return {
    ok: true,
    summary,
    content: `Opening: ${name}\nTop master moves:\n${lines.join("\n")}`,
  };
}

/** Material summary of a FEN, used in prompts and the UI. */
export { materialOf } from "@/lib/chess";
