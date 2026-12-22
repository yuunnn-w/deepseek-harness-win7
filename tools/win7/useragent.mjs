// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `win7 useragent` — keep Chromium's Sec-CH-UA-Platform-Version init from hitting NOTREACHED() on Win7.
//
// Measured root cause on Windows 7 SP1 6.1.7601 (Electron 45.1.0 / Chromium 156.0.8078.49):
//   After `[env] locale=...` is logged in the GUI startup log, the main process dies with 0x80000003
//   at RVA 0x352d592 (minidbg2 capture: rbx=4 = base::win::Version for Win7, rax=0xfffffffd from
//   `lea eax, [rbx-7]`). Source: components/embedder_support/user_agent_utils.cc at 156.0.8078.49:
//     GetUniversalApiContractVersion() (used ONLY for UserAgentMetadata.platform_version, i.e. the
//     Sec-CH-UA-Platform-Version client hint / userAgentData.platformVersion — source comment says
//     "Do not use this for runtime environment detection logic") does:
//       if (OSInfo::Kernel32Version() <= Version::WIN10_RS4 /* 12 */)
//         major_version = GetPreRS5UniversalApiContractVersion();
//     and GetPreRS5UniversalApiContractVersion() maps only WIN10(7)..WIN10_RS4(12) to 1..6 and ends
//     with NOTREACHED() for every version < 7 — which on clang-cl official builds is `int3; ud2`.
//     Windows 7's Kernel32Version enum is 4 (< WIN10 = 7), so startup always traps there.
//
// What we write into the exact 25-byte inlined branch (no jumps from outside land inside the slot;
// verified on Electron 45.1.0, both stock and packed exe have exactly one match in .text):
//   e8 <orig rel32>                call Kernel32Version            ; original 5 bytes kept verbatim
//   83 f8 07                       cmp eax, 7 (WIN10)
//   72 05                          jb  pre_win10 (+5)              ; pre-WIN10 (incl. Win7) -> 0
//   8d 58 fa                       lea ebx, [rax - 6]              ; Win10(7)..WIN10_RS4(12) -> 1..6
//   eb 02                          jmp common (+2)                 ; skip zeroing ebx
//   pre_win10:
//   31 db                          xor ebx, ebx                    ; major_version = 0
//   common:
//   31 ff                          xor edi, edi                    ; minor_version = 0
//   e9 <recomputed rel32>          jmp 0x352d455 equivalent        ; NumberToString(major), NumberToString(minor)
//   90                             nop (fills 25-byte slot; never executed)
// Result: Win10 pre-RS5 gets the exact same `(version - 6).0.0` string as before; pre-WIN10 gets
// `0.0.0` — which matches GetUniversalApiContractVersion's own doc comment ("Otherwise, returns 0")
// and truthfully reports no Win10 UniversalApiContract instead of crashing. No fake Win10 contract
// version is reported, and the UA string itself is untouched.

import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fail, log } from '../lib/fsx.mjs';
import { PeFile } from '../lib/pe.mjs';

const IMAGE_SCN_MEM_EXECUTE = 0x20000000;

// 25-byte original block with rel32 of call and jmp left as placeholders (matched via mask below).
// Bytes: e8 [4] 89c3 8d43f9 83f806 73 37 83c3fa 31ff e9 [4]
const ORIG_FIXED_PARTS = [
  { at: 0, bytes: Buffer.from([0xe8]) },
  { at: 5, bytes: Buffer.from('89c38d43f983f806733783c3fa31ff', 'hex') },
  { at: 20, bytes: Buffer.from([0xe9]) },
];
const ORIG_SLOT_SIZE = 25;
const NEW_MID_BYTES = Buffer.from('83f80772058d58faeb0231db31ff', 'hex'); // 14 bytes at offset 5..18

function execSections(pe) {
  const h = pe.ntHeader;
  const out = [];
  for (let i = 0; i < h.sections; i += 1) {
    const e = h.sectionTable + i * 40;
    const ch = pe.dv.getUint32(e + 36, true);
    if (!(ch & IMAGE_SCN_MEM_EXECUTE)) continue;
    out.push({
      va: pe.dv.getUint32(e + 12, true),
      raw: pe.dv.getUint32(e + 20, true),
      rawSize: pe.dv.getUint32(e + 16, true),
    });
  }
  return out;
}

function offsetToExecRva(secs, off) {
  for (const s of secs) {
    if (off >= s.raw && off < s.raw + s.rawSize) return s.va + (off - s.raw);
  }
  return null;
}

function matchesOrigAt(buf, off) {
  if (off < 0 || off + ORIG_SLOT_SIZE > buf.length) return false;
  for (const part of ORIG_FIXED_PARTS) {
    if (!buf.subarray(off + part.at, off + part.at + part.bytes.length).equals(part.bytes)) return false;
  }
  return true;
}

/** Build the 25-byte replacement given original slot RVA and its original call/jmp rel32 bytes. */
export function buildReplacement(origSlot) {
  if (origSlot.length !== ORIG_SLOT_SIZE || !matchesOrigAt(origSlot, 0)) {
    throw new Error('origSlot does not match the expected 25-byte GetPreRS5 branch');
  }
  const out = Buffer.alloc(ORIG_SLOT_SIZE, 0x90);
  // Original call instruction bytes (e8 + rel32) kept verbatim — target unchanged regardless of where block sits.
  origSlot.copy(out, 0, 0, 5);
  NEW_MID_BYTES.copy(out, 5);
  // Original slot has `jmp` opcode at offset 20, next instruction at slot RVA + 25.
  out[19] = 0xe9;
  const relAtOrigSlot = origSlot.readInt32LE(21);
  // Relative displacement between new slot start and old slot start cancels in target computation:
  // targetRva - (slotRva + 24) = (slotRva + 25 + origRel) - slotRva - 24 = origRel + 1.
  out.writeInt32LE(relAtOrigSlot + 1, 20);
  return out;
}

