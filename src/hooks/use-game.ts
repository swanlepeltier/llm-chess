"use client";

/**
 * Game orchestration.
 *
 * Owns the position, the move list, the commentary timeline and the LLM turn
 * loop. One turn = one POST /api/play whose SSE events are folded into the
 * state. The loop is driven by an effect, so any source of moves (human click,
 * model answer, load) advances the game the same way.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  START_FEN,
  applyMove,
  kingSquare,
  legalMoves,
  moveNumber,
  sideToMove,
  statusOf,
  movesToSanLine,
  toPgn,
} from "@/lib/chess";
import type {
  AgentEvent,
  ChatEntry,
  ConnectionConfig,
  EngineCatalog,
  EngineConfig,
  EngineInstallEvent,
  EngineMoveRequest,
  EngineMoveResponse,
  GameStatus,
  LlmConfig,
  MoveRecord,
  MoveRequest,
  PlayerConfig,
  PlayerKind,
  Side,
  Usage,
} from "@/lib/types";
import { DEFAULT_ENGINE_ID } from "@/lib/engine/manifest";
import { rewindGame } from "@/lib/game-history";
import { uid } from "@/lib/utils";
import { commentaryLanguageFor, translate, type Locale } from "@/lib/i18n";
import type { BoardMove } from "@/components/board";

export interface ServerConfig {
  serverKeyConfigured: boolean;
  accessTokenRequired: boolean;
  rateLimitPerMinute: number;
  defaultBaseUrl: string;
  defaultModel: string;
  knowledge: { available: boolean; topics: number; titles: string[] };
}

export interface Settings {
  connection: ConnectionConfig;
  /** Optional token required by `LLM_CHESS_ACCESS_TOKEN` on self-hosted servers. */
  accessToken: string;
  players: Record<Side, PlayerConfig>;
}

/** Live state of one engine download, mirrored in the UI. */
export interface EngineProgress {
  phase: "download" | "extract" | "probe" | "done" | "error";
  received: number;
  total: number;
  message?: string;
}

const SETTINGS_KEY = "llmchess.settings.v4";

const baseLlm = (model: string, language: string): LlmConfig => ({
  model,
  temperature: 0.25,
  maxTokens: 3200,
  reasoning: "medium",
  docsAccess: true,
  openingBook: true,
  structuredOutput: "auto",
  commentaryLanguage: language,
});

const baseEngine = (): EngineConfig => ({
  id: DEFAULT_ENGINE_ID,
  movetime: 1200,
  depth: 0,
  elo: 0,
  threads: 1,
  hashMb: 64,
});

export function defaultSettings(locale: Locale, model = ""): Settings {
  const language = commentaryLanguageFor(locale);
  return {
    connection: { baseUrl: "https://openrouter.ai/api/v1", apiKey: "" },
    accessToken: "",
    players: {
      w: {
        kind: "human",
        label: translate(locale, "commentary.you"),
        llm: baseLlm(model, language),
        engine: baseEngine(),
      },
      b: {
        kind: "llm",
        label: translate(locale, "players.llm"),
        llm: baseLlm(model, language),
        engine: baseEngine(),
      },
    },
  };
}

/** Fill in the fields added since an older version was stored. */
function normalizeSettings(stored: Settings): Settings {
  const fallback = defaultSettings("en");
  const side = (value: Partial<PlayerConfig> | undefined, base: PlayerConfig): PlayerConfig => ({
    kind: value?.kind ?? base.kind,
    label: value?.label ?? base.label,
    llm: { ...base.llm, ...(value?.llm ?? {}) },
    engine: { ...base.engine, ...(value?.engine ?? {}) },
  });
  return {
    connection: { ...fallback.connection, ...(stored.connection ?? {}) },
    accessToken: stored.accessToken ?? "",
    players: {
      w: side(stored.players?.w, fallback.players.w),
      b: side(stored.players?.b, fallback.players.b),
    },
  };
}
interface GameState {
  fen: string;
  moves: MoveRecord[];
  status: GameStatus;
  activeSide: Side;
  entries: ChatEntry[];
  thinking: boolean;
  paused: boolean;
  flipped: boolean;
  error: string | null;
}

const initialState: GameState = {
  fen: START_FEN,
  moves: [],
  status: statusOf(START_FEN),
  activeSide: "w",
  entries: [],
  thinking: false,
  paused: false,
  flipped: false,
  error: null,
};

