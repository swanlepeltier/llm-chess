"use client";

/**
 * Left column: who plays which colour, and how the model or engine thinks.
 *
 * Every control writes straight into the settings object owned by `useGame`,
 * which persists it to localStorage — no save button, no lost config.
 *
 * The model and engine pickers are searchable dropdowns: opening one focuses
 * the filter field, so "click then type" is enough to find a model among the
 * hundreds an endpoint exposes.
 */
import { useState, type ReactNode } from "react";
import { ChevronIcon, CpuIcon, DownloadIcon } from "@/components/icons";
import { Combobox, type ComboOption } from "@/components/combobox";
import { Badge, Button, Card, Field, Segmented, Slider, TextInput, Toggle } from "@/components/ui";
import type { GameApi, Preset } from "@/hooks/use-game";
import type { ReasoningLevel, Side } from "@/lib/types";
import { LOCALES, COMMENTARY_LANGUAGES, type Locale, type TranslationKey } from "@/lib/i18n";
import { useApp } from "@/components/providers";
import { cn } from "@/lib/utils";
import { PERSONAS, PERSONA_IDS, personaId } from "@/lib/personas";

const REASONING_LEVELS: ReasoningLevel[] = ["off", "low", "medium", "high"];

export function SideDot({ side, className }: { side: Side; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block h-2.5 w-2.5 rounded-full ring-1",
        side === "w" ? "bg-white ring-black/20" : "bg-[#1b1f27] ring-white/25",
        className,
      )}
    />
  );
}

function Disclosure({ title, children, defaultOpen = false }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-t border-line pt-3">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center justify-between text-[12px] font-medium text-muted transition-colors hover:text-ink"
      >
        {title}
        <ChevronIcon className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
      </button>
      {open ? <div className="mt-3 space-y-3.5">{children}</div> : null}
    </div>
  );
}

/** Small inline reminder shown when the selected engine has no binary yet. */
function EngineMissing({ id, game }: { id: string; game: GameApi }) {
  const { t } = useApp();
  const entry = game.engines?.engines.find((engine) => engine.id === id);
  const progress = game.engineProgress[id];
  const busy = progress && progress.phase !== "error" && progress.phase !== "done";

  if (!entry) {
    return (
      <p className="rounded-xl border border-warn/25 bg-warn/10 px-3 py-2 text-[11px] leading-relaxed text-warn">
        {t("engine.requiresInstall")}
      </p>
    );
  }
  if (entry.installed) return null;

  return (
    <div className="rounded-xl border border-warn/25 bg-warn/10 px-3 py-2.5">
      <p className="text-[11px] leading-relaxed text-warn">
        {entry.unavailableReason
          ? entry.unavailableReason === "unsupported-platform"
            ? t("engine.unsupported")
            : t("engine.unavailable")
          : t("engine.requiresInstall")}
      </p>
      {!entry.unavailableReason ? (
        <Button
          size="sm"
          variant="primary"
          className="mt-2 w-full"
          disabled={Boolean(busy)}
          onClick={() => void game.downloadEngine(id)}
        >
          <DownloadIcon className="h-3.5 w-3.5" />
          {busy
            ? progress?.phase === "download" && progress.total > 0
              ? `${t("engine.downloading")} ${Math.round((progress.received / progress.total) * 100)}%`
              : t("engine.extracting")
            : t("engine.installNow", { name: entry.name })}
        </Button>
      ) : null}
      {progress?.phase === "error" ? (
        <p className="mt-1.5 text-[10.5px] leading-relaxed text-bad">{progress.message}</p>
      ) : null}
    </div>
  );
}

