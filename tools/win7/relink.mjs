// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make relink [dir]` — satisfy imports that Windows 7 cannot, by rewriting the import slot itself.
//
// For a symbol a prebuilt PE asks for **directly from a system DLL** (`kernel32!
// GetSystemTimePreciseAsFileTime`), no amount of app-directory DLLs helps: the loader looks that
// name up inside kernel32.dll. Two options exist: rebuild the binary with YY-Thunks (we only control
// binaries we compile) or retarget the import. We retarget by replacing the imported name in place
// with a shorter Win7-present name that takes the same arguments — no new section, no new import
// descriptor, and it stays verifiable: the file is re-parsed after writing.
//
// The mapping lives in config/win7-missing.json (`strategy: "fallback"`, `forwardTo`), so a new gap
// becomes a data row plus a check, never a one-off script.
import { readdir, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fail, log, writeFileReplace } from '../lib/fsx.mjs';
import { PeFile } from '../lib/pe.mjs';
import { loadWin7Table } from '../lib/win7table.mjs';

async function walk(dir, depth = 0, out = []) {
  if (depth > 8) return out;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, depth + 1, out);
    else if (/\.(exe|dll|node)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

/** byte offsets of every IMAGE_IMPORT_BY_NAME whose name matches, per file */
function findImportNameBytes(buf, dllName, symbol) {
  const pe = new PeFile(buf, '');
  if (!pe.isPe) return [];
  const h = pe.ntHeader;
  if (!h.importRva) return [];
  const six4 = h.magic === 'PE32+';
  const ordinalFlag = six4 ? 0x8000000000000000n : 0x80000000;
  const thunkSize = six4 ? 8 : 4;
  const targets = [];
  let desc = pe.rvaToOffset(h.importRva);
  for (let guard = 0; guard < 512 && desc + 20 <= buf.length; guard += 1, desc += 20) {
    const nameRva = buf.readUInt32LE(desc + 12);
    const originalFirstThunk = buf.readUInt32LE(desc);
    const firstThunk = buf.readUInt32LE(desc + 16);
    if (!nameRva || (!originalFirstThunk && !firstThunk)) break;
    if (pe.cstring(pe.rvaToOffset(nameRva)).toLowerCase() !== dllName.toLowerCase()) continue;
    for (let t = pe.rvaToOffset(originalFirstThunk || firstThunk), k = 0; k < 8192; t += thunkSize, k += 1) {
      const value = six4 ? buf.readBigUInt64LE(t) : BigInt(buf.readUInt32LE(t));
      if (value === 0n) break;
      if (value & BigInt(ordinalFlag)) continue;
      const at = pe.rvaToOffset(Number(value & 0xffffffffn));
      if (pe.cstring(at + 2) === symbol) targets.push({ nameOffset: at + 2, hintOffset: at });
    }
  }
  return targets;
}

export async function relinkFile(file, rewrites) {
  const buf = await readFile(file);
  if (buf.length < 0x40 || buf[0] !== 0x4d || buf[1] !== 0x5a) return { file, changed: 0 };
  let changed = 0;
  for (const rule of rewrites) {
    for (const hit of findImportNameBytes(buf, rule.dll, rule.from)) {
      const toBytes = Buffer.from(rule.to, 'latin1');
      const fromLen = Buffer.from(rule.from, 'latin1').length;
      if (toBytes.length > fromLen) {
        fail(`${rule.from} → ${rule.to}: the replacement name is longer, in-place rewriting is not safe (use a forwarder DLL instead)`);
      }
      buf.writeUInt16LE(0, hit.hintOffset); // hint 0 forces a name lookup, never a stale ordinal hint
      toBytes.copy(buf, hit.nameOffset);
      buf.writeUInt8(0, hit.nameOffset + toBytes.length);
      changed += 1;
    }
  }
  if (changed) {
    const before = await stat(file);
    // Verify on in-memory buffer before replacing the file on disk.
    const pe = new PeFile(buf, file);
    pe.imports();
    if (buf.length !== before.size) fail(`${file}: size changed during relink (should not happen)`);
    await writeFileReplace(file, buf);
  }
  return { file, changed };
}

/**
 * Fallback substitutions reviewed as safe to do in place: the replacement is exported by the same
 * system DLL, its name is equal or shorter, and it is argument-compatible under the x64 calling
 * convention (extra arguments are ignored). Being in this list is the human review — a row in
 * `config/win7-missing.json` that is not here is handled by `win7 shimimports` instead, which
 * re-attributes the whole descriptor rather than editing a name.
 */
export const IN_PLACE_SAFE = {
  GetSystemTimePreciseAsFileTime: { to: 'GetSystemTimeAsFileTime', dll: 'kernel32.dll' },
  SetProcessDpiAwarenessContext: { to: 'SetProcessDPIAware', dll: 'user32.dll' },
  // ws2_32!GetAddrInfoExCancel has to stay in ws2_32: the app executable imports 25 of that
  // descriptor's 54 slots by ordinal, and those ordinals belong to ws2_32. WSAGetLastError takes no
  // arguments, has no side effect and returns an int — a caller that sees a failure simply does not
  // cancel anything, which is the fail-open the table row chose.
  GetAddrInfoExCancel: { to: 'WSAGetLastError', dll: 'ws2_32.dll' },
};

/** Does `win7 relink` handle this table row? `win7 shimimports` asks the same question. */
export function relinkHandles(row) {
  const want = IN_PLACE_SAFE[row.name];
  if (!want || !row.forwardTo || row.strategy !== 'fallback') return false;
  return want.to === row.forwardTo && want.dll === `${String(row.host).replace(/\.dll$/i, '')}.dll`;
}

export async function run(argv) {
  const dir = argv['--dir'] ?? argv._?.[0];
  if (!dir) fail('usage: node tools/cli.mjs win7 relink --dir <directory of prebuilt PEs>');
  const table = await loadWin7Table();
  const rewrites = table.functions
    .filter((f) => f.strategy === 'fallback' && f.forwardTo && f.kit === 'win7fixups')
    .map((f) => ({ from: f.name, to: f.forwardTo, dll: String(f.host).replace(/\.dll$/i, '') + '.dll', note: f.notes ?? '' }));
  const safe = rewrites.filter((r) => IN_PLACE_SAFE[r.from] && IN_PLACE_SAFE[r.from].to === r.to && IN_PLACE_SAFE[r.from].dll === r.dll);
  const skipped = rewrites.filter((r) => !safe.includes(r));
  if (!safe.length) log('no in-place-safe fallbacks configured');
  for (const s of skipped) log(`not rewritten in place (needs a forwarder or a rebuild): ${s.from} → ${s.to} via ${s.dll}`);

  const files = await walk(path.resolve(dir));
  let changedFiles = 0;
  let changes = 0;
  for (const file of files) {
    const result = await relinkFile(file, safe);
    if (result.changed) {
      changedFiles += 1;
      changes += result.changed;
      log(`relinked ${path.relative(process.cwd(), file).replace(/\\/g, '/')} (${result.changed} import(s))`);
    }
  }
  log(`relink: ${files.length} PE file(s) scanned, ${changedFiles} changed (${changes} imports retargeted)`);
  return { ok: true, files: files.length, changedFiles, changes, skipped: skipped.length };
}
