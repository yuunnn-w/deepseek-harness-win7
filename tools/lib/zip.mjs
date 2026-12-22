// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Minimal ZIP reader (the subset vendor artifacts use: stored + deflate, one archive file).
//
// Why this exists: the vendor fetch step used to shell out to the host's unzipper, and on a GitHub
// runner `Expand-Archive` exited 0 while extracting nothing (its own module threw
// MethodCountCouldNotFindBest). A build step that reports success and delivers no files is worse
// than one that fails, because the next gate then reports a missing tool instead of the real cause.
// Parsing the archive here means we can verify each pinned entry we asked for, and say which
// entries the package actually contains when one is missing.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const EOCD64_SIG = 0x06064b50;
const EOCD64_LOC_SIG = 0x07064b50;
const CDD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;

/** @param {Buffer} buf */
function u16(buf, at) {
  return buf.readUInt16LE(at);
}
function u32(buf, at) {
  return buf.readUInt32LE(at);
}

function findEocd(buf) {
  // The EOCD record is 22 bytes plus an optional comment of at most 64 KiB.
  const start = Math.max(0, buf.length - 22 - 0xffff);
  for (let at = buf.length - 22; at >= start; at -= 1) {
    if (u32(buf, at) === EOCD_SIG) return at;
  }
  throw new Error('not a zip file: no end-of-central-directory record');
}

function zip64Start(buf, eocd) {
  if (u32(buf, eocd + 16) !== 0xffffffff) return null;
  const loc = eocd - 20;
  if (loc < 0 || u32(buf, loc) !== EOCD64_LOC_SIG) return null;
  const eocd64 = Number(buf.readBigUInt64LE(loc + 8));
  if (u32(buf, eocd64) !== EOCD64_SIG) return null;
  return { count: Number(buf.readBigUInt64LE(eocd64 + 32)), offset: Number(buf.readBigUInt64LE(eocd64 + 48)) };
}

/**
 * Read the central directory.
 * @param {Buffer} buf
 * @returns {Map<string, {method:number, compressed:number, size:number, offset:number, directory:boolean}>}
 */
