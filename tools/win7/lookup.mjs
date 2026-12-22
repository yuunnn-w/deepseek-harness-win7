// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `win7 lookup` — point one dynamic `GetProcAddress(GetModuleHandle/LoadLibrary(mod), proc)` lookup at
// the compat kit module without touching the original module string.
//
// Why a tool separate from both `shimimports` and `procprng`:
//   * `shimimports` rewrites import descriptors — it cannot reach symbols resolved at runtime with
//     GetModuleHandleW/LoadLibraryW + GetProcAddress, which never appear in any import table.
//   * `procprng` rewrites the module string bytes in place, so it can only be used when EVERY xref of
//     that string is a checked ProcessPrng lookup. A module like `ws2_32.dll` has other users: changing
//     the bytes of L"ws2_32.dll" would send those other users to win7fixups.dll too.
// Instead this tool rewrites ONLY the 4-byte RIP-relative displacement of the `lea` instruction at a
// site proven (through the IAT) to do:
//     lea reg, [L"<sourceModule>"] ; call [GetModuleHandleW|LoadLibraryW] ;
//     ... lea reg, ["<procName>"] ; call [GetProcAddress]
// pointing that `lea` at a separate UTF-16 `L"<module>"` string written into claimable section tail
// (past VirtualSize, all zeros, non-executable — same rule as shimimports' findSafeSlot).
//
// Measured motivation (Windows 7 SP1 6.1.7601, Electron 45.1.0):
//   libuv `uv_os_gethostname` resolves `ws2_32.dll!GetHostNameW` this way (Electron 45 main exe RVA
//   0x36146a0 — the ONLY lea xref to L"ws2_32.dll" in that image). `GetHostNameW` is a Windows 8 (6.2)
//   export, so on Win7 GetProcAddress returns NULL and libuv returns UV_ENOSYS (-4054); the desktop
//   controller calls os.hostname() at module top level and dies in an unhandled ERR_SYSTEM_ERROR.
//   Routing that one `lea` to win7fixups.dll (which exports GetHostNameW, backed by ws2_32!gethostname)
//   leaves every other ws2_32 lookup and the L"ws2_32.dll" string byte-for-byte unchanged.

import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fail, log } from '../lib/fsx.mjs';
import { PeFile } from '../lib/pe.mjs';

const IMAGE_SCN_MEM_EXECUTE = 0x20000000;
const MODULE_HANDLE_CALLS = new Set(['getmodulehandlew', 'loadlibraryw']);
const GET_PROC_ADDRESS = new Set(['getprocaddress']);

function sections(pe) {
  const h = pe.ntHeader;
  const out = [];
  for (let i = 0; i < h.sections; i += 1) {
    const e = h.sectionTable + i * 40;
    out.push({
      headerOffset: e,
      name: pe.buf.subarray(e, e + 8).toString('latin1').replace(/\0+$/, ''),
      vsize: pe.dv.getUint32(e + 8, true),
      va: pe.dv.getUint32(e + 12, true),
      rawSize: pe.dv.getUint32(e + 16, true),
      raw: pe.dv.getUint32(e + 20, true),
      characteristics: pe.dv.getUint32(e + 36, true),
    });
  }
  return out;
}

function rvaToOffset(secs, rva) {
  for (const s of secs) {
    const vs = s.vsize ?? s.virtualSize ?? 0;
    if (s.raw && rva >= s.va && rva < s.va + Math.max(vs, s.rawSize)) return s.raw + (rva - s.va);
  }
  return rva >= 0 && rva < 0x1000 ? rva : null;
}

function offsetToRva(secs, off) {
  for (const s of secs) {
    if (s.raw && off >= s.raw && off < s.raw + s.rawSize) return s.va + (off - s.raw);
  }
  return null;
}

function isLeaRip(buf, o) {
  return (buf[o] === 0x48 || buf[o] === 0x4c) && buf[o + 1] === 0x8d && (buf[o + 2] & 0xc7) === 0x05;
}

/** Collect `lea reg, [rip+disp32]` instructions in executable sections targeting any RVA in wantedRvas. */
function collectLeaTargets(buf, secs, wantedRvas) {
  const refs = new Map();
  for (const s of secs) {
    if (!(s.characteristics & IMAGE_SCN_MEM_EXECUTE)) continue;
    const end = s.raw + s.rawSize - 7;
    for (let o = s.raw; o < end; o += 1) {
      if (!isLeaRip(buf, o)) continue;
      const insnRva = s.va + (o - s.raw);
      const target = insnRva + 7 + buf.readInt32LE(o + 3);
      if (!wantedRvas.has(target)) continue;
      if (!refs.has(target)) refs.set(target, []);
      refs.get(target).push({ src: insnRva, next: insnRva + 7 });
      o += 6;
    }
  }
  return refs;
}

