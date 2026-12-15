"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Board } from "@/components/board";
import { Commentary } from "@/components/commentary";
import { EngineDialog } from "@/components/engine-dialog";
import {
  GameControls,
  MoveList,
  PlayerBar,
  StatusBanner,
} from "@/components/game-panel";
import { PlayerCard, Presets } from "@/components/player-panel";
import { SettingsDialog } from "@/components/settings-dialog";
import { Modal } from "@/components/ui";
import { Button } from "@/components/ui";
import {
  PlayIcon,
  UndoIcon,
  AlertIcon,
  BookIcon,
  CpuIcon,
  MoonIcon,
  SettingsIcon,
  SunIcon,
} from "@/components/icons";
import { useApp } from "@/components/providers";
import { useGame } from "@/hooks/use-game";
import type { Side } from "@/lib/types";
import type { TranslationKey } from "@/lib/i18n";

import { Academy } from "@/components/study";
import { parseGame, type Study } from "@/lib/study";
import { START_FEN } from "@/lib/chess";
import { uid } from "@/lib/utils";
import "./studio.css";
type Tab = "game" | "learn" | "history";
type Saved = {
  id: string;
  date: number;
  pgn: string;
  title: string;
  result: string;
};
const key = "llmchess.library.v1";
function library(): Saved[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(rows)
      ? rows.filter(
          (r) =>
            r &&
            typeof r.pgn === "string" &&
            typeof r.title === "string" &&
            typeof r.id === "string" &&
            typeof r.result === "string" &&
            Number.isFinite(r.date),
        )
      : [];
  } catch {
    return [];
  }
}
export default function Home() {
  const { t, locale, theme, toggleTheme } = useApp();
  const game = useGame(locale);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [enginesOpen, setEnginesOpen] = useState(false);
  const [playersOpen, setPlayersOpen] = useState(false);

  const openSettings = () => {
    setEnginesOpen(false);
    setPlayersOpen(false);
    setSettingsOpen(true);
  };
  const openEngines = () => {
    setSettingsOpen(false);
    setPlayersOpen(false);
    setEnginesOpen(true);
  };
  const openPlayers = () => {
    setSettingsOpen(false);
    setEnginesOpen(false);
    setPlayersOpen(true);
  };

  const { state } = game;
  const orientation: Side = state.flipped ? "b" : "w";
  const topSide: Side = orientation === "w" ? "b" : "w";
  const bottomSide: Side = orientation;

  const humanToMove =
    !state.status.over &&
    !state.thinking &&
    game.settings.players[state.activeSide].kind === "human";

  const needsConnection =
    game.server !== null &&
    !game.server.serverKeyConfigured &&
    !game.settings.connection.apiKey.trim() &&
    Object.values(game.settings.players).some(
      (player) => player.kind === "llm",
    );

  const needsAccessToken =
    game.server?.accessTokenRequired && !game.settings.accessToken.trim();

  const lastMove = state.moves.at(-1);
  const check = state.status.inCheck ? `, ${t("game.check")}` : "";
  const announcement = state.error
    ? state.error
    : state.status.over
      ? `${t(`status.${state.status.reason}` as TranslationKey)} ${state.status.result}`
      : lastMove
        ? `${game.settings.players[lastMove.side].label}: ${lastMove.san}${check}`
        : state.status.inCheck
          ? t("game.check")
          : "";

  const tr = (fr: string, en: string) => (locale === "fr" ? fr : en);
  const [tab, setTab] = useState<Tab>("game");
  const [drawer, setDrawer] = useState(false);
  const [moves, setMoves] = useState(false);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [studyId, setStudyId] = useState(0);
  const [study, setStudy] = useState<Study | null>(null);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [storageError, setStorageError] = useState(false);
  const liveId = useRef({ generation: -1, id: "" });
  const guideId = useRef("");
  const save = useCallback((rows: Saved[]) => {
    setSaved(rows);
    try {
      localStorage.setItem(key, JSON.stringify(rows));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, []);
  const archive = useCallback(
    (pgn: string, id: string) => {
      const { title, result } = parseGame(pgn);
      save(
        [
          { pgn, title, result, id, date: Date.now() },
          ...library().filter((g) => g.id !== id),
        ].slice(0, 100),
      );
    },
    [save],
  );
  useEffect(() => {
    if (liveId.current.generation !== state.generation) {
      liveId.current = { generation: state.generation, id: uid("game") };
      if (!state.moves.length) return;
    }
    const { id } = liveId.current;
    const timer = setTimeout(() => {
      try {
        if (state.moves.length) archive(game.pgn, id);
        else save(library().filter((row) => row.id !== id));
      } catch {
        setStorageError(true);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [game.pgn, state.moves, state.generation, archive, save]);
  function navigate(next: Tab) {
    setDrawer(false);
    setError("");
    if (
      next !== "game" &&
      tab === "game" &&
      !state.status.over &&
      game.settings.players[state.activeSide].kind !== "human"
    )
      game.stop();
    if (next === "history") setSaved(library());
    setTab(next);
  }
  function load(text: string) {
    try {
      const data = parseGame(text);
      setStudyId((i) => i + 1);
      setStudy(data);
      navigate("learn");
    } catch {
      setError(
        tr(
          "PGN invalide. Vérifiez la notation et la position initiale.",
          "Invalid PGN. Check notation and starting position.",
        ),
      );
    }
  }
  const nav = [
    ["game", tr("Jouer", "Play"), PlayIcon],
    ["learn", tr("Apprendre", "Learn"), BookIcon],
    ["history", tr("Historique", "History"), UndoIcon],
  ] as const;
  const configure = needsConnection || needsAccessToken;
  const missing = Object.values(game.settings.players).some(
    (p) => p.kind === "llm" && !p.llm.model.trim(),
  );
  return (
    <div
      className="studio"
      onKeyDown={(e) => {
        if (e.key === "Escape") setDrawer(false);
      }}
    >
      {drawer && (
        <button
          aria-label={t("nav.close")}
          className="scrim"
          onClick={() => setDrawer(false)}
        />
      )}
      <nav className={drawer ? "opened" : ""}>
        <div className="brand">
          <i />
          LLM Chess
        </div>
        {nav.map(([id, label, Icon]) => (
          <button
            key={id}
            aria-current={tab === id ? "page" : undefined}
            onClick={() => navigate(id)}
          >
            <Icon />
            {label}
          </button>
        ))}
        <hr />
        <button
          onClick={() => {
            setDrawer(false);
            openEngines();
          }}
        >
          <CpuIcon />
          {tr("Moteurs", "Engines")}
        </button>
        <button
          onClick={() => {
            setDrawer(false);
            openSettings();
          }}
        >
          <SettingsIcon />
          {tr("Réglages", "Settings")}
        </button>
        <div className="grow" />
        <button onClick={toggleTheme}>
          {theme === "dark" ? <SunIcon /> : <MoonIcon />}
          {theme === "dark"
            ? tr("Mode clair", "Light mode")
            : tr("Mode sombre", "Dark mode")}
        </button>
        <a
          href="https://github.com/swanlepeltier/llm-chess"
          target="_blank"
          rel="noreferrer"
        >
          GitHub ↗ · GPL-3.0
        </a>
      </nav>
      <main>
        <header>
          <button
            className="burger"
            aria-label="Menu"
            onClick={() => setDrawer(true)}
          >
            ☰
          </button>
          <h1>{nav.find((n) => n[0] === tab)?.[1]}</h1>
          <div className="grow" />
          {tab === "game" && (
            <Button onClick={openPlayers}>
              <SettingsIcon className="size-4" />
              {tr("Joueurs et bots", "Players & bots")}
            </Button>
          )}
        </header>
        <p className="sr-only" role="status">
          {announcement}
        </p>
        {storageError && (
          <p role="alert">
            {tr(
              "Sauvegarde locale impossible. Copiez le PGN.",
              "Cannot save locally. Copy the PGN.",
            )}
          </p>
        )}
        {error && (
          <p className="text-bad" role="alert">
            {error}
          </p>
        )}
        {tab === "game" ? (
          <div className="desk">
            <section className="stage">
              {" "}
              <PlayerBar side={topSide} game={game} />
              <StatusBanner game={game} />
              <Board
                fen={state.fen}
                orientation={orientation}
                interactive={humanToMove}
                lastMove={game.lastMove}
                checkSquare={game.checkSquare}
                onMove={game.makeMove}
                ariaLabel={t("board.label")}
              />
              <PlayerBar side={bottomSide} game={game} />
              {state.error ? (
                <div
                  role="alert"
                  className="rise flex items-start justify-between gap-3 rounded-2xl border border-bad/25 bg-bad/5 px-4 py-3"
                >
                  <span className="flex items-start gap-2 text-[12px] leading-relaxed text-bad">
                    <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {state.error}
                  </span>
                  <div className="flex shrink-0 gap-1.5">
                    <Button size="sm" variant="secondary" onClick={game.retry}>
                      {t("commentary.retry")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={game.dismissError}
                      aria-label={t("nav.close")}
                    >
                      ✕
                    </Button>
                  </div>
                </div>
              ) : null}
              <GameControls game={game} />
            </section>
            <aside className="rail">
              <div className="tabs">
                <button aria-pressed={!moves} onClick={() => setMoves(false)}>
                  {tr("Discussion", "Discussion")}
                </button>
                <button aria-pressed={moves} onClick={() => setMoves(true)}>
                  {tr("Coups", "Moves")} · {state.moves.length}
                </button>
              </div>
              {(configure || missing) && (
                <div className="connect">
                  <b>
                    {needsAccessToken
                      ? t("connection.tokenRequired")
                      : needsConnection
                        ? t("connection.required")
                        : t("game.noModel")}
                  </b>
                  <button onClick={configure ? openSettings : openPlayers}>
                    {t("connection.open")} ›
                  </button>
                </div>
              )}
              {moves ? (
                <MoveList game={game} />
              ) : (
                <div className="feed">
                  <Commentary game={game} />
                </div>
              )}
              {state.moves.length > 0 && (
                <button className="analyze" onClick={() => load(game.pgn)}>
                  <BookIcon className="size-4" />
                  {tr("Analyser cette partie", "Review this game")}
                </button>
              )}
            </aside>
          </div>
        ) : tab === "history" ? (
          <section className="library">
            <h2>{tr("Parties sur cet appareil", "Games on this device")}</h2>
            <p>
              {tr(
                "Les 100 dernières parties sont conservées dans ce navigateur.",
                "The last 100 games are kept in this browser.",
              )}
            </p>
            {!saved.length && (
              <button onClick={() => navigate("game")}>
                {tr("Jouer ma première partie", "Play my first game")} ›
              </button>
            )}
            {saved.map((g) => (
              <div className="entry" key={g.id}>
                <button onClick={() => load(g.pgn)}>
                  <strong>{g.title}</strong>
                  <small>
                    {new Date(g.date).toLocaleString(locale)} · {g.result}
                  </small>
                </button>
                <a
                  download="game.pgn"
                  href={
                    "data:application/x-chess-pgn;charset=utf-8," +
                    encodeURIComponent(g.pgn)
                  }
                >
                  PGN ↓
                </a>
                <button
                  onClick={() => {
                    if (confirm(tr("Supprimer cette partie ?", "Delete game?")))
                      save(library().filter((r) => r.id !== g.id));
                  }}
                >
                  {tr("Supprimer", "Delete")}
                </button>
              </div>
            ))}
          </section>
        ) : study ? null : (
          <section className="library">
            <div className="lesson">
              <div>
                <h2>{tr("Partie guidée", "Guided game")}</h2>
                <p>
                  {tr(
                    "Jouez contre Stockfish. Demandez un indice, explorez une variante ou interrogez le coach.",
                    "Play against Stockfish. Get hints, explore lines or ask the coach.",
                  )}
                </p>
                <button
                  className="primary"
                  onClick={() => {
                    guideId.current = "";
                    setError("");
                    setStudy({
                      title: tr("Entraînement", "Practice"),
                      steps: [],
                      startFen: START_FEN,
                      result: "*",
                    });
                  }}
                >
                  {tr("Commencer", "Start playing")}
                </button>
              </div>
              <i />
            </div>
            <h2>{tr("Bilan de partie", "Game review")}</h2>
            <div className="actions">
              <button onClick={() => navigate("history")}>
                {tr("Historique", "History")} ›
              </button>
              {state.moves.length > 0 && (
                <button onClick={() => load(game.pgn)}>
                  {tr("Partie en cours", "Current game")} ›
                </button>
              )}
            </div>
            <textarea
              rows={6}
              maxLength={100000}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={tr(
                "Collez ici une partie PGN",
                "Paste a PGN game here",
              )}
            />
            <input
              type="file"
              accept=".pgn,.txt"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file && file.size <= 100000) setInput(await file.text());
                else if (file) setError("100 KB max");
              }}
            />
            <button
              className="primary"
              disabled={!input.trim()}
              onClick={() => load(input)}
            >
              {tr("Ouvrir le bilan", "Open review")}
            </button>
          </section>
        )}
        {study && (
          <div hidden={tab !== "learn"}>
            {" "}
            <Academy
              key={studyId}
              visible={tab === "learn"}
              game={game}
              study={study}
              openEngines={openEngines}
              openSettings={openSettings}
              reset={() => setStudy(null)}
              archive={(pgn) =>
                archive(pgn, (guideId.current ||= uid("guide")))
              }
            />
          </div>
        )}
      </main>{" "}
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        game={game}
      />
      <EngineDialog
        open={enginesOpen}
        onClose={() => setEnginesOpen(false)}
        game={game}
      />
      <Modal
        open={playersOpen}
        onClose={() => setPlayersOpen(false)}
        title={t("players.title")}
        subtitle={t("app.subtitle")}
        width="max-w-xl"
      >
        <div className="space-y-3">
          <Presets game={game} />
          <PlayerCard side="w" game={game} onManageEngines={openEngines} />
          <PlayerCard side="b" game={game} onManageEngines={openEngines} />
        </div>
      </Modal>
    </div>
  );
}
