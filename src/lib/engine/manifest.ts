/**
 * Catalog of classic chess engines the app can drive.
 *
 * Deliberately a *catalog*, not a dependency: no engine binary is shipped in
 * this repository. Each entry points at a pinned upstream release; the node
 * server downloads it into a directory outside the repository
 * (`LLM_CHESS_ENGINES_DIR`, default `~/.local/share/llm-chess/engines`) the
 * first time someone asks for it. Bumping an engine = bumping a URL here.
 *
 * Sizes are the size of the download, used to warn before pulling ~80 MB.
 */

export type EnginePlatform = "linux-x64" | "linux-arm64" | "darwin-arm64" | "darwin-x64" | "win32-x64";

export interface EngineAsset {
  url: string;
  /** `file` = the download *is* the executable (no archive). */
  archive: "file" | "tar.gz" | "zip";
  /** Candidate file names (regex, case-insensitive) to keep once unpacked. */
  binary: string;
  /** Download size in MB. */
  sizeMb: number;
  /** SHA-256 of the downloaded bytes, from the GitHub release digest. */
  sha256?: string;
}

export interface EngineManifestEntry {
  id: string;
  name: string;
  author: string;
  version: string;
  license: string;
  homepage: string;
  /** One-line factual description; the UI prefers its own translated copy. */
  blurb: string;
  /** `UCI_LimitStrength` / `UCI_Elo` range, when the engine supports it. */
  elo?: { min: number; max: number };
  /** Optional default numbers for the sidebar. */
  defaults?: { movetime?: number; hashMb?: number; threads?: number };
  assets: Partial<Record<EnginePlatform, EngineAsset>>;
}

export const ENGINE_MANIFEST: EngineManifestEntry[] = [
  {
    id: "stockfish",
    name: "Stockfish",
    author: "the Stockfish developers",
    version: "19",
    license: "GPL-3.0",
    homepage: "https://stockfishchess.org",
    blurb: "The reference open-source engine. One universal binary per platform, NNUE evaluation built in.",
    elo: { min: 1320, max: 3190 },
    defaults: { movetime: 1200, hashMb: 64, threads: 1 },
    assets: {
      "linux-x64": {
        url: "https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-linux-x86-64-universal.tar.gz",
        archive: "tar.gz",
        binary: "^stockfish-linux-x86-64-universal$",
        sizeMb: 81,
        sha256: "9defc0d4e55d49c65a6d042f3e571a39fcea499ade6dbe741b53b8c65e03611f",
      },
      "linux-arm64": {
        url: "https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-linux-arm64-universal.tar.gz",
        archive: "tar.gz",
        binary: "^stockfish-linux-arm64-universal$",
        sizeMb: 80,
        sha256: "fe26cfd1d9db4c8af3d21e24d9ff34cacb31c1f940085a7583da11796f2bac01",
      },
      "darwin-arm64": {
        url: "https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-macos-universal.tar.gz",
        archive: "tar.gz",
        binary: "^stockfish-macos-universal$",
        sizeMb: 82,
        sha256: "a1f0e3bcc5a6927a11fe6fc8e54a779754645f3c2bae2cf13420fd1957adaa77",
      },
      "darwin-x64": {
        url: "https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-macos-universal.tar.gz",
        archive: "tar.gz",
        binary: "^stockfish-macos-universal$",
        sizeMb: 82,
      },
      "win32-x64": {
        url: "https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-windows-x86-64-universal.zip",
        archive: "zip",
        binary: "^stockfish-windows-x86-64-universal\\.exe$",
        sizeMb: 81,
        sha256: "3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7",
      },
    },
  },
  {
    id: "viridithas",
    name: "Viridithas",
    author: "Cosmo Bobak",
    version: "20.0.0",
    license: "GPL-3.0",
    homepage: "https://github.com/cosmobobak/viridithas",
    blurb: "A modern Rust engine with its own NNUE. Very strong for its size, no strength limiting.",
    defaults: { movetime: 1200, hashMb: 64, threads: 1 },
    assets: {
      "linux-x64": {
        url: "https://github.com/cosmobobak/viridithas/releases/download/v20.0.0/viridithas-20-linux-x86-64-v3",
        archive: "file",
        binary: "^viridithas",
        sizeMb: 58,
        sha256: "eb53de2fde546f3ba294407e3e8986dc3859bb1818f2ef4cf2fd85d077779973",
      },
      "darwin-arm64": {
        url: "https://github.com/cosmobobak/viridithas/releases/download/v20.0.0/viridithas-20-macos-aarch64",
        archive: "file",
        binary: "^viridithas",
        sizeMb: 57,
        sha256: "9ab84379f0241d94f926666eef8385ab032c585bb3055f27a3fbae423b75fd41",
      },
      "win32-x64": {
        url: "https://github.com/cosmobobak/viridithas/releases/download/v20.0.0/viridithas-20-win-x86-64-v3.exe",
        archive: "file",
        binary: "^viridithas",
        sizeMb: 57,
        sha256: "c7fa86b2b46fe1c34b0ea3715ad3b4a61d3d984ec63d50b1d6b4f187332fbc51",
      },
    },
  },
  {
    id: "shashchess",
    name: "ShashChess",
    author: "Andrea Manzo",
    version: "42.3",
    license: "GPL-3.0",
    homepage: "https://github.com/amchess/ShashChess",
    blurb: "A Stockfish derivative tuned for human-like, aggressive play. Orca personality.",
    elo: { min: 1320, max: 3190 },
    defaults: { movetime: 1200, hashMb: 64, threads: 1 },
    assets: {
      "linux-x64": {
        url: "https://github.com/amchess/ShashChess/releases/download/42.3/ShashChess42.3-universal",
        archive: "file",
        binary: "^shashchess.*universal$",
        sizeMb: 14,
        sha256: "4bdf0907a31396218b9f63ad55e66e08f6c250ac89e53ef9d7b4d68ef9805c87",
      },
      "win32-x64": {
        url: "https://github.com/amchess/ShashChess/releases/download/42.3/ShashChess42.3-universal.exe",
        archive: "file",
        binary: "^shashchess.*universal\\.exe$",
        sizeMb: 17,
        sha256: "2a3cbd0676367229c5877a4777fbc07c2f5ec3ac4f25a34bc7a5a29723a07912",
      },
    },
  },
  {
    id: "fairy-stockfish",
    name: "Fairy-Stockfish",
    author: "Fabian Fichter",
    version: "14",
    license: "GPL-3.0",
    homepage: "https://github.com/fairy-stockfish/Fairy-Stockfish",
    blurb: "Tiny (~2 MB) Stockfish fork with variant support; a light fallback on slow machines.",
    elo: { min: 500, max: 2850 },
    defaults: { movetime: 1200, hashMb: 32, threads: 1 },
    assets: {
      "linux-x64": {
        url: "https://github.com/fairy-stockfish/Fairy-Stockfish/releases/download/fairy_sf_14/fairy-stockfish_x86-64",
        archive: "file",
        binary: "^fairy-stockfish_x86-64$",
        sizeMb: 3,
      },
      "win32-x64": {
        url: "https://github.com/fairy-stockfish/Fairy-Stockfish/releases/download/fairy_sf_14/fairy-stockfish_x86-64.exe",
        archive: "file",
        binary: "^fairy-stockfish_x86-64\\.exe$",
        sizeMb: 2,
      },
    },
  },
];

/** Catalog id used when the user has not picked anything yet. */
export const DEFAULT_ENGINE_ID = "stockfish";
