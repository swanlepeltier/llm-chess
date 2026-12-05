"use client";

import { useState } from "react";
import { Board } from "@/components/board";
import { Commentary } from "@/components/commentary";
import { EngineDialog } from "@/components/engine-dialog";
import { GameControls, MoveList, PlayerBar, StatusBanner } from "@/components/game-panel";
import { PlayerCard, Presets } from "@/components/player-panel";
import { SettingsDialog } from "@/components/settings-dialog";
import { Modal } from "@/components/ui";
import { Badge, Button, Card } from "@/components/ui";
import { AlertIcon, BookIcon, CpuIcon, MoonIcon, SettingsIcon, SunIcon } from "@/components/icons";
import { useApp } from "@/components/providers";
import { useGame } from "@/hooks/use-game";
import type { Side } from "@/lib/types";
import type { TranslationKey } from "@/lib/i18n";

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
    Object.values(game.settings.players).some((player) => player.kind === "llm");

  const needsAccessToken = game.server?.accessTokenRequired && !game.settings.accessToken.trim();

  const lastDone = [...state.entries]
    .reverse()
    .find((entry) => entry.state === "done" && (entry.san || entry.stopped));
  const announcement = state.status.over
    ? `${t(`status.${state.status.reason}` as TranslationKey)} ${state.status.result}`
    : lastDone
      ? `${game.settings.players[lastDone.side].label}: ${
          lastDone.stopped ? t("commentary.interrupted") : lastDone.san
        }`
      : state.status.inCheck
        ? t("game.check")
        : "";

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/75 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1560px] items-center gap-3 px-4 lg:px-6">
          <div className="flex items-center gap-3">
            <img
              src="/logo.svg"
              alt=""
              width={40}
              height={40}
              className="h-10 w-10 rounded-2xl shadow-[0_10px_24px_-12px_rgba(91,91,214,0.9)]"
            />
            <div className="leading-tight">
              <h1 className="text-[15px] font-semibold tracking-tight text-ink">{t("app.name")}</h1>
              <p className="hidden text-[11px] text-muted sm:block">{t("app.tagline")}</p>
            </div>
          </div>

          <div className="ml-auto flex items-center gap-2">
            {game.server?.knowledge.available ? (
              <button
                type="button"
                onClick={openSettings}
                title={`${game.server.knowledge.topics} ${t("kb.ready")}`}
                className="hidden items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] text-muted transition-colors hover:text-ink sm:inline-flex"
              >
                <BookIcon className="h-3.5 w-3.5" />
                <span className="font-mono">{game.server.knowledge.topics}</span>
              </button>
            ) : null}
            <Badge tone="neutral" className="hidden font-mono sm:inline-flex">
              GPL-3.0
            </Badge>
            <Button
              variant="ghost"
              size="icon"
              onClick={openEngines}
              aria-label={t("engine.open")}
              title={t("engine.open")}
            >
              <CpuIcon className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              title="Light / dark"
            >
              {theme === "dark" ? <SunIcon className="h-4 w-4" /> : <MoonIcon className="h-4 w-4" />}
            </Button>
            <Button variant="secondary" size="sm" onClick={openSettings}>
              <SettingsIcon className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("nav.settings")}</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-[1560px] gap-4 px-3 py-4 sm:px-4 sm:py-5 lg:grid-cols-[320px_minmax(0,1fr)_390px] lg:gap-5 xl:grid-cols-[340px_minmax(0,1fr)_420px] lg:px-6">
        <p className="sr-only" role="status" aria-live="polite">
          {announcement}
        </p>
        {/* ---------------------------------------------------------- config */}
        <aside className="order-3 hidden space-y-4 lg:order-1 lg:block lg:sticky lg:top-[4.5rem] lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto lg:pr-1">
          <Presets game={game} />
          {needsConnection ? (
            <Card className="border-accent/25 bg-accent-soft p-4">
              <p className="text-[12px] font-semibold text-ink">{t("connection.required")}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">{t("connection.requiredHint")}</p>
              <Button size="sm" variant="primary" className="mt-3 w-full" onClick={openSettings}>
                {t("connection.open")}
              </Button>
            </Card>
          ) : null}
          {needsAccessToken ? (
            <Card className="border-warn/25 bg-warn/10 p-4">
              <p className="text-[12px] font-semibold text-ink">{t("connection.tokenRequired")}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">{t("connection.tokenHint")}</p>
              <Button size="sm" variant="primary" className="mt-3 w-full" onClick={openSettings}>
                {t("connection.open")}
              </Button>
            </Card>
          ) : null}
          <PlayerCard side={bottomSide} game={game} onManageEngines={() => setEnginesOpen(true)} />
          <PlayerCard side={topSide} game={game} onManageEngines={() => setEnginesOpen(true)} />
        </aside>

        {/* ----------------------------------------------------------- board */}
        <section className="order-1 mx-auto flex w-full max-w-[min(620px,calc(100dvh-19rem))] flex-col gap-3 lg:order-2">
          <PlayerBar side={topSide} game={game} />
          <StatusBanner game={game} />

          {needsConnection || needsAccessToken ? (
            <Card className="border-accent/25 bg-accent-soft p-3.5 lg:hidden">
              <p className="text-[12px] font-semibold text-ink">
                {needsConnection ? t("connection.required") : t("connection.tokenRequired")}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">
                {needsConnection ? t("connection.requiredHint") : t("connection.tokenHint")}
              </p>
              <Button size="sm" variant="primary" className="mt-2 w-full" onClick={openSettings}>
                {t("connection.open")}
              </Button>
            </Card>
          ) : null}

          <button
            type="button"
            onClick={openPlayers}
            className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-2.5 text-left lg:hidden"
          >
            <span className="min-w-0 truncate text-[12px] text-ink-soft">
              {game.settings.players.w.label || t("players.white")} {t("game.vs")}{" "}
              {game.settings.players.b.label || t("players.black")}
            </span>
            <span className="shrink-0 text-[11px] font-semibold text-accent">
              {t("players.configure")}
            </span>
          </button>

          <Card className="p-1.5 sm:p-2.5">
            <Board
              fen={state.fen}
              orientation={orientation}
              interactive={humanToMove}
              lastMove={game.lastMove}
              checkSquare={game.checkSquare}
              onMove={game.makeMove}
              ariaLabel={t("board.label")}
            />
          </Card>

          <PlayerBar side={bottomSide} game={game} />

          {state.error ? (
            <div className="rise flex items-start justify-between gap-3 rounded-2xl border border-bad/25 bg-bad/5 px-4 py-3">
              <span className="flex items-start gap-2 text-[12px] leading-relaxed text-bad">
                <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {state.error}
              </span>
              <div className="flex shrink-0 gap-1.5">
                <Button size="sm" variant="secondary" onClick={game.retry}>
                  {t("commentary.retry")}
                </Button>
                <Button size="sm" variant="ghost" onClick={game.dismissError} aria-label={t("nav.close")}>
                  ✕
                </Button>
              </div>
            </div>
          ) : null}

          <GameControls game={game} />
          <MoveList game={game} />

          <p className="px-1 pt-1 text-center text-[10.5px] text-muted">
            {t("app.name")} · GPL-3.0 ·{" "}
            <a
              href="https://github.com/swanlepeltier/llm-chess"
              className="underline decoration-line-strong underline-offset-2 transition-colors hover:text-ink"
              target="_blank"
              rel="noreferrer"
            >
              {t("nav.source")}
            </a>{" "}
            · powered by chess.js
          </p>
        </section>

        {/* ------------------------------------------------------- commentary */}
        <aside className="order-2 lg:order-3 lg:sticky lg:top-[4.5rem] lg:self-start">
          <Commentary game={game} />
        </aside>
      </main>

      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} game={game} />
      <EngineDialog open={enginesOpen} onClose={() => setEnginesOpen(false)} game={game} />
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
