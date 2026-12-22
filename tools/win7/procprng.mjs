// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `win7 procprng` — make Chromium's checked ProcessPrng lookup find our kit module.
//
// Why this is not an import-table edit and not an app-directory DLL:
// Chromium's `base/rand_util_win.cc` (Electron 45 / Chromium here, identical in our build and in
// upstream's) does, in three inlined `GetProcessPrng()` bodies:
//     hmod = LoadLibraryW(L"bcryptprimitives.dll");
//     process_prng_fn = GetProcAddress(hmod, "ProcessPrng");
//     CHECK(process_prng_fn);          // -> int3 (0x80000003) on failure
// `ProcessPrng` is a Windows 8+ export. Windows 7 System32 DOES have bcryptprimitives.dll, and it is
// already loaded into the process before Chromium runs (measured on 6.1.7601 SP1: 298,288 bytes,
// six `Get*Interface` exports, mapped by `bcrypt.dll`), so `LoadLibraryW` by name returns that loaded
// module and never searches the application directory. That is why dropping a `bcryptprimitives.dll`
// proxy next to the executable cannot work — the only way that lookup finds another module is to ask
// for a different module name.
//
// V8's own random-number setup has a second fatal lookup using UTF-16 L"bcryptprimitives" WITHOUT ".dll"
// (measured on Electron 45.1.0 at RVA 0x805d3b0: LoadLibraryW -> GetProcAddress("ProcessPrng") -> je abort()).
// Both strings are fatal, not fallbacks, so both get handled below.
//
// So we rewrite ONLY the module string(s) used by those checked lookups to the name of our compat kit
// (`win7fixups.dll`), which is already loaded into the process (imported by the exe) and exports
// `ProcessPrng` (implemented on RtlGenRandom / `advapi32!SystemFunction036`, which Windows 7 has).
// Nothing is hooked, no system file is touched, and `ProcessPrng` keeps its documented contract
// (fill `cbData` bytes, return TRUE on success).
//
// Refusals (all reasons, never guesses):
//   - a `bcryptprimitives.dll` string has ANY xref that is not a verified checked-ProcessPrng lookup
//     (proven through the IAT: LoadLibraryW -> GetProcAddress("ProcessPrng") -> conditional branch ->
//     int3), because another caller may need the real CNG module;
//   - the replacement name is longer than the original string's byte slot;
//   - a target executable has no win7fixups.dll beside it exporting ProcessPrng.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fail, log } from '../lib/fsx.mjs';
import { PeFile } from '../lib/pe.mjs';
import { isKitDynamicLookupSite } from './lookup.mjs';

const IMAGE_SCN_MEM_EXECUTE = 0x20000000;

function sections(pe) {
  const h = pe.ntHeader;
  const out = [];
  for (let i = 0; i < h.sections; i += 1) {
    const e = h.sectionTable + i * 40;
    out.push({
      name: pe.buf.subarray(e, e + 8).toString('latin1').replace(/\0+$/, ''),
      va: pe.dv.getUint32(e + 12, true),
      vsize: pe.dv.getUint32(e + 8, true),
      raw: pe.dv.getUint32(e + 20, true),
      rawSize: pe.dv.getUint32(e + 16, true),
      characteristics: pe.dv.getUint32(e + 36, true),
    });
  }
  return out;
}

function offsetToRva(secs, off) {
  for (const s of secs) if (off >= s.raw && off < s.raw + s.rawSize) return s.va + (off - s.raw);
  return null;
}

function rvaToOffset(secs, rva) {
  for (const s of secs) if (rva >= s.va && rva < s.va + Math.max(s.vsize, s.rawSize)) return s.raw + (rva - s.va);
  return null;
}

/** Collect every `lea reg, [rip+disp32]` in executable sections: instruction RVA -> target RVA. */
function collectLeaTargets(buf, secs, wantedRvas) {
  const refs = new Map();
  const add = (src, dst) => {
    if (!refs.has(dst)) refs.set(dst, []);
    refs.get(dst).push({ src, next: src + 7 });
  };
  for (const s of secs) {
    if (!(s.characteristics & IMAGE_SCN_MEM_EXECUTE)) continue;
    const end = s.raw + s.rawSize - 7;
    for (let o = s.raw; o < end; o += 1) {
      if (buf[o] !== 0x48 && buf[o] !== 0x4c) continue;
      if (buf[o + 1] !== 0x8d || (buf[o + 2] & 0xc7) !== 0x05) continue;
      const insnRva = s.va + (o - s.raw);
      const target = insnRva + 7 + buf.readInt32LE(o + 3);
      if (wantedRvas.has(target)) add(insnRva, target);
      o += 6;
    }
  }
  return refs;
}

/** Map IAT slot RVA -> imported function name (lowercased), so calls are verified, not assumed. */
function iatSlotNames(pe) {
  const map = new Map();
  const stride = pe.ntHeader.magic === 'PE32+' ? 8 : 4;
  for (const d of pe.imports()) {
    d.functions.forEach((fn, i) => {
      if (fn.name) map.set(d.iatRva + i * stride, fn.name.toLowerCase());
    });
  }
  return map;
}

