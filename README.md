# LLM CHESS

**Two models. One board.** An open-source chess app where any OpenAI-compatible
LLM sits down and plays — against another model, against Stockfish, or against
you — and explains every move in a live commentary panel.

> GPL-3.0 · Next.js 16 · TypeScript · Tailwind CSS 4 · chess.js

![Stockfish review of a missed mate threat](docs/screenshots/review.png)

## Why this exists

Most "LLM plays chess" demos let the model write free-form text and hope it is a
legal move. LLM CHESS does the opposite:

- **The referee owns legality.** Every turn, the server enumerates the legal
  moves and sends them to the model. With structured outputs the answer is
  constrained to that list by a JSON-schema `enum`, so an illegal move is
  structurally impossible. Without structured outputs the answer is parsed,
  validated, retried, and only then replaced by a deterministic safety move.
- **Theory lives outside the repository.** The model gets a compact system
  prompt (decision protocol, tactics checklist, evaluation heuristics) and can
  *fetch* the deeper theory it needs through tools, from a corpus that is not
  part of this repo.
- **Everything is visible.** Reasoning trace, tool lookups, token usage and
  latency are shown per move, next to the board.

## Features

- ♟ **Model vs model**, **human vs model**, **human vs engine**, or two humans on
  one screen.
- 🔌 **Any OpenAI-compatible endpoint**: OpenAI, OpenRouter, Groq, Together,
  Fireworks, vLLM, Ollama, LM Studio, a company gateway…
- 🔎 **Searchable model picker**: the dropdown lists what your endpoint exposes
  and filters as you type — click, type three letters, Enter.
- 🧠 **Classic engines side by side with the models**: Stockfish, Viridithas,
  ShashChess, Fairy-Stockfish — downloaded on demand (never vendored), with
  time control, Elo limiting, threads and hash.
- 🎛 **Per-player configuration**: model, thinking effort, temperature, max
  tokens, commentary language, theory access, opening-book access.
- 📚 **On-demand chess theory**: full-text search + read over an external
  markdown corpus, plus the Lichess masters opening database.
- 💬 **Live commentary**: one bubble per move with the idea behind it, the
  reasoning channel (collapsible), the lookups that were made — or, for an
  engine, its depth, evaluation and principal variation.
- 🎨 **Modern, quiet UI**: rounded surfaces, light and dark theme, French and
  English interface, fully responsive.
- 🧾 **Clean code**: typed end to end, documented modules, no UI framework
  beyond React and Tailwind.

## Quick start

```bash
git clone https://github.com/swanlepeltier/llm-chess.git
cd llm-chess
npm install

# optional: download the chess-theory corpus (kept outside the repo)
npm run kb:build

npm run dev
```

Open <http://localhost:3000>. Use **Settings** for your connection and **Players & bots** to choose a model:

| Field    | Example                               |
| -------- | ------------------------------------- |
| Base URL | `https://openrouter.ai/api/v1`        |
| API key  | `sk-or-…`                             |
| Model    | `anthropic/claude-sonnet-5` (any id your endpoint exposes) |

The key is stored in your browser's `localStorage` and forwarded by the local
proxy — it never touches a third-party server other than the endpoint you chose.
For a server-side key, see **Configuration** below.

Pick a preset (**You vs model**, **Model vs model**, **You vs engine**, **Two
players**) and play. Use **Take back** to undo a move, **Flip** to change the
view, **Copy PGN** to export the game.

