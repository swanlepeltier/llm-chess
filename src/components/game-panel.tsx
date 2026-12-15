"use client";

/**
 * Centre column pieces: player bars, status banner, move list and controls.
 */
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Card } from "@/components/ui";
import { CheckIcon, CopyIcon, CpuIcon, FlipIcon, PlayIcon, PlusIcon, SparkIcon, StopIcon, UndoIcon } from "@/components/icons";
import { SideDot } from "@/components/player-panel";
import { useApp } from "@/components/providers";
import type { GameApi } from "@/hooks/use-game";
import { materialOf } from "@/lib/chess";
import type { TranslationKey } from "@/lib/i18n";
import type { Side } from "@/lib/types";
import type { MoveRecord } from "@/lib/types";
import { cn } from "@/lib/utils";

function UserIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className={className} aria-hidden="true">
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M4.5 20a7.5 7.5 0 0 1 15 0" strokeLinecap="round" />
    </svg>
  );
}

export function PlayerBar({ side, game }: { side: Side; game: GameApi }) {
  const { t } = useApp();
  const player = game.settings.players[side];
  const active = game.state.activeSide === side && !game.state.status.over;
  const material = materialOf(game.state.fen);
  const diff = side === "w" ? material.white - material.black : material.black - material.white;
  const engineEntry = game.engines?.engines.find((entry) => entry.id === player.engine.id);
  const engineName = engineEntry?.name ?? player.engine.id;

  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 transition-all duration-300",
        active
          ? "border-accent/25 bg-accent-soft shadow-[0_0_0_1px_var(--accent-soft)]"
          : "border-line bg-surface/70",
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <div className="relative grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-muted">
          {player.kind === "llm" ? (
            <SparkIcon className="h-4 w-4" />
          ) : player.kind === "engine" ? (
            <CpuIcon className="h-4 w-4" />
          ) : (
            <UserIcon className="h-4 w-4" />
          )}
          {active && game.state.thinking ? (
            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-accent breathe" />
          ) : null}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <SideDot side={side} />
            <span className="truncate text-[13.5px] font-semibold text-ink">
              {player.label || (side === "w" ? t("players.white") : t("players.black"))}
            </span>
            {player.kind === "llm" ? (
              <span className="hidden truncate font-mono text-[10.5px] text-muted sm:inline">
                {player.llm.model || t("game.noModel")}
              </span>
            ) : player.kind === "engine" ? (
              <span className="hidden truncate font-mono text-[10.5px] text-muted sm:inline">
                {engineName} · {player.engine.movetime} {t("engine.movetimeUnit")}
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 text-[11px] text-muted">
            {active
              ? game.state.thinking
                ? `${t("game.thinking")}…`
                : t("game.toMove")
              : player.kind === "llm"
                ? player.llm.reasoning === "off"
                  ? t("players.reasoning") + ": " + t("reasoning.off")
                  : `${t("players.reasoning")}: ${t(`reasoning.${player.llm.reasoning}` as TranslationKey)}`
                : player.kind === "engine"
                  ? player.engine.elo > 0
                    ? `${t("engine.elo")}: ${player.engine.elo}`
                    : t("engine.fullStrength")
                  : t("players.human")}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {diff > 0 ? <Badge tone="neutral">+{diff}</Badge> : null}
        {active && game.state.thinking ? <Badge tone="accent">{t("game.thinking")}…</Badge> : null}
      </div>
    </div>
  );
}

export function StatusBanner({ game }: { game: GameApi }) {
  const { t } = useApp();
  const { status } = game.state;
  if (!status.over && !status.inCheck) return null;

  const label = status.over
    ? `${t(`status.${status.reason}` as TranslationKey)} · ${status.result}`
    : t("game.check");

  return (
    <div
      className={cn(
        "rise flex items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 text-[12.5px]",
        status.over
          ? status.result === "1/2-1/2"
            ? "border-line bg-surface-2 text-ink"
            : "border-accent/25 bg-accent-soft text-ink"
          : "border-warn/25 bg-warn/10 text-warn",
      )}
    >
      <span className="font-semibold">{label}</span>
      {status.over ? (
        <Button size="sm" variant="primary" onClick={game.newGame}>
          {t("nav.newGame")}
        </Button>
      ) : null}
    </div>
  );
}

function DrawClaimActions({ game }: { game: GameApi }) {
  const { t } = useApp();
  const [selected, setSelected] = useState("");
  const claims = game.state.status.drawClaims ?? [];
  const immediate = claims.filter((claim) => !claim.move);
  const intended = claims.flatMap(({ reason, move }) => move ? [{ reason, move, id: `${reason}:${move.uci}` }] : []);
  const chosen = intended.find((claim) => claim.id === selected);
  if (claims.length === 0) return null;

  return (
    <div className="flex basis-full flex-wrap items-center gap-2">
      {immediate.map(({ reason }) => (
        <Button key={reason} variant="secondary" size="sm" onClick={() => game.claimDraw(reason)}>
          {t(`rules.claim.${reason}`)}
        </Button>
      ))}
      {intended.length > 0 ? (
        <>
          <select
            aria-label={t("rules.intendedMove")}
            className="min-w-0 rounded-lg border border-line bg-surface px-2 py-1.5 text-[12px] text-ink"
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
          >
            <option value="">{t("rules.intendedMove")}</option>
            {intended.map(({ reason, move, id }) => (
              <option key={id} value={id}>{move.san} · {t(`rules.reason.${reason}`)}</option>
            ))}
          </select>
          <Button
            variant="secondary"
            size="sm"
            disabled={!chosen}
            onClick={() => chosen && game.claimDraw(chosen.reason, chosen.move.uci)}
          >
            {t("rules.claimIntended")}
          </Button>
        </>
      ) : null}
    </div>
  );
}

export function GameControls({ game }: { game: GameApi }) {
  const { t } = useApp();
  const [copied, setCopied] = useState(false);

  const startNew = () => {
    if (game.state.moves.length > 0 && !window.confirm(t("game.newGameConfirm"))) return;
    game.newGame();
  };

  const humanSides = (["w", "b"] as Side[]).filter(
    (side) => game.settings.players[side].kind === "human",
  );
  const resignSide = humanSides.length === 1 ? humanSides[0] : game.state.activeSide;
  const canResign =
    !game.state.status.over &&
    !game.state.thinking &&
    game.state.moves.length > 0 &&
    humanSides.length > 0;

  const copyPgn = async () => {
    try {
      await navigator.clipboard.writeText(game.pgn);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked */
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="primary" onClick={startNew} className="flex-1 sm:flex-none">
        <PlusIcon className="h-4 w-4" />
        {t("nav.newGame")}
      </Button>
      <Button
        variant="secondary"
        size="icon"
        onClick={game.takeBack}
        disabled={game.state.moves.length === 0}
        title={t("nav.takeBack")}
        aria-label={t("nav.takeBack")}
      >
        <UndoIcon className="h-4 w-4" />
      </Button>
      <Button variant="secondary" size="icon" onClick={game.flip} title={t("nav.flip")} aria-label={t("nav.flip")}>
        <FlipIcon className="h-4 w-4" />
      </Button>
      <Button
        variant="secondary"
        size="icon"
        onClick={copyPgn}
        title={t("nav.copyPgn")}
        aria-label={t("nav.copyPgn")}
      >
        {copied ? <CheckIcon className="h-4 w-4 text-good" /> : <CopyIcon className="h-4 w-4" />}
      </Button>
      {game.state.paused ? (
        <Button variant="primary" size="icon" onClick={game.resume} title={t("nav.resume")} aria-label={t("nav.resume")}>
          <PlayIcon className="h-4 w-4" />
        </Button>
      ) : game.state.thinking ? (
        <Button variant="danger" size="icon" onClick={game.stop} title={t("nav.stop")} aria-label={t("nav.stop")}>
          <StopIcon className="h-4 w-4" />
        </Button>
      ) : null}
      {canResign ? (
        <Button
          variant="danger"
          size="sm"
          onClick={() => {
            if (window.confirm(t("game.resignConfirm"))) game.resign(resignSide);
          }}
        >
          {t("nav.resign")}
        </Button>
      ) : null}
      {humanSides.length > 0 ? (
        <label className="inline-flex items-center gap-2 px-1 text-[12px] text-muted">
          <input
            type="checkbox"
            className="accent-accent"
            checked={game.settings.autoClaimDraw ?? false}
            disabled={!game.hydrated}
            onChange={(event) => game.setAutoClaimDraw(event.target.checked)}
          />
          {t("rules.autoClaim")}
        </label>
      ) : null}
      {game.hydrated && !game.state.status.over && !game.state.thinking && !game.settings.autoClaimDraw
        && humanSides.includes(game.state.activeSide) ? (
        <DrawClaimActions key={game.state.fen} game={game} />
      ) : null}
    </div>
  );
}

export function MoveList({ game }: { game: GameApi }) {
  const { t } = useApp();
  const rows: { number: number; white?: MoveRecord; black?: MoveRecord }[] = [];
  for (const move of game.state.moves) {
    const index = move.moveNumber - 1;
    const row = rows[index] ?? { number: move.moveNumber, white: undefined, black: undefined };
    if (move.side === "w") row.white = move;
    else row.black = move;
    rows[index] = row;
  }
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastPlayed = game.state.moves.at(-1) ?? null;

  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [game.state.moves.length]);

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between px-4 pb-2 pt-3.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{t("game.moves")}</h3>
        <span className="font-mono text-[10.5px] text-muted">
          {t("game.plies", { n: game.state.moves.length })}
        </span>
      </div>
      <div ref={scrollRef} className="max-h-44 overflow-y-auto px-2 pb-2">
        {rows.length === 0 ? (
          <p className="px-2 pb-3 pt-1 text-[12px] text-muted">{t("game.noMoves")}</p>
        ) : (
          <table className="w-full text-[12.5px]">
            <tbody>
              {rows.map((row) => {
                return (
                  <tr key={row.number} className="group">
                    <td className="w-9 py-1 pl-2 pr-1 text-right font-mono text-[11px] text-muted">
                      {row.number}.
                    </td>
                    {[row.white, row.black].map((move, column) => (
                      <td key={column} className="px-1 py-0.5">
                        <span
                          className={cn(
                            "inline-block min-w-[3.2rem] rounded-md px-1.5 py-0.5 font-mono",
                            move && move.san === lastPlayed?.san && move.side === lastPlayed?.side
                              ? "bg-accent-soft text-accent"
                              : "text-ink-soft",
                          )}
                        >
                          {move?.san ?? ""}
                        </span>
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </Card>
  );
}