/** Find a `call [rip+disp32]` within [start, end] whose IAT slot names `expected`; return its end RVA or null. */
function findCall(buf, secs, startRva, endRva, slotNames, expected) {
  for (let r = startRva; r + 6 <= endRva; r += 1) {
    const o = rvaToOffset(secs, r);
    if (o === null) return null;
    if (buf[o] === 0xff && buf[o + 1] === 0x15) {
      const target = r + 6 + buf.readInt32LE(o + 2);
      if (slotNames.get(target) === expected) return r + 6;
    }
  }
  return null;
}

/**
 * Decide whether the code starting at a module-string `lea` is a checked ProcessPrng lookup:
 *   lea module ; call [LoadLibraryW] ; ... ; lea ProcessPrng ; call [GetProcAddress] ; ... jnz ; ... int3
 */
export function isCheckedProcessPrngLookup(buf, secs, slotNames, refs, leaRva, moduleRva, processPrngRvas) {
  const o = rvaToOffset(secs, leaRva);
  if (o === null) return false;
  const disp = buf.readInt32LE(o + 3);
  if (leaRva + 7 + disp !== moduleRva) return false;
  const afterLoad = findCall(buf, secs, leaRva + 7, leaRva + 16, slotNames, 'loadlibraryw');
  if (afterLoad === null) return false;
  for (const prva of processPrngRvas) {
    for (const x of refs.get(prva) ?? []) {
      if (x.src < afterLoad || x.src > leaRva + 64) continue;
      const afterGet = findCall(buf, secs, x.next, x.next + 24, slotNames, 'getprocaddress');
      if (afterGet === null) continue;
      let seenConditional = false;
      for (let r = afterGet; r < afterGet + 48; r += 1) {
        const p = rvaToOffset(secs, r);
        if (p === null) break;
        if ((buf[p] === 0x0f && (buf[p + 1] & 0xf0) === 0x80) || (buf[p] & 0xf0) === 0x70) seenConditional = true;
        if (seenConditional && buf[p] === 0xcc) return true;
      }
    }
  }
  return false;
}

