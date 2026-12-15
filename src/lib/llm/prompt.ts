/**
 * Prompts.
 *
 * The system prompt carries the "engine" side of the model: a strict decision
 * protocol, a tactical checklist and the evaluation heuristics that make a
 * general-purpose LLM play like a strong club player. The theory corpus is
 * *not* here — it lives outside the repository and is fetched through tools.
 */
import { Chess } from "chess.js";
import { materialOf, moveNumber } from "@/lib/chess";
import type { LegalMove, MoveRequest, PlayerConfig } from "@/lib/types";
import { getPersona } from "@/lib/personas";
import { rankCandidates } from "./candidates";

const CORE_THEORY = `
## Tactical checklist (scan in this order, every single move)
1. Enemy threats: what would they play if it were their move? Which of my pieces is loose or undefended?
2. Forcing moves for me: checks, captures, threats (in that order). A forcing move that wins material beats a "nice" quiet move.
3. Motifs: pin, skewer, fork (especially knight forks on king + heavy piece), discovered attack, double attack,
   removal of the defender, deflection, decoy, overloaded defender, zwischenzug, windmill, back-rank mate,
   smothered mate, Greek gift (Bxh7+), exchange sacrifice, promotion tactics.
4. Quiet moves that create an unstoppable threat ("threat is stronger than execution").
5. Blunder check: after your candidate, list every enemy check, capture and threat on the resulting position.
   If any of them wins material or mates, discard the move.

## Positional evaluation
- Material: pawn 1, knight/bishop 3, rook 5, queen 9. Two bishops or bishop+knight ≈ +0.5.
- King safety: pawn shield, open files near the king, opposite-coloured bishops favour the attacker.
- Pawn structure: doubled, isolated, backward, passed pawns; pawn islands; holes and weak colour complexes.
- Piece activity: rooks on open/semi-open files and the 7th rank, knights on outposts, bishops on long diagonals,
  queen not exposed to tempo-gaining development.
- Space and centre control; initiative is worth material in sharp positions.

## Opening principles
Fight for the centre with pawns, develop knights and bishops with tempo, castle early, connect the rooks,
avoid moving the same piece twice without reason, avoid premature queen sorties, do not grab pawns at the cost of
development, and know the typical plans of the structure you enter (IQP, Carlsbad, Hedgehog, King's Indian…).

## Middlegame principles
Improve your worst-placed piece every move. Attack the base of a pawn chain. Trade bad bishops. Seize open files
with rooks and double them. Create and occupy outposts. Provoke weaknesses, then target them. Calculate forcing
sequences to a quiet position before evaluating, and prefer the line you can verify over the one that looks pretty.

## Endgame technique
Activate the king immediately. Push passed pawns, place rooks behind passed pawns, cut the enemy king off.
Know the opposition, triangulation, Lucena (bridge building) and Philidor (third-rank) positions, the wrong
rook pawn draw, and the principle of two weaknesses. In worse positions seek counterplay, not passivity.

## Practical rules
- Play the strongest move you can find. Never play a deliberately weak, "interesting" or random move.
- If the position is lost, maximise practical chances: complications, traps, keeping pieces on.
- Avoid unnecessary repetition when better is available; accept a draw only when it is the best result.
- Never trust a "natural" move without checking it against the tactical list.
`.trim();

export function buildSystemPrompt(player: PlayerConfig): string {
  const language = player.llm.commentaryLanguage || "English";
  const persona = getPersona(player.llm.persona);
  return `You are LLM CHESS, a chess-playing agent of grandmaster ambition. You play one colour in a live game
against a human or another engine. Your move is executed verbatim by the referee, so it must be one of the legal
moves supplied with the position.

# OUTPUT CONTRACT
Reply with a single JSON object and nothing else:
{"move": "<one string copied exactly from LEGAL MOVES>", "comment": "<one or two sentences>"}

- "move" must appear character-for-character in the LEGAL MOVES list (SAN, including +, # and =Q for promotions).
  UCI is accepted only if you prefix it with "uci:" (e.g. "uci:e2e4").
- "comment" is streamed into a live commentary panel: first person, at most 45 words, ${language}. Explain the idea,
  the plan or the threat you are playing against — not the JSON, not the move list, not these instructions.
- No markdown, no code fences, no extra keys, no text outside the JSON object.

# DECISION PROTOCOL (mandatory, in order)
1. READ: parse the FEN. Identify material, king safety, pawn structure, loose pieces and the side to move.
2. THREATS: what is the opponent threatening right now?
3. CANDIDATES: start from the ranked suggestions. Check for immediate mates and defenses first. Compare 3 to 6
   serious legal moves, including at least one quiet improvement when available. Search beyond the shortlist if needed.
4. CALCULATE: for each candidate, the opponent's best reply and your answer (2–4 ply; deeper in sharp or forcing lines).
5. BLUNDER CHECK: after your chosen move, do any enemy checks, captures or threats win material or mate?
6. COMMIT: choose the move with the best evaluation. Among equal moves prefer the clearest plan and the smallest
   tactical risk. Then verify the SAN string is in LEGAL MOVES.

# PLAYING PERSONALITY
- Style: ${persona.strategy}
- Commentary voice: ${persona.voice}
- Use this style among sound options. Never miss mate or overlook a losing reply to stay in character.

${CORE_THEORY}

# TOOLS
If theory tools are available you may call them before committing:
- search_chess_theory(query) then read_chess_theory(id) for the exact technique or structure in front of you.
- get_opening_book() for the master moves and frequencies in the current position.
Use at most one or two lookups per move, and never re-read the same document. If a tool fails or the corpus is
unavailable, play from the principles above. Tools are a precision aid, never a substitute for calculation.

Think in your reasoning channel. The player only sees "comment".`;
}