/** Map IAT slot RVA -> imported function name (lowercased). Thunk names survive descriptor re-attribution. */
function iatSlotNames(pe) {
  const map = new Map();
  const stride = pe.ntHeader.magic === 'PE32+' ? 8 : 4;
  for (const d of [...pe.imports(), ...pe.delayImports()]) {
    d.functions.forEach((fn, i) => {
      if (fn.name) map.set(d.iatRva + i * stride, fn.name.toLowerCase());
    });
  }
  return map;
}

function findCallIn(buf, secs, startRva, endRva, slotNames, expectedSet) {
  for (let r = startRva; r + 6 <= endRva; r += 1) {
    const o = rvaToOffset(secs, r);
    if (o === null || o + 6 > buf.length) return null;
    if (buf[o] === 0xff && buf[o + 1] === 0x15) {
      const target = r + 6 + buf.readInt32LE(o + 2);
      const name = slotNames.get(target);
      if (name && expectedSet.has(name)) return { callRva: r, end: r + 6, name };
    }
  }
  return null;
}

function asciiAt(buf, secs, rva) {
  const off = rvaToOffset(secs, rva);
  if (off === null || off >= buf.length) return null;
  let end = off;
  while (end < buf.length && end - off < 160 && buf[end] !== 0) end += 1;
  if (end === off || end >= buf.length || buf[end] !== 0) return null;
  const text = buf.subarray(off, end).toString('latin1');
  return /^[\x21-\x7e]{1,128}$/.test(text) ? text : null;
}

/**
 * Verify that `lea` at `leaRva` is the module argument of a dynamic `GetProcAddress` lookup.
 * `procMatch` is either an exact export name string or a Set of acceptable export names.
 * Returns null unless BOTH the module-handle call and the matching proc `lea` + `GetProcAddress`
 * call are present at the expected offsets (no guessing from string adjacency alone).
 */
export function matchDynamicLookupAt(buf, secs, slotNames, leaRva, moduleRva, procMatch) {
  const o = rvaToOffset(secs, leaRva);
  if (o === null || o + 7 > buf.length || !isLeaRip(buf, o)) return null;
  if (leaRva + 7 + buf.readInt32LE(o + 3) !== moduleRva) return null;
  const modCall = findCallIn(buf, secs, leaRva + 7, leaRva + 16, slotNames, MODULE_HANDLE_CALLS);
  if (modCall === null) return null;
  const windowEnd = Math.min(leaRva + 48, modCall.end + 40);
  for (let r = modCall.end; r + 7 <= windowEnd; r += 1) {
    const p = rvaToOffset(secs, r);
    if (p === null || p + 7 > buf.length) return null;
    if (!isLeaRip(buf, p)) continue;
    const procRva = r + 7 + buf.readInt32LE(p + 3);
    const name = asciiAt(buf, secs, procRva);
    if (name === null) continue;
    const match = typeof procMatch === 'string' ? name === procMatch : procMatch.has(name);
    if (!match) continue;
    const gp = findCallIn(buf, secs, r + 7, r + 7 + 24, slotNames, GET_PROC_ADDRESS);
    if (gp !== null) {
      return { leaRva, moduleRva, procLeaRva: r, procRva, procName: name, moduleCall: modCall.name, getProcEnd: gp.end };
    }
  }
  return null;
}

/** Used by procprng to recognise xrefs of an already-rewritten kit string that belong to `win7 lookup`. */
export function isKitDynamicLookupSite(buf, secs, slotNames, leaRva, moduleRva, kitExports) {
  return matchDynamicLookupAt(buf, secs, slotNames, leaRva, moduleRva, kitExports) !== null;
}