export function retargetProcessPrng(buf, options = {}) {
  const moduleName = options.moduleName ?? 'win7fixups.dll';
  const sourceModules = options.sourceModules ?? (options.sourceModule ? [options.sourceModule] : ['bcryptprimitives.dll', 'bcryptprimitives']);
  const lookupName = options.procName ?? 'ProcessPrng';
  const pe = new PeFile(buf);
  const secs = sections(pe);
  const slotNames = iatSlotNames(pe);

  const findUtf16Occurrences = (text) => {
    const full = Buffer.concat([Buffer.from(text, 'utf16le'), Buffer.from([0, 0])]);
    const out = [];
    let i = buf.indexOf(full);
    while (i !== -1) {
      const r = offsetToRva(secs, i);
      if (r !== null) out.push({ rva: r, off: i, slotLen: Buffer.byteLength(text, 'utf16le') });
      i = buf.indexOf(full, i + 1);
    }
    return out;
  };
  // Each source string's NUL terminator keeps 'bcryptprimitives' (V8) from matching 'bcryptprimitives.dll' (Chromium).
  const stringOccurrences = sourceModules.flatMap((name) => findUtf16Occurrences(name));
  const alreadyOccurrences = sourceModules.includes(moduleName) ? [] : findUtf16Occurrences(moduleName);

  const procRvas = new Set();
  const pneedle = Buffer.from(`${lookupName}\0`, 'latin1');
  let pi = buf.indexOf(pneedle);
  while (pi !== -1) {
    const r = offsetToRva(secs, pi);
    if (r !== null) procRvas.add(r);
    pi = buf.indexOf(pneedle, pi + 1);
  }

  const wanted = new Set([...stringOccurrences.map((s) => s.rva), ...alreadyOccurrences.map((s) => s.rva), ...procRvas]);
  const refs = collectLeaTargets(buf, secs, wanted);

  if (stringOccurrences.length === 0 && alreadyOccurrences.length === 0) {
    return { ok: true, sites: 0, changed: 0, reason: 'module string not present (nothing to do)' };
  }

  const newBytes = Buffer.from(moduleName, 'utf16le');
  const replacements = [];
  let siteCount = 0;
  const checkOcc = (occ, group) => {
    const xrefs = refs.get(occ.rva) ?? [];
    const bad = xrefs.filter((x) => !isCheckedProcessPrngLookup(buf, secs, slotNames, refs, x.src, occ.rva, procRvas));
    if (bad.length) {
      return `refusing: string at RVA 0x${occ.rva.toString(16)} has ${bad.length} xref(s) that are not checked ProcessPrng lookups (${bad.map((b) => '0x' + b.src.toString(16)).join(', ')})`;
    }
    return xrefs.length;
  };

  // `alreadyOccurrences` are strings that ALREADY say `win7fixups.dll` — this tool never rewrites their
  // bytes (only `source` occurrences are overwritten, and those still require 100% ProcessPrng xrefs).
  // Alongside checked ProcessPrng lookups, an existing kit string may also be referenced by verified
  // `win7 lookup` sites (module-handle call + GetProcAddress of a name this kit actually exports), which
  // is intentional and safe because the string already names the kit.
  const kitExports = options.kitExports ? new Set(options.kitExports) : null;
  for (const occ of alreadyOccurrences) {
    if ((refs.get(occ.rva) ?? []).length === 0) continue;
    const xrefs = refs.get(occ.rva) ?? [];
    const isPrng = (x) => isCheckedProcessPrngLookup(buf, secs, slotNames, refs, x.src, occ.rva, procRvas);
    const bad = xrefs.filter((x) => !isPrng(x) && !(kitExports && isKitDynamicLookupSite(buf, secs, slotNames, x.src, occ.rva, kitExports)));
    if (bad.length) {
      return { ok: false, sites: siteCount, changed: 0, reason: `refusing: kit string at RVA 0x${occ.rva.toString(16)} has ${bad.length} xref(s) that are neither checked ProcessPrng lookups nor verified kit-export lookups (${bad.map((b) => '0x' + b.src.toString(16)).join(', ')})` };
    }
    siteCount += xrefs.filter(isPrng).length;
  }
  for (const occ of stringOccurrences) {
    const xrefs = refs.get(occ.rva) ?? [];
    if (xrefs.length === 0) continue; // unreferenced string copy: leave it alone
    const n = checkOcc(occ, 'source');
    if (typeof n === 'string') return { ok: false, sites: siteCount, changed: 0, reason: n };
    siteCount += n;
    if (newBytes.length > occ.slotLen) {
      return { ok: false, sites: siteCount, changed: 0, reason: `refusing: ${moduleName} (${newBytes.length} B) does not fit into ${occ.slotLen} B` };
    }
    const already = buf.subarray(occ.off, occ.off + newBytes.length).equals(newBytes)
      && buf.subarray(occ.off + newBytes.length, occ.off + occ.slotLen).every((b) => b === 0);
    if (!already) replacements.push({ off: occ.off, slotLen: occ.slotLen });
  }

  for (const r of replacements) {
    newBytes.copy(buf, r.off);
    buf.fill(0, r.off + newBytes.length, r.off + r.slotLen);
  }

  // Re-parse after writing, like every other PE tool here, and prove every rewritten slot reads back clean.
  new PeFile(buf);
  for (const r of replacements) {
    const got = buf.subarray(r.off, r.off + newBytes.length);
    const tailOk = buf.subarray(r.off + newBytes.length, r.off + r.slotLen).every((b) => b === 0);
    if (!got.equals(newBytes) || !tailOk) fail('post-write verification failed: module string did not read back');
  }
  return { ok: true, sites: siteCount, changed: replacements.length, occurrences: stringOccurrences.length };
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
  let files = [];
  if (argv['--file']) files = [path.resolve(String(argv['--file']))];
  else if (argv['--dir']) files = await topLevelExecutables(path.resolve(String(argv['--dir'])));
  else fail('usage: win7 procprng (--file <exe> | --dir <dir>) [--module win7fixups.dll] [--dry-run]');

  const dryRun = Boolean(argv['--dry-run']);
  let sites = 0;
  let changed = 0;
  for (const file of files) {
    const buf = await readFile(file);
    if (!buf.length || buf[0] !== 0x4d || buf[1] !== 0x5a) continue;
    if (!argv['--no-kit-check']) {
      const kitFile = path.join(path.dirname(file), moduleName);
      let kitBuf;
      try {
        kitBuf = await readFile(kitFile);
      } catch {
        fail(`win7 procprng: ${kitFile} is missing — the exe would load nothing with ProcessPrng`);
      }
      const kit = new PeFile(kitBuf);
      if (!kit.exports().includes('ProcessPrng')) {
        fail(`win7 procprng: ${kitFile} does not export ProcessPrng`);
      }
    }
    let kitExports;
    try {
      kitExports = new PeFile(await readFile(path.join(path.dirname(file), moduleName))).exports();
    } catch {
      kitExports = undefined;
    }
    const result = retargetProcessPrng(buf, { moduleName, kitExports });
    if (!result.ok) fail(`win7 procprng: ${file}: ${result.reason}`);
    sites += result.sites;
    changed += result.changed;
    log(`${path.basename(file)}: ${result.sites} checked ProcessPrng lookup site(s) point at ${moduleName}${result.changed ? '' : ' (already)'}${dryRun ? ' [dry-run, not written]' : ''}`);
    if (!dryRun && result.changed) await writeFile(file, buf);
  }
  return { ok: true, sites, changed };
}
