#!/usr/bin/env node
/**
 * Build the external chess-theory corpus.
 *
 * The corpus is deliberately NOT part of the repository: it is downloaded into
 * `$LLM_CHESS_KB_DIR` (default `../llm-chess-docs`) so the repo stays small and
 * the licensing of the source material stays explicit.
 *
 *   node scripts/build-kb.mjs            # download missing topics
 *   node scripts/build-kb.mjs --force    # re-download everything
 *   node scripts/build-kb.mjs --list     # print the topic list
 *
 * Source: English Wikipedia, CC BY-SA 4.0. Each file keeps a link back to its
 * article and the manifest records the attribution.
 */
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT_DIR = process.env.LLM_CHESS_KB_DIR
  ? path.resolve(ROOT, process.env.LLM_CHESS_KB_DIR)
  : path.resolve(ROOT, "..", "llm-chess-docs");

const API = "https://en.wikipedia.org/w/api.php";
const LICENSE = "CC BY-SA 4.0";
const MAX_CHARS = 14_000;

/** id, Wikipedia title, tags used by the search tool. */
const TOPICS = [
  ["chess-tactics", "Chess tactic", ["tactics"]],
  ["pin", "Pin (chess)", ["tactics", "motif"]],
  ["fork", "Fork (chess)", ["tactics", "motif"]],
  ["skewer", "Skewer (chess)", ["tactics", "motif"]],
  ["discovered-attack", "Discovered attack", ["tactics", "motif"]],
  ["double-check", "Double check", ["tactics", "check"]],
  ["zwischenzug", "Zwischenzug", ["tactics", "tempo"]],
  ["deflection", "Deflection (chess)", ["tactics", "motif"]],
  ["decoy", "Decoy (chess)", ["tactics", "sacrifice"]],
  ["overloading", "Overloading (chess)", ["tactics", "motif"]],
  ["x-ray", "X-ray (chess)", ["tactics", "motif"]],
  ["windmill", "Windmill (chess)", ["tactics", "motif"]],
  ["discovered-check", "Discovered check", ["tactics", "check"]],
  ["sacrifice", "Sacrifice (chess)", ["tactics", "sacrifice"]],
  ["greek-gift", "Greek gift sacrifice", ["tactics", "sacrifice", "attack"]],
  ["back-rank", "Back-rank checkmate", ["tactics", "mate"]],
  ["smothered-mate", "Smothered mate", ["tactics", "mate"]],
  ["checkmate-patterns", "Checkmate pattern", ["tactics", "mate"]],
  ["chess-strategy", "Chess strategy", ["strategy"]],
  ["chess-opening", "Chess opening", ["opening"]],
  ["chess-middlegame", "Chess middlegame", ["middlegame", "strategy"]],
  ["chess-endgame", "Chess endgame", ["endgame"]],
  ["pawn-structure", "Pawn structure", ["strategy", "pawns"]],
  ["isolated-pawn", "Isolated pawn", ["pawns", "structure"]],
  ["passed-pawn", "Passed pawn", ["pawns", "endgame"]],
  ["doubled-pawns", "Doubled pawns", ["pawns", "structure"]],
  ["backward-pawn", "Backward pawn", ["pawns", "structure"]],
  ["outpost", "Outpost (chess)", ["strategy", "knights"]],
  ["open-file", "Open file", ["strategy", "rooks"]],
  ["fianchetto", "Fianchetto", ["opening", "bishops"]],
  ["castling", "Castling", ["rules", "king-safety"]],
  ["king-safety", "King safety", ["strategy", "king-safety"]],
  ["piece-values", "Chess piece relative value", ["evaluation"]],
  ["algebraic-notation", "Algebraic notation (chess)", ["rules", "notation"]],
  ["sicilian-defence", "Sicilian Defence", ["opening", "1.e4"]],
  ["ruy-lopez", "Ruy Lopez", ["opening", "1.e4"]],
  ["italian-game", "Italian Game", ["opening", "1.e4"]],
  ["french-defence", "French Defence", ["opening", "1.e4"]],
  ["caro-kann", "Caro–Kann Defence", ["opening", "1.e4"]],
  ["queens-gambit", "Queen's Gambit", ["opening", "1.d4"]],
  ["london-system", "London System", ["opening", "1.d4"]],
  ["king-indian-defence", "King's Indian Defence", ["opening", "1.d4"]],
  ["nimzo-indian", "Nimzo-Indian Defence", ["opening", "1.d4"]],
  ["grunfeld", "Grünfeld Defence", ["opening", "1.d4"]],
  ["lucena-position", "Lucena position", ["endgame", "rooks"]],
  ["philidor-position", "Philidor position", ["endgame", "rooks"]],
  ["opposition", "Opposition (chess)", ["endgame", "king"]],
  ["triangulation", "Triangulation (chess)", ["endgame", "king"]],
  ["zugzwang", "Zugzwang", ["endgame", "concept"]],
  ["tempo", "Tempo (chess)", ["concept", "tempo"]],
];

