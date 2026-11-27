/**
 * Chess knowledge base — loaded on demand, never bundled in the repository.
 *
 * The theory corpus lives in a directory outside this repo (default
 * `../llm-chess-docs`, override with `LLM_CHESS_KB_DIR`). The app only knows how
 * to *find* and *read* it; the markdown itself is fetched by
 * `scripts/build-kb.mjs` so that the source repository stays small and the
 * licensing of the source material stays explicit.
 *
 * A manifest is optional. When present it looks like:
 * {
 *   "source": "Wikipedia (CC BY-SA 4.0)",
 *   "topics": [{ "id": "pin", "title": "Pin (chess)", "file": "pin.md",
 *                "summary": "…", "tags": ["tactics"], "source": "https://…" }]
 * }
 */
import fs from "node:fs";
import path from "node:path";

export interface KbTopic {
  id: string;
  title: string;
  file: string;
  summary?: string;
  tags?: string[];
  source?: string;
}

interface KbIndex {
  dir: string;
  available: boolean;
  topics: KbTopic[];
  /** Lower-cased document bodies, keyed by topic id. */
  bodies: Map<string, string>;
  loadedAt: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_DOC_CHARS = 6_000;
const STOP_WORDS = new Set([
  "the", "a", "an", "of", "in", "on", "to", "and", "or", "for", "with", "is", "are",
  "how", "what", "why", "when", "que", "les", "des", "une", "dans", "pour", "est",
  "du", "de", "la", "le", "et", "en", "au", "aux", "sur",
]);

let cache: KbIndex | null = null;

export function kbDirectory(): string {
  const configured = process.env.LLM_CHESS_KB_DIR?.trim();
  const dir = configured && configured.length > 0 ? configured : "../llm-chess-docs";
  return path.isAbsolute(dir) ? dir : path.resolve(/* turbopackIgnore: true */ process.cwd(), dir);
}

function readIndex(): KbIndex {
  const dir = kbDirectory();
  const index: KbIndex = { dir, available: false, topics: [], bodies: new Map(), loadedAt: Date.now() };
  if (!fs.existsSync(dir)) return index;

  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".md"));
  } catch {
    return index;
  }

  const manifestPath = path.join(dir, "manifest.json");
  const fromManifest: KbTopic[] = [];
  if (fs.existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { topics?: KbTopic[] };
      for (const t of manifest.topics ?? []) {
        if (t?.id && t?.file && files.includes(t.file)) fromManifest.push(t);
      }
    } catch {
      /* A malformed manifest must not break the tool: fall back to a directory scan. */
    }
  }

  const topics: KbTopic[] =
    fromManifest.length > 0
      ? fromManifest
      : files.map((file) => ({
          id: file.replace(/\.md$/, ""),
          title: file
            .replace(/\.md$/, "")
            .replace(/[-_]/g, " ")
            .replace(/\b\w/g, (c) => c.toUpperCase()),
          file,
        }));

  for (const topic of topics) {
    try {
      const body = fs.readFileSync(path.join(dir, topic.file), "utf8");
      index.bodies.set(topic.id, body);
      if (!topic.summary) {
        topic.summary = body.replace(/^#+\s.*$/gm, "").replace(/\s+/g, " ").slice(0, 240).trim();
      }
    } catch {
      /* Skip unreadable files. */
    }
  }

  index.topics = topics.filter((t) => index.bodies.has(t.id));
  index.available = index.topics.length > 0;
  return index;
}

export function getIndex(): KbIndex {
  if (cache && Date.now() - cache.loadedAt < CACHE_TTL_MS) return cache;
  cache = readIndex();
  return cache;
}

export function kbStats(): { available: boolean; dir: string; topics: number; titles: string[] } {
  const index = getIndex();
  return {
    available: index.available,
    dir: index.dir,
    topics: index.topics.length,
    titles: index.topics.slice(0, 60).map((t) => t.title),
  };
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function tokenize(text: string): string[] {
  return normalize(text)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

export interface KbHit {
  id: string;
  title: string;
  snippet: string;
  source?: string;
  score: number;
}

/**
 * Lightweight TF scoring over titles, tags, summaries and bodies.
 * Good enough for a 40-document corpus and dependency free.
 */
export function searchTheory(query: string, limit = 4): KbHit[] {
  const index = getIndex();
  if (!index.available) return [];
  const terms = tokenize(query);
  if (terms.length === 0) return [];

  const hits: KbHit[] = [];
  for (const topic of index.topics) {
    const body = index.bodies.get(topic.id) ?? "";
    const haystack = normalize(body);
    const title = normalize(topic.title);
    const tags = normalize((topic.tags ?? []).join(" "));
    let score = 0;
    let firstMatch = -1;

    for (const term of terms) {
      if (title.includes(term)) score += 8;
      if (tags.includes(term)) score += 4;
      const occurrences = haystack.split(term).length - 1;
      if (occurrences > 0) {
        score += Math.min(occurrences, 6);
        if (firstMatch < 0) firstMatch = haystack.indexOf(term);
      }
    }
    if (score === 0) continue;

    const start = Math.max(0, firstMatch - 160);
    const snippet = body
      .slice(start, start + 420)
      .replace(/\s+/g, " ")
      .trim();
    hits.push({ id: topic.id, title: topic.title, snippet, source: topic.source, score });
  }

  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** Read one topic. Ids are sanitised so a model cannot escape the corpus directory. */
export function readTheory(id: string, maxChars = MAX_DOC_CHARS): { ok: boolean; title: string; content: string } {
  const index = getIndex();
  if (!index.available) {
    return {
      ok: false,
      title: id,
      content:
        "The chess theory corpus is not installed on this server. Play with your own knowledge and general principles.",
    };
  }
  const safeId = id.trim().replace(/\.md$/, "");
  const topic = index.topics.find((t) => t.id === safeId || normalize(t.title) === normalize(id));
  if (!topic) {
    const titles = index.topics.slice(0, 40).map((t) => t.title).join(" | ");
    return { ok: false, title: id, content: `Unknown topic "${id}". Available topics: ${titles}` };
  }
  const body = index.bodies.get(topic.id) ?? "";
  return {
    ok: true,
    title: topic.title,
    content: body.slice(0, maxChars) + (body.length > maxChars ? "\n\n[…truncated]" : ""),
  };
}