export function PlayerCard({ side, game, onManageEngines }: { side: Side; game: GameApi; onManageEngines?: () => void }) {
  const { locale, t } = useApp();
  const player = game.settings.players[side];
  const llm = player.llm;
  const personality = personaId(llm.persona);
  const personalityLabel = locale === "fr" ? "Personnalité" : "Personality";
  const engine = player.engine;
  const modelList = game.models.length ? game.models : FALLBACK_MODELS;
  const engineList = game.engines?.engines ?? [];
  const engineEntry = engineList.find((item) => item.id === engine.id);

  const modelOptions: ComboOption[] = modelList.map((model) => ({ value: model, label: model }));

  const engineOptions: ComboOption[] = [...engineList]
    .sort((a, b) => Number(b.installed) - Number(a.installed) || a.name.localeCompare(b.name))
    .map((item) => ({
      value: item.id,
      label: item.name,
      hint: item.version === "—" ? undefined : item.version,
      right: item.installed
        ? t("engine.installed")
        : item.sizeMb
          ? t("engine.downloadSize", { n: item.sizeMb })
          : t("engine.notInstalled"),
      rightTone: item.installed ? "good" : "muted",
      disabled: Boolean(item.unavailableReason) && !item.installed,
    }));

  const changeKind = (kind: "human" | "llm" | "engine") => {
    const patch: Parameters<GameApi["updatePlayer"]>[1] = { kind };
    const defaultLabels = [
      "",
      t("commentary.you"),
      t("players.human"),
      t("players.llm"),
      t("players.engine"),
    ];
    if (defaultLabels.includes(player.label)) {
      if (kind === "human") patch.label = side === "w" ? t("commentary.you") : t("players.human");
      else if (kind === "llm") patch.label = t("players.llm");
      else patch.label = engineEntry?.name ?? t("players.engine");
    }
    game.updatePlayer(side, patch);
  };

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <SideDot side={side} />
          <h3 className="text-[15px] font-semibold tracking-tight text-ink">
            {side === "w" ? t("players.white") : t("players.black")}
          </h3>
        </div>
        <span className="font-mono text-[11px] uppercase tracking-wider text-muted">
          {side === "w" ? "♔" : "♚"}
        </span>
      </div>

      <Segmented
        ariaLabel={side === "w" ? t("players.white") : t("players.black")}
        value={player.kind}
        onChange={changeKind}
        options={[
          { value: "human" as const, label: t("players.human") },
          { value: "llm" as const, label: t("players.llm") },
          { value: "engine" as const, label: t("players.engine") },
        ]}
        size="md"
      />

      {player.kind === "llm" ? (
        <div className="mt-4 space-y-4">
          <Field label={t("players.model")}>
            <Combobox
              value={llm.model}
              options={modelOptions}
              onChange={(model) => game.updateLlm(side, { model })}
              onOpen={() => void game.refreshModels()}
              allowCustom
              placeholder={t("game.noModel")}
              ariaLabel={t("players.model")}
            />
          </Field>

          <Field label={personalityLabel}>
            <select
              aria-label={personalityLabel}
              aria-describedby={`personality-${side}-description`}
              value={personality}
              onChange={(event) => game.updateLlm(side, { persona: personaId(event.target.value) })}
              className="w-full rounded-xl border border-line bg-surface-2 px-3 py-2 text-[13px] text-ink focus:border-accent/50 focus:outline-none focus:ring-2 focus:ring-accent/20"
            >
              {PERSONA_IDS.map((id) => <option key={id} value={id}>{PERSONAS[id].copy[locale].name}</option>)}
            </select>
            <p id={`personality-${side}-description`} className="mt-1 text-[11px] leading-relaxed text-muted">
              {PERSONAS[personality].copy[locale].description}
            </p>
          </Field>

          <Field label={t("players.reasoning")}>
            <Segmented
              value={llm.reasoning}
              onChange={(reasoning) => game.updateLlm(side, { reasoning })}
              options={REASONING_LEVELS.map((level) => ({
                value: level,
                label: t(`reasoning.${level}`),
              }))}
            />
          </Field>

          <Field label={t("players.language")}>
            <select
              value={llm.commentaryLanguage}
              onChange={(event) => game.updateLlm(side, { commentaryLanguage: event.target.value })}
              className="w-full appearance-none rounded-xl border border-line bg-surface-2 px-3 py-2 text-[13px] text-ink focus:border-accent/50 focus:outline-none focus:ring-2 focus:ring-accent/20"
            >
              {COMMENTARY_LANGUAGES.map((language) => (
                <option key={language} value={language}>
                  {language}
                </option>
              ))}
            </select>
          </Field>

          <div className="space-y-3.5">
            <Toggle
              checked={llm.docsAccess}
              onChange={(docsAccess) => game.updateLlm(side, { docsAccess })}
              label={t("players.docs")}
              hint={t("players.docsHint")}
            />
            <Toggle
              checked={llm.openingBook}
              onChange={(openingBook) => game.updateLlm(side, { openingBook })}
              label={t("players.book")}
              hint={t("players.bookHint")}
            />
          </div>

          <Disclosure title={t("players.advanced")}>
            <Slider
              label={t("players.temperature")}
              value={llm.temperature}
              min={0}
              max={1.5}
              step={0.05}
              display={llm.temperature.toFixed(2)}
              onChange={(temperature) => game.updateLlm(side, { temperature })}
            />
            <Slider
              label={t("players.maxTokens")}
              value={llm.maxTokens}
              min={512}
              max={32000}
              step={256}
              display={String(llm.maxTokens)}
              onChange={(maxTokens) => game.updateLlm(side, { maxTokens })}
            />
            <Toggle
              checked={llm.structuredOutput !== "off"}
              onChange={(on) => game.updateLlm(side, { structuredOutput: on ? "auto" : "off" })}
              label={t("players.structured")}
              hint={t("players.structuredHint")}
            />
            <Field label={t("players.custom")}>
              <TextInput
                value={player.label}
                onChange={(event) => game.updatePlayer(side, { label: event.target.value })}
                placeholder={side === "w" ? "White" : "Black"}
              />
            </Field>
          </Disclosure>
        </div>
      ) : player.kind === "engine" ? (
        <div className="mt-4 space-y-4">
          <Field label={t("engine.pick")}>
            <Combobox
              value={engine.id}
              options={engineOptions}
              onChange={(id) => {
                game.updateEngine(side, { id });
                const next = engineList.find((item) => item.id === id);
                if (next && (player.label === "" || player.label === engineEntry?.name)) {
                  game.updatePlayer(side, { label: next.name });
                }
              }}
              onOpen={() => void game.refreshEngines()}
              placeholder={t("engine.pick")}
              ariaLabel={t("engine.pick")}
              emptyHint={t("engine.empty")}
            />
          </Field>

          {engine.id ? <EngineMissing id={engine.id} game={game} /> : null}

          <Slider
            label={t("engine.movetime")}
            value={engine.movetime}
            min={200}
            max={5000}
            step={100}
            display={`${engine.movetime} ${t("engine.movetimeUnit")}`}
            onChange={(movetime) => game.updateEngine(side, { movetime })}
          />

          {engineEntry?.elo ? (
            <>
              <Toggle
                checked={engine.elo > 0}
                onChange={(on) =>
                  game.updateEngine(side, { elo: on ? Math.round((engineEntry.elo!.min + engineEntry.elo!.max) / 2) : 0 })
                }
                label={t("engine.elo")}
                hint={`${engineEntry.elo.min} – ${engineEntry.elo.max}`}
              />
              {engine.elo > 0 ? (
                <Slider
                  label={t("engine.strength")}
                  value={engine.elo}
                  min={engineEntry.elo.min}
                  max={engineEntry.elo.max}
                  step={10}
                  display={`${engine.elo} Elo`}
                  onChange={(elo) => game.updateEngine(side, { elo })}
                />
              ) : (
                <Badge tone="good">{t("engine.fullStrength")}</Badge>
              )}
            </>
          ) : null}

          <Disclosure title={t("players.advanced")}>
            <Slider
              label={t("engine.depth")}
              value={engine.depth}
              min={0}
              max={40}
              step={1}
              display={engine.depth > 0 ? String(engine.depth) : t("engine.depthAuto")}
              onChange={(depth) => game.updateEngine(side, { depth })}
            />
            <Slider
              label={t("engine.threads")}
              value={engine.threads}
              min={1}
              max={16}
              step={1}
              display={String(engine.threads)}
              onChange={(threads) => game.updateEngine(side, { threads })}
            />
            <Slider
              label={t("engine.hash")}
              value={engine.hashMb}
              min={16}
              max={2048}
              step={16}
              display={`${engine.hashMb} MB`}
              onChange={(hashMb) => game.updateEngine(side, { hashMb })}
            />
            <Field label={t("players.custom")}>
              <TextInput
                value={player.label}
                onChange={(event) => game.updatePlayer(side, { label: event.target.value })}
                placeholder="Stockfish"
              />
            </Field>
          </Disclosure>

          <button
            type="button"
            onClick={onManageEngines}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-2 py-2 text-[11.5px] font-medium text-muted transition-colors hover:border-line-strong hover:text-ink"
          >
            <CpuIcon className="h-3.5 w-3.5" />
            {t("engine.manage")}
          </button>
        </div>
      ) : (
        <p className="mt-4 text-[12px] leading-relaxed text-muted">{t("app.subtitle")}</p>
      )}
    </Card>
  );
}

