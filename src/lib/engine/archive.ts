/**
 * Tiny dependency-free archive reader (tar, tar.gz, zip).
 *
 * Engine release assets are packed as `.tar.gz` (Linux/macOS) or `.zip`
 * (Windows), and the project refuses to add an unzip dependency for that one
 * job. We therefore parse the containers ourselves: only regular files are
 * written, every path is sanitised, and the total output size is capped so a
 * malicious archive cannot fill the disk.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_ENTRIES = 4096;

/** Normalise an archive entry name; refuse absolute paths and `..` escapes. */
function safeJoin(root: string, name: string): string | null {
  const clean = name.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean || clean.includes("\0")) return null;
  const resolved = path.resolve(root, clean);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (!resolved.startsWith(rootWithSep)) return null;
  return resolved;
}

function writeEntry(root: string, name: string, data: Buffer, written: string[], budget: { left: number }): void {
  const target = safeJoin(root, name);
  if (!target) return;
  if (data.byteLength > budget.left) throw new Error("Archive is larger than the extraction budget.");
  budget.left -= data.byteLength;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data);
  written.push(target);
}

/* ---------------------------------------------------------------------- tar */

function readOctal(buffer: Buffer, offset: number, length: number): number {
  // GNU tar uses base-256 for very large values; engine archives never do, but
  // a stray flag would otherwise produce NaN.
  if (buffer[offset] & 0x80) {
    let value = 0;
    for (let i = offset + 1; i < offset + length; i++) value = value * 256 + buffer[i];
    return value;
  }
  const raw = buffer.subarray(offset, offset + length).toString("ascii").replace(/\0.*$/, "").trim();
  return raw ? Number.parseInt(raw, 8) || 0 : 0;
}

function cString(buffer: Buffer, offset: number, length: number): string {
  return buffer.subarray(offset, offset + length).toString("utf8").replace(/\0.*$/, "");
}

function extractTar(data: Buffer, destDir: string): string[] {
  const written: string[] = [];
  const budget = { left: MAX_TOTAL_BYTES };
  let offset = 0;
  let entries = 0;
  let pendingLongName: string | null = null;

  while (offset + 512 <= data.length) {
    const header = data.subarray(offset, offset + 512);
    // Two zero blocks mark the end of the archive.
    if (header.every((byte) => byte === 0)) break;

    const size = readOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 48);
    const prefix = cString(header, 345, 155);
    const name = pendingLongName ?? (prefix ? `${prefix}/${cString(header, 0, 100)}` : cString(header, 0, 100));
    pendingLongName = null;

    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > data.length) break;

    if (type === "L") {
      // GNU long name: the payload of this block names the next entry.
      pendingLongName = data.subarray(dataStart, dataEnd).toString("utf8").replace(/\0.*$/, "");
    } else if (type === "0" || type === "\0" || type === "7") {
      if (++entries > MAX_ENTRIES) throw new Error("Archive contains too many files.");
      writeEntry(destDir, name, data.subarray(dataStart, dataEnd), written, budget);
    }
    // Directories, symlinks, hard links, pax headers: skipped on purpose.

    offset = dataStart + Math.ceil(size / 512) * 512;
  }
  return written;
}

/* ---------------------------------------------------------------------- zip */

function findEndOfCentralDirectory(data: Buffer): number {
  const min = Math.max(0, data.length - 65_557);
  for (let i = data.length - 22; i >= min; i--) {
    if (data.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

function extractZip(data: Buffer, destDir: string): string[] {
  const eocd = findEndOfCentralDirectory(data);
  if (eocd < 0) throw new Error("Not a zip archive (end of central directory not found).");

  const count = data.readUInt16LE(eocd + 10);
  const cdOffset = data.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) {
    throw new Error("Zip64 archives are not supported.");
  }

  if (count > MAX_ENTRIES) throw new Error("Archive contains too many files.");

  const written: string[] = [];
  const budget = { left: MAX_TOTAL_BYTES };
  let cursor = cdOffset;

  for (let i = 0; i < count; i++) {
    if (cursor + 46 > data.length || data.readUInt32LE(cursor) !== 0x02014b50) break;
    const method = data.readUInt16LE(cursor + 10);
    const compressedSize = data.readUInt32LE(cursor + 20);
    const uncompressedSize = data.readUInt32LE(cursor + 24);
    const nameLength = data.readUInt16LE(cursor + 28);
    const extraLength = data.readUInt16LE(cursor + 30);
    const commentLength = data.readUInt16LE(cursor + 32);
    const externalAttributes = data.readUInt32LE(cursor + 38);
    const localOffset = data.readUInt32LE(cursor + 42);
    const name = data.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    cursor += 46 + nameLength + extraLength + commentLength;

    // Directories: unix mode 0o40000 lives in the high 16 bits.
    const unixMode = (externalAttributes >>> 16) & 0o170000;
    if (name.endsWith("/") || unixMode === 0o040000) continue;
    if (localOffset + 30 > data.length || data.readUInt32LE(localOffset) !== 0x04034b50) continue;

    const localNameLength = data.readUInt16LE(localOffset + 26);
    const localExtraLength = data.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const raw = data.subarray(start, start + compressedSize);

    if (uncompressedSize > budget.left) throw new Error("Archive is larger than the extraction budget.");

    let content: Buffer;
    if (method === 0) content = raw;
    else if (method === 8) content = zlib.inflateRawSync(raw, { maxOutputLength: budget.left });
    else throw new Error(`Unsupported zip compression method ${method}.`);
    writeEntry(destDir, name, content, written, budget);
  }
  return written;
}

/* --------------------------------------------------------------------- API */

export function extractArchive(
  kind: "tar.gz" | "zip",
  payload: Buffer,
  destDir: string,
): string[] {
  fs.mkdirSync(destDir, { recursive: true });
  if (kind === "zip") return extractZip(payload, destDir);
  return extractTar(zlib.gunzipSync(payload, { maxOutputLength: MAX_TOTAL_BYTES }), destDir);
}
