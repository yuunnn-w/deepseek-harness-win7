// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `win7 apply` helper — bypass Node's own Windows 10 platform gate (`NODE_SKIP_PLATFORM_CHECK`) on Win7.
//
// Node 24 calls VerifyVersionInfoW (VER_MAJORVERSION >= 10) before initializing; on Windows 7 it prints
// "Node.js is only supported on Windows 10..." and exits 216 unless NODE_SKIP_PLATFORM_CHECK=1 is set.
// We keep runtime OS version queries honest (never spoof VerifyVersionInfoW process-wide, which would
// mislead Chromium feature detection) and only rewrite the single gate branch in binaries that contain
// Node's exact `test eax, eax; jne <skip_env_check>` + `lea reg, ["NODE_SKIP_PLATFORM_CHECK"]` sequence:
//   85 c0                 test eax, eax                 ; eax == VerifyVersionInfoW() result
//   75 <rel8>             jne  after_env_check          ; patched to EB (jmp) -> unconditional normal start
//   <lea r64,[rip+disp]>  lea  rcx, "NODE_SKIP_PLATFORM_CHECK"
// Idempotent (EB sites recognized as already patched) and fails loud when requireSites is set and the
// pattern is absent (e.g. an upstream Node upgrade changed codegen — must be reviewed, never guessed).

import { PeFile } from '../lib/pe.mjs';
import { fail } from '../lib/fsx.mjs';

const IMAGE_SCN_MEM_EXECUTE = 0x20000000;
const SKIP_ENV_NAME = Buffer.from('NODE_SKIP_PLATFORM_CHECK\0', 'latin1');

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

function allSectionsRvaOfOffset(pe, off) {
  const h = pe.ntHeader;
  for (let i = 0; i < h.sections; i += 1) {
    const e = h.sectionTable + i * 40;
    const va = pe.dv.getUint32(e + 12, true);
    const raw = pe.dv.getUint32(e + 20, true);
    const rawSize = pe.dv.getUint32(e + 16, true);
    if (off >= raw && off < raw + rawSize) return va + (off - raw);
  }
  return null;
}

export function patchNodePlatformCheck(buf, options = {}) {
  const requireSites = Number(options.requireSites ?? 0);
  if (!buf.includes(SKIP_ENV_NAME)) {
    return { ok: requireSites === 0, sites: 0, changed: 0, ...(requireSites ? { reason: 'NODE_SKIP_PLATFORM_CHECK string absent' } : {}) };
  }
  const pe = new PeFile(buf);
  if (!pe.isPe) return { ok: requireSites === 0, sites: 0, changed: 0, reason: 'not a PE image' };
  const secs = execSections(pe);
  const h = pe.ntHeader;

  const strRvas = new Set();
  for (let pos = 0; (pos = buf.indexOf(SKIP_ENV_NAME, pos)) !== -1; pos += 1) {
    const rva = allSectionsRvaOfOffset(pe, pos);
    if (rva !== null) strRvas.add(rva);
  }
  if (!strRvas.size || !secs.length) {
    return { ok: requireSites === 0, sites: 0, changed: 0, ...(requireSites ? { reason: 'string RVA or executable section not found' } : {}) };
  }

  const unpatched = [];
  let alreadyPatched = 0;
  for (const s of secs) {
    for (let o = s.raw + 4; o + 7 <= s.raw + s.rawSize; o += 1) {
      const b0 = buf[o];
      if (b0 !== 0x48 && b0 !== 0x4c) continue;
      if (buf[o + 1] !== 0x8d || (buf[o + 2] & 0xc7) !== 0x05) continue;
      const insnRva = s.va + (o - s.raw);
      const disp = pe.dv.getInt32(o + 3, true);
      if (!strRvas.has(insnRva + 7 + disp)) continue;
      if (o < 4) continue;
      if (buf[o - 4] !== 0x85 || buf[o - 3] !== 0xc0) continue;
      if (buf[o - 2] === 0x75) unpatched.push(o - 2);
      else if (buf[o - 2] === 0xeb) alreadyPatched += 1;
    }
  }
  void h;

  if (options.verify) {
    const ok = unpatched.length === 0 && (alreadyPatched > 0 || requireSites === 0);
    return {
      ok,
      verify: true,
      sites: unpatched.length + alreadyPatched,
      changed: 0,
      ...(ok ? {} : { reason: `node platform check: ${unpatched.length} unpatched, ${alreadyPatched} patched site(s)` }),
    };
  }

  if (!unpatched.length) {
    const ok = alreadyPatched >= requireSites;
    return {
      ok,
      sites: alreadyPatched,
      changed: 0,
      ...(ok ? {} : { reason: `expected at least ${requireSites} Node platform-check site(s), found ${alreadyPatched}` }),
    };
  }

  const origUnpatchedCount = unpatched.length;
  for (const off of unpatched) buf[off] = 0xeb;

  const verify = patchNodePlatformCheck(Buffer.from(buf), { verify: true, requireSites });
  if (!verify.ok || verify.sites !== origUnpatchedCount + alreadyPatched) {
    fail(`win7 nodeskip: post-write verification failed (${JSON.stringify(verify)})`);
  }
  return { ok: true, sites: verify.sites, changed: origUnpatchedCount };
}