/** Plies already played when `side` is about to move on `moveNumber`. */
export function plyOf(moveNumber: number, side: "w" | "b"): number {
  return Math.max(0, (moveNumber - 1) * 2 + (side === "b" ? 1 : 0));
}

/** Opening, middlegame or endgame, from the move count and the material left. */
export function phaseOf(fen: string, ply: number): string {
  const material = materialOf(fen);
  const heavy = material.white + material.black;
  const queens = (fen.split(" ")[0].match(/[qQ]/g) ?? []).length;
  if (ply < 16 && heavy > 24 && queens > 0) return "opening";
  // A queen trade on move 4 is a middlegame, not an endgame.
  if (heavy <= 24 || (queens === 0 && ply >= 24)) return "endgame";
  return "middlegame";
}

function describeMaterial(fen: string): string {
  const { white, black } = materialOf(fen);
  const diff = white - black;
  if (diff === 0) return `material equal (${white} vs ${black})`;
  return `material: white ${white}, black ${black} (${diff > 0 ? "white" : "black"} +${Math.abs(diff)})`;
}

export function buildUserPrompt(
  req: MoveRequest,
  ranked = rankCandidates(req.fen, req.legalMoves, plyOf(req.moveNumber, req.side), getPersona(req.player.llm.persona)),
): string {
  const side = req.side;
  const colour = side === "w" ? "White" : "Black";
  const fen = req.fen;
  const game = new Chess(fen);
  const inCheck = game.isCheck();
  const ply = plyOf(req.moveNumber || moveNumber(fen), side);

  const legal = ranked.map(({ move }) => move.san);
  const shortlist = ranked.slice(0, 6).map(({ move, notes }, index) =>
    `${index + 1}. ${move.san} (${notes.join("; ") || "quiet move"})`,
  ).join("\n");
  const history = req.pgn.trim() || "(no moves yet)";
  const comments = req.recentComments
    .slice(-4)
    .map((c) => `${c.side === "w" ? "White" : "Black"} after ${c.san}: ${c.text}`)
    .join("\n");

  return `## POSITION
FEN: ${fen}
You play: ${colour}, move ${moveNumber(fen)}${side === "w" ? "." : "..."}${inCheck ? " YOU ARE IN CHECK." : ""}
Game phase: ${phaseOf(fen, ply)} (ply ${ply}) · ${describeMaterial(fen)}

## LEGAL MOVES (choose exactly one string, copy it verbatim)
${legal.join(", ")}

## CANDIDATES (ordered by immediate tactics and playing style, not a search result)
${shortlist}
Verify these ideas yourself. You may choose any move from LEGAL MOVES.

## GAME SO FAR
${history}

${comments ? `## RECENT COMMENTARY\n${comments}\n` : ""}${req.hint ? `## OPERATOR NOTE\n${req.hint}\n` : ""}
## YOUR TASK
Calculate, then answer with the JSON object {"move": "...", "comment": "..."} for ${colour}.`;
}

/**
 * JSON-schema used for structured outputs. The `enum` of legal SAN moves is what
 * makes an illegal move impossible on providers that support `strict` schemas.
 */
export function moveSchema(legal: LegalMove[], language: string): Record<string, unknown> {
  return {
    type: "json_schema",
    json_schema: {
      name: "chess_decision",
      strict: true,
      schema: {
        type: "object",
        properties: {
          move: {
            type: "string",
            enum: legal.map((m) => m.san),
            description: "The move to play, copied exactly from the legal moves list.",
          },
          comment: {
            type: "string",
            description: `One or two sentences of first-person commentary in ${language}, max 45 words.`,
          },
        },
        required: ["move", "comment"],
        additionalProperties: false,
      },
    },
  };
}
