# Architecture

```
┌──────────────────────────── browser ────────────────────────────┐
│  page.tsx                                                       │
│   ├─ useGame()  ── state machine: fen, moves, status, chat      │
│   ├─ Board      ── renders FEN, emits {from,to,promotion}       │
│   ├─ Commentary ── renders ChatEntry[]                          │
│   └─ Sidebar    ── Settings (localStorage), models, engines     │
└───────────────┬──────────────────────────────┬──────────────────┘
                │ POST /api/play               │ POST /api/engine/move
                │   (MoveRequest) → SSE        │   (EngineMoveRequest) → JSON
┌───────────────▼─────────────────┐  ┌─────────▼───────────────────────────┐
│  app/api/play/route.ts          │  │  app/api/engine/move/route.ts       │
│   ├─ validate request           │  │   ├─ engine/store.ts  resolve binary│
│   ├─ resolve credentials        │  │   └─ engine/uci.ts    probe + search │
│   └─ runMoveAgent(req, emit)    │  │        spawn → go movetime → bestmove│
│        ├─ prompt.ts             │  └─────────────────────────────────────┘
│        ├─ openai.ts             │  ┌─────────────────────────────────────┐
│        ├─ tools.ts              │  │  app/api/engine/route.ts            │
│        └─ agent.ts              │  │  app/api/engine/install/route.ts    │
└─────────────────────────────────┘  │   catalog · download · unpack · probe│
                                     └─────────────────────────────────────┘
```

## Design decisions

**The server is stateless.** `POST /api/play` receives everything it needs — FEN,
PGN, legal moves, player configuration, recent comments — and answers with a
single move. No session store, no database, no migration. That makes the app
trivial to deploy, easy to test with `curl`, and impossible to desync from the
board: the client is the only owner of the position.

**Legality is enforced twice.** The prompt asks for a SAN from the legal list;
the JSON schema constrains the answer with an `enum` of exactly those strings;
and the client re-validates with chess.js before applying. A model would have to
break three layers to play an illegal move — and even then the client refuses.

**Graceful degradation is a feature, not a fallback path.** OpenAI-compatible
servers differ wildly: some reject `response_format`, some reject
`reasoning_effort`, some ignore `tools`. `streamCompletion` tries the richest
payload first and walks down a ladder of variants on 400/422. The UI never
breaks because a gateway is partial; the move is still validated.

**The commentary is a side channel.** The model writes JSON for the referee and
one or two sentences for the human. Both live in the same object so a single
completion can both decide and narrate, which keeps latency and cost low.

**Theory is a tool, not a prompt dump.** A 50-document corpus in the system
prompt would blow the context and dilute the instructions. Instead the model
gets a compact protocol and three bounded tools; it decides when to look
something up, which mirrors how a strong player consults an opening book.

**Engines are downloaded, never vendored.** A UCI binary is 2–100 MB, built per
CPU and OS, and licensed on its own. The repository therefore carries a catalog
of pinned release URLs (`lib/engine/manifest.ts`); the server downloads the
right asset into a user data directory, unpacks it with a dependency-free
tar/zip reader, then proves it works by talking UCI to it (`uci` → `uciok`)
before declaring it installed. The browser never supplies a URL, so the panel
cannot be turned into an arbitrary-binary fetch.

**The engine turn is stateless, like the model turn.** No engine is kept alive
between moves: `POST /api/engine/move` spawns the binary, sets the options,
searches for `movetime` milliseconds and kills it. That costs ~1 s of process
start and NNUE load per move, and buys a guarantee no long-lived UCI session can
give — a crash, a hang or a memory blow-up is contained to one turn.

**The picker is a dropdown with typing, not a search page.** Opening a combobox
focuses its filter field immediately, so "click then type" is the whole
interaction; the panel is portalled and repositioned so it never gets clipped by
the scrolling sidebar.

## Extension points

| Goal                              | Where                                                       |
| --------------------------------- | ----------------------------------------------------------- |
| Add a tool                        | `lib/llm/tools.ts` (`ToolDefinition` + `executeTool` case)   |
| Change the system prompt          | `lib/llm/prompt.ts` (`CORE_THEORY`, `buildSystemPrompt`)     |
| Support another output format     | `lib/llm/agent.ts` (`parseDecision`, `matchMove`)            |
| Add an engine to the catalog      | `lib/engine/manifest.ts` (id, assets per platform, options)  |
| Support another archive format    | `lib/engine/archive.ts` (`extractArchive`)                   |
| Add a UCI option (skill, threads) | `lib/engine/uci.ts` (`searchBestMove`) + `EngineConfig`      |
| Add a UI panel                    | `components/`, then place it in `app/page.tsx`               |
| Change the design tokens          | `app/globals.css` (`:root` / `.dark`)                        |
| Add a language                    | `lib/i18n.ts` (clone `en`, add to `DICTIONARIES`)            |
| Persist games                     | `hooks/use-game.ts` — replace `initialState` hydration       |
| Rate-limit or authenticate        | `app/api/*/route.ts` before the handler runs the work        |

## Failure handling

| Failure                            | Behaviour                                              |
| ---------------------------------- | ------------------------------------------------------ |
| No API key / wrong key (401)       | Error bubble in the commentary + retry button          |
| Unknown model or endpoint (404)    | Server message shown verbatim                          |
| Rate limit (429)                   | Provider message shown; the board stays untouched      |
| Model returns prose or bad JSON    | Two correction retries, then a heuristic legal move    |
| Endpoint ignores `stream: true`    | Whole-body JSON is parsed instead of SSE               |
| Client closes the tab mid-turn     | `request.signal` aborts the upstream call              |
| Knowledge base missing             | Tools answer "corpus not installed"; the game goes on  |
| Lichess explorer unreachable       | The tool returns a readable error; the model plays on  |
| Engine not installed               | The move route answers 409; the card offers the download |
| Engine download interrupted        | Partial install is deleted; nothing looks installed    |
| Engine binary crashes or hangs     | One turn fails with its stderr; the board is untouched |
| Engine ignores an option           | UCI silently drops it; the move is still valid         |

## Testing

The agent can be exercised without the UI:

```bash
curl -N -X POST http://localhost:3000/api/play \
  -H 'content-type: application/json' \
  -d '{"fen":"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
       "pgn":"","side":"w","moveNumber":1,
       "legalMoves":[{"san":"e4","uci":"e2e4","from":"e2","to":"e4","piece":"p"}],
       "player":{"kind":"llm","label":"Test","llm":{"model":"your-model","temperature":0.2,
         "maxTokens":800,"reasoning":"off","docsAccess":false,"openingBook":false,
         "structuredOutput":"auto","commentaryLanguage":"English"}},
       "connection":{"baseUrl":"","apiKey":""},"recentComments":[]}'
```

Those legal moves are incomplete on purpose: run it twice, once with the real
list and once with a single move, to see both the structured-output path and the
fallback path.