const PRESETS: {
  id: Preset;
  key:
    | "players.preset.llmVsLlm"
    | "players.preset.humanVsLlm"
    | "players.preset.humanVsHuman"
    | "players.preset.humanVsEngine"
    | "players.preset.llmVsEngine"
    | "players.preset.engineVsEngine";
}[] = [
  { id: "humanVsLlm", key: "players.preset.humanVsLlm" },
  { id: "llmVsLlm", key: "players.preset.llmVsLlm" },
  { id: "humanVsEngine", key: "players.preset.humanVsEngine" },
  { id: "humanVsHuman", key: "players.preset.humanVsHuman" },
  { id: "llmVsEngine", key: "players.preset.llmVsEngine" },
  { id: "engineVsEngine", key: "players.preset.engineVsEngine" },
];

export function Presets({ game }: { game: GameApi }) {
  const { t } = useApp();
  const kinds = [game.settings.players.w.kind, game.settings.players.b.kind];
  const bothHuman = kinds.every((kind) => kind === "human");
  const bothLlm = kinds.every((kind) => kind === "llm");
  const bothEngine = kinds.every((kind) => kind === "engine");
  const humanAndEngine = kinds.includes("human") && kinds.includes("engine");
  const modelAndEngine = kinds.includes("llm") && kinds.includes("engine");
  const active: Preset | null = bothHuman
    ? "humanVsHuman"
    : bothLlm
      ? "llmVsLlm"
      : bothEngine
        ? "engineVsEngine"
        : humanAndEngine
          ? "humanVsEngine"
          : modelAndEngine
            ? "llmVsEngine"
            : "humanVsLlm";

  return (
    <Card className="p-2.5">
      <div className="grid grid-cols-2 gap-1">
        {PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => game.applyPreset(preset.id)}
            className={cn(
              "flex h-11 items-center justify-center rounded-2xl px-1.5 text-center text-[10.5px] font-medium leading-[1.15] transition-colors",
              active === preset.id
                ? "bg-accent-soft text-accent"
                : "text-muted hover:bg-surface-2 hover:text-ink",
            )}
          >
            {t(preset.key as TranslationKey)}
          </button>
        ))}
      </div>
    </Card>
  );
}

export function LocaleSwitch() {
  const { locale, setLocale, t } = useApp();
  return (
    <Field label={t("settings.language")}>
      <div className="grid grid-cols-2 gap-2">
        {LOCALES.map((option) => (
          <Button
            key={option.value}
            variant={locale === option.value ? "primary" : "secondary"}
            size="sm"
            onClick={() => setLocale(option.value as Locale)}
          >
            {option.label}
          </Button>
        ))}
      </div>
    </Field>
  );
}

/** Shown in the model dropdown before the endpoint answers. */
const FALLBACK_MODELS = [
  "openai/gpt-5",
  "openai/gpt-5-mini",
  "anthropic/claude-sonnet-5",
  "anthropic/claude-opus-5",
  "google/gemini-3-pro",
  "deepseek/deepseek-v4",
  "qwen/qwen3-235b-a22b",
  "meta-llama/llama-4-70b-instruct",
  "mistralai/mistral-large",
];
