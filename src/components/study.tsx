"use client";
import { useState, useMemo, useEffect, useRef } from "react";
import { Chess } from "chess.js";
import { Board } from "./board";
import { useApp } from "./providers";
import type { GameApi } from "@/hooks/use-game";
import { applyMove, kingSquare, statusOf } from "@/lib/chess";
import {
  type Study,
  type Line,
  terminalLine,
  grade,
  score,
  display,
} from "@/lib/study";

type Message = { role: "user" | "assistant"; content: string; lines?: Line[] };
type Props = {
  visible: boolean;
  game: GameApi;
  study: Study;
  openEngines: () => void;
  openSettings: () => void;
  reset: () => void;
  archive: (pgn: string) => void;
};
function replay(study: Study, ply: number) {
  const chess = new Chess(study.startFen);
  for (const step of study.steps.slice(0, ply)) chess.move(step.uci);
  return chess;
}
export function Academy({
  visible,
  game,
  study,
  openEngines,
  openSettings,
  reset,
  archive,
}: Props) {
  const { locale, t } = useApp();
  const tr = (fr: string, en: string) => (locale === "fr" ? fr : en);
  const [record, setRecord] = useState(study);
  const [ply, setPly] = useState(0);
  const [guided, setGuided] = useState(!study.steps.length);
  const [side, setSide] = useState<"w" | "b">("w");
  const [flip, setFlip] = useState(false);
  const [results, setResults] = useState<Record<number, Line[]>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [trial, setTrial] = useState("");
  const [preview, setPreview] = useState<{ line: Line; n: number } | null>(
    null,
  );
  const [threads, setThreads] = useState<Record<number, Message[]>>({});
  const [question, setQuestion] = useState("");
  const [model, setModel] = useState(
    game.settings.players.b.llm.model || game.settings.players.w.llm.model,
  );
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), [visible]);
  const chess = useMemo(() => replay(record, ply), [record, ply]);
  const fen = chess.fen();
  const steps = record.steps;
  const pos = useMemo(() => {
    const c = new Chess(fen);
    if (preview)
      for (const m of preview.line.uci.slice(0, preview.n)) c.move(m);
    return c;
  }, [fen, preview]);
  const last = preview ? preview.line.uci[preview.n - 1] : steps[ply - 1]?.uci;
  const lines = results[ply] ?? [];
  const messages = threads[ply] ?? [];
  const installed = game.engines?.engines.some(
    (e) => e.id === "stockfish" && e.installed,
  );
  const terminal = terminalLine(chess);
  const over = !!terminal || record.result !== "*";
  const claims =
    guided && !over && ply === steps.length
      ? statusOf(fen, chess.history(), record.startFen).drawClaims
      : undefined;
  const labels =
    locale === "fr"
      ? ["Meilleur", "Bon", "Imprécision", "Erreur", "Gaffe"]
      : ["Best", "Good", "Inaccuracy", "Mistake", "Blunder"];
  const grades = steps.map((s, i) =>
    results[i]?.[0] && results[i + 1]?.[0]
      ? grade(results[i][0], results[i + 1][0], s)
      : undefined,
  );
  const count = grades.filter((v) => v !== undefined).length;
  function cancel() {
    job.current?.abort();
    job.current = null;
    setBusy("");
  }
  function go(i: number) {
    setPly(i);
    setPreview(null);
    setTrial("");
    setError("");
    setQuestion("");
  }
  function start(name: string, fn: (signal: AbortSignal) => Promise<void>) {
    cancel();
    const ctrl = new AbortController();
    job.current = ctrl;
    setBusy(name);
    setError("");
    void fn(ctrl.signal)
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(String(e.message));
      })
      .finally(() => {
        if (job.current === ctrl) {
          job.current = null;
          setBusy("");
        }
      });
  }
  async function request(
    i: number,
    signal: AbortSignal,
    deep = false,
    chat?: Message[],
    source = record,
  ) {
    const res = await fetch("/api/study/" + (chat ? "chat" : "analyze"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(game.settings.accessToken
          ? { "x-llm-chess-token": game.settings.accessToken }
          : {}),
      },
      body: JSON.stringify({
        startFen: source.startFen,
        moves: source.steps.slice(0, i).map((s) => s.uci),
        deep,
        ...(chat
          ? {
              model,
              locale,
              connection: game.settings.connection,
              messages: chat.slice(-8).map(({ role, content }) => ({
                role,
                content: content.slice(0, 1800),
              })),
            }
          : {}),
      }),
      signal,
    });
    const data = await res.json();
    signal.throwIfAborted();
    if (!res.ok || !data.lines) throw Error(data.error || res.statusText);
    return data as { lines: Line[]; text: string };
  }
  async function analyze(
    i: number,
    signal: AbortSignal,
    deep = false,
    source = record,
  ) {
    const c = replay(source, i);
    const end = terminalLine(c);
    const value = end
      ? [end]
      : (await request(i, signal, deep, undefined, source)).lines;
    signal.throwIfAborted();
    if (!value.length)
      throw Error("Stockfish: " + tr("aucune variante", "no variation"));
    setResults((old) => ({ ...old, [i]: value }));
    return value;
  }
  function review() {
    start("review", async (signal) => {
      for (let i = 0; i <= steps.length; i++) {
        if (!results[i]) await analyze(i, signal);
      }
    });
  }
  function add(source: Study, uci: string, human = side) {
    const move = applyMove(source.steps.at(-1)?.fen ?? source.startFen, uci);
    if (!move) throw Error("Illegal move");
    const next = { ...source, steps: [...source.steps, move] };

    go(next.steps.length);
    const c = replay(next, next.steps.length);
    c.setHeader("White", human === "w" ? "Human" : "Stockfish");
    c.setHeader("Black", human === "b" ? "Human" : "Stockfish");
    const status = statusOf(c.fen(), c.history(), source.startFen);
    const autoDraw =
      status.drawClaims?.length &&
      (c.turn() !== human || game.settings.autoClaimDraw);
    c.setHeader("Result", autoDraw ? "1/2-1/2" : status.result);
    archive(c.pgn());
    next.result = c.getHeaders().Result;
    setRecord(next);
    return next;
  }
  function reply(source: Study, human = side) {
    start("play", async (signal) => {
      const i = source.steps.length;
      if (source.result !== "*") return;
      const [best] = await analyze(i, signal, true, source);
      signal.throwIfAborted();
      add(source, best.uci[0], human);
    });
  }
  function play(uci: string) {
    if (guided) {
      reply(add(record, uci));
      return;
    }
    setTrial(uci);
    if (!results[ply])
      start("position", async (s) => {
        await analyze(ply, s);
      });
  }
  function ask() {
    const next: Message[] = [
      ...messages,
      { role: "user", content: question.trim() },
    ];
    start("chat", async (signal) => {
      const context = next.slice();
      if (current && !guided) {
        context[context.length - 1] = {
          role: "user",
          content: `Played: ${current.san}. ${question.trim()}`,
        };
      }
      const data = await request(ply, signal, true, context);
      setThreads((old) => ({
        ...old,
        [ply]: [
          ...next,
          { role: "assistant", content: data.text, lines: data.lines },
        ],
      }));
      setQuestion("");
    });
  }
  function variations(list: Line[]) {
    return list
      .filter((l) => l.uci.length)
      .map((l) => (
        <button
          disabled={busy === "play"}
          className="variation"
          key={l.uci.join(" ")}
          onClick={() => {
            setTrial("");
            setPreview({ line: l, n: 1 });
          }}
        >
          <b>{display(l)}</b>
          <span>{l.san.join(" ")}</span> ▷
        </button>
      ));
  }
  const trialMove = trial ? applyMove(fen, trial) : null;
  const atEnd = ply === steps.length;
  const engineTurn = guided && atEnd && !over && chess.turn() !== side;
  const current = steps[ply];
  const gradeHere = grades[ply];
  const showTrial = !!trial && trial !== "?";
  const graph = Array.from(
    { length: steps.length + 1 },
    (_, i) => results[i]?.[0],
  );
  const x = (i: number) => (i * 300) / Math.max(steps.length, 1);
  const y = (l: Line) => 40 - 36 * Math.tanh(score(l) / 500);
  return (
    <div className="desk">
      <section className="stage">
        <div className="row">
          <button onClick={reset}>‹ {tr("Apprendre", "Learn")}</button>
          <strong className="truncate">
            {record.title === "? / ?"
              ? tr("Blancs / Noirs", "White / Black")
              : record.title}
          </strong>
          <button onClick={() => setFlip(!flip)}>
            {tr("Retourner", "Flip")}
          </button>
        </div>
        <Board
          fen={trialMove?.fen ?? pos.fen()}
          orientation={flip ? "b" : "w"}
          interactive={
            !preview &&
            !busy &&
            (guided ? atEnd && !over && !engineTurn : trial === "?")
          }
          lastMove={
            last && !trialMove
              ? { from: last.slice(0, 2), to: last.slice(2, 4) }
              : null
          }
          checkSquare={
            !trialMove && pos.isCheck()
              ? kingSquare(pos.fen(), pos.turn())
              : null
          }
          onMove={(m) => play(m.from + m.to + (m.promotion ?? ""))}
          ariaLabel={t("board.label")}
        />
        {preview ? (
          <div className="row">
            <button onClick={() => setPreview(null)}>
              {tr("Quitter la variante", "Exit line")}
            </button>
            <button
              disabled={preview.n === 1}
              onClick={() => setPreview({ ...preview, n: preview.n - 1 })}
            >
              ◀
            </button>
            <strong>
              {preview.line.san[preview.n - 1]} ({preview.n}/
              {preview.line.san.length})
            </strong>
            <button
              disabled={preview.n === preview.line.uci.length}
              onClick={() => setPreview({ ...preview, n: preview.n + 1 })}
            >
              ▶
            </button>
          </div>
        ) : (
          <div className="row">
            <button disabled={!ply || !!busy} onClick={() => go(0)}>
              Ⅰ◀
            </button>
            <button disabled={!ply || !!busy} onClick={() => go(ply - 1)}>
              ◀
            </button>
            <strong>
              {steps[ply - 1]?.san ?? tr("Départ", "Start")} · {ply}/
              {steps.length}
            </strong>
            <button disabled={atEnd || !!busy} onClick={() => go(ply + 1)}>
              ▶
            </button>
            <button disabled={atEnd || !!busy} onClick={() => go(steps.length)}>
              ▶Ⅰ
            </button>
          </div>
        )}
        {claims?.map((claim) => (
          <button
            key={claim.reason + (claim.move?.uci ?? "")}
            disabled={!!busy || !!preview}
            onClick={() => {
              const c = replay(record, ply);
              c.setHeader("White", side === "w" ? "Human" : "Stockfish");
              c.setHeader("Black", side === "b" ? "Human" : "Stockfish");
              c.setHeader("Result", "1/2-1/2");
              archive(c.pgn());
              setRecord({ ...record, result: "1/2-1/2" });
            }}
          >
            {tr("Réclamer la nulle", "Claim draw")} {claim.move?.san}
          </button>
        ))}
        {guided && atEnd && (
          <div className="row">
            {over ? (
              <strong>
                {chess.isCheckmate()
                  ? tr("Échec et mat", "Checkmate")
                  : tr("Nulle", "Draw")}
              </strong>
            ) : engineTurn ? (
              <button disabled={!!busy} onClick={() => reply(record)}>
                Stockfish ▷
              </button>
            ) : (
              <strong>{tr("À vous de jouer", "Your move")}</strong>
            )}
            {!steps.length && !busy && (
              <button
                onClick={() => {
                  const s = side === "w" ? "b" : "w";
                  setSide(s);
                  setFlip(s === "b");
                  if (s === "b") reply(record, s);
                }}
              >
                {side === "w"
                  ? tr("Jouer les noirs", "Play Black")
                  : tr("Jouer les blancs", "Play White")}
              </button>
            )}
            {steps.length > 0 && (
              <button
                disabled={!!busy}
                onClick={() => {
                  setGuided(false);
                  go(0);
                  review();
                }}
              >
                {tr("Passer au bilan", "Review game")}
              </button>
            )}
          </div>
        )}
      </section>
      <aside className="rail study">
        <div className="row">
          <h2>
            {guided
              ? tr("Partie guidée", "Guided game")
              : tr("Bilan", "Game review")}
          </h2>
          <small>
            Stockfish {lines[0]?.depth ? ` · d${lines[0].depth}` : ""}
          </small>
        </div>
        {!installed ? (
          <button className="primary" onClick={openEngines}>
            {tr("Installer Stockfish", "Install Stockfish")}
          </button>
        ) : busy ? (
          <div className="row" role="status">
            {busy === "review"
              ? `${count}/${steps.length}`
              : busy === "chat"
                ? "Coach"
                : "Stockfish"}
            … <button onClick={cancel}>{tr("Arrêter", "Stop")}</button>
          </div>
        ) : (
          <div className="actions">
            {!guided && count < steps.length && (
              <button className="primary" onClick={review}>
                {tr("Analyser la partie", "Analyze game")}
              </button>
            )}
            {!terminal && (
              <button
                onClick={() =>
                  start("position", async (s) => {
                    await analyze(ply, s, !!lines.length);
                  })
                }
              >
                {lines.length
                  ? tr("Approfondir", "Go deeper")
                  : tr("Indice", "Hint")}
              </button>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="text-bad">
            {error}
          </p>
        )}
        {!guided && (
          <>
            {count > 0 && (
              <svg
                className="curve"
                viewBox="0 0 300 80"
                aria-label={tr("Évaluation des blancs", "White evaluation")}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  if (!busy)
                    go(
                      Math.round(
                        (steps.length * (e.clientX - r.left)) / r.width,
                      ),
                    );
                }}
              >
                <path d="M0 40H300" stroke="var(--border-strong)" />
                {graph.map((v, i) => {
                  const prior = graph[i - 1];
                  return v && prior ? (
                    <line
                      key={i}
                      x1={x(i - 1)}
                      y1={y(prior)}
                      x2={x(i)}
                      y2={y(v)}
                      stroke="var(--accent)"
                      strokeWidth="2"
                    />
                  ) : null;
                })}
                <path d={`M${x(ply)} 0v80`} stroke="currentColor" />
              </svg>
            )}
            {count > 0 && (
              <details>
                <summary>
                  {tr("Détail par joueur", "Player breakdown")} · {count}/
                  {steps.length}
                </summary>
                <table className="w-full text-right">
                  <thead>
                    <tr>
                      <th />
                      <th>{t("players.white")}</th>
                      <th>{t("players.black")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {labels.map((label, g) => (
                      <tr key={label}>
                        <td className="text-left">{label}</td>
                        {["b", "w"].map((turn) => (
                          <td key={turn}>
                            {
                              grades.filter(
                                (v, i) =>
                                  v === g &&
                                  steps[i].fen.split(" ")[1] === turn,
                              ).length
                            }
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <small>
                  {tr(
                    "Estimations selon la variation de l’évaluation Stockfish, du point de vue des blancs.",
                    "Estimates based on changes in Stockfish evaluation from White’s perspective.",
                  )}
                </small>
              </details>
            )}
            <div className="moves">
              {steps.map((s, i) => (
                <button
                  key={i}
                  disabled={!!busy}
                  data-grade={grades[i]}
                  aria-pressed={i === ply}
                  onClick={() => go(i)}
                >
                  {s.fen.split(" ")[1] === "b"
                    ? `${s.fen.split(" ")[5]}. `
                    : ""}
                  {s.san}
                  {["★", "", "?!", "?", "??"][grades[i] ?? 1]}
                </button>
              ))}
            </div>
            {count > 0 && (
              <button
                disabled={!!busy}
                onClick={() => {
                  const list = grades.flatMap((v, i) =>
                    v && v >= 2 ? [i] : [],
                  );
                  go(list.find((i) => i > ply) ?? list[0] ?? 0);
                }}
              >
                {grades.filter((g) => g && g >= 2).length}{" "}
                {tr("moments à revoir", "moves to review")} ›
              </button>
            )}
            {current ? (
              <div className="row">
                <strong>
                  {tr("Joué", "Played")} : {current.san}{" "}
                  {gradeHere !== undefined && labels[gradeHere]}
                </strong>
                <button
                  disabled={!!busy}
                  onClick={() => {
                    setPreview(null);
                    setTrial(trial ? "" : "?");
                  }}
                >
                  {trial ? tr("Retour", "Back") : tr("Retenter", "Try again")}
                </button>
              </div>
            ) : (
              <strong>
                {tr("Fin", "End")} · {record.result}
              </strong>
            )}
          </>
        )}
        {trial === "?" ? (
          <p>
            {tr("Essayez un coup sur le plateau.", "Try a move on the board.")}
          </p>
        ) : (
          <>
            {showTrial && (
              <p>
                {trialMove?.san} ·{" "}
                {lines[0]?.uci[0] === trial
                  ? tr("Meilleur coup", "Best move")
                  : tr("Comparez avec Stockfish", "Compare with Stockfish")}
              </p>
            )}
            {variations(lines)}
          </>
        )}
        <hr />
        <div className="row">
          <h2>Coach</h2>
          <button onClick={openSettings}>
            {tr("Connexion", "Connection")}
          </button>
        </div>
        <input
          placeholder={tr("Modèle du coach", "Coach model")}
          list="coach-models"
          value={model}
          onChange={(e) => setModel(e.target.value)}
        />
        <datalist id="coach-models">
          {game.models.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </datalist>
        {messages.map((m, i) => (
          <div key={i}>
            <b>{m.role === "user" ? tr("Vous", "You") : "Coach"}</b>
            <p className="whitespace-pre-wrap">{m.content}</p>
            {m.lines && variations(m.lines)}
          </div>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (
              installed &&
              !terminal &&
              !preview &&
              !trial &&
              !busy &&
              model.trim() &&
              question.trim()
            )
              ask();
          }}
        >
          <textarea
            maxLength={1500}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={tr(
              "Pourquoi ce coup ? Quelle menace ?",
              "Why this move? What is the threat?",
            )}
          />
          <button
            className="primary"
            disabled={
              !installed ||
              !!busy ||
              !model.trim() ||
              !question.trim() ||
              !!terminal ||
              !!preview ||
              !!trial
            }
          >
            {tr("Demander au coach", "Ask coach")}
          </button>
        </form>
      </aside>
    </div>
  );
}
