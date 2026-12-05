/**
 * Engine installation, outside the repository.
 *
 * `npm install` never fetches a chess engine and the repository never contains
 * one: the binaries land in a per-user data directory, exactly like the chess
 * theory corpus. Users can also drop an executable there by hand — anything
 * named `engine` inside `<dir>/<id>/` is picked up as installed.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { EngineCatalogEntry, EngineInstallEvent } from "@/lib/types";
import { extractArchive } from "./archive";
import { ENGINE_MANIFEST, type EngineAsset, type EngineManifestEntry, type EnginePlatform } from "./manifest";
import { displayPath } from "@/lib/paths";
import { probeEngine } from "./uci";

const inFlight = new Map<string, Promise<EngineCatalogEntry>>();

/* ------------------------------------------------------------- environment */

/** Platform key used by the manifest (`linux-x64`, `darwin-arm64`, `win32-x64`…). */
export function platformKey(): EnginePlatform | "unsupported" {
  const { platform, arch } = process;
  if (platform === "linux" && (arch === "x64" || arch === "arm64")) return `linux-${arch}` as EnginePlatform;
  if (platform === "darwin" && (arch === "arm64" || arch === "x64")) return `darwin-${arch}` as EnginePlatform;
  if (platform === "win32" && arch === "x64") return "win32-x64";
  return "unsupported";
}

/** Where engines are installed. Overridable so a container can mount a volume. */
export function enginesDir(): string {
  const configured = process.env.LLM_CHESS_ENGINES_DIR?.trim();
  if (configured) {
    return path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
  }
  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(base, "llm-chess", "engines");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "llm-chess", "engines");
  }
  return path.join(os.homedir(), ".local", "share", "llm-chess", "engines");
}

function executableName(): string {
  return process.platform === "win32" ? "engine.exe" : "engine";
}

export function engineDirectory(id: string): string {
  return path.join(enginesDir(), sanitizeId(id));
}

export function engineBinaryPath(id: string): string {
  return path.join(engineDirectory(id), executableName());
}

function sanitizeId(id: string): string {
  const safe = id.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(safe)) throw new Error(`Invalid engine id "${id}".`);
  return safe;
}

/* ------------------------------------------------------------ installation */

interface EngineMeta {
  id: string;
  name: string;
  version: string;
  installedAt: string;
  source: string;
}

function readMeta(id: string): EngineMeta | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(engineDirectory(id), "engine.json"), "utf8")) as EngineMeta;
  } catch {
    return null;
  }
}

/** Absolute path of an installed binary, or `null`. Guarded against escapes. */
export function installedBinary(id: string): string | null {
  let binary: string;
  try {
    binary = engineBinaryPath(id);
  } catch {
    return null;
  }
  const root = path.resolve(enginesDir());
  if (!path.resolve(/* turbopackIgnore: true */ binary).startsWith(root + path.sep)) return null;
  try {
    const stat = fs.statSync(binary);
    return stat.isFile() ? binary : null;
  } catch {
    return null;
  }
}

/** Every directory under the engines root that holds a runnable binary. */
function localEngineIds(): string[] {
  const root = enginesDir();
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .filter((id) => installedBinary(id) !== null);
}

/* ------------------------------------------------------------------ catalog */

function entryFor(manifest: EngineManifestEntry): EngineCatalogEntry {
  const platform = platformKey();
  const asset = platform === "unsupported" ? undefined : manifest.assets[platform];
  const binaryPath = installedBinary(manifest.id);
  const meta = binaryPath ? readMeta(manifest.id) : null;

  const entry: EngineCatalogEntry = {
    id: manifest.id,
    name: manifest.name,
    author: manifest.author,
    version: manifest.version,
    license: manifest.license,
    homepage: manifest.homepage,
    blurb: manifest.blurb,
    elo: manifest.elo,
    installed: binaryPath !== null,
    sizeMb: asset?.sizeMb,
    manual: binaryPath !== null && meta === null,
  };
  if (!asset && platform === "unsupported") {
    entry.unavailableReason = "unsupported-platform";
  } else if (!asset) {
    entry.unavailableReason = "no-build";
  }
  return entry;
}

export function engineCatalog(): { platform: string; dir: string; engines: EngineCatalogEntry[] } {
  const known = new Set(ENGINE_MANIFEST.map((engine) => engine.id));
  const engines = ENGINE_MANIFEST.map(entryFor);

  // Engines copied by hand and not in the catalog still deserve a row.
  for (const id of localEngineIds()) {
    if (known.has(id)) continue;
    const binaryPath = installedBinary(id);
    if (!binaryPath) continue;
    engines.push({
      id,
      name: id.replace(/[-_]/g, " "),
      author: "local",
      version: "—",
      license: "—",
      homepage: "",
      blurb: "",
      installed: true,
      manual: true,
    });
  }
  return { platform: platformKey(), dir: displayPath(enginesDir()), engines };
}

export function catalogEntry(id: string): EngineCatalogEntry | null {
  return engineCatalog().engines.find((engine) => engine.id === sanitizeId(id)) ?? null;
}

/** Resolve an engine id to a runnable binary, or throw a readable error. */
export function requireEngineBinary(id: string): { id: string; name: string; binary: string } {
  const safe = sanitizeId(id);
  const binary = installedBinary(safe);
  if (!binary) {
    throw new Error(`Engine "${safe}" is not installed. Download it from the Engines panel first.`);
  }
  const manifest = ENGINE_MANIFEST.find((engine) => engine.id === safe);
  const meta = readMeta(safe);
  return { id: safe, name: meta?.name ?? manifest?.name ?? safe, binary };
}

