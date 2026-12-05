import os from "node:os";
import path from "node:path";

/**
 * Render an absolute server path for the UI without leaking the account name.
 *
 * `/home/alice/.local/share/llm-chess/engines` becomes
 * `~/.local/share/llm-chess/engines`; paths outside the home directory (a
 * container volume such as `/engines`) are returned unchanged.
 */
export function displayPath(value: string, home = os.homedir()): string {
  const resolved = path.resolve(value);
  const root = path.resolve(home);
  if (resolved === root) return "~";
  if (resolved.startsWith(root + path.sep)) return `~${resolved.slice(root.length)}`;
  return value;
}