To play a classic engine, open **Engines** in the sidebar,
download one, then pick it in a player card. See
[Chess engines](#chess-engines).

### Learn and review

Install Stockfish in **Engines**. In **Learn**, start a guided game, paste a single PGN, or open a game from **History**. The last 100 locally played games are kept in this browser, not synced. Download a PGN before clearing browser data.

- **Analyze game** evaluates positions sequentially. Select a move to return to the position before it. Click a line to step through it, or try your own move without changing the score sheet. Scores are from White's perspective. Grades estimate changes in evaluation, not an official accuracy metric.
- **Go deeper** increases the search budget. Review uses 350 ms per position; deeper searches, guided replies and coach requests use 1.8 s. Stockfish has no Elo handicap. The search is time-limited and its assessment can change.
- **Coach** needs an OpenAI-compatible model. Only Stockfish supplies playable lines. The coach receives the position, recent moves, engine lines and chat context to explain them. Its prose can still be wrong. Review and guided play work without an LLM.

### Playing styles and draws

Choose Compass, Spark or Mason independently for each model. Each profile changes move ranking and commentary instructions. Invalid answers get up to two correction attempts before a marked fallback.

Threefold repetition and 50 moves without a capture or pawn move allow a claim, including by declaring an intended move. Human auto-claim is optional. Bots claim automatically. Fivefold repetition and 75 moves end the game automatically, with checkmate taking priority.

## How a move is decided

```
browser ──POST /api/play──▶ server
                              │ 1. build system prompt + position + legal moves
                              │ 2. stream completion (reasoning, tool calls)
                              │ 3. run tools (theory search/read, opening book)
                              │ 4. parse {move, comment} ──▶ validate against legal moves
                              │ 5. retry with feedback, then deterministic fallback
                              ◀── SSE: reasoning · tool · decision · usage
browser applies the move with chess.js, then asks for the next one
```

Details:

1. **Legal move list** — `chess.js` enumerates SAN + UCI for the position.
2. **Prompt** — `src/lib/llm/prompt.ts`: output contract, mandatory decision
   protocol, tactical checklist, positional/opening/endgame principles, tool
   instructions. The model must verify its SAN against the list before replying.
3. **Transport** — `src/lib/llm/openai.ts`: dependency-free streaming client.
   It understands `reasoning`/`reasoning_content` deltas, accumulates streamed
   tool calls, and **degrades gracefully**: if the endpoint rejects
   `response_format`, tools or `reasoning_effort`, it retries without them
   instead of failing.
4. **Structured output** — the JSON schema's `move` property is an `enum` of the
   legal SAN moves. That is the core trick: the model cannot emit an illegal move.
5. **Validation & fallback** — `src/lib/llm/agent.ts` parses the answer, tolerates
   a wrong `+`/`#` marker, retries twice with an explicit correction, and only
   then plays a deterministic heuristic move (best capture → promotion → check →
   development) so a broken model never stalls the game.
6. **Game loop** — `src/hooks/use-game.ts`: a single effect advances the game
   whenever an LLM is to move, guarded against double runs and stale answers.

## Knowledge base (why it is not in this repo)

The chess corpus is downloaded into `$LLM_CHESS_KB_DIR` (default
`../llm-chess-docs`, i.e. **outside** the repository):

```bash
npm run kb:build          # 50 topics from English Wikipedia (CC BY-SA 4.0)
npm run kb:build -- --force
npm run kb:build -- --list
```

The app only indexes it (`src/lib/knowledge.ts`): manifest, keyword search with
light TF scoring, and a reader that refuses ids escaping the corpus directory.
Models see two tools when **Theory library** is enabled:

- `search_chess_theory(query)` → matching topics and snippets
- `read_chess_theory(id)` → the full document (capped)
- `get_opening_book()` → Lichess masters database for the current position

To use your own notes, point `LLM_CHESS_KB_DIR` at any directory of `.md` files
(an optional `manifest.json` adds titles, tags and sources). Nothing else to do:
no rebuild, no re-index command.

## Chess engines

Models are not the only opponents. **Stockfish** and friends can sit on either
side of the board, driven by the node server through the UCI protocol.

**No engine ships in this repository.** An engine binary is 2–100 MB, built per
CPU and per OS, and licensed separately from this app: vendoring one would make
the repo heavy and the licence story muddy. Instead the app carries a *catalog*
(`src/lib/engine/manifest.ts`) of pinned official releases and downloads the
right one for your machine when you ask for it:

```text
Engines panel (sidebar)
   ├─ GET  /api/engine          catalog + installed state + install dir
   ├─ POST /api/engine/install  download → unpack → probe (`uci` → `uciok`)
   └─ DELETE /api/engine?id=…   remove it from the disk
```

Binaries land in a per-user data directory, outside the code:

| OS      | Default engine directory                            |
| ------- | --------------------------------------------------- |
| Linux   | `~/.local/share/llm-chess/engines`                  |
| macOS   | `~/Library/Application Support/llm-chess/engines`    |
| Windows | `%LOCALAPPDATA%\llm-chess\engines`                  |

Override with `LLM_CHESS_ENGINES_DIR`. Each engine gets its own folder
(`<dir>/stockfish/engine` plus an `engine.json` with the version and source URL).

| Engine            | Version | Download | Platforms                   | Strength limiting |
| ----------------- | ------- | -------- | --------------------------- | ----------------- |
| Stockfish         | 19      | 81 MB    | Linux, macOS, Windows       | 1320–3190 Elo     |
| Viridithas        | 20.0.0  | 58 MB    | Linux x64, macOS ARM, Win   | —                 |
| ShashChess        | 42.3    | 14 MB    | Linux x64, Windows          | 1320–3190 Elo     |
| Fairy-Stockfish   | 14      | 2–3 MB   | Linux x64, Windows          | 500–2850 Elo      |

Use your own build instead: drop any executable at `<dir>/<id>/engine` (or
`engine.exe` on Windows) and refresh the panel — it is detected as installed,
even if it is not in the catalog.

**How a move is played.** `POST /api/engine/move` takes the FEN and the engine
settings, spawns the binary, sets `Threads` / `Hash` / `UCI_LimitStrength` /
`UCI_Elo`, sends `position fen …` and `go movetime N`, reads the last full-depth
`info` line and the `bestmove`, converts it to SAN with chess.js and returns the
move, the depth, the evaluation and the principal variation. The process exits
right after, like the rest of the app: nothing is kept alive between turns, so a
crashed engine can never poison a game.

**What you can tune** per colour: time per move, maximum depth (or `auto`),
threads, hash size, and a limited Elo when the engine supports
`UCI_LimitStrength`. The commentary bubble then shows the engine's own report
instead of prose.

**Security.** The download URL comes exclusively from the catalog — the browser
cannot make the server fetch an arbitrary binary — and archives are unpacked
with path-escape protection and a size cap. The engine runs as the same user as
the server, so: keep the engines directory writable only by that account, and do
not expose the app publicly without authentication.

## Configuration

Server-side environment variables (`.env.local` or the container):

| Variable                  | Default             | Purpose                                                     |
| ------------------------- | ------------------- | ----------------------------------------------------------- |
| `LLM_CHESS_BASE_URL`      | —                   | Endpoint used by the server; overrides the browser setting  |
| `LLM_CHESS_API_KEY`       | —                   | Server-side key; the browser never receives it              |
| `LLM_CHESS_MODEL`         | —                   | Default model id for new visitors                           |
| `LLM_CHESS_HEADERS`       | —                   | Extra headers as JSON (OpenRouter attribution, tenant id…)  |
| `LLM_CHESS_KB_DIR`        | `../llm-chess-docs` | Chess-theory corpus directory                               |
| `LLM_CHESS_ENGINES_DIR`   | per-user data dir   | Where classic engines are installed (never in the repo)     |
| `LLM_CHESS_MAX_TOOL_CALLS`| `8`                 | Tool calls allowed per move                                 |
| `LLM_CHESS_ALLOWED_HOSTS` | —                   | Comma-separated egress allow-list for the proxy (anti-SSRF) |
| `LLM_CHESS_ACCESS_TOKEN`  | —                   | Require a bearer token on every API route except `/api/config` |
| `LLM_CHESS_RATE_LIMIT`    | `0`                 | Requests per minute per IP (0 disables the in-memory limiter) |

`LLM_CHESS_API_KEY` is only sent to `LLM_CHESS_BASE_URL`. If the key is set
without a pinned base URL, the server refuses the request instead of forwarding
its key to a browser-chosen host. The same rule applies to `/api/models`.

When `LLM_CHESS_API_KEY` is set the connection dialog hides the key field, so a
self-hosted deployment can put the key in the container and hand the URL to
anyone.

## Tests and lint

```bash
npm test          # Vitest: chess rules, agent parsing, request validation, guard
npm run lint      # ESLint (Next.js config)
npm run typecheck
```

CI runs all four (lint, typecheck, tests, build) on every push and pull request.

## Deploy with Docker

```bash
docker build -t llm-chess .
docker run -p 3000:3000 \
  -e LLM_CHESS_BASE_URL=https://openrouter.ai/api/v1 \
  -e LLM_CHESS_API_KEY=sk-or-… \
  -e LLM_CHESS_MODEL=anthropic/claude-sonnet-5 \
  -v /srv/llm-chess-docs:/kb \
  -e LLM_CHESS_KB_DIR=/kb \
  -v /srv/llm-chess-engines:/engines \
  -e LLM_CHESS_ENGINES_DIR=/engines \
  llm-chess
```

Mount a volume for `LLM_CHESS_ENGINES_DIR` if you want the engines you download
from the UI to survive a container restart. The image is Debian-based (glibc):
official Stockfish, Viridithas and ShashChess builds are dynamically linked
against glibc and cannot run on Alpine/musl.

## Security notes

- The app is a **proxy**: `/api/play` forwards the prompt to the endpoint you
  configured. Anyone who can reach the app can spend your API credits. Set
  `LLM_CHESS_ACCESS_TOKEN` (the UI asks for it), or put the app behind a
  reverse-proxy password, before exposing it. `LLM_CHESS_RATE_LIMIT` adds a
  best-effort per-IP brake.
- Keys entered in the UI live in `localStorage`; a server-side key
  (`LLM_CHESS_API_KEY`) never leaves the server. The key is never logged.
- Set `LLM_CHESS_ALLOWED_HOSTS` to restrict which hosts the proxy may call; it
  is enforced on `/api/play` **and** `/api/models`.
- A server key is pinned to `LLM_CHESS_BASE_URL`; browser-chosen endpoints only
  ever receive the browser's own key.
- The theory reader only opens files inside the configured corpus directory.
- The engines panel downloads **only** the URLs pinned in
  `src/lib/engine/manifest.ts`, unpacks them with path-escape protection, and
  runs the binary as the server user — treat the engines directory like any
  other executable code path.

## Project layout

```
src/
  app/
    api/play/route.ts       SSE proxy: one model turn
    api/models/route.ts     model discovery for the UI
    api/engine/route.ts     engine catalog, installed state, removal
    api/engine/install/route.ts  download + unpack + probe (SSE progress)
    api/engine/move/route.ts     one UCI turn (spawn, go, bestmove)
    api/config/route.ts     server capabilities + knowledge-base status
    page.tsx                the app shell (three columns)
    globals.css             design tokens, light/dark themes
  components/
    board.tsx               self-contained board: clicks, drag, promotion
    commentary.tsx          live commentary timeline (models and engines)
    combobox.tsx            searchable dropdown (models, engines)
    engine-dialog.tsx       engines panel: download, remove, install dir
    game-panel.tsx          player bars, move list, controls
    player-panel.tsx        per-colour configuration, presets
    settings-dialog.tsx     endpoint, key, headers
    ui.tsx / icons.tsx      design-system primitives
  hooks/use-game.ts         game state + LLM and engine turn loops
  lib/
    chess.ts                chess.js helpers (legal moves, status, PGN)
    knowledge.ts            external corpus index + search
    engine/manifest.ts      pinned download catalog (no binary in the repo)
    engine/store.ts         engines directory, install, removal, detection
    engine/archive.ts       dependency-free tar.gz / zip reader
    engine/uci.ts           minimal UCI client (probe + one search)
    llm/openai.ts           streaming OpenAI-compatible client
    llm/prompt.ts           system prompt + JSON-schema move list
    llm/agent.ts            tool loop, validation, fallback
    llm/tools.ts            theory + opening-book tools
public/
  logo.svg / icon.svg       the mark: knight silhouette + generation spark
  favicon.ico               multi-size icon (16 → 256 px)
scripts/build-kb.mjs        downloads the external corpus
docs/ARCHITECTURE.md        design notes and extension points
docs/PROMPTS.md             the prompt, explained
```

## License

GPL-3.0-or-later — see [LICENSE](LICENSE).

Chess pieces: **cburnett** by Colin M. L. Burnett (GPL-2.0+), taken from the
Lichess repository. The optional theory corpus is English Wikipedia text
(CC BY-SA 4.0) and carries its own attribution per file.

The logo is part of this project (GPL-3.0): its knight was traced from the
FreeSerif chess glyph, then combined with a four-point "generation" spark.

The chess engines are **not** distributed here. Each one is downloaded from its
own upstream release and stays under its own licence (Stockfish, Viridithas,
ShashChess and Fairy-Stockfish are GPL-3.0); see the link in the engines panel.
