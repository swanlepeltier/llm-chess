"use client";

/**
 * Right column: the live commentary.
 *
 * One bubble per model turn: the move, the comment, the lookups it made, its
 * reasoning trace (collapsed) and token usage. Auto-scrolls while streaming unless
 * the reader scrolled up.
 */
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Card } from "@/components/ui";
import { SendIcon, AlertIcon, CheckIcon } from "@/components/icons";
import { SideDot } from "@/components/player-panel";
import { useApp } from "@/components/providers";
import type { GameApi } from "@/hooks/use-game";
import type { ChatEntry } from "@/lib/types";
import type { TranslationKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";

function Head({ entry, game }: { entry: ChatEntry; game: GameApi }) {
  const { t } = useApp();
  const player = game.settings.players[entry.side];
  return (
    <div className="mb-1.5 flex items-center gap-2">
      <SideDot side={entry.side} />
      <span className="text-[11.5px] font-semibold text-ink-soft">
        {player.label || (entry.side === "w" ? t("players.white") : t("players.black"))}
      </span>
      {entry.san ? (
        <span className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10.5px] text-ink-soft">
          {entry.san}
        </span>
      ) : null}
      <span className="ml-auto shrink-0 font-mono text-[10px] text-muted">
        {entry.elapsedMs ? `${(entry.elapsedMs / 1000).toFixed(1)}${t("commentary.seconds")}` : ""}
        {entry.usage ? ` · ${entry.usage.totalTokens} ${t("commentary.tokens")}` : ""}
      </span>
    </div>
  );
}

const TOOL_LABELS: Record<string, TranslationKey> = {
  search_chess_theory: "tool.search_chess_theory",
  read_chess_theory: "tool.read_chess_theory",
  get_opening_book: "tool.get_opening_book",
};

function toolLabel(t: (key: TranslationKey) => string, name: string): string {
  const key = TOOL_LABELS[name];
  return key ? t(key) : name.replace(/_/g, " ");
}

function Reasoning({ text }: { text: string }) {
  const { t } = useApp();
  return (
    <details className="group mt-1.5">
      <summary className="cursor-pointer list-none text-[11px] font-medium text-muted transition-colors hover:text-ink">
        <span className="inline-flex items-center gap-1">
          <span className="transition-transform group-open:rotate-90">▸</span>
          {t("commentary.thoughts")}
        </span>
      </summary>
      <pre className="mt-1.5 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-xl border border-line bg-surface-2 px-3 py-2 font-sans text-[11.5px] leading-relaxed text-muted">
        {text}
      </pre>
    </details>
  );
}

function formatScore(score: { type: "cp" | "mate"; value: number }): string {
  if (score.type === "mate") return `${score.value > 0 ? "+" : "−"}M${Math.abs(score.value)}`;
  const pawns = score.value / 100;
  return `${pawns >= 0 ? "+" : "−"}${Math.abs(pawns).toFixed(2)}`;
}

/** What a classic engine reported: name, depth, evaluation, principal variation. */
function EngineLine({ report }: { report: NonNullable<ChatEntry["engine"]> }) {
  const { t } = useApp();
  const score = report.score;
  const positive = score ? (score.type === "mate" ? score.value > 0 : score.value > 0) : false;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-muted">
        <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-ink-soft">{report.name}</span>
        {report.depth ? (
          <span>
            {t("engine.depthShort")}
            {report.depth}
          </span>
        ) : null}
        {score ? (
          <span
            title={t("engine.eval")}
            className={positive ? "text-good" : score.value === 0 ? "text-muted" : "text-bad"}
          >
            {t("engine.eval")} {formatScore(score)}
          </span>
        ) : null}
        {report.nps ? <span>{Math.round(report.nps / 1000)}k nps</span> : null}
      </div>
      {report.pv.length > 0 ? (
        <p className="break-words font-mono text-[11px] leading-relaxed text-ink-soft">
          <span className="mr-1.5 text-muted">{t("engine.pv")}:</span>
          {report.pv.join(" ")}
        </p>
      ) : null}
    </div>
  );
}

