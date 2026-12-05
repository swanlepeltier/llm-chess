const FILES = "abcdefgh";

/** Next square for an arrow key, in the current board orientation. */
export function nextSquare(
  square: string,
  key: string,
  orientation: "w" | "b",
): string | null {
  const fileIndex = FILES.indexOf(square[0]);
  const rank = Number(square[1]);
  if (fileIndex < 0 || !Number.isFinite(rank)) return null;

  const forward = orientation === "w" ? 1 : -1;
  let nextFile = fileIndex;
  let nextRank = rank;

  switch (key) {
    case "ArrowUp":
      nextRank += forward;
      break;
    case "ArrowDown":
      nextRank -= forward;
      break;
    case "ArrowLeft":
      nextFile -= forward;
      break;
    case "ArrowRight":
      nextFile += forward;
      break;
    default:
      return null;
  }

  if (nextFile < 0 || nextFile > 7 || nextRank < 1 || nextRank > 8) return null;
  const value = `${FILES[nextFile]}${nextRank}`;
  return value === square ? null : value;
}
