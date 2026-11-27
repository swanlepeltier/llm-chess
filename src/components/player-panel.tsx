"use client";

/**
 * Left column: who plays which colour, and how the model thinks.
 *
 * Every control writes straight into the settings object owned by `useGame`,
 * which persists it to localStorage — no save button, no lost config.
 */
import { useState, type ReactNode } from "react";
import { ChevronIcon } from "@/components/icons";
import { Button, Card, Field, Segmented, Slider, TextInput, Toggle } from "@/components/ui";
import type { GameApi, Preset } from "@/hooks/use-game";
import type { ReasoningLevel, Side } from "@/lib/types";
import { LOCALES, COMMENTARY_LANGUAGES, type Locale } from "@/lib/i18n";
import { useApp } from "@/components/providers";
import { cn } from "@/lib/utils";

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

export function PlayerCard({ side, game }: { side: Side; game: GameApi }) {
  const { t } = useApp();
  const player = game.settings.players[side];
  const llm = player.llm;
  const modelList = game.models.length ? game.models : FALLBACK_MODELS;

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
        onChange={(kind) => game.updatePlayer(side, { kind })}
        options={[
          { value: "human" as const, label: t("players.human") },
          { value: "llm" as const, label: t("players.llm") },
        ]}
        size="md"
      />

      {player.kind === "llm" ? (
        <div className="mt-4 space-y-4">
          <Field label={t("players.model")}>
            <input
              list={`models-${side}`}
              value={llm.model}
              onChange={(event) => game.updateLlm(side, { model: event.target.value })}
              placeholder="openai/gpt-5-mini"
              spellCheck={false}
              className="w-full rounded-xl border border-line bg-surface-2 px-3 py-2 font-mono text-[12px] text-ink placeholder:text-muted/60 focus:border-accent/50 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
            <datalist id={`models-${side}`}>
              {modelList.map((model) => (
                <option key={model} value={model} />
              ))}
            </datalist>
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
            <Field label={t("players.model")}>
              <TextInput
                value={player.label}
                onChange={(event) => game.updatePlayer(side, { label: event.target.value })}
                placeholder={side === "w" ? "White" : "Black"}
              />
            </Field>
          </Disclosure>
        </div>
      ) : (
        <p className="mt-4 text-[12px] leading-relaxed text-muted">{t("app.subtitle")}</p>
      )}
    </Card>
  );
}

const PRESETS: { id: Preset; key: "players.preset.llmVsLlm" | "players.preset.humanVsLlm" | "players.preset.humanVsHuman" }[] = [
  { id: "humanVsLlm", key: "players.preset.humanVsLlm" },
  { id: "llmVsLlm", key: "players.preset.llmVsLlm" },
  { id: "humanVsHuman", key: "players.preset.humanVsHuman" },
];

export function Presets({ game }: { game: GameApi }) {
  const { t } = useApp();
  const bothHuman =
    game.settings.players.w.kind === "human" && game.settings.players.b.kind === "human";
  const bothLlm = game.settings.players.w.kind === "llm" && game.settings.players.b.kind === "llm";
  const active: Preset = bothHuman ? "humanVsHuman" : bothLlm ? "llmVsLlm" : "humanVsLlm";

  return (
    <Card className="p-2.5">
      <div className="grid grid-cols-3 gap-1">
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
            {t(preset.key)}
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

/** Shown in the model datalist before the endpoint answers. */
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