export type Preset =
  | "llmVsLlm"
  | "humanVsLlm"
  | "humanVsHuman"
  | "humanVsEngine"
  | "llmVsEngine"
  | "engineVsEngine";

export function useGame(locale: Locale) {
  const [settings, setSettings] = useState<Settings>(() => defaultSettings(locale));
  const [server, setServer] = useState<ServerConfig | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [engines, setEngines] = useState<EngineCatalog | null>(null);
  const [enginesError, setEnginesError] = useState<string | null>(null);
  const [engineProgress, setEngineProgress] = useState<Record<string, EngineProgress>>({});
  const [hydrated, setHydrated] = useState(false);
  const [state, setState] = useState<GameState>(initialState);

  const stateRef = useRef(state);
  stateRef.current = state;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const hintRef = useRef("");
  const inFlight = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const gameId = useRef(0);

  /** Extra header for servers protected by `LLM_CHESS_ACCESS_TOKEN`. */
  const authHeaders = useCallback((): Record<string, string> => {
    const token = settingsRef.current.accessToken?.trim();
    return token ? { "x-llm-chess-token": token } : {};
  }, []);

  /* ------------------------------------------------------------ bootstrap */

  useEffect(() => {
    let stored: Settings | null = null;
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) stored = normalizeSettings(JSON.parse(raw) as Settings);
    } catch {
      /* corrupt storage is not fatal */
    }

    fetch("/api/config")
      .then((res) => res.json() as Promise<ServerConfig>)
      .then((config) => {
        setServer(config);
        const next = stored ?? defaultSettings(localeRef.current, config.defaultModel);
        if (!stored && config.defaultBaseUrl) next.connection.baseUrl = config.defaultBaseUrl;
        setSettings(next);
        setHydrated(true);
      })
      .catch(() => {
        setSettings(stored ?? defaultSettings(localeRef.current));
        setHydrated(true);
      });
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* private mode */
    }
  }, [settings, hydrated]);

  // Warm the model list once the connection is known (ignored when unreachable).
  useEffect(() => {
    if (!hydrated || !server) return;
    if (!server.serverKeyConfigured && !settings.connection.apiKey) return;
    void refreshModels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, server?.serverKeyConfigured, settings.accessToken]);

  /* ------------------------------------------------------------- settings */

  const updatePlayer = useCallback((side: Side, patch: Partial<PlayerConfig>) => {
    setSettings((prev) => ({
      ...prev,
      players: { ...prev.players, [side]: { ...prev.players[side], ...patch } },
    }));
  }, []);

  const updateLlm = useCallback((side: Side, patch: Partial<LlmConfig>) => {
    setSettings((prev) => ({
      ...prev,
      players: {
        ...prev.players,
        [side]: { ...prev.players[side], llm: { ...prev.players[side].llm, ...patch } },
      },
    }));
  }, []);

  const updateConnection = useCallback((patch: Partial<ConnectionConfig>) => {
    setSettings((prev) => ({ ...prev, connection: { ...prev.connection, ...patch } }));
  }, []);

  const updateAccessToken = useCallback((accessToken: string) => {
    setSettings((prev) => ({ ...prev, accessToken }));
  }, []);

  const updateEngine = useCallback((side: Side, patch: Partial<EngineConfig>) => {
    setSettings((prev) => ({
      ...prev,
      players: {
        ...prev.players,
        [side]: { ...prev.players[side], engine: { ...prev.players[side].engine, ...patch } },
      },
    }));
  }, []);

  /** Ask the endpoint which models it exposes. Best-effort: failures are silent in the sidebar. */
  const refreshModels = useCallback(async () => {
    setModelsError(null);
    try {
      const response = await fetch("/api/models", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(settingsRef.current.connection),
      });
      const json = (await response.json()) as { models?: string[]; error?: string };
      if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`);
      setModels(json.models ?? []);
    } catch (error) {
      setModelsError(error instanceof Error ? error.message : String(error));
    }
  }, [authHeaders]);

  /* --------------------------------------------------------------- engines */

  /** Refresh the engine catalog (download state included). */
  const refreshEngines = useCallback(async () => {
    setEnginesError(null);
    try {
      const response = await fetch("/api/engine", { cache: "no-store", headers: authHeaders() });
      const json = (await response.json()) as EngineCatalog & { error?: string };
      if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`);
      setEngines(json);
      return json;
    } catch (error) {
      setEnginesError(error instanceof Error ? error.message : String(error));
      return null;
    }
  }, [authHeaders]);

  useEffect(() => {
    if (hydrated) void refreshEngines();
  }, [hydrated, settings.accessToken, refreshEngines]);

  /** Download + install one engine, following the server's SSE progress. */
  const downloadEngine = useCallback(
    async (id: string) => {
      setEngineProgress((previous) => ({ ...previous, [id]: { phase: "download", received: 0, total: 0 } }));
      const patch = (value: Partial<EngineProgress>) =>
        setEngineProgress((previous) => ({
          ...previous,
          [id]: { ...(previous[id] ?? { phase: "download", received: 0, total: 0 }), ...value },
        }));

      try {
        const response = await fetch("/api/engine/install", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ id }),
        });
        if (!response.ok || !response.body) {
          const detail = (await response.json().catch(() => ({ error: response.statusText }))) as {
            error?: string;
          };
          throw new Error(detail.error ?? `HTTP ${response.status}`);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let failure: string | null = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary = buffer.indexOf("\n\n");
          while (boundary !== -1) {
            const frame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            boundary = buffer.indexOf("\n\n");
            for (const line of frame.split("\n")) {
              if (!line.startsWith("data:")) continue;
              let event: EngineInstallEvent;
              try {
                event = JSON.parse(line.slice(5).trim()) as EngineInstallEvent;
              } catch {
                continue;
              }
              if (event.type === "progress") patch({ received: event.received, total: event.total });
              else if (event.type === "phase")
                patch({ phase: event.phase, message: event.message });
              else if (event.type === "error") failure = event.message;
            }
          }
        }

        if (failure) throw new Error(failure);
        patch({ phase: "done" });
        await refreshEngines();
      } catch (error) {
        patch({ phase: "error", message: error instanceof Error ? error.message : String(error) });
      }
    },
    [authHeaders, refreshEngines],
  );

  const deleteEngine = useCallback(
    async (id: string) => {
      try {
        await fetch(`/api/engine?id=${encodeURIComponent(id)}`, { method: "DELETE", headers: authHeaders() });
      } finally {
        setEngineProgress((previous) => {
          const next = { ...previous };
          delete next[id];
          return next;
        });
        await refreshEngines();
      }
    },
    [authHeaders, refreshEngines],
  );

  const applyPreset = useCallback((preset: Preset) => {
    const locale = localeRef.current;
    const relabel = (player: PlayerConfig, kind: PlayerKind, side: Side): PlayerConfig => {
      const defaults = new Set([
        "",
        translate(locale, "commentary.you"),
        translate(locale, "players.human"),
        translate(locale, "players.llm"),
        translate(locale, "players.engine"),
      ]);
      if (!defaults.has(player.label)) return { ...player, kind };
      const label =
        kind === "human"
          ? side === "w"
            ? translate(locale, "commentary.you")
            : translate(locale, "players.human")
          : kind === "llm"
            ? translate(locale, "players.llm")
            : translate(locale, "players.engine");
      return { ...player, kind, label };
    };

    const kinds: Record<Preset, [PlayerKind, PlayerKind]> = {
      llmVsLlm: ["llm", "llm"],
      humanVsLlm: ["human", "llm"],
      humanVsHuman: ["human", "human"],
      humanVsEngine: ["human", "engine"],
      llmVsEngine: ["llm", "engine"],
      engineVsEngine: ["engine", "engine"],
    };
    const [whiteKind, blackKind] = kinds[preset];
    setSettings((prev) => ({
      ...prev,
      players: {
        w: relabel(prev.players.w, whiteKind, "w"),
        b: relabel(prev.players.b, blackKind, "b"),
      },
    }));
  }, []);

  /* ------------------------------------------------------------ LLM turns */

  const patchEntry = useCallback((id: string, patch: Partial<ChatEntry>) => {
    setState((prev) => ({
      ...prev,
      entries: prev.entries.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
    }));
  }, []);

  const playTurn = useCallback(
    async (fen: string, side: Side) => {
      if (inFlight.current) return;
      const turnId = gameId.current;
      inFlight.current = fen;

      const player = settingsRef.current.players[side];
      const entryId = uid("entry");
      const startedAt = performance.now();

      const entry: ChatEntry = {
        id: entryId,
        side,
        ply: stateRef.current.moves.length + 1,
        san: "",
        text: "",
        reasoning: "",
        tools: [],
        state: "streaming",
      };
      setState((prev) => ({ ...prev, thinking: true, error: null, entries: [...prev.entries, entry] }));

      const controller = new AbortController();
      abortRef.current = controller;

      const recentComments = stateRef.current.entries
        .filter((e) => e.state === "done" && e.text)
        .slice(-4)
        .map((e) => ({ side: e.side, san: e.san, text: e.text }));

      const request: MoveRequest = {
        fen,
        pgn: movesToSanLine(stateRef.current.moves),
        side,
        moveNumber: moveNumber(fen),
        legalMoves: legalMoves(fen),
        player,
        connection: settingsRef.current.connection,
        recentComments,
        hint: hintRef.current || undefined,
      };
      hintRef.current = "";

      try {
        const response = await fetch("/api/play", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify(request),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          const detail = (await response.json().catch(() => ({ error: response.statusText }))) as {
            error?: string;
          };
          throw new Error(detail.error ?? `HTTP ${response.status}`);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        // Filled from the SSE frames; kept in one object so the loop below is
        // immune to TypeScript's closure-based narrowing.
        const collected: {
          decision?: Extract<AgentEvent, { type: "decision" }>;
          usage?: Usage;
          error?: string;
        } = {};

        const handle = (event: AgentEvent) => {
          switch (event.type) {
            case "reasoning":
              setState((prev) => ({
                ...prev,
                entries: prev.entries.map((e) =>
                  e.id === entryId ? { ...e, reasoning: e.reasoning + event.delta } : e,
                ),
              }));
              break;
            case "tool":
              setState((prev) => ({
                ...prev,
                entries: prev.entries.map((e) =>
                  e.id === entryId ? { ...e, tools: [...e.tools, event.trace] } : e,
                ),
              }));
              break;
            case "usage":
              collected.usage = event.usage;
              break;
            case "decision":
              collected.decision = event;
              break;
            case "error":
              collected.error = event.message;
              break;
            default:
              break;
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary = buffer.indexOf("\n\n");
          while (boundary !== -1) {
            const frame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            boundary = buffer.indexOf("\n\n");
            for (const line of frame.split("\n")) {
              if (!line.startsWith("data:")) continue;
              const data = line.slice(5).trim();
              if (!data || data === "[DONE]") continue;
              try {
                handle(JSON.parse(data) as AgentEvent);
              } catch {
                /* ignore malformed frame */
              }
            }
          }
        }

        const elapsedMs = Math.round(performance.now() - startedAt);
        if (collected.error) throw new Error(collected.error);
        if (!collected.decision) throw new Error("The model did not return a move.");
        // A new game started while this request was in flight: drop the answer.
        if (gameId.current !== turnId) return;

        const chosen = collected.decision;
        const applied = applyMove(fen, chosen.uci);
        if (!applied) throw new Error(`Illegal move received: ${chosen.uci}`);

        const finalStatus = statusOf(applied.fen, [
          ...stateRef.current.moves.map((move) => move.san),
          applied.san,
        ]);

        setState((prev) => ({
          ...prev,
          fen: applied.fen,
          moves: [
            ...prev.moves,
            {
              san: applied.san,
              uci: applied.uci,
              side,
              fenBefore: fen,
              fenAfter: applied.fen,
              moveNumber: moveNumber(fen),
            },
          ],
          status: finalStatus,
          activeSide: finalStatus.over ? side : side === "w" ? "b" : "w",
          thinking: false,
          entries: prev.entries.map((e) =>
            e.id === entryId
              ? {
                  ...e,
                  state: "done",
                  text: chosen.comment,
                  san: applied.san,
                  usage: collected.usage,
                  elapsedMs,
                }
              : e,
          ),
        }));
      } catch (error) {
        const aborted = controller.signal.aborted;
        setState((prev) => ({
          ...prev,
          thinking: false,
          error: aborted ? null : error instanceof Error ? error.message : String(error),
          entries: prev.entries.map((e) =>
            e.id === entryId
              ? {
                  ...e,
                  state: aborted ? "done" : "error",
                  stopped: aborted || undefined,
                  text: aborted ? "" : error instanceof Error ? error.message : String(error),
                  elapsedMs: Math.round(performance.now() - startedAt),
                }
              : e,
          ),
        }));
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        inFlight.current = null;
      }
    },
    [authHeaders],
  );

  /* -------------------------------------------------------- engine turns */

  /**
   * One turn from a classic engine: a single POST, no streaming — the server
   * spawns the binary, searches, and answers `bestmove` plus its info line.
   */
  const playEngineTurn = useCallback(async (fen: string, side: Side) => {
    if (inFlight.current) return;
    const turnId = gameId.current;
    inFlight.current = fen;
    const entryId = uid("entry");
    const startedAt = performance.now();

    const entry: ChatEntry = {
      id: entryId,
      side,
      ply: stateRef.current.moves.length + 1,
      san: "",
      text: "",
      reasoning: "",
      tools: [],
      state: "streaming",
    };
    setState((prev) => ({ ...prev, thinking: true, error: null, entries: [...prev.entries, entry] }));

    const controller = new AbortController();
    abortRef.current = controller;

    const request: EngineMoveRequest = {
      fen,
      pgn: movesToSanLine(stateRef.current.moves),
      engine: settingsRef.current.players[side].engine,
    };

    try {
      const response = await fetch("/api/engine/move", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(request),
        signal: controller.signal,
      });
      const json = (await response.json().catch(() => ({ error: response.statusText }))) as
        | EngineMoveResponse
        | { error?: string };
      if (!response.ok) throw new Error("error" in json && json.error ? json.error : `HTTP ${response.status}`);

      const answer = json as EngineMoveResponse;
      if (gameId.current !== turnId) return;

      const applied = applyMove(fen, answer.uci);
      if (!applied) throw new Error(`Illegal move received: ${answer.uci}`);
      const finalStatus = statusOf(applied.fen, [
        ...stateRef.current.moves.map((move) => move.san),
        applied.san,
      ]);
      const elapsedMs = Math.round(performance.now() - startedAt);

      setState((prev) => ({
        ...prev,
        fen: applied.fen,
        moves: [
          ...prev.moves,
          {
            san: applied.san,
            uci: applied.uci,
            side,
            fenBefore: fen,
            fenAfter: applied.fen,
            moveNumber: moveNumber(fen),
          },
        ],
        status: finalStatus,
        activeSide: finalStatus.over ? side : side === "w" ? "b" : "w",
        thinking: false,
        entries: prev.entries.map((e) =>
          e.id === entryId
            ? { ...e, state: "done", san: applied.san, engine: answer.report, elapsedMs }
            : e,
        ),
      }));
    } catch (error) {
      const aborted = controller.signal.aborted;
      setState((prev) => ({
        ...prev,
        thinking: false,
        error: aborted ? null : error instanceof Error ? error.message : String(error),
        entries: prev.entries.map((e) =>
          e.id === entryId
            ? {
                ...e,
                state: aborted ? "done" : "error",
                stopped: aborted || undefined,
                text: aborted ? "" : error instanceof Error ? error.message : String(error),
                elapsedMs: Math.round(performance.now() - startedAt),
              }
            : e,
        ),
      }));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      inFlight.current = null;
    }
  }, [authHeaders]);

  /** Auto-play: whenever a non-human is to move, play. Guarded against double effect runs. */
  useEffect(() => {
    if (!hydrated) return;
    const current = stateRef.current;
    if (current.status.over || current.paused) return;
    const player = settingsRef.current.players[current.activeSide];
    if (player.kind === "human") return;
    if (inFlight.current === current.fen) return;
    if (player.kind === "engine") void playEngineTurn(current.fen, current.activeSide);
    else void playTurn(current.fen, current.activeSide);
  }, [hydrated, state.fen, state.status.over, state.activeSide, state.paused, settings.players, playTurn, playEngineTurn]);

  /* ---------------------------------------------------------- human moves */

  const makeMove = useCallback((move: BoardMove) => {
    const current = stateRef.current;
    if (current.status.over || current.thinking) return;
    if (settingsRef.current.players[current.activeSide].kind !== "human") return;

    const uci = move.from + move.to + (move.promotion ?? "");
    const applied = applyMove(current.fen, uci);
    if (!applied) return;

    const status = statusOf(applied.fen, [
      ...current.moves.map((move) => move.san),
      applied.san,
    ]);
    setState((prev) => ({
      ...prev,
      fen: applied.fen,
      paused: false,
      moves: [
        ...prev.moves,
        {
          san: applied.san,
          uci: applied.uci,
          side: prev.activeSide,
          fenBefore: current.fen,
          fenAfter: applied.fen,
          moveNumber: moveNumber(current.fen),
        },
      ],
      status,
      activeSide: status.over ? prev.activeSide : prev.activeSide === "w" ? "b" : "w",
      error: null,
    }));
  }, []);

  /* ------------------------------------------------------------- controls */

  const newGame = useCallback(() => {
    abortRef.current?.abort();
    gameId.current += 1;
    inFlight.current = null;
    setState({ ...initialState, flipped: stateRef.current.flipped });
  }, []);

  const takeBack = useCallback(() => {
    const current = stateRef.current;
    if (current.moves.length === 0) return;
    // Abort a turn in flight and still rewind: the aborted response is dropped
    // by the gameId guard, so the board cannot be left waiting forever.
    abortRef.current?.abort();
    const automated = Object.values(settingsRef.current.players).some((p) => p.kind !== "human");
    const plies = automated && current.moves.length >= 2 ? 2 : 1;
    const rewound = rewindGame(current.moves, current.entries, plies);
    const nextSide = sideToMove(rewound.fen);
    const nextPlayer = settingsRef.current.players[nextSide];
    gameId.current += 1;
    inFlight.current = null;
    setState((prev) => ({
      ...prev,
      fen: rewound.fen,
      moves: rewound.moves,
      status: statusOf(rewound.fen, rewound.moves.map((move) => move.san)),
      activeSide: nextSide,
      thinking: false,
      // Only pause when an automated player is actually to move; otherwise the
      // Resume button would do nothing.
      paused: nextPlayer.kind !== "human",
      error: null,
      entries: rewound.entries,
    }));
  }, []);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    setState((prev) => ({ ...prev, thinking: false, paused: true }));
  }, []);

  const resume = useCallback(() => {
    setState((prev) => ({ ...prev, paused: false, error: null }));
  }, []);

  /** Re-run the failed turn (the last commentary bubble was an error). */
  const retry = useCallback(() => {
    if (!hydrated) return;
    const current = stateRef.current;
    if (current.status.over || current.paused) return;
    const player = settingsRef.current.players[current.activeSide];
    if (player.kind === "human") return;
    inFlight.current = null;
    setState((prev) => ({ ...prev, error: null, paused: false, entries: prev.entries.slice(0, -1) }));
    if (player.kind === "engine") void playEngineTurn(current.fen, current.activeSide);
    else void playTurn(current.fen, current.activeSide);
  }, [playTurn, playEngineTurn]);

  const dismissError = useCallback(() => {
    setState((prev) => ({ ...prev, error: null }));
  }, []);

  const flip = useCallback(() => {
    setState((prev) => ({ ...prev, flipped: !prev.flipped }));
  }, []);

  const resign = useCallback((side?: Side) => {
    abortRef.current?.abort();
    setState((prev) => {
      const loser = side ?? prev.activeSide;
      return {
        ...prev,
        thinking: false,
        paused: false,
        status: {
          over: true,
          result: loser === "w" ? "0-1" : "1-0",
          reason: "resigned",
          inCheck: prev.status.inCheck,
        },
      };
    });
  }, []);

  const nudge = useCallback((hint: string) => {
    hintRef.current = hint;
  }, []);

  const pgn = useMemo(
    () =>
      toPgn(
        state.moves,
        settings.players.w.label || "White",
        settings.players.b.label || "Black",
      ),
    [state.moves, settings.players],
  );

  const checkSquare = useMemo(
    () => (state.status.inCheck ? kingSquare(state.fen, state.activeSide) : null),
    [state.fen, state.status.inCheck, state.activeSide],
  );

  const lastMove = state.moves.at(-1) ?? null;

  return {
    state,
    settings,
    server,
    models,
    modelsError,
    refreshModels,
    engines,
    enginesError,
    engineProgress,
    refreshEngines,
    downloadEngine,
    deleteEngine,
    pgn,
    checkSquare,
    lastMove: lastMove ? { from: lastMove.uci.slice(0, 2), to: lastMove.uci.slice(2, 4) } : null,
    makeMove,
    newGame,
    takeBack,
    stop,
    resume,
    retry,
    dismissError,
    flip,
    resign,
    nudge,
    applyPreset,
    updatePlayer,
    updateLlm,
    updateEngine,
    updateConnection,
    updateAccessToken,
  };
}

export type GameApi = ReturnType<typeof useGame>;