function findSafeSlot(buf, secs, size) {
  const byVa = [...secs].sort((a, b) => a.va - b.va);
  const nt = buf.readUInt32LE(0x3c);
  const sizeOfImage = buf.readUInt32LE(nt + 4 + 20 + 56);
  for (let i = 0; i < byVa.length; i += 1) {
    const s = byVa[i];
    if (!s.raw || !s.rawSize || (s.characteristics & IMAGE_SCN_MEM_EXECUTE)) continue;
    const cap = i + 1 < byVa.length ? byVa[i + 1].va - s.va : sizeOfImage - s.va;
    const reach = Math.min(s.rawSize, Math.max(cap, 0));
    const free = reach - s.vsize;
    if (free < size + 1) continue;
    const at = s.raw + ((s.vsize + 1) & ~1);
    if (at + size > s.raw + s.rawSize) continue;
    if (buf.subarray(at, at + size).some((byte) => byte !== 0)) continue;
    const used = at - s.raw + size;
    return { at, section: s, virtualSize: used };
  }
  return null;
}

function alignUp(value, alignment) {
  return Math.ceil(value / alignment) * alignment;
}

function findUtf16Occurrences(buf, secs, text) {
  const full = Buffer.from(`${text}\0`, 'utf16le');
  const out = [];
  let i = buf.indexOf(full);
  while (i !== -1) {
    const rva = offsetToRva(secs, i);
    if (rva !== null) out.push({ rva, off: i });
    i = buf.indexOf(full, i + 1);
  }
  return out;
}

/**
 * @param {Buffer} buf PE image bytes (mutated in place unless `verify` is set; pass a copy for dry runs)
 * @param {{moduleName?: string, sourceModule?: string, procName?: string, verify?: boolean}} options
 */
export function lookupImage(buf, options = {}) {
  const moduleName = options.moduleName ?? 'win7fixups.dll';
  const sourceModule = options.sourceModule ?? 'ws2_32.dll';
  const procName = options.procName ?? 'GetHostNameW';
  const pe = new PeFile(buf);
  const secs = sections(pe);
  const slotNames = iatSlotNames(pe);

  const sourceRvas = sourceModule.toLowerCase() === moduleName.toLowerCase()
    ? []
    : findUtf16Occurrences(buf, secs, sourceModule).map((o) => o.rva);
  const kitRvas = findUtf16Occurrences(buf, secs, moduleName).map((o) => o.rva);
  if (sourceRvas.length === 0 && kitRvas.length === 0) {
    return { ok: false, sites: 0, changed: 0, reason: `neither L"${sourceModule}" nor L"${moduleName}" found in image` };
  }

  const wanted = new Set([...sourceRvas, ...kitRvas]);
  const refs = collectLeaTargets(buf, secs, wanted);
  const byLea = new Map();
  for (const rva of sourceRvas) {
    for (const x of refs.get(rva) ?? []) {
      if (matchDynamicLookupAt(buf, secs, slotNames, x.src, rva, procName)) {
        byLea.set(x.src, { leaRva: x.src, kind: 'source', targetRva: rva });
      }
    }
  }
  for (const rva of kitRvas) {
    for (const x of refs.get(rva) ?? []) {
      if (matchDynamicLookupAt(buf, secs, slotNames, x.src, rva, procName)) {
        byLea.set(x.src, { leaRva: x.src, kind: 'kit', targetRva: rva });
      }
    }
  }
  const sites = [...byLea.values()].sort((a, b) => a.leaRva - b.leaRva);
  const sourceSites = sites.filter((s) => s.kind === 'source');
  const kitSites = sites.filter((s) => s.kind === 'kit');

  if (options.verify) {
    const ok = sites.length > 0 && sourceSites.length === 0;
    return {
      ok,
      verify: true,
      sites: sites.length,
      routed: kitSites.length,
      changed: 0,
      ...(ok ? {} : { reason: `${sourceSites.length} of ${sites.length} dynamic ${procName} lookup site(s) still target ${sourceModule}` }),
    };
  }

  if (sourceSites.length === 0) {
    return { ok: true, sites: sites.length, changed: 0, routed: kitSites.length };
  }

  // Snapshot source module strings so we can prove afterwards we never touched their bytes.
  const sourceSnapshots = findUtf16Occurrences(buf, secs, sourceModule).map((o) => ({
    off: o.off,
    bytes: Buffer.from(buf.subarray(o.off, o.off + Buffer.byteLength(`${sourceModule}\0`, 'utf16le'))),
  }));

  // Reuse a kit-module string slot that a previous run of this tool already pointed sites at, so a
  // second run neither allocates another string nor changes any displacement (changed === 0).
  let targetStrRva = kitSites.length ? kitSites[0].targetRva : null;
  const slotWrites = [];
  if (targetStrRva === null) {
    const newBytes = Buffer.from(`${moduleName}\0`, 'utf16le');
    const slot = findSafeSlot(buf, secs, newBytes.length);
    if (!slot) return { ok: false, sites: sites.length, changed: 0, reason: `no claimable non-executable section tail for UTF-16 ${moduleName} (${newBytes.length} bytes)` };
    newBytes.copy(buf, slot.at);
    buf.writeUInt32LE(alignUp(slot.virtualSize, 8), slot.section.headerOffset + 8);
    targetStrRva = slot.section.va + (slot.at - slot.section.raw);
  }

  for (const site of sourceSites) {
    const off = rvaToOffset(secs, site.leaRva);
    const disp = targetStrRva - (site.leaRva + 7);
    if (off === null || disp < -0x80000000 || disp > 0x7fffffff) {
      return { ok: false, sites: sites.length, changed: 0, reason: `disp32 out of range at RVA 0x${site.leaRva.toString(16)}` };
    }
    buf.writeInt32LE(disp, off + 3);
    slotWrites.push({ leaRva: site.leaRva, targetStrRva });
  }

  // Re-parse and prove every rewritten `lea` now resolves through `moduleName` for `procName`,
  // and that every L"<sourceModule>" string still has its original bytes.
  const check = new PeFile(buf);
  const checkSecs = sections(check);
  const checkSlots = iatSlotNames(check);
  for (const w of slotWrites) {
    if (!matchDynamicLookupAt(buf, checkSecs, checkSlots, w.leaRva, targetStrRva, procName)) {
      fail(`win7 lookup: post-write verification failed at RVA 0x${w.leaRva.toString(16)}`);
    }
  }
  for (const snap of sourceSnapshots) {
    if (!buf.subarray(snap.off, snap.off + snap.bytes.length).equals(snap.bytes)) {
      fail('win7 lookup: post-write verification found the source module string modified');
    }
  }

  return { ok: true, sites: sites.length, changed: slotWrites.length, routed: sites.length, targetStrRva };
}

