// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Minimal asar reader — just enough to ask "what is actually inside the shipped app".
//
// asar is a JSON index followed by a block of file bytes. Reading the index is cheap (the header is
// at the front of the file), and it answers questions the build tree cannot: electron-builder is free
// to pack, filter, or relocate anything between `work/apps/desktop/out` and `resources/app.asar`.
// Every claim about the shipped artifact ("the UI is there", "the commercial update feed is not")
// should be checked here, not in the directory the build wrote.
import { openSync, readSync, closeSync, fstatSync } from 'node:fs';

const MAX_HEADER_BYTES = 32 * 1024 * 1024;

function align4(n) {
  return (n + 3) & ~3;
}

/**
 * Read the archive index. asar nests two Chromium pickles in front of the JSON:
 *   [uint32 4][uint32 headerBytes][uint32 headerBytes-4][uint32 jsonBytes][json…padded][blocks]
 * so the JSON starts at 16 and the file blocks at 8 + align4(headerBytes).
 * @param {string} archivePath
 * @returns {{files: Map<string, {size:number, offset:number|null, unpacked?:boolean, sha256?:string}>, blocksOffset:number, headerBytes:number}}
 */
export function readAsarIndex(archivePath) {
  const fd = openSync(archivePath, 'r');
  try {
    const lead = Buffer.alloc(16);
    readSync(fd, lead, 0, 16, 0);
    if (lead.readUInt32LE(0) !== 4) throw new Error(`${archivePath}: not an asar archive (first field is ${lead.readUInt32LE(0)}, expected 4)`);
    const headerBytes = lead.readUInt32LE(4);
    const jsonStringBytes = lead.readUInt32LE(12);
    if (jsonStringBytes > MAX_HEADER_BYTES) throw new Error(`${archivePath}: index of ${jsonStringBytes} bytes is implausibly large`);
    const json = Buffer.alloc(jsonStringBytes);
    readSync(fd, json, 0, jsonStringBytes, 16);
    const header = JSON.parse(json.toString('utf8'));
    const files = new Map();
    const walk = (node, prefix) => {
      for (const [name, entry] of Object.entries(node.files ?? {})) {
        const p = prefix ? `${prefix}/${name}` : name;
        if (entry.files) walk(entry, p);
        else files.set(p, {
          size: Number(entry.size ?? 0),
          offset: entry.offset === undefined ? null : Number(entry.offset),
          unpacked: entry.unpacked === true,
          sha256: entry.integrity?.hash,
        });
      }
    };
    if (header.files) walk(header, '');
    return { files, blocksOffset: 8 + align4(headerBytes), headerBytes };
  } finally {
    closeSync(fd);
  }
}

/** Read one entry's bytes (small entries only — this is for spot checks, not extraction). */
export function readAsarFile(archivePath, index, entryPath, maxBytes = 1 << 20) {
  const entry = index.files.get(entryPath);
  if (!entry) throw new Error(`no such entry: ${entryPath}`);
  if (entry.offset === null) throw new Error(`${entryPath} is unpacked, it is not in the block area`);
  const fd = openSync(archivePath, 'r');
  try {
    const length = Math.min(entry.size, maxBytes);
    const buf = Buffer.alloc(length);
    readSync(fd, buf, 0, length, index.blocksOffset + entry.offset);
    return buf;
  } finally {
    closeSync(fd);
  }
}

/** Path lookups that ignore separators and case, the way a human reads an archive listing.
 *  A needle ending in `/` is a directory **relative to the archive root** — anchoring it matters:
 *  `out/` should mean the application's own chunks, not every third-party path that contains
 *  `/out/`, which would let a package's own code decide whether our gate passes. */
export function findAsar(index, needle) {
  const want = needle.replace(/\\/g, '/').toLowerCase();
  return [...index.files.keys()].filter((p) => {
    const key = p.replace(/\\/g, '/').toLowerCase();
    if (want.endsWith('/')) return key.startsWith(want);
    return key === want || key.endsWith(`/${want}`);
  });
}
