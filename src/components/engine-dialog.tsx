"use client";

/**
 * Engines panel — the only place that downloads a chess engine.
 *
 * The catalog comes from the server (`/api/engine`), which knows which
 * binaries exist for this platform and whether one is already installed. The
 * repository never carries an engine: the download lands in the user's data
 * directory, and the panel says so.
 */
import { Badge, Button, Modal } from "@/components/ui";
import { CheckIcon, CpuIcon, DownloadIcon, TrashIcon } from "@/components/icons";
import { useApp } from "@/components/providers";
import type { GameApi } from "@/hooks/use-game";
import type { EngineCatalogEntry } from "@/lib/types";
import { DICTIONARIES, translate, type TranslationKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";

function blurbFor(locale: "fr" | "en", entry: EngineCatalogEntry): string {
  const key = `engine.blurb.${entry.id}` as TranslationKey;
  if (key in DICTIONARIES[locale]) return translate(locale, key);
  return entry.blurb || translate(locale, "engine.blurb.local");
}

function ProgressBar({ percent, label }: { percent: number; label: string }) {
  return (
    <div className="w-full">
      <div className="mb-1 flex items-center justify-between text-[10.5px] text-muted">
        <span>{label}</span>
        <span className="font-mono">{Math.round(percent)}%</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-200"
          style={{ width: `${Math.max(2, Math.min(100, percent))}%` }}
        />
      </div>
    </div>
  );
}

function EngineRow({ entry, game }: { entry: EngineCatalogEntry; game: GameApi }) {
  const { t, locale } = useApp();
  const progress = game.engineProgress[entry.id];
  const busy = progress && (progress.phase === "download" || progress.phase === "extract" || progress.phase === "probe");
  const percent = progress && progress.total > 0 ? (progress.received / progress.total) * 100 : 0;
  const unavailable = entry.unavailableReason;

  const phaseLabel = progress
    ? progress.phase === "download"
      ? t("engine.downloading")
      : progress.phase === "extract"
        ? t("engine.extracting")
        : progress.phase === "probe"
          ? t("engine.probing")
          : ""
    : "";

  return (
    <div className="rounded-2xl border border-line bg-surface p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="text-[13.5px] font-semibold tracking-tight text-ink">{entry.name}</h3>
            <span className="font-mono text-[10.5px] text-muted">{entry.version}</span>
            {entry.installed ? (
              <Badge tone="good">
                <CheckIcon className="h-2.5 w-2.5" />
                {entry.manual ? t("engine.manual") : t("engine.installed")}
              </Badge>
            ) : unavailable ? (
              <Badge tone="warn">
                {unavailable === "unsupported-platform" ? t("engine.unsupported") : t("engine.unavailable")}
              </Badge>
            ) : (
              <Badge tone="neutral">
                {entry.sizeMb ? t("engine.downloadSize", { n: entry.sizeMb }) : t("engine.notInstalled")}
              </Badge>
            )}
          </div>
          <p className="mt-1 max-w-[42rem] text-[11.5px] leading-relaxed text-muted">{blurbFor(locale, entry)}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-muted">
            <span>
              {t("engine.by")} {entry.author}
            </span>
            <span className="text-line-strong">·</span>
            <span className="font-mono">{entry.license}</span>
            {entry.homepage ? (
              <>
                <span className="text-line-strong">·</span>
                <a
                  href={entry.homepage}
                  target="_blank"
                  rel="noreferrer"
                  className="underline decoration-line-strong underline-offset-2 transition-colors hover:text-ink"
                >
                  {new URL(entry.homepage).host}
                </a>
              </>
            ) : null}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {entry.installed ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (window.confirm(t("engine.removeConfirm"))) void game.deleteEngine(entry.id);
              }}
              title={t("engine.remove")}
            >
              <TrashIcon className="h-3.5 w-3.5" />
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              disabled={Boolean(unavailable) || Boolean(busy)}
              onClick={() => void game.downloadEngine(entry.id)}
            >
              <DownloadIcon className="h-3.5 w-3.5" />
              {t("engine.download")}
            </Button>
          )}
        </div>
      </div>

      {busy || progress?.phase === "error" ? (
        <div className="mt-2.5">
          {progress?.phase === "error" ? (
            <p className="text-[11px] leading-relaxed text-bad">{progress.message}</p>
          ) : (
            <ProgressBar
              percent={progress?.phase === "download" ? percent : 100}
              label={phaseLabel}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}

export function EngineDialog({
  open,
  onClose,
  game,
}: {
  open: boolean;
  onClose: () => void;
  game: GameApi;
}) {
  const { t } = useApp();
  const engines = game.engines?.engines ?? [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("engine.title")}
      subtitle={t("engine.subtitle")}
      width="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={() => void game.refreshEngines()}>
            {t("engine.refresh")}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t("nav.close")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 text-[11px] text-muted">
          <span className="flex items-center gap-1.5">
            <CpuIcon className="h-3.5 w-3.5" />
            {t("engine.dir")}
          </span>
          <span className="max-w-[24rem] truncate font-mono text-[10.5px] text-ink-soft" title={game.engines?.dir}>
            {game.engines?.dir ?? "…"}
          </span>
        </div>

        {game.enginesError ? (
          <p className="rounded-xl border border-bad/25 bg-bad/5 px-3.5 py-2.5 text-[11.5px] text-bad">
            {game.enginesError}
          </p>
        ) : null}

        <div className={cn("space-y-2.5", engines.length === 0 && "hidden")}>
          {engines.map((entry) => (
            <EngineRow key={entry.id} entry={entry} game={game} />
          ))}
        </div>

        {engines.length === 0 ? (
          <p className="rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-[12px] leading-relaxed text-muted">
            {t("engine.empty")}
          </p>
        ) : null}

        <p className="text-[10.5px] leading-relaxed text-muted">{t("engine.repoNote")}</p>
      </div>
    </Modal>
  );
}