const force = process.argv.includes("--force");
if (process.argv.includes("--list")) {
  for (const [id, title, tags] of TOPICS) console.log(`${id.padEnd(22)} ${title}  [${tags.join(", ")}]`);
  process.exit(0);
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchArticle(title, attempt = 0) {
  const url = `${API}?action=query&format=json&prop=extracts&explaintext=1&redirects=1&titles=${encodeURIComponent(title)}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "llm-chess-kb/1.0 (https://github.com/swanlepeltier/llm-chess)" },
  });
  if (res.status === 429 && attempt < 4) {
    // Wikipedia throttles aggressively; back off and retry.
    await sleep(2000 * (attempt + 1));
    return fetchArticle(title, attempt + 1);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const pages = Object.values(json.query?.pages ?? {});
  const page = pages[0];
  if (!page || page.missing !== undefined) throw new Error("page not found");
  let text = page.extract ?? "";
  // Drop trailing navigation sections that add noise without theory.
  for (const marker of ["\n== References ==", "\n== See also ==", "\n== Notes ==", "\n== Further reading =="]) {
    const index = text.indexOf(marker);
    if (index > 0) text = text.slice(0, index);
  }
  return { text: text.trim(), canonical: page.title ?? title };
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  console.log(`Knowledge base → ${OUT_DIR}`);

  const manifestPath = path.join(OUT_DIR, "manifest.json");
  let previous = { topics: [] };
  if (await exists(manifestPath)) {
    try {
      previous = JSON.parse(await readFile(manifestPath, "utf8"));
    } catch {
      /* rebuild from scratch */
    }
  }

  const topics = [];
  let downloaded = 0;
  for (const [id, title, tags] of TOPICS) {
    const file = `${id}.md`;
    const target = path.join(OUT_DIR, file);
    const cached = !force && (await exists(target));

    if (cached) {
      const body = await readFile(target, "utf8");
      const old = previous.topics?.find((t) => t.id === id);
      topics.push({
        id,
        title,
        file,
        tags,
        summary: old?.summary ?? body.replace(/^#.*$/gm, "").replace(/\s+/g, " ").trim().slice(0, 240),
        source: old?.source ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
      });
      process.stdout.write("·");
      continue;
    }

    try {
      const { text, canonical } = await fetchArticle(title);
      const summary = text
        .split(/\n+/)
        .find((line) => line.trim().length > 60 && !line.trim().startsWith("=="))
        ?.trim()
        .slice(0, 240) ?? "";
      const source = `https://en.wikipedia.org/wiki/${encodeURIComponent(canonical.replace(/ /g, "_"))}`;
      const markdown = `# ${title}\n\n> Source: [Wikipedia — ${canonical}](${source}) · ${LICENSE}\n> Tags: ${tags.join(", ")}\n\n${text.slice(0, MAX_CHARS)}\n`;
      await writeFile(target, markdown, "utf8");
      topics.push({ id, title, file, tags, summary, source });
      downloaded += 1;
      process.stdout.write("+");
    } catch (error) {
      process.stdout.write("x");
      console.warn(`\n  ! ${title}: ${error.message}`);
    }
    await sleep(500);
  }

  await writeFile(
    manifestPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        license: LICENSE,
        source: "English Wikipedia (text extracts)",
        count: topics.length,
        topics,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );

  console.log(`\n${topics.length} topics · ${downloaded} downloaded · manifest written.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