/* ---------------------------------------------------------------- download */

function pickBinary(files: string[], asset: EngineAsset): string | null {
  const pattern = new RegExp(asset.binary, "i");
  const candidates = files.filter((file) => pattern.test(path.basename(file)));
  if (candidates.length === 0) return null;
  // Prefer the shallowest path (release archives nest everything in a folder).
  candidates.sort((a, b) => a.split(path.sep).length - b.split(path.sep).length || a.localeCompare(b));
  return candidates[0];
}

/** Hard ceiling for one engine asset: 60% headroom over the advertised size. */
export function maxDownloadBytes(asset: EngineAsset): number {
  return Math.min(512 * 1024 * 1024, Math.ceil(asset.sizeMb * 1024 * 1024 * 1.6) + 8 * 1024 * 1024);
}

async function download(
  asset: EngineAsset,
  target: string,
  onEvent?: (event: EngineInstallEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(asset.url, { redirect: "follow", signal });
  if (!response.ok || !response.body) {
    throw new Error(`Download failed (HTTP ${response.status}) for ${asset.url}`);
  }
  const limit = maxDownloadBytes(asset);
  const advertised = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(advertised) && advertised > limit) {
    throw new Error(`Download is larger than the ${Math.round(limit / 1024 / 1024)} MB safety limit.`);
  }
  const total = advertised || asset.sizeMb * 1024 * 1024;
  const hash = createHash("sha256");
  const handle = await fsp.open(target, "w");
  let received = 0;
  let lastReport = 0;
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      await handle.write(chunk);
      hash.update(chunk);
      received += chunk.byteLength;
      if (received > limit) throw new Error("Download exceeded its safety limit.");
      const now = Date.now();
      if (now - lastReport > 250) {
        lastReport = now;
        onEvent?.({ type: "progress", received, total });
      }
    }
  } finally {
    await handle.close();
  }
  onEvent?.({ type: "progress", received, total });
  if (received < 1024) throw new Error("Downloaded file is empty.");
  if (asset.sha256) {
    const actual = hash.digest("hex");
    if (actual !== asset.sha256.toLowerCase()) {
      throw new Error(`Checksum mismatch for ${asset.url}: expected ${asset.sha256}, got ${actual}.`);
    }
  }
}

/** Install one engine. Concurrent calls for the same id share one download. */
export function installEngine(
  id: string,
  onEvent?: (event: EngineInstallEvent) => void,
  signal?: AbortSignal,
): Promise<EngineCatalogEntry> {
  const safe = sanitizeId(id);
  const existing = inFlight.get(safe);
  if (existing) return existing;

  const task = (async (): Promise<EngineCatalogEntry> => {
    const manifest = ENGINE_MANIFEST.find((engine) => engine.id === safe);
    if (!manifest) throw new Error(`Unknown engine "${safe}".`);
    const already = installedBinary(safe);
    if (already) {
      const entry = entryFor(manifest);
      onEvent?.({ type: "installed", engine: entry });
      return entry;
    }

    const platform = platformKey();
    const asset = platform === "unsupported" ? undefined : manifest.assets[platform];
    if (!asset) throw new Error(`No ${manifest.name} build for ${platform}.`);

    const root = enginesDir();
    await fsp.mkdir(root, { recursive: true });
    const work = await fsp.mkdtemp(path.join(root, ".install-"));
    const payload = path.join(work, "payload");

    try {
      onEvent?.({ type: "phase", phase: "download" });
      await download(asset, payload, onEvent, signal);

      const targetDir = engineDirectory(safe);
      const target = engineBinaryPath(safe);
      await fsp.mkdir(targetDir, { recursive: true });

      if (asset.archive === "file") {
        await fsp.rename(payload, target);
      } else {
        onEvent?.({ type: "phase", phase: "extract" });
        const out = path.join(work, "out");
        const files = extractArchive(asset.archive, await fsp.readFile(payload), out);
        const chosen = pickBinary(files, asset);
        if (!chosen) {
          throw new Error(
            `The archive does not contain ${asset.binary}. Found: ${files.slice(0, 6).map((f) => path.basename(f)).join(", ")}`,
          );
        }
        await fsp.copyFile(chosen, target);
      }

      if (process.platform !== "win32") await fsp.chmod(target, 0o755);

      onEvent?.({ type: "phase", phase: "probe" });
      const identity = await probeEngine(target);
      const meta: EngineMeta = {
        id: safe,
        name: identity.name,
        version: manifest.version,
        installedAt: new Date().toISOString(),
        source: asset.url,
      };
      await fsp.writeFile(path.join(targetDir, "engine.json"), JSON.stringify(meta, null, 2));

      onEvent?.({ type: "phase", phase: "done" });
      const entry = entryFor(manifest);
      onEvent?.({ type: "installed", engine: entry });
      return entry;
    } catch (error) {
      // A half-installed engine must never look installed.
      await fsp.rm(engineDirectory(safe), { recursive: true, force: true }).catch(() => {});
      throw error;
    } finally {
      await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
      inFlight.delete(safe);
    }
  })();

  inFlight.set(safe, task);
  return task;
}

export async function removeEngine(id: string): Promise<boolean> {
  const safe = sanitizeId(id);
  await fsp.rm(engineDirectory(safe), { recursive: true, force: true });
  return installedBinary(safe) === null;
}
