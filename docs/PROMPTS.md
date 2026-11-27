# The prompt, explained

`src/lib/llm/prompt.ts` is where the "chess skill" of a general-purpose model
comes from. It is deliberately split in two parts.

## 1. The system prompt — how to think

A single completion must produce a move *and* a comment, so the prompt is built
around a contract and a protocol:

- **Output contract.** JSON only: `{"move": …, "comment": …}`. `move` is copied
  character for character from the legal list; `comment` is one or two sentences
  in the player's chosen language, at most 45 words, no markdown.
- **Decision protocol** (mandatory order): read the position → list the
  opponent's threats → generate 3–6 candidates with forcing moves first →
  calculate the reply and the reply to the reply → blunder-check every enemy
  check, capture and threat on the resulting position → commit.
- **Tactical checklist.** Loose pieces, overloaded defenders, pins, skewers,
  forks, discovered attacks, removal of the defender, deflection, decoy,
  zwischenzug, back-rank and smothered mates, Greek gift, promotion tactics.
- **Evaluation heuristics.** Material, king safety, pawn structure, piece
  activity, space, initiative.
- **Opening / middlegame / endgame principles**, kept short enough to be read on
  every move (the model has no memory of previous turns beyond the game log).
- **Practical rules**: play the strongest move found, never a deliberate
  blunder, maximise practical chances when lost, verify the SAN before replying.

Why this shape? Models are good at *knowing* chess and bad at *deciding*. The
protocol forces a decision procedure; the checklist gives it something concrete
to check against; the contract makes the answer machine-parseable.

## 2. The user message — the state of the world

Per turn, the server sends a compact dossier:

```
## POSITION
FEN, colour to move, move number, check flag, game phase, material balance

## LEGAL MOVES (choose exactly one string)
e4, d4, Nf3, …

## GAME SO FAR
1. e4 c5 2. Nf3 d6

## RECENT COMMENTARY
what the models said in the last few moves

## OPERATOR NOTE (optional)
a nudge typed in the commentary panel
```

The legal-move list is the single most important line: it turns an open-ended
generation problem into a classification problem.

## 3. Structured output

When the endpoint supports it, the final answer is constrained by a JSON schema
whose `move` property is an `enum` of the legal SAN strings. The model literally
cannot emit anything else.

Tool use and `response_format` conflict on many gateways (strict JSON mode
suppresses tool calls), so the agent works in two phases:

1. **Explore** (attempt 0): tools available, no schema. The model may look up
   theory or the opening book, then answer.
2. **Commit** (attempt 1+): no tools, schema enforced. The answer is guaranteed
   to be a legal move.

If both fail, the move is parsed leniently (tolerating a wrong `+`/`#`),
corrected with an explicit retry, and only then replaced by a deterministic
heuristic move — the game never stalls.

## Tuning ideas

- **Weaker play on purpose**: lower `temperature`, remove the tactical checklist,
  or drop the evaluation section. (Adaptive strength is a future feature.)
- **Stronger play**: raise *thinking* effort, allow two theory lookups, and give
  the model the full PGN rather than the SAN log.
- **Different personality**: edit the "comment" paragraph in `buildSystemPrompt`.
  The referee contract must stay intact.
