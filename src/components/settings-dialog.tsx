"use client";

/**
 * Connection settings.
 *
 * The key is kept in localStorage on purpose: the app is meant to run locally or
 * be self-hosted with `LLM_CHESS_API_KEY`, never to collect credentials.
 */
import { useState } from "react";
import { Button, Field, Modal, TextInput, inputClass } from "@/components/ui";
import { LocaleSwitch } from "@/components/player-panel";
import { useApp } from "@/components/providers";
import type { GameApi } from "@/hooks/use-game";
import { Badge } from "@/components/ui";
import { BookIcon } from "@/components/icons";

const boards = [
  ["royal", "Bleu roi", "Royal blue"],
  ["sage", "Sauge", "Sage"],
  ["walnut", "Noyer", "Walnut"],
  ["slate", "Ardoise", "Slate"],
  ["iris", "Iris", "Iris"],
] as const;

function Appearance() {
  const { locale, theme, toggleTheme } = useApp();
  const fr = locale === "fr";
  const [selected, setSelected] = useState(() => document.documentElement.dataset.board ?? "royal");
  return (
    <section className="space-y-3 border-b border-line pb-5">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">{fr ? "Apparence" : "Appearance"}</h3>
        <Button size="sm" onClick={toggleTheme} aria-pressed={theme === "dark"}>
          {fr ? "Mode sombre" : "Dark mode"} · {theme === "dark" ? (fr ? "Activé" : "On") : (fr ? "Désactivé" : "Off")}
        </Button>
      </div>
      <fieldset className="board-picker">
        <legend className="mb-2 text-sm text-ink-soft">{fr ? "Thème du plateau" : "Board theme"}</legend>
        <div className="grid grid-cols-2 gap-2 min-[400px]:grid-cols-3 sm:grid-cols-5">
          {boards.map(([id, french, english]) => (
            <button key={id} type="button" aria-pressed={selected === id}
              className="rounded-lg border border-line py-2 text-xs font-medium hover:border-accent"
              onClick={() => {
                document.documentElement.dataset.board = id;
                setSelected(id);
                try { localStorage.setItem("llmchess.board", id); } catch { /* session only */ }
              }}>
              <span aria-hidden="true" className="board-swatch" data-board={id} />
              {fr ? french : english}
            </button>
          ))}
        </div>
      </fieldset>
    </section>
  );
}

export function SettingsDialog({
  open,
  onClose,
  game,
}: {
  open: boolean;
  onClose: () => void;
  game: GameApi;
}) {
  const { t } = useApp();
  const connection = game.settings.connection;
  const [headersText, setHeadersText] = useState(
    connection.headers ? JSON.stringify(connection.headers, null, 2) : "",
  );
  const [headersError, setHeadersError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const serverKey = game.server?.serverKeyConfigured ?? false;

  const saveHeaders = (value: string) => {
    setHeadersText(value);
    if (!value.trim()) {
      game.updateConnection({ headers: undefined });
      setHeadersError(null);
      return;
    }
    try {
      const parsed = JSON.parse(value) as Record<string, unknown>;
      const headers = Object.fromEntries(
        Object.entries(parsed)
          .filter(([, v]) => typeof v === "string")
          .map(([k, v]) => [k, String(v)]),
      );
      game.updateConnection({ headers });
      setHeadersError(null);
    } catch {
      setHeadersError("Invalid JSON");
    }
  };

  const test = async () => {
    setLoading(true);
    await game.refreshModels();
    setLoading(false);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("nav.settings")}
      footer={
        <>
          <Button variant="secondary" onClick={test} disabled={loading}>
            {loading ? t("settings.modelsLoading") : t("settings.models")}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t("nav.close")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Appearance />
        <h3 className="font-semibold">{t("settings.title")}</h3>
        <Field label={t("settings.baseUrl")}>
          <TextInput
            value={connection.baseUrl}
            onChange={(event) => game.updateConnection({ baseUrl: event.target.value })}
            placeholder="https://openrouter.ai/api/v1"
            spellCheck={false}
            autoComplete="off"
            className="font-mono text-[12px]"
          />
        </Field>

        {serverKey ? (
          <div className="rounded-xl border border-good/25 bg-good/5 px-3.5 py-3 text-[12px] text-good">
            {t("settings.serverKey")}
          </div>
        ) : (
          <Field label={t("settings.apiKey")} hint={t("settings.apiKeyHint")}>
            <TextInput
              type="password"
              value={connection.apiKey}
              onChange={(event) => game.updateConnection({ apiKey: event.target.value })}
              placeholder="sk-…"
              autoComplete="off"
              spellCheck={false}
              className="font-mono text-[12px]"
            />
          </Field>
        )}

        {game.server?.accessTokenRequired ? (
          <Field label={t("settings.accessToken")} hint={t("settings.accessTokenHint")}>
            <TextInput
              type="password"
              value={game.settings.accessToken}
              onChange={(event) => game.updateAccessToken(event.target.value)}
              placeholder="token…"
              autoComplete="off"
              spellCheck={false}
              className="font-mono text-[12px]"
            />
          </Field>
        ) : null}

        <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-3.5 py-2.5">
          <span className="text-[12px] text-muted">
            {game.models.length > 0 ? `${game.models.length} models` : t("settings.test")}
          </span>
          <div className="flex items-center gap-2">
            {game.modelsError ? (
              <Badge tone="warn" className="max-w-[16rem] truncate">
                {game.modelsError}
              </Badge>
            ) : game.models.length > 0 ? (
              <Badge tone="good">{t("settings.testOk")}</Badge>
            ) : null}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-3.5 py-2.5">
          <span className="flex items-center gap-2 text-[12px] text-muted">
            <BookIcon className="h-3.5 w-3.5" />
            {t("kb.title")}
          </span>
          <Badge tone={game.server?.knowledge.available ? "good" : "warn"}>
            {game.server?.knowledge.available
              ? `${game.server.knowledge.topics} ${t("kb.ready")}`
              : t("kb.missing")}
          </Badge>
        </div>

        <details className="rounded-xl border border-line bg-surface-2 px-3.5 py-2.5">
          <summary className="cursor-pointer text-[12px] font-medium text-muted">
            {t("settings.headers")}
          </summary>
          <textarea
            value={headersText}
            onChange={(event) => saveHeaders(event.target.value)}
            rows={3}
            spellCheck={false}
            placeholder='{"HTTP-Referer":"https://example.com"}'
            className={`${inputClass} mt-2 font-mono text-[11.5px]`}
          />
          {headersError ? <p className="mt-1 text-[11px] text-bad">{headersError}</p> : null}
        </details>

        <LocaleSwitch />

        <p className="text-[10.5px] leading-relaxed text-muted">{t("settings.privacy")}</p>
      </div>
    </Modal>
  );
}