function Bubble({ entry, game }: { entry: ChatEntry; game: GameApi }) {
  const { locale, t } = useApp();
  const isError = entry.state === "error";
  // Older entries have no flag. The legacy agent signaled fallback with a blank comment.
  const isFallback = entry.state === "done" && ("fallback" in entry ? entry.fallback === true : Boolean(entry.san) && !entry.text);
  const hasBody = isError || entry.engine || entry.stopped || isFallback || entry.text || entry.state === "streaming";

  return (
    <div className="rise">
      <Head entry={entry} game={game} />

      {hasBody ? (
        <div
          className={cn(
            "rounded-2xl rounded-tl-lg border px-3.5 py-2.5 text-[12.5px] leading-relaxed",
            isError
              ? "border-bad/25 bg-bad/5 text-bad"
              : "border-line bg-surface-2 text-ink",
          )}
        >
          {isError ? (
            <span className="flex items-start gap-2">
              <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {entry.text}
            </span>
          ) : entry.engine ? (
            <EngineLine report={entry.engine} />
          ) : entry.stopped ? (
            <span className="text-[11.5px] text-muted">{t("commentary.interrupted")}</span>
          ) : isFallback ? (
            <span className="text-[11.5px] text-warn">
              {locale === "fr" ? "Le modèle n’a pas donné de coup légal. Un coup de secours a été joué." : "The model did not give a legal move. A fallback move was played."}
            </span>
          ) : entry.text ? (
            entry.text
          ) : entry.state === "streaming" ? (
            <span className="flex items-center gap-1.5 py-0.5">
              <span className="h-1.5 w-1.5 rounded-full bg-accent breathe" />
              <span className="h-1.5 w-1.5 rounded-full bg-accent breathe [animation-delay:150ms]" />
              <span className="h-1.5 w-1.5 rounded-full bg-accent breathe [animation-delay:300ms]" />
            </span>
          ) : null}
        </div>
      ) : null}

      {entry.tools.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {entry.tools.map((tool, index) => (
            <Badge key={`${tool.name}-${index}`} tone={tool.ok ? "neutral" : "warn"} className="font-mono text-[10px]">
              {toolLabel(t, tool.name)}
              <span className="max-w-[11rem] truncate opacity-70">· {tool.summary}</span>
            </Badge>
          ))}
        </div>
      ) : null}

      {entry.reasoning ? <Reasoning text={entry.reasoning} /> : null}
    </div>
  );
}

export function Commentary({ game }: { game: GameApi }) {
  const { t } = useApp();
  const [draft, setDraft] = useState("");
  const [queued, setQueued] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const entries = game.state.entries;
  const lastLength = entries.at(-1)?.text.length ?? 0;

  useEffect(() => {
    const node = scrollRef.current;
    if (!node || !stickToBottom.current) return;
    node.scrollTop = node.scrollHeight;
  }, [entries.length, lastLength, game.state.thinking]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const value = draft.trim();
    if (!value) return;
    game.nudge(value);
    setDraft("");
    setQueued(true);
    setTimeout(() => setQueued(false), 2600);
  };

  return (
    <Card className="flex h-[min(78vh,760px)] flex-col overflow-hidden lg:h-[calc(100vh-7.5rem)]">
      <div className="flex items-center justify-between border-b border-line px-5 py-4">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              game.state.thinking ? "bg-accent breathe" : "bg-good",
            )}
          />
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.14em] text-muted">
            {t("commentary.title")}
          </h2>
        </div>
        <span className="font-mono text-[10.5px] text-muted">{entries.length}</span>
      </div>

      <div
        ref={scrollRef}
        onScroll={(event) => {
          const node = event.currentTarget;
          stickToBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
        }}
        className="flex-1 space-y-4 overflow-y-auto px-4 py-4"
      >
        {entries.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <div className="mb-3 grid h-11 w-11 place-items-center rounded-2xl border border-line bg-surface-2">
              <img src="/pieces/cburnett/wN.svg" alt="" className="h-6 w-6 opacity-70" />
            </div>
            <p className="max-w-[16rem] text-[12px] leading-relaxed text-muted">{t("commentary.empty")}</p>
          </div>
        ) : (
          entries.map((entry) => <Bubble key={entry.id} entry={entry} game={game} />)
        )}
      </div>

      <form onSubmit={submit} className="border-t border-line p-3">
        <div className="flex items-center gap-2">
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={t("commentary.placeholder")}
            className="h-9 min-w-0 flex-1 rounded-xl border border-line bg-surface-2 px-3 text-[12.5px] text-ink placeholder:text-muted/70 focus:border-accent/50 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
          <Button type="submit" size="icon" variant="primary" disabled={!draft.trim()} aria-label={t("commentary.send")}>
            <SendIcon className="h-4 w-4" />
          </Button>
        </div>
        <p className="mt-1.5 h-3 text-[10.5px] text-muted">
          {queued ? (
            <span className="inline-flex items-center gap-1 text-good">
              <CheckIcon className="h-3 w-3" /> {t("commentary.queued")}
            </span>
          ) : null}
        </p>
      </form>
    </Card>
  );
}