/**
 * @param {Buffer} buf PE image (mutated unless `verify`)
 * @param {{verify?: boolean}} options
 */
export function patchUserAgentPlatformHint(buf, options = {}) {
  const pe = new PeFile(buf);
  const secs = execSections(pe);
  if (!secs.length) {
    if (options.verify) return { ok: false, sites: 0, changed: 0, reason: 'no executable sections' };
    return { ok: true, sites: 0, changed: 0, reason: 'no executable sections' };
  }

  const origOffsets = [];
  for (let o = 0; o <= buf.length - ORIG_SLOT_SIZE; o += 1) {
    if (buf[o] !== 0xe8) continue;
    if (offsetToExecRva(secs, o) === null) continue;
    if (matchesOrigAt(buf, o)) origOffsets.push(o);
  }

  // Already-patched slot: e8 at off, NEW_MID_BYTES at off+5, e9 at off+19, nop at off+24.
  const patchedOffsets = [];
  for (let o = 0; o <= buf.length - ORIG_SLOT_SIZE; o += 1) {
    if (buf[o] !== 0xe8) continue;
    if (offsetToExecRva(secs, o) === null) continue;
    if (!buf.subarray(o + 5, o + 19).equals(NEW_MID_BYTES)) continue;
    if (buf[o + 19] !== 0xe9 || buf[o + 24] !== 0x90) continue;
    patchedOffsets.push(o);
  }

  if (options.verify) {
    const ok = origOffsets.length === 0 && patchedOffsets.length > 0;
    return {
      ok,
      verify: true,
      sites: patchedOffsets.length + origOffsets.length,
      patched: patchedOffsets.length,
      changed: 0,
      ...(ok ? {} : { reason: `user-agent contract hint: ${origOffsets.length} unpatched, ${patchedOffsets.length} patched site(s)` }),
    };
  }

  if (origOffsets.length === 0) {
    return { ok: true, sites: patchedOffsets.length, changed: 0 };
  }

  const replacements = origOffsets.map((off) => {
    const slot = Buffer.from(buf.subarray(off, off + ORIG_SLOT_SIZE));
    const newBytes = buildReplacement(slot);
    return { off, rva: offsetToExecRva(secs, off), bytes: newBytes, origSlot: slot };
  });

  for (const r of replacements) r.bytes.copy(buf, r.off);

  // Post-write verification: re-parse, prove all sites patched and targets still match originals.
  const verify = patchUserAgentPlatformHint(Buffer.from(buf), { verify: true });
  if (!verify.ok || verify.sites !== origOffsets.length + patchedOffsets.length) {
    fail(`win7 useragent: post-write verification failed (${JSON.stringify(verify)})`);
  }
  for (const r of replacements) {
    const off = r.off;
    const origCallTargetRel = r.origSlot.readInt32LE(1);
    const newCallTargetRel = buf.readInt32LE(off + 1);
    if (origCallTargetRel !== newCallTargetRel) fail('win7 useragent: call target moved');
    const origJmpTargetRel = r.origSlot.readInt32LE(21);
    const newJmpTargetRel = buf.readInt32LE(off + 20);
    // new jmp next RIP is off RVA + 24 vs old off RVA + 25 -> target preserved iff newRel == origRel + 1
    if (newJmpTargetRel !== origJmpTargetRel + 1) fail('win7 useragent: jmp target moved');
  }

  return { ok: true, sites: verify.sites, changed: replacements.length, rvas: replacements.map((r) => r.rva) };
}

async function topLevelExecutables(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isFile() && /\.exe$/i.test(e.name)) out.push(path.join(dir, e.name));
  }
  return out.sort();
}

export async function run(argv) {
  const verify = Boolean(argv['--verify']);
  const dryRun = Boolean(argv['--dry-run']);
  const allowEmpty = Boolean(argv['--allow-empty']);
  let files = [];
  if (argv['--file']) files = [path.resolve(String(argv['--file']))];
  else if (argv['--dir']) files = await topLevelExecutables(path.resolve(String(argv['--dir'])));
  else fail('usage: win7 useragent (--file <exe> | --dir <dir>) [--verify] [--dry-run] [--allow-empty]');

  let sites = 0;
  let changed = 0;
  for (const file of files) {
    const raw = await readFile(file);
    if (!raw.length || raw[0] !== 0x4d || raw[1] !== 0x5a) continue;
    const buf = Buffer.from(raw);
    const result = patchUserAgentPlatformHint(buf, { verify });
    if (!result.ok) fail(`win7 useragent: ${file}: ${result.reason}`);
    if (!allowEmpty && result.sites === 0) {
      fail(`win7 useragent: ${file}: expected GetPreRS5UniversalApiContractVersion branch not found — inspect upstream user_agent_utils.cc on this pin instead of shipping unpatched`);
    }
    sites += result.sites;
    changed += result.changed ?? 0;
    log(`${path.basename(file)}: ${result.sites} User-Agent contract hint site(s) ${verify ? 'already patched' : dryRun ? `would patch (${result.changed} to change)` : `patched (${result.changed} changed)`}`);
    if (!verify && !dryRun && result.changed > 0) await writeFile(file, buf);
  }
  return { ok: true, sites, changed };
}
