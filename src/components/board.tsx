"use client";

/**
 * The board.
 *
 * Self-contained and framework-agnostic on purpose: it receives a FEN and emits
 * `(from, to, promotion?)`. All legality checks happen here with chess.js, so
 * the parent only ever receives legal moves. Click-click and drag-and-drop are
 * both supported; promotion asks for the piece through an overlay.
 */
import { Chess } from "chess.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Side } from "@/lib/types";
import { nextSquare } from "@/lib/board-nav";
import { cn } from "@/lib/utils";

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
const RANKS = ["8", "7", "6", "5", "4", "3", "2", "1"] as const;
const PROMOTIONS = ["q", "r", "b", "n"] as const;

const PIECE_NAME: Record<string, string> = {
  p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king",
};

const PIECE_FILE: Record<string, string> = {
  P: "wP", N: "wN", B: "wB", R: "wR", Q: "wQ", K: "wK",
  p: "bP", n: "bN", b: "bB", r: "bR", q: "bQ", k: "bK",
};

export interface BoardMove {
  from: string;
  to: string;
  promotion?: string;
}

export function Board({
  fen,
  orientation = "w",
  interactive = true,
  lastMove,
  checkSquare,
  onMove,
  className,
  ariaLabel = "Chess board",
}: {
  fen: string;
  orientation?: Side;
  interactive?: boolean;
  lastMove?: { from: string; to: string } | null;
  checkSquare?: string | null;
  onMove: (move: BoardMove) => void;
  className?: string;
  ariaLabel?: string;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [dragFrom, setDragFrom] = useState<string | null>(null);
  const [promotion, setPromotion] = useState<{ from: string; to: string } | null>(null);
  const [focusSquare, setFocusSquare] = useState("e2");
  const [gridFocused, setGridFocused] = useState(false);
  const boardRef = useRef<HTMLDivElement>(null);

  const game = useMemo(() => new Chess(fen), [fen]);
  const board = useMemo(() => game.board(), [game]);
  const turn = game.turn();

  const squares = useMemo(() => {
    const ranks = orientation === "w" ? RANKS : [...RANKS].reverse();
    const files = orientation === "w" ? FILES : [...FILES].reverse();
    const list: { square: string; file: string; rank: string; index: number }[] = [];
    for (const rank of ranks) {
      for (const file of files) {
        list.push({ square: `${file}${rank}`, file, rank, index: list.length });
      }
    }
    return list;
  }, [orientation]);

  const targets = useMemo(() => {
    if (!selected) return new Map<string, boolean>();
    const map = new Map<string, boolean>();
    try {
      for (const move of game.moves({ square: selected as never, verbose: true })) {
        map.set(move.to, Boolean(move.captured));
      }
    } catch {
      /* square without piece */
    }
    return map;
  }, [game, selected]);

  // Reset the selection whenever the position changes.
  useEffect(() => {
    setSelected(null);
    setPromotion(null);
  }, [fen]);

  useEffect(() => {
    if (selected) setFocusSquare(selected);
  }, [selected]);

  const pieceAt = useCallback(
    (square: string) => {
      const file = FILES.indexOf(square[0] as (typeof FILES)[number]);
      const rank = Number(square[1]);
      return board[8 - rank]?.[file] ?? null;
    },
    [board],
  );

  const tryMove = useCallback(
    (from: string, to: string) => {
      if (from === to) return;
      const piece = pieceAt(from);
      if (!piece) return;
      const legal = new Chess(fen).moves({ square: from as never, verbose: true }).some((m) => m.to === to);
      if (!legal) {
        setSelected(null);
        return;
      }
      const promotionNeeded =
        piece.type === "p" && ((piece.color === "w" && to[1] === "8") || (piece.color === "b" && to[1] === "1"));
      if (promotionNeeded) {
        setPromotion({ from, to });
        return;
      }
      onMove({ from, to });
    },
    [fen, onMove, pieceAt],
  );

  const onSquareClick = (square: string) => {
    if (!interactive || promotion) return;
    const piece = pieceAt(square);
    if (selected) {
      if (targets.has(square)) {
        tryMove(selected, square);
        return;
      }
      if (piece && piece.color === turn) {
        setSelected(square === selected ? null : square);
        return;
      }
      setSelected(null);
      return;
    }
    if (piece && piece.color === turn) setSelected(square);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!interactive || promotion) return;
    if (event.key === "Escape") {
      setSelected(null);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSquareClick(focusSquare);
      return;
    }
    const next = nextSquare(focusSquare, event.key, orientation);
    if (!next) {
      if (event.key.startsWith("Arrow")) event.preventDefault();
      return;
    }
    event.preventDefault();
    setFocusSquare(next);
  };

  const completePromotion = (piece: string) => {
    if (!promotion) return;
    onMove({ from: promotion.from, to: promotion.to, promotion: piece as BoardMove["promotion"] });
    setPromotion(null);
  };

  return (
    <div className={cn("relative", className)}>
      <div
        ref={boardRef}
        role="grid"
        aria-label={ariaLabel}
        aria-rowcount={8}
        aria-colcount={8}
        aria-activedescendant={interactive ? `cell-${focusSquare}` : undefined}
        aria-disabled={!interactive}
        tabIndex={interactive ? 0 : -1}
        onKeyDown={onKeyDown}
        onFocus={() => setGridFocused(true)}
        onBlur={() => setGridFocused(false)}
        className={cn(
          "grid aspect-square w-full grid-cols-8 grid-rows-8 overflow-hidden rounded-[1.15rem]",
          "shadow-[inset_0_0_0_1px_rgb(0_0_0/0.06)] select-none",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
        )}
      >
        {Array.from({ length: 8 }, (_, row) => (
          <div key={row} role="row" className="contents">
            {squares.slice(row * 8, row * 8 + 8).map(({ square, file, rank }) => {
          const piece = pieceAt(square);
          const dark = (FILES.indexOf(file as (typeof FILES)[number]) + Number(rank)) % 2 === 1;
          const isLast = lastMove && (lastMove.from === square || lastMove.to === square);
          const isSelected = selected === square;
          const isTarget = targets.has(square);
          const isCapture = targets.get(square);
          const canPick = Boolean(interactive && piece && piece.color === turn);
          const showFile = (orientation === "w" ? rank === "1" : rank === "8");
          const showRank = (orientation === "w" ? file === "a" : file === "h");

          return (
            <div
              key={square}
              id={`cell-${square}`}
              role="gridcell"
              aria-selected={isSelected}
              aria-label={`${square}${piece ? `, ${piece.color === "w" ? "white" : "black"} ${PIECE_NAME[piece.type]}` : ", empty"}${isTarget ? ", legal target" : ""}`}
              data-square={square}
              onClick={() => onSquareClick(square)}
              onDragOver={(event) => {
                if (dragFrom) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                const from = dragFrom ?? event.dataTransfer.getData("text/plain");
                setDragFrom(null);
                if (from && interactive) tryMove(from, square);
              }}
              className={cn(
                "relative flex items-center justify-center",
                dark ? "bg-[var(--board-dark)]" : "bg-[var(--board-light)]",
                canPick && "cursor-grab",
                interactive && "cursor-pointer",
              )}
            >
              {isLast ? <span className="pointer-events-none absolute inset-0 bg-[var(--board-last)]" /> : null}
              {checkSquare === square ? (
                <span className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle,rgba(220,38,38,0.55)_0%,rgba(220,38,38,0.15)_60%,transparent_75%)]" />
              ) : null}
              {isSelected ? (
                <span className="pointer-events-none absolute inset-0 ring-[3px] ring-inset ring-accent/80" />
              ) : null}
              {gridFocused && focusSquare === square ? (
                <span className="pointer-events-none absolute inset-0 ring-2 ring-inset ring-accent/70" />
              ) : null}

              {showRank ? (
                <span
                  className={cn(
                    "pointer-events-none absolute left-[3px] top-[2px] text-[10px] font-semibold leading-none",
                    dark ? "text-white/80" : "text-black/45",
                  )}
                >
                  {rank}
                </span>
              ) : null}
              {showFile ? (
                <span
                  className={cn(
                    "pointer-events-none absolute bottom-[2px] right-[3px] text-[10px] font-semibold leading-none",
                    dark ? "text-white/80" : "text-black/45",
                  )}
                >
                  {file}
                </span>
              ) : null}

              {piece ? (
                <img
                  src={`/pieces/cburnett/${PIECE_FILE[piece.color === "w" ? piece.type.toUpperCase() : piece.type]}.svg`}
                  alt=""
                  aria-hidden="true"
                  draggable={canPick}
                  onDragStart={(event) => {
                    if (!canPick) {
                      event.preventDefault();
                      return;
                    }
                    event.dataTransfer.setData("text/plain", square);
                    event.dataTransfer.effectAllowed = "move";
                    setDragFrom(square);
                    setSelected(square);
                  }}
                  onDragEnd={() => setDragFrom(null)}
                  className={cn(
                    "relative z-10 h-[92%] w-[92%] object-contain drop-shadow-[0_2px_3px_rgb(0_0_0/0.25)]",
                    canPick ? "cursor-grab active:cursor-grabbing" : "cursor-default",
                  )}
                />
              ) : null}

              {isTarget ? (
                isCapture ? (
                  <span className="pointer-events-none absolute inset-[6%] rounded-full ring-[5px] ring-inset ring-[var(--board-hint)]" />
                ) : (
                  <span className="pointer-events-none absolute h-[26%] w-[26%] rounded-full bg-[var(--board-hint)]" />
                )
              ) : null}
            </div>
          );
            })}
          </div>
        ))}
      </div>

      {promotion ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Choose a promotion piece"
          className="absolute inset-0 z-20 flex items-center justify-center rounded-[1.15rem] bg-black/45 backdrop-blur-[2px]"
        >
          <div className="rise rounded-2xl border border-line bg-surface p-3 shadow-[var(--shadow-pop)]">
            <p className="mb-2 text-center text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
              Promotion
            </p>
            <div className="flex gap-1.5">
              {PROMOTIONS.map((piece) => (
                <button
                  key={piece}
                  type="button"
                  onClick={() => completePromotion(piece)}
                  autoFocus={piece === PROMOTIONS[0]}
                  aria-label={PIECE_NAME[piece]}
                  className="h-12 w-12 rounded-xl bg-surface-2 p-1 transition-colors hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                >
                  <img
                    src={`/pieces/cburnett/${turn === "w" ? "w" : "b"}${piece.toUpperCase()}.svg`}
                    alt={PIECE_NAME[piece]}
                    className="h-full w-full object-contain"
                  />
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