async function topLevelExecutables(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isFile() && /\.exe$/i.test(e.name)) out.push(path.join(dir, e.name));
  }
  return out.sort();
}

export async function run(argv) {
  const moduleName = argv['--module'] ?? 'win7fixups.dll';
  const sourceModule = argv['--source-module'] ?? 'ws2_32.dll';
  const procName = argv['--proc'] ?? 'GetHostNameW';
  const verify = Boolean(argv['--verify']);
  const dryRun = Boolean(argv['--dry-run']);
  const allowEmpty = Boolean(argv['--allow-empty']);

  let files = [];
  if (argv['--file']) files = [path.resolve(String(argv['--file']))];
  else if (argv['--dir']) files = await topLevelExecutables(path.resolve(String(argv['--dir'])));
  else fail('usage: win7 lookup (--file <exe> | --dir <dir>) [--source-module ws2_32.dll] [--proc GetHostNameW] [--module win7fixups.dll] [--verify] [--dry-run] [--allow-empty]');

  let sites = 0;
  let changed = 0;
  for (const file of files) {
    const raw = await readFile(file);
    if (!raw.length || raw[0] !== 0x4d || raw[1] !== 0x5a) continue;
    if (!argv['--no-kit-check']) {
      const kitFile = path.join(path.dirname(file), moduleName);
      let kit;
      try {
        kit = new PeFile(await readFile(kitFile));
      } catch {
        fail(`win7 lookup: ${kitFile} is missing — the routed lookup would find no module exporting ${procName}`);
      }
      if (!kit.exports().includes(procName)) {
        fail(`win7 lookup: ${kitFile} does not export ${procName}`);
      }
    }
    const buf = Buffer.from(raw);
    const result = lookupImage(buf, { moduleName, sourceModule, procName, verify });
    if (!result.ok) fail(`win7 lookup: ${file}: ${result.reason}`);
    if (!allowEmpty && result.sites === 0) {
      fail(`win7 lookup: ${file}: no dynamic GetProcAddress("${procName}") lookup of L"${sourceModule}" matched — inspect how ${procName} is resolved now instead of shipping unpatched`);
    }
    sites += result.sites;
    changed += result.changed ?? 0;
    log(`${path.basename(file)}: ${result.sites} dynamic ${sourceModule}!${procName} lookup site(s) ${verify ? `already point at ${moduleName}` : dryRun ? `would point at ${moduleName} (${result.changed} change(s))` : `point at ${moduleName} (${result.changed} rewritten)`}`);
    if (!verify && !dryRun && result.changed > 0) await writeFile(file, buf);
  }
  return { ok: true, sites, changed };
}
