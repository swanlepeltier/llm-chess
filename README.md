# LLM CHESS

**Two models. One board.** An open-source chess app where any OpenAI-compatible
LLM sits down and plays — against another model, or against you — and explains
every move in a live commentary panel.

> GPL-3.0 · Next.js 16 · TypeScript · Tailwind CSS 4 · chess.js

![LLM CHESS — light theme](docs/screenshots/light.png)

<p align="center">
  <img src="docs/screenshots/dark.png" alt="LLM CHESS — dark theme" width="100%" />
</p>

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

- ♟ **Model vs model** or **human vs model** (or two humans on one screen).
- 🔌 **Any OpenAI-compatible endpoint**: OpenAI, OpenRouter, Groq, Together,
  Fireworks, vLLM, Ollama, LM Studio, a company gateway…
- 🎛 **Per-player configuration**: model, thinking effort, temperature, max
  tokens, commentary language, theory access, opening-book access.
- 📚 **On-demand chess theory**: full-text search + read over an external
  markdown corpus, plus the Lichess masters opening database.
- 💬 **Live commentary**: one bubble per move with the idea behind it, the
  reasoning channel (collapsible) and the lookups that were made.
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

Open <http://localhost:3000>, click **Connection** and fill in:

| Field    | Example                               |
| -------- | ------------------------------------- |
| Base URL | `https://openrouter.ai/api/v1`        |
| API key  | `sk-or-…`                             |
| Model    | `anthropic/claude-sonnet-5` (any id your endpoint exposes) |

The key is stored in your browser's `localStorage` and forwarded by the local
proxy — it never touches a third-party server other than the endpoint you chose.
For a server-side key, see **Configuration** below.

Pick a preset (**You vs model**, **Model vs model**, **Two players**) and play.
Use **Take back** to undo a move, **Flip** to change the view, **Copy PGN** to
export the game.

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

## Configuration

Server-side environment variables (`.env.local` or the container):

| Variable                  | Default             | Purpose                                                     |
| ------------------------- | ------------------- | ----------------------------------------------------------- |
| `LLM_CHESS_BASE_URL`      | —                   | Endpoint used by the server; overrides the browser setting  |
| `LLM_CHESS_API_KEY`       | —                   | Server-side key; the browser never receives it              |
| `LLM_CHESS_MODEL`         | —                   | Default model id for new visitors                           |
| `LLM_CHESS_HEADERS`       | —                   | Extra headers as JSON (OpenRouter attribution, tenant id…)  |
| `LLM_CHESS_KB_DIR`        | `../llm-chess-docs` | Chess-theory corpus directory                               |
| `LLM_CHESS_MAX_TOOL_CALLS`| `8`                 | Tool calls allowed per move                                 |
| `LLM_CHESS_ALLOWED_HOSTS` | —                   | Comma-separated egress allow-list for the proxy (anti-SSRF) |

When `LLM_CHESS_API_KEY` is set the connection dialog hides the key field, so a
self-hosted deployment can put the key in the container and hand the URL to
anyone.

## Deploy with Docker

```bash
docker build -t llm-chess .
docker run -p 3000:3000 \
  -e LLM_CHESS_BASE_URL=https://openrouter.ai/api/v1 \
  -e LLM_CHESS_API_KEY=sk-or-… \
  -e LLM_CHESS_MODEL=anthropic/claude-sonnet-5 \
  -v /srv/llm-chess-docs:/kb \
  -e LLM_CHESS_KB_DIR=/kb \
  llm-chess
```

## Security notes

- The app is a **proxy**: `/api/play` forwards the prompt to the endpoint you
  configured. Anyone who can reach the app can spend your API credits — put it
  behind authentication or an IP allow-list if you expose it.
- Keys entered in the UI live in `localStorage`; a server-side key
  (`LLM_CHESS_API_KEY`) never leaves the server. The key is never logged.
- Set `LLM_CHESS_ALLOWED_HOSTS` to restrict which hosts the proxy may call.
- The theory reader only opens files inside the configured corpus directory.

## Project layout

```
src/
  app/
    api/play/route.ts       SSE proxy: one model turn
    api/models/route.ts     model discovery for the UI
    api/config/route.ts     server capabilities + knowledge-base status
    page.tsx                the app shell (three columns)
    globals.css             design tokens, light/dark themes
  components/
    board.tsx               self-contained board: clicks, drag, promotion
    commentary.tsx          live commentary timeline
    game-panel.tsx          player bars, move list, controls
    player-panel.tsx        per-colour configuration, presets, KB status
    settings-dialog.tsx     endpoint, key, headers
    ui.tsx / icons.tsx      design-system primitives
  hooks/use-game.ts         game state + LLM turn loop
  lib/
    chess.ts                chess.js helpers (legal moves, status, PGN)
    knowledge.ts            external corpus index + search
    llm/openai.ts           streaming OpenAI-compatible client
    llm/prompt.ts           system prompt + JSON-schema move list
    llm/agent.ts            tool loop, validation, fallback
    llm/tools.ts            theory + opening-book tools
scripts/build-kb.mjs        downloads the external corpus
docs/ARCHITECTURE.md        design notes and extension points
docs/PROMPTS.md             the prompt, explained
```

## License

GPL-3.0-or-later — see [LICENSE](LICENSE).

Chess pieces: **cburnett** by Colin M. L. Burnett (GPL-2.0+), taken from the
Lichess repository. The optional theory corpus is English Wikipedia text
(CC BY-SA 4.0) and carries its own attribution per file.