export function zipEntries(buf) {
  const eocd = findEocd(buf);
  const wide = zip64Start(buf, eocd);
  const count = wide ? wide.count : u16(buf, eocd + 10);
  const offset = wide ? wide.offset : u32(buf, eocd + 16);
  const entries = new Map();
  let at = offset;
  for (let i = 0; i < count; i += 1) {
    if (u32(buf, at) !== CDD_SIG) throw new Error(`corrupt central directory at ${at}`);
    const method = u16(buf, at + 10);
    const compressed = u32(buf, at + 20) === 0xffffffff && wide ? Number(buf.readBigUInt64LE(at + 56 + 8)) : u32(buf, at + 20);
    const size = u32(buf, at + 24) === 0xffffffff && wide ? Number(buf.readBigUInt64LE(at + 56 + 16)) : u32(buf, at + 24);
    const nameLen = u16(buf, at + 28);
    const extraLen = u16(buf, at + 30);
    const commentLen = u16(buf, at + 32);
    const external = u32(buf, at + 38);
    const localOffset = u32(buf, at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    entries.set(name, {
      method,
      compressed,
      size,
      offset: localOffset,
      mode: (external >>> 16) & 0xffff,
      directory: name.endsWith('/') || (external & 0x10) !== 0,
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Decompress one entry's bytes. */
export function zipRead(buf, entries, name) {
  const entry = entries.get(name);
  if (!entry) throw new Error(`no such entry: ${name}`);
  let at = entry.offset;
  if (u32(buf, at) !== LOCAL_SIG) throw new Error(`corrupt local header for ${name}`);
  const nameLen = u16(buf, at + 26);
  const extraLen = u16(buf, at + 28);
  // Sizes may be zero in the local header when the archive used a data descriptor; the central
  // directory is the authority, so the byte range comes from there.
  const data = buf.subarray(at + 30 + nameLen + extraLen, at + 30 + nameLen + extraLen + entry.compressed);
  if (entry.method === STORED) return Buffer.from(data);
  if (entry.method === DEFLATED) return zlib.inflateRawSync(data);
  throw new Error(`unsupported zip method ${entry.method} for ${name}`);
}

function safeJoin(targetDir, name) {
  const rel = name.replace(/\\/g, '/');
  if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel) || rel.split('/').includes('..')) return null;
  const full = path.join(targetDir, rel);
  const inside = path.resolve(full) === path.resolve(targetDir) || path.resolve(full).startsWith(`${path.resolve(targetDir)}${path.sep}`);
  return inside ? full : null;
}

/**
 * Extract exactly the wanted entries (paths inside the archive, or names ending with them). A wanted
 * entry that ends with `/` is a directory prefix — that is how the manifest pins "everything under
 * Config/x64/" instead of guessing each file name, while still failing if the directory moved.
 * @returns {{extracted: string[], missing: string[], names: string[]}} `names` is every entry, so a
 * caller can show what the package really contains when a pinned path moved.
 */
export function zipExtract(archivePath, targetDir, wanted) {
  const buf = readFileSync(archivePath);
  const entries = zipEntries(buf);
  const names = [...entries.keys()];
  const extracted = [];
  const missing = [];
  for (const want of wanted) {
    const needle = want.replace(/\\/g, '/');
    const hits = needle.endsWith('/')
      ? names.filter((n) => n === needle || n.startsWith(needle) || n.includes(`/${needle}`))
      : names.filter((n) => n === needle || n.endsWith(`/${needle}`));
    if (!hits.length) {
      missing.push(want);
      continue;
    }
    for (const name of hits) {
      const entry = entries.get(name);
      if (entry.directory) continue;
      const target = safeJoin(targetDir, name);
      if (!target) {
        missing.push(`${want} (unsafe path in archive: ${name})`);
        continue;
      }
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, entry.size === 0 && entry.compressed === 0 ? Buffer.alloc(0) : zipRead(buf, entries, name));
      extracted.push(name);
    }
  }
  return { extracted, missing, names };
}

/**
 * Extract every entry of a zip archive into `targetDir` (safe paths only). Symlink entries (common in
 * MinGit archives) are materialised as real file copies of their resolved target so extraction never
 * needs SeCreateSymbolicLinkPrivilege on Windows. `stripPrefix` (when given) removes that leading
 * directory prefix from every extracted path.
 */
export function extractZipAll(archivePath, targetDir, { stripPrefix = '' } = {}) {
  const buf = readFileSync(archivePath);
  const entries = zipEntries(buf);
  const bs = String.fromCharCode(92);
  const strip = stripPrefix.split(bs).join('/').replace(/^\/+/, '');
  const contentCache = new Map();
  const readResolved = (name, depth = 0) => {
    if (depth > 8) throw new Error(`symlink chain too deep for ${name}`);
    if (contentCache.has(name)) return contentCache.get(name);
    const entry = entries.get(name);
    if (!entry) throw new Error(`archive entry missing: ${name}`);
    if (!entry.directory && (entry.mode & 0xf000) === 0xa000) {
      const linkText = zipRead(buf, entries, name).toString('utf8').trim();
      const baseDir = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : '';
      const resolvedRel = path.posix.normalize(`${baseDir}${linkText}`);
      const resolved = readResolved(resolvedRel, depth + 1);
      contentCache.set(name, resolved);
      return resolved;
    }
    const data = entry.directory ? Buffer.alloc(0) : (entry.size === 0 && entry.compressed === 0 ? Buffer.alloc(0) : zipRead(buf, entries, name));
    contentCache.set(name, data);
    return data;
  };
  let count = 0;
  for (const [name, entry] of entries) {
    if (strip && !name.startsWith(strip)) continue;
    const rel = strip ? name.slice(strip.length) : name;
    if (!rel || rel.endsWith('/')) continue;
    const target = safeJoin(targetDir, rel);
    if (!target) throw new Error(`unsafe path in archive: ${name}`);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, readResolved(name));
    count += 1;
  }
  return { extracted: count };
}
