// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Maintainer-tool unit and synthetic-PE tests. Zero external dependencies; runs with `node --test tests/`.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { normDll, isApiSetName, isCrtName, isHostProvidedModule, loadWin7Table, readKitCExports } from '../tools/lib/win7table.mjs';
import { PeFile } from '../tools/lib/pe.mjs';
import { relinkFile } from '../tools/win7/relink.mjs';
import { shimImage, shimPlan } from '../tools/win7/shimimports.mjs';
import { loadExports } from '../tools/win7/symbols.mjs';
import { expandSteps, buildStepEnv, buildVersions } from '../tools/build/run.mjs';
import { tagKey, compareTags, hasSemverTag } from '../tools/upstream/bump.mjs';
import { decide as gateDecide, decideBranch } from '../tools/ci/upstream-gate.mjs';
import { encodeScript, formatUnreachableEvidence, ALL_STEPS } from '../tools/win7/hostprobe.mjs';
import { findKitModule } from '../tools/package/check.mjs';
import { overlayFiles } from '../tools/lib/overlay.mjs';
import { readActiveSeries, parsePatch } from '../tools/lib/patchset.mjs';
import { extractZipAll } from '../tools/lib/zip.mjs';

/**
 * Build a minimal valid x64 PE32+ image with one .rdata section (0x1000, raw 0x400, rawSize 0x6000)
 * holding static and delay import descriptors, ILT/IAT thunk arrays and IMAGE_IMPORT_BY_NAME records.
 * VirtualSize starts at the end of used data, leaving claimable zero tail space inside SizeOfRawData.
 */
export function makeSyntheticPe({ staticImports = [], delayImports = [] } = {}) {
  const FILE_SIZE = 0x8000;
  const RVA_BASE = 0x1000;
  const RAW_BASE = 0x400;
  const RAW_SIZE = 0x6000;
  const SIZE_OF_IMAGE = 0x8000;
  const buf = Buffer.alloc(FILE_SIZE, 0);

  let cursor = 0; // relative offset inside .rdata
  const allocRva = (bytes, align = 8) => {
    const pad = (align - (cursor % align)) % align;
    cursor += pad;
    const off = cursor;
    cursor += bytes;
    return RVA_BASE + off;
  };
  const putU8 = (rva, v) => { buf[rva - RVA_BASE + RAW_BASE] = v; };
  const putU16 = (rva, v) => { buf.writeUInt16LE(v, rva - RVA_BASE + RAW_BASE); };
  const putU32 = (rva, v) => { buf.writeUInt32LE(v >>> 0, rva - RVA_BASE + RAW_BASE); };
  const putU64 = (rva, v) => { buf.writeBigUInt64LE(BigInt(v), rva - RVA_BASE + RAW_BASE); };
  const putAscii = (rva, s) => { const b = Buffer.from(s + '\0', 'latin1'); b.copy(buf, rva - RVA_BASE + RAW_BASE); return b.length; };

  const buildGroup = (specs) => {
    const prepared = specs.map((s) => {
      const items = [
        ...(s.names ?? []).map((name) => ({ name })),
        ...(s.ordinals ?? []).map((ordinal) => ({ ordinal })),
      ];
      const nameRva = allocRva(Buffer.byteLength(s.dll + '\0', 'latin1'), 1);
      putAscii(nameRva, s.dll);
      const ibnRvas = items.map((it) => {
        if (it.ordinal !== undefined) return null;
        const bytes = 2 + Buffer.byteLength(it.name + '\0', 'latin1');
        const len = (bytes + 1) & ~1;
        const rva = allocRva(len, 2);
        putU16(rva, 0); // hint 0
        putAscii(rva + 2, it.name);
        return rva;
      });
      const thunkVals = items.map((it, idx) => it.ordinal !== undefined
        ? 0x8000000000000000n | BigInt(it.ordinal)
        : BigInt(ibnRvas[idx]));
      const iltRva = allocRva((thunkVals.length + 1) * 8, 8);
      const iatRva = allocRva((thunkVals.length + 1) * 8, 8);
      thunkVals.forEach((v, k) => { putU64(iltRva + k * 8, v); putU64(iatRva + k * 8, v); });
      return { ...s, nameRva, iltRva, iatRva, count: thunkVals.length };
    });
    return prepared;
  };

  const sPrep = buildGroup(staticImports);
  const dPrep = buildGroup(delayImports);

  const sDescRva = sPrep.length ? allocRva((sPrep.length + 1) * 20, 8) : 0;
  sPrep.forEach((s, i) => {
    const at = sDescRva + i * 20;
    putU32(at, s.iltRva);
    putU32(at + 4, 0);
    putU32(at + 8, 0);
    putU32(at + 12, s.nameRva);
    putU32(at + 16, s.iatRva);
  });

  const dDescRva = dPrep.length ? allocRva((dPrep.length + 1) * 32, 8) : 0;
  dPrep.forEach((d, i) => {
    const at = dDescRva + i * 32;
    putU32(at, 1); // grAttrs: RVA-based addresses (bit 0 = 1)
    putU32(at + 4, d.nameRva);
    putU32(at + 8, 0); // phmod unused by PeFile
    putU32(at + 12, d.iatRva);
    putU32(at + 16, d.iltRva);
  });

  const used = cursor;

  // DOS header + NT headers
  buf[0] = 0x4d; buf[1] = 0x5a;
  buf.writeUInt32LE(0x80, 0x3c);
  buf.write('PE\0\0', 0x80, 'latin1');
  const fh = 0x84;
  buf.writeUInt16LE(0x8664, fh);
  buf.writeUInt16LE(1, fh + 2); // 1 section
  buf.writeUInt16LE(240, fh + 16); // SizeOfOptionalHeader
  buf.writeUInt16LE(0x2022, fh + 18);

  const opt = fh + 20;
  buf.writeUInt16LE(0x20b, opt); // PE32+ magic
  buf.writeBigUInt64LE(0x180000000n, opt + 24); // ImageBase
  buf.writeUInt32LE(0x1000, opt + 32); // SectionAlignment
  buf.writeUInt32LE(0x200, opt + 36); // FileAlignment
  buf.writeUInt32LE(SIZE_OF_IMAGE, opt + 56);
  buf.writeUInt32LE(0x400, opt + 60); // SizeOfHeaders
  buf.writeUInt16LE(3, opt + 68); // Subsystem CUI
  buf.writeUInt32LE(0x100000, opt + 72); // SizeOfStackReserve
  buf.writeUInt32LE(0x1000, opt + 80); // SizeOfStackCommit
  buf.writeUInt32LE(16, opt + 108); // NumberOfRvaAndSizes
  if (sDescRva) {
    buf.writeUInt32LE(sDescRva, opt + 112 + 8); // Import directory RVA
    buf.writeUInt32LE((sPrep.length + 1) * 20, opt + 112 + 12);
  }
  if (dDescRva) {
    buf.writeUInt32LE(dDescRva, opt + 112 + 13 * 8); // Delay import directory RVA
    buf.writeUInt32LE((dPrep.length + 1) * 32, opt + 112 + 13 * 8 + 4);
  }

  const sh = opt + 240;
  buf.write('.rdata\0\0\0', sh, 'latin1');
  buf.writeUInt32LE(Math.max(used, 8), sh + 8); // VirtualSize (initial used end)
  buf.writeUInt32LE(RVA_BASE, sh + 12); // VirtualAddress
  buf.writeUInt32LE(RAW_SIZE, sh + 16); // SizeOfRawData
  buf.writeUInt32LE(RAW_BASE, sh + 20); // PointerToRawData
  buf.writeUInt32LE(0x40000040, sh + 36); // IMAGE_SCN_CNT_INITIALIZED_DATA | IMAGE_SCN_MEM_READ

  return buf;
}

function tempDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-win7-test-'));
  t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} });
  return d;
}

describe('DLL name and module classification helpers', () => {
  test('normDll preserves non-dll PE suffixes and api-set case', () => {
    assert.equal(normDll('KERNEL32'), 'kernel32.dll');
    assert.equal(normDll('kernel32.dll'), 'kernel32.dll');
    assert.equal(normDll('winspool.drv'), 'winspool.drv');
    assert.equal(normDll('MSVCP140.DLL'), 'msvcp140.dll');
    assert.equal(isApiSetName('api-ms-win-core-file-l1-2-0'), true);
    assert.equal(isCrtName('api-ms-win-crt-stdio-l1-1-0.dll'), true);
    assert.equal(isCrtName('ucrtbase.dll'), true);
    assert.equal(isCrtName('kernel32.dll'), false);
    assert.equal(isHostProvidedModule('electron.exe'), true);
    assert.equal(isHostProvidedModule('libnode.dll'), true);
    assert.equal(isHostProvidedModule('kernel32.dll'), false);
  });
});

describe('config/win7-missing.json and compat/src/win7fixups.c contract', () => {
  test('table validates, names unique, kit rows have C exports, functions absent on Win7 6.1', async () => {
    const table = await loadWin7Table();
    const cExports = readKitCExports();
    const win7 = await loadExports('6.1');
    const names = table.functions.map((f) => f.name);
    assert.equal(new Set(names).size, names.length, 'duplicate function names');
    for (const row of table.functions) {
      if (row.kit === 'win7fixups') assert.ok(cExports.has(row.name), `${row.name} missing __declspec(dllexport) in win7fixups.c`);
      if (row.strategy !== 'present') {
        const host = normDll(row.host);
        if (win7.has(host) && !isApiSetName(host)) {
          assert.ok(!win7.get(host).has(row.name), `${row.name} claimed missing but exported by Win7 ${host}`);
        }
      }
    }
    for (const sr of table.semanticRedirects ?? []) {
      assert.ok(cExports.has(sr.name), `semanticRedirect ${sr.name} missing C export`);
      assert.ok(win7.get(normDll(sr.host))?.has(sr.name), `semanticRedirect ${sr.name} should exist on Win7 (otherwise it belongs in functions)`);
    }
  });
});

describe('synthetic PE32+ import rewriting', () => {
  test('PeFile reads synthetic static/delay imports including ordinals', () => {
    const buf = makeSyntheticPe({
      staticImports: [{ dll: 'kernel32.dll', names: ['CreateFileW', 'CloseHandle'], ordinals: [7] }],
      delayImports: [{ dll: 'dxgi.dll', names: ['CreateDXGIFactory2'] }],
    });
    const pe = new PeFile(buf, 'synthetic');
    assert.equal(pe.isPe, true);
    assert.equal(pe.ntHeader.machine, 'x64');
    const imps = pe.imports();
    assert.equal(imps.length, 1);
    assert.equal(imps[0].dll, 'kernel32.dll');
    assert.deepEqual(imps[0].functions.map((f) => f.name ?? `#${f.ordinal}`), ['CreateFileW', 'CloseHandle', '#7']);
    assert.ok(imps[0].iatRva > 0 && imps[0].iltRva > 0 && imps[0].iatRva !== imps[0].iltRva);
    const dimps = pe.delayImports();
    assert.equal(dimps.length, 1);
    assert.equal(dimps[0].functions[0].name, 'CreateDXGIFactory2');
    assert.equal(dimps[0].grAttrs & 1, 1);
  });

  test('relinkFile rewrites shorter name in place, preserves ILT and is idempotent; rejects longer name', async (t) => {
    const dir = tempDir(t);
    const file = path.join(dir, 'relink.exe');
    const orig = makeSyntheticPe({ staticImports: [{ dll: 'kernel32.dll', names: ['GetSystemTimePreciseAsFileTime', 'CloseHandle'] }] });
    fs.writeFileSync(file, orig);
    const iltBefore = new PeFile(orig).imports()[0].iltRva;
    const rule = [{ dll: 'kernel32.dll', from: 'GetSystemTimePreciseAsFileTime', to: 'GetSystemTimeAsFileTime' }];
    const r1 = await relinkFile(file, rule);
    assert.equal(r1.changed, 1);
    const after = new PeFile(fs.readFileSync(file)).imports()[0];
    assert.deepEqual(after.functions.map((f) => f.name), ['GetSystemTimeAsFileTime', 'CloseHandle']);
    assert.equal(after.iltRva, iltBefore);
    const r2 = await relinkFile(file, rule);
    assert.equal(r2.changed, 0);
    await assert.rejects(relinkFile(file, [{ dll: 'kernel32.dll', from: 'CloseHandle', to: 'ThisReplacementNameIsWayTooLong' }]));
  });

  test('shimImage moves semantic-redirected descriptor onto kit, forwards Win7 exports, never moves ILT/IAT and is idempotent', async (t) => {
    const dir = tempDir(t);
    const file = path.join(dir, 'shim.exe');
    const orig = makeSyntheticPe({ staticImports: [{ dll: 'kernel32.dll', names: ['LoadLibraryExW', 'CreateFileW'] }] });
    fs.writeFileSync(file, orig);
    const plan = await shimPlan();
    const table = await loadWin7Table();
    const win7 = await loadExports('6.1');
    const opts = { win7, table, policyRows: table.functions, shipped: new Set(), cExports: readKitCExports() };

    // Dry-run must not touch the file on disk.
    const sDry = await shimImage(file, plan, { ...opts, dryRun: true });
    assert.equal(sDry.dryRun, true);
    assert.ok(Buffer.compare(orig, fs.readFileSync(file)) === 0, 'dryRun modified file on disk');

    const before = new PeFile(orig).imports()[0];
    const s1 = await shimImage(file, plan, opts);
    assert.ok(!s1.fatalRefusal, s1.reason);
    assert.ok(!s1.problems || s1.problems.length === 0, JSON.stringify(s1.problems));
    assert.ok(s1.changed >= 2);

    const diskBuf = fs.readFileSync(file);
    const afterImps = new PeFile(diskBuf).imports();
    const kitDesc = afterImps.find((d) => d.dll.toLowerCase() === 'win7fixups.dll');
    assert.ok(kitDesc, 'win7fixups.dll descriptor missing after shim');
    assert.deepEqual(kitDesc.functions.map((f) => f.name), ['LoadLibraryExW', 'CreateFileW']);
    assert.equal(kitDesc.iltRva, before.iltRva, 'ILT RVA moved');
    assert.equal(kitDesc.iatRva, before.iatRva, 'IAT RVA moved');
    // LoadLibraryExW is a kit implementation, so it must NOT be in forwardEntries; CreateFileW is forwarded back to kernel32.
    assert.ok(!s1.forwards.some((f) => f.name === 'LoadLibraryExW'), 'kit C implementation must not also be a forwarder');
    assert.ok(s1.forwards.some((f) => f.name === 'CreateFileW'), 'CreateFileW needs kit forwarder entry');

    const s2 = await shimImage(file, plan, opts);
    assert.equal(s2.changed, 0, 'second shimImage must be a no-op');
    assert.ok(Buffer.compare(diskBuf, fs.readFileSync(file)) === 0, 'second shimImage rewrote bytes');
  });

  test('shimImage converts static ordinal import via staticOrdinals into by-name import in target Win7 DLL', async (t) => {
    const dir = tempDir(t);
    const file = path.join(dir, 'ord.exe');
    const orig = makeSyntheticPe({ staticImports: [{ dll: 'api-ms-win-shcore-path-l1-1-0.dll', ordinals: [170] }] });
    fs.writeFileSync(file, orig);
    const plan = await shimPlan();
    const table = await loadWin7Table();
    const win7 = await loadExports('6.1');
    const opts = { win7, table, policyRows: table.functions, shipped: new Set(), cExports: readKitCExports() };
    const before = new PeFile(orig).imports()[0];

    const s1 = await shimImage(file, plan, opts);
    assert.ok(!s1.fatalRefusal, s1.reason);
    assert.equal(s1.changed, 1, JSON.stringify(s1));
    const after = new PeFile(fs.readFileSync(file)).imports();
    assert.equal(after.length, 1);
    assert.equal(after[0].dll.toLowerCase(), 'shlwapi.dll');
    assert.deepEqual(after[0].functions, [{ name: 'PathIsNetworkPathW' }]);
    assert.equal(after[0].iatRva, before.iatRva);
    assert.equal(after[0].iltRva, before.iltRva);

    const bytes1 = fs.readFileSync(file);
    const s2 = await shimImage(file, plan, opts);
    assert.equal(s2.changed, 0);
    assert.ok(Buffer.compare(bytes1, fs.readFileSync(file)) === 0);
  });

  test('shimImage refusal never modifies the target file on disk (atomic no-write guarantee)', async (t) => {
    const dir = tempDir(t);
    const file = path.join(dir, 'refuse.exe');
    const orig = makeSyntheticPe({ staticImports: [{ dll: 'kernel32.dll', names: ['GetProcessMitigationPolicy', 'DshNonexistentWin32Symbol_99999'] }] });
    fs.writeFileSync(file, orig);
    const plan = await shimPlan();
    const table = await loadWin7Table();
    const win7 = await loadExports('6.1');
    const s = await shimImage(file, plan, { win7, table, policyRows: table.functions, shipped: new Set(), cExports: readKitCExports() });
    assert.equal(s.fatalRefusal, true, 'expected fatalRefusal for unresolvable symbol');
    assert.equal(s.changed, 0);
    assert.ok(Buffer.compare(orig, fs.readFileSync(file)) === 0, 'refused shim must not alter file bytes');
  });
});

describe('zip safety', () => {
  test('extractZipAll rejects zip-slip entry names', async (t) => {
    const dir = tempDir(t);
    // Minimal stored ZIP with one entry named ../evil.txt (30-byte local header + 46-byte central + 22-byte EOCD).
    const name = Buffer.from('../evil.txt', 'utf8');
    const payload = Buffer.from('bad');
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt32LE(0, 12);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(payload.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, 30);
    const data = Buffer.concat([local, payload]);

    const cd = Buffer.alloc(46 + name.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt32LE(0, 10);
    cd.writeUInt32LE(payload.length, 20);
    cd.writeUInt32LE(payload.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(0, 42);
    name.copy(cd, 46);

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(cd.length, 12);
    eocd.writeUInt32LE(data.length, 16);

    const zipFile = path.join(dir, 'evil.zip');
    fs.writeFileSync(zipFile, Buffer.concat([data, cd, eocd]));
    assert.throws(() => extractZipAll(zipFile, path.join(dir, 'out')), /unsafe path/);
    assert.equal(fs.existsSync(path.join(dir, 'evil.txt')), false, 'zip-slip entry escaped destination');
  });
});

describe('overlay, patch series and surface inventory contracts', () => {
  test('overlay files are additive package-local files declared in ALLOWED_PATHS.json', async () => {
    const files = await overlayFiles();
    assert.ok(files.length >= 7, `expected >=7 overlay files, got ${files.length}`);
    const allowed = JSON.parse(fs.readFileSync(path.resolve('overlay/ALLOWED_PATHS.json'), 'utf8')).prefixes;
    for (const f of files) {
      assert.ok(!/(^|\/)README\.md$/.test(f));
      assert.ok(allowed.some((p) => f.startsWith(p)), `${f} not declared in overlay/ALLOWED_PATHS.json`);
    }
  });

  test('patches/series matches patch files on disk exactly and passes parser invariants', async () => {
    const series = await readActiveSeries();
    assert.ok(series.length >= 10);
    const onDisk = [];
    for (const topic of fs.readdirSync('patches').filter((d) => fs.statSync(path.join('patches', d)).isDirectory())) {
      for (const f of fs.readdirSync(path.join('patches', topic))) {
        if (f.endsWith('.patch')) onDisk.push(`${topic}/${f}`);
      }
    }
    assert.deepEqual([...series].sort(), onDisk.sort(), 'series and patch files differ');
    for (const rel of series) {
      const parsed = await parsePatch(rel);
      assert.ok(parsed.trailers.Upstream, `${rel} missing Upstream trailer`);
      assert.ok(parsed.trailers.Topic && rel.startsWith(parsed.trailers.Topic + '/'), `${rel} Topic trailer mismatch`);
      assert.ok(parsed.trailers.Verified, `${rel} missing Verified trailer`);
      assert.ok(parsed.subject.includes(`${parsed.trailers.Topic}/`), `${rel} subject does not contain topic`);
      // Overlay files must never be created by patches.
      for (const file of parsed.files ?? []) {
        assert.ok(!file.startsWith('companion/'), `patch ${rel} creates overlay namespace file ${file}`);
      }
    }
  });

  test('config/win7-surface.json signals have valid status, regexes and backing for implemented claims', async () => {
    const cfg = JSON.parse(fs.readFileSync('config/win7-surface.json', 'utf8'));
    const series = new Set(await readActiveSeries());
    const table = await loadWin7Table();
    const kitNames = new Set([
      ...table.functions.filter((f) => f.kit && f.kit !== 'none').map((f) => f.name),
      ...(table.semanticRedirects ?? []).map((r) => r.name),
    ]);
    const cExports = readKitCExports();
    const ids = new Set();
    for (const s of cfg.signals) {
      assert.ok(s.id && !ids.has(s.id), `duplicate or missing id ${s.id}`);
      ids.add(s.id);
      assert.ok(s.title && Array.isArray(s.patterns) && s.patterns.length > 0);
      for (const p of s.patterns) assert.doesNotThrow(() => new RegExp(p, 'g'));
      assert.ok(['implemented', 'declared', 'unchanged', 'wontfix'].includes(s.status), `${s.id} bad status`);
      if (s.status === 'implemented') {
        assert.ok(s.evidence && s.evidence.length > 20, `${s.id} implemented needs evidence`);
        const byPatch = (s.patches ?? []).some((p) => series.has(p));
        const bySym = (s.symbols ?? []).some((n) => kitNames.has(n) || cExports.has(n));
        const byOverlay = (s.overlay ?? []).some((rel) => fs.existsSync(path.join('overlay', rel)));
        assert.ok(byPatch || bySym || byOverlay, `${s.id} lacks backing mechanism`);
      }
    }
  });
});

describe('build recipes, tag ordering, upstream gate and hostprobe formatting', () => {
  test('config/build.json recipes expand without cycles and reference existing scripts/files', async () => {
    const cfg = JSON.parse(fs.readFileSync('config/build.json', 'utf8'));
    for (const name of Object.keys(cfg.recipes)) {
      const steps = expandSteps(cfg, name);
      assert.ok(steps.length > 0);
      for (const s of steps) {
        assert.ok(s.cwd && Array.isArray(s.cmd) && s.cmd.length > 0);
        for (const arg of s.cmd) {
          if (String(arg).endsWith('.ts') || String(arg).endsWith('.mjs') || String(arg).endsWith('.ps1')) {
            if (!String(arg).startsWith('tools/cli.mjs')) {
              const base = s.cwd === '.' ? '.' : s.cwd;
              assert.ok(fs.existsSync(path.join(base, String(arg))), `recipe ${name} references missing ${s.cwd}/${arg}`);
            }
          }
        }
      }
    }
    const appSteps = expandSteps(cfg, 'app');
    const pkgStep = appSteps.find((s) => s.cmd.some((a) => String(a).endsWith('package-target.ts')));
    assert.ok(pkgStep && pkgStep.cmd.includes('--unsigned'), 'app recipe must package unsigned');
    const versions = await buildVersions();
    const env = buildStepEnv(cfg, versions, {});
    assert.equal(env.DSH_WIN7_COMPAT, '1');
    assert.ok(env.DSH_WIN7_CLI.endsWith('tools\\cli.mjs') || env.DSH_WIN7_CLI.endsWith('tools/cli.mjs'));
    assert.ok(fs.existsSync(env.DSH_WIN7_TC_NODE), 'toolchain node binary must exist for build recipes');
  });

  test('tagKey and compareTags order dsh prerelease tags correctly', () => {
    const tags = ['dsh-v0.3.1', 'dsh-v0.3.0', 'dsh-v0.3.0-rc.4', 'dsh-v0.3.0-rc.3', 'dsh-v0.3.0-beta.2', 'dsh-v0.3.0-alpha.1'];
    const sorted = [...tags].sort(compareTags);
    assert.deepEqual(sorted, ['dsh-v0.3.0-alpha.1', 'dsh-v0.3.0-beta.2', 'dsh-v0.3.0-rc.3', 'dsh-v0.3.0-rc.4', 'dsh-v0.3.0', 'dsh-v0.3.1']);
    assert.ok(compareTags('dsh-v0.3.0-rc.4', 'dsh-v0.3.0') < 0);
    assert.ok(compareTags('dsh-v0.3.0-rc.4', 'dsh-v0.3.0-rc.5') < 0);
    assert.deepEqual(tagKey('master'), [0, 0, 0, 0, 0]);
    assert.equal(tagKey('dsh-v0.3.0-rc.4')[0], 0); // DSH is 0.x — major version 0 must NOT be treated as "branch"
    assert.equal(hasSemverTag('dsh-v0.3.0-rc.4'), true);
    assert.equal(hasSemverTag('master'), false);
  });

  test('upstream-sync gate decision logic covers pin freshness and unchanged-failure rule', () => {
    const pin = 'dsh-v0.3.0-rc.4';
    assert.equal(gateDecide({ newest: pin, pin, headSha: 'a', previous: null }).run, false);
    assert.equal(gateDecide({ newest: 'dsh-v0.3.0', pin, headSha: 'a', previous: null }).run, true);
    assert.equal(gateDecide({ newest: 'dsh-v0.3.0', pin, headSha: 'a', previous: { conclusion: 'failure', headSha: 'a' } }).reason, 'previous-run-failed-and-repo-unchanged');
    assert.equal(gateDecide({ newest: 'dsh-v0.3.0', pin, headSha: 'b', previous: { conclusion: 'failure', headSha: 'a' } }).run, true);
    assert.equal(gateDecide({ newest: null, pin, headSha: 'a', previous: null }).run, false);
    assert.equal(decideBranch({ branch: 'master', latestSha: 'abc', pinCommit: 'abc', headSha: 'h1', previous: null }).run, false);
    assert.equal(decideBranch({ branch: 'master', latestSha: 'def', pinCommit: 'abc', headSha: 'h1', previous: null }).run, true);
    assert.equal(decideBranch({ branch: 'master', latestSha: 'def', pinCommit: 'abc', headSha: 'h1', previous: { conclusion: 'failure', headSha: 'h1' } }).reason, 'previous-run-failed-and-repo-unchanged');
  });

  test('buildStepEnv proxy behavior on workstation vs GitHub Actions', () => {
    const cfg = JSON.parse(fs.readFileSync('config/build.json', 'utf8'));
    const saved = { ...process.env };
    try {
      delete process.env.DSH_WIN7_PROXY;
      delete process.env.https_proxy;
      delete process.env.HTTPS_PROXY;
      process.env.GITHUB_ACTIONS = 'true';
      const ciEnv = buildStepEnv(cfg, { self: '0.1.0', upstream: '0.3.0' }, { DSH_WIN7_USE_PROXY: '1' });
      assert.equal(ciEnv.https_proxy, undefined);
      assert.equal(ciEnv.NODE_USE_ENV_PROXY, undefined);

      process.env.DSH_WIN7_PROXY = 'http://127.0.0.1:7890';
      const explicitProxy = buildStepEnv(cfg, { self: '0.1.0', upstream: '0.3.0' }, { DSH_WIN7_USE_PROXY: '1' });
      assert.equal(explicitProxy.https_proxy, 'http://127.0.0.1:7890');
      assert.equal(explicitProxy.NODE_USE_ENV_PROXY, '1');

      delete process.env.DSH_WIN7_PROXY;
      delete process.env.GITHUB_ACTIONS;
      const localDefault = buildStepEnv(cfg, { self: '0.1.0', upstream: '0.3.0' }, { DSH_WIN7_USE_PROXY: '1' });
      assert.equal(localDefault.https_proxy, 'http://127.0.0.1:7890');
    } finally {
      for (const k of Object.keys(process.env)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });

  test('hostprobe script encoding and unreachable evidence formatting', () => {
    const ps = encodeScript('Write-Output "ok"\n', true);
    assert.deepEqual([...ps.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.ok(ps.toString('utf8', 3).includes('\r\n'));
    const plain = encodeScript('x = 1\n', false);
    assert.equal(plain[0], 'x'.charCodeAt(0));

    const ev = formatUnreachableEvidence({
      spec: { target: 'azusa@192.168.0.107', bareHost: '192.168.0.107', port: 22, dest: 'D:\\Code\\deepseek-harness-win7-test' },
      tcp: { ok: false, code: 'ETIMEDOUT', elapsedMs: 8001, error: 'TCP connect timed out after 8000ms' },
      ssh: { command: 'ssh ...', status: null, signal: null, error: 'skipped', stdout: '', stderr: '', elapsedMs: 0 },
      nowIso: '2026-12-23T00:00:00.000Z',
      context: 'unit test',
    });
    assert.ok(ev.includes('ETIMEDOUT') && ev.includes('192.168.0.107:22') && ev.includes('No files on the target host'));
    assert.ok(ALL_STEPS.includes('gui') && ALL_STEPS.includes('web') && ALL_STEPS.includes('python') && ALL_STEPS.includes('uninstall'));
  });

  test('findKitModule resolves adjacent and ancestor and win7-kit fallback locations', (t) => {
    const dir = tempDir(t);
    const nested = path.join(dir, 'resources', 'a', 'b');
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, 'x.dll'), 'MZ');
    const target = path.join(nested, 'app.exe');
    fs.writeFileSync(target, 'MZ');
    assert.equal(findKitModule(dir, target, 'x.dll'), path.join(nested, 'x.dll'));

    fs.rmSync(path.join(nested, 'x.dll'));
    const upperKit = path.join(dir, 'resources', 'win7-kit');
    fs.mkdirSync(upperKit, { recursive: true });
    fs.writeFileSync(path.join(upperKit, 'win7fixups.dll'), 'MZ');
    assert.equal(findKitModule(dir, target, 'win7fixups.dll'), path.join(upperKit, 'win7fixups.dll'));
  });

  test('runcheck fails on non-zero exec exits and loader codes, passes clean runs', async (t) => {
    const { run: runcheckRun } = await import('../tools/win7/runcheck.mjs');
    const work = tempDir(t);
    const probesPath = path.join(work, 'probes.json');
    const image = path.basename(process.execPath);
    const dir = path.dirname(process.execPath);
    const writeProbes = (probes) => fs.writeFileSync(probesPath, JSON.stringify({ probes }));

    writeProbes([{ image, probe: 'exec', args: ['-e', 'console.log("RUNCHECK_UNIT_OK")'], expect: 'RUNCHECK_UNIT_OK' }]);
    const good = await runcheckRun({ '--dir': dir, '--probes': probesPath, '--report': path.join(work, 'none.json') });
    assert.equal(good.ok, true);

    writeProbes([{ image, probe: 'exec', args: ['-e', 'process.exit(7)'] }]);
    await assert.rejects(
      runcheckRun({ '--dir': dir, '--probes': probesPath, '--report': path.join(work, 'none.json') }),
      /do not run/,
    );

    writeProbes([{ image, probe: 'exec', args: ['-e', 'process.exit(-1073741515)'] }]);
    await assert.rejects(
      runcheckRun({ '--dir': dir, '--probes': probesPath, '--report': path.join(work, 'none.json') }),
      /do not run/,
    );
  });

  test('overlay bootstrapWin7ProcessEnv is no-op outside layout and isolates home env inside layout', async (t) => {
    const { bootstrapWin7ProcessEnv } = await import('../overlay/apps/cli/src/win7-process-env.ts');
    const { bootstrapWin7ProcessEnv: bootShared } = await import('../overlay/apps/desktop/src/win7-process-env-shared.ts');
    const { bootstrapWin7ProcessEnv: bootHost } = await import('../overlay/apps/desktop-host/src/win7-process-env.ts');
    assert.equal(typeof bootstrapWin7ProcessEnv, 'function');
    const saved = { ...process.env };
    const dir = tempDir(t);
    try {
      delete process.env.DSH_WIN7_COMPAT;
      delete process.env.DSH_WIN7_HOME;
      delete process.env.DSH_WIN7_AGENTS_HOME;
      delete process.env.DSH_AGENTS_HOME;
      process.env.DSH_HOME = path.join(dir, 'external-official-dsh');
      process.env.NODE_SKIP_PLATFORM_CHECK = undefined;
      delete process.env.NODE_SKIP_PLATFORM_CHECK;
      process.env.DSH_WIN7_RESOURCES = path.join(dir, 'missing-resources');
      process.env.PATH = 'C:\\existing';
      assert.equal(bootstrapWin7ProcessEnv(), undefined);
      assert.equal(bootShared(), undefined);
      assert.equal(process.env.DSH_WIN7_COMPAT, undefined);
      assert.equal(process.env.DSH_HOME, path.join(dir, 'external-official-dsh'));
      assert.equal(process.env.NODE_SKIP_PLATFORM_CHECK, undefined);
      assert.equal(process.env.PATH, 'C:\\existing');

      const res = path.join(dir, 'resources');
      fs.mkdirSync(path.join(res, 'win7-kit'), { recursive: true });
      fs.mkdirSync(path.join(res, 'runtime', 'pwsh'), { recursive: true });
      fs.writeFileSync(path.join(res, 'runtime', 'pwsh', 'pwsh.exe'), 'MZ');
      fs.mkdirSync(path.join(res, 'runtime', 'posix', 'usr', 'bin'), { recursive: true });
      process.env.DSH_WIN7_RESOURCES = res;

      for (const boot of [bootShared, bootstrapWin7ProcessEnv, bootHost]) {
        process.env.DSH_WIN7_HOME = path.join(dir, 'explicit-win7-home');
        process.env.DSH_WIN7_AGENTS_HOME = path.join(dir, 'explicit-win7-agents');
        process.env.DSH_HOME = path.join(dir, 'official-ambient-home');
        process.env.DSH_AGENTS_HOME = path.join(dir, 'official-ambient-agents');
        const got = boot();
        assert.equal(got, res);
        assert.equal(process.env.DSH_WIN7_COMPAT, '1');
        assert.equal(process.env.NODE_SKIP_PLATFORM_CHECK, '1');
        assert.equal(process.env.DSH_WIN7_RESOURCES, res);
        assert.equal(process.env.DSH_WIN7_PWSH_EXE, path.join(res, 'runtime', 'pwsh', 'pwsh.exe'));
        assert.equal(process.env.DSH_HOME, path.join(dir, 'explicit-win7-home'));
        assert.equal(process.env.DSH_WIN7_HOME, process.env.DSH_HOME);
        assert.equal(process.env.DSH_AGENTS_HOME, path.join(dir, 'explicit-win7-agents'));
        assert.equal(process.env.DSH_WIN7_AGENTS_HOME, process.env.DSH_AGENTS_HOME);
        assert.ok(process.env.DSH_HOME.endsWith('explicit-win7-home'));

        process.env.DSH_HOME = path.join(dir, 'sync-check-dsh');
        boot();
        assert.equal(process.env.DSH_HOME, process.env.DSH_WIN7_HOME);
        assert.equal(process.env.DSH_AGENTS_HOME, process.env.DSH_WIN7_AGENTS_HOME);
      }
      assert.ok(process.env.PATH.startsWith(path.join(res, 'win7-kit')));      assert.ok(process.env.PATH.startsWith(path.join(res, 'win7-kit')));
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });

  test('Win7 PowerShell payload avoids PS2 traps and matches hostprobe ALL_STEPS', () => {
    const psDir = new URL('../tests/smoke/win7/', import.meta.url);
    for (const name of fs.readdirSync(psDir)) {
      if (!name.endsWith('.ps1')) continue;
      const buf = fs.readFileSync(new URL(name, psDir));
      const text = buf.toString('utf8');
      assert.ok(!/\$pid\s*=/i.test(text), `${name} assigns to read-only $PID`);
      assert.ok(!/function\s+\w+\s*\([^)]*\$args\b/i.test(text), `${name} declares $args parameter which PowerShell never binds`);
      if (name !== 'pwsh_probe.ps1') {
        assert.ok(!/ConvertFrom-Json|ConvertTo-Json|Get-CimInstance|Get-Content[^\n]*-Raw/.test(text), `${name} uses PS3+ cmdlet incompatible with Win7 PS2`);
      }
    }
    const probeText = fs.readFileSync(new URL('probe.ps1', psDir), 'utf8');
    assert.ok([...Buffer.from(probeText)].every((b) => b < 128), 'probe.ps1 must remain pure ASCII');
    const m = /\$ALL\s*=\s*@\(('[^'\n]+'(?:\s*,\s*'[^'\n]+')*)\)/.exec(probeText);
    assert.ok(m, 'probe.ps1 $ALL step list found');
    const psSteps = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    assert.deepEqual(psSteps, ALL_STEPS, 'probe.ps1 $ALL matches hostprobe ALL_STEPS');
  });

  test('PeFile exportTable/exports read PE32 directory offset correctly and bound bogus nFunctions', () => {
    const b = Buffer.alloc(0x1000, 0);
    b[0] = 0x4d; b[1] = 0x5a;
    b.writeUInt32LE(0x80, 0x3c);
    b.write('PE\0\0', 0x80, 'latin1');
    b.writeUInt16LE(0x14c, 0x84);
    b.writeUInt16LE(0, 0x86);
    b.writeUInt16LE(0xe0, 0x94);
    b.writeUInt16LE(0x10b, 0x98); // PE32 (32-bit) magic -> data directory 0 at optional+96
    const dirEntry = 0x98 + 96;
    b.writeUInt32LE(0x200, dirEntry);
    b.writeUInt32LE(0x80, dirEntry + 4);
    b.writeUInt32LE(1, 0x80 + 4); // NumberOfRvaAndSizes-ish irrelevant; set export header fields directly:
    b.writeUInt32LE(1, 0x200 + 20); // NumberOfFunctions
    b.writeUInt32LE(1, 0x200 + 24); // NumberOfNames
    b.writeUInt32LE(0x280, 0x200 + 28); // AddressOfFunctions
    b.writeUInt32LE(0x290, 0x200 + 32); // AddressOfNames
    b.writeUInt32LE(0x2a0, 0x200 + 36); // AddressOfNameOrdinals
    b.writeUInt32LE(0x400, 0x280);
    b.writeUInt32LE(0x2b0, 0x290);
    b.writeUInt16LE(0, 0x2a0);
    b.write('PE32ExportFunc\0', 0x2b0, 'latin1');

    const pe = new PeFile(b, 'fixture32.dll');
    assert.equal(pe.ntHeader.magic, 'PE32');
    assert.deepEqual(pe.exports(), ['PE32ExportFunc']);
    const tbl = pe.exportTable();
    assert.equal(tbl.length, 1);
    assert.equal(tbl[0].name, 'PE32ExportFunc');

    // Bogus huge nFunctions (as hit when misreading CLR metadata as an export dir) must be rejected instantly.
    b.writeUInt32LE(0x7fffffff, 0x200 + 20);
    const t0 = Date.now();
    assert.deepEqual(pe.exportTable(), []);
    assert.ok(Date.now() - t0 < 100, 'malformed nFunctions must not spin');
  });

  test('win7 graph resolves entry by exact path rather than colliding basenames', async (t) => {
    const { buildIndex, resolveChain } = await import('../tools/win7/graph.mjs');
    const root = tempDir(t);
    const realDir = path.join(root, 'real');
    const decoyDir = path.join(root, 'decoy');
    fs.mkdirSync(realDir, { recursive: true });
    fs.mkdirSync(decoyDir, { recursive: true });

    const dllBuf = makeSyntheticPe({});
    const shRva = 0x4000;
    const rawAt = (rva) => 0x400 + (rva - 0x1000);
    dllBuf.writeUInt32LE(shRva, 0x98 + 112); // export directory RVA
    dllBuf.writeUInt32LE(0x60, 0x98 + 112 + 4);
    dllBuf.writeUInt32LE(1, rawAt(shRva) + 20);
    dllBuf.writeUInt32LE(1, rawAt(shRva) + 24);
    dllBuf.writeUInt32LE(shRva + 0x40, rawAt(shRva) + 28);
    dllBuf.writeUInt32LE(shRva + 0x50, rawAt(shRva) + 32);
    dllBuf.writeUInt32LE(shRva + 0x60, rawAt(shRva) + 36);
    dllBuf.writeUInt32LE(0x9000, rawAt(shRva + 0x40));
    dllBuf.writeUInt32LE(shRva + 0x80, rawAt(shRva + 0x50));
    dllBuf.writeUInt16LE(0, rawAt(shRva + 0x60));
    dllBuf.write('Py_RunMain\0', rawAt(shRva + 0x80), 'latin1');
    fs.writeFileSync(path.join(realDir, 'python312.dll'), dllBuf);
    fs.writeFileSync(path.join(realDir, 'python.exe'), makeSyntheticPe({ staticImports: [{ dll: 'python312.dll', names: ['Py_RunMain'] }] }));
    fs.writeFileSync(path.join(decoyDir, 'python.exe'), makeSyntheticPe({ staticImports: [{ dll: 'kernel32.dll', names: ['DefinitelyNotOnWin7Symbol'] }] }));

    const index = await buildIndex(root);
    const win7 = new Map();
    const realChain = await resolveChain({ root, entry: 'real/python.exe', index, win7 });
    assert.equal(realChain.imagesVisited, 2, 'real python.exe chain must visit python.exe + python312.dll');
    assert.equal(realChain.unresolved.length, 0);

    const decoyChain = await resolveChain({ root, entry: 'decoy/python.exe', index, win7 });
    assert.equal(decoyChain.imagesVisited, 1);
    assert.ok(decoyChain.unresolved.some((u) => u.module === 'kernel32.dll'), 'decoy entry must exercise its own imports');
  });

  test('isVenvTemplatePath covers launcher templates and collectImports separates delay-only absent DLL from static', async (t) => {
    const { isVenvTemplatePath } = await import('../tools/win7/apply.mjs');
    const { collectImports } = await import('../tools/win7/imports.mjs');
    assert.equal(isVenvTemplatePath('D:/pkg/Lib/venv/scripts/nt/python.exe'), true);
    assert.equal(isVenvTemplatePath('D:/pkg/Lib/site-packages/pip/_vendor/distlib/w64.exe'), true);
    assert.equal(isVenvTemplatePath('D:/pkg/Lib/site-packages/pip/_vendor/distlib/T64-ARM.EXE'), true);
    assert.equal(isVenvTemplatePath('D:/pkg/resources/runtime/pwsh/pwsh.exe'), false);

    const work = tempDir(t);
    const dirDelay = path.join(work, 'delay');
    const dirStatic = path.join(work, 'static');
    fs.mkdirSync(dirDelay, { recursive: true });
    fs.mkdirSync(dirStatic, { recursive: true });
    fs.writeFileSync(path.join(dirDelay, 'skia-delay.dll'), makeSyntheticPe({ delayImports: [{ dll: 'd3d12.dll', names: ['D3D12SerializeRootSignature'] }] }));
    fs.writeFileSync(path.join(dirStatic, 'skia-static.dll'), makeSyntheticPe({ staticImports: [{ dll: 'd3d12.dll', names: ['D3D12SerializeRootSignature'] }] }));

    const table = await loadWin7Table();
    const d = await collectImports(dirDelay, table, { kitExports: new Set() });
    assert.equal(d.report.unhandled.length, 0, `delay-only import must not be unhandled: ${JSON.stringify(d.report.unhandled)}`);
    assert.ok(d.perBinary[0].findings.some((f) => f.kind === 'delay-optional-absent-module'), 'delay-only import recorded as informational delay-optional-absent-module');

    const s = await collectImports(dirStatic, table, { kitExports: new Set() });
    assert.ok(s.report.unhandled.some((u) => u.name === 'D3D12SerializeRootSignature'), 'static import from d3d12.dll must still fail');
    assert.ok(s.report.binariesWithFindings.length >= 1);
  });

  test('patchNodePlatformCheck rewrites exact jne gate idempotently and refuses missing pattern when required', async () => {
    const { patchNodePlatformCheck } = await import('../tools/win7/nodeskip.mjs');
    const mk = (withBranch) => {
      const buf = makeSyntheticPe({});
      const sig = buf.readUInt32LE(0x3c);
      const opt = sig + 4 + 20;
      const sec = opt + buf.readUInt16LE(sig + 4 + 16);
      buf.writeUInt32LE(0x20000020, sec + 36);
      const va = buf.readUInt32LE(sec + 12);
      const raw = buf.readUInt32LE(sec + 20);
      const codeOff = raw + 0x100;
      const strOff = raw + 0x500;
      buf.write('NODE_SKIP_PLATFORM_CHECK\0', strOff, 'latin1');
      const strRva = va + 0x500;
      const leaOff = codeOff + 4;
      buf[leaOff] = 0x48; buf[leaOff + 1] = 0x8d; buf[leaOff + 2] = 0x0d;
      buf.writeInt32LE(strRva - (va + 0x100 + 11), leaOff + 3);
      if (withBranch) { buf[codeOff] = 0x85; buf[codeOff + 1] = 0xc0; buf[codeOff + 2] = 0x75; buf[codeOff + 3] = 0x2c; }
      return { buf, branchOff: codeOff + 2 };
    };

    const a = mk(true);
    const r1 = patchNodePlatformCheck(a.buf, { requireSites: 1 });
    assert.deepEqual(r1, { ok: true, sites: 1, changed: 1 });
    assert.equal(a.buf[a.branchOff], 0xeb);
    const r2 = patchNodePlatformCheck(a.buf, { requireSites: 1 });
    assert.deepEqual(r2, { ok: true, sites: 1, changed: 0 });

    const b = mk(false);
    const rb = patchNodePlatformCheck(b.buf, { requireSites: 1 });
    assert.equal(rb.ok, false);
    assert.equal(rb.changed, 0);

    const c = makeSyntheticPe({});
    assert.deepEqual(patchNodePlatformCheck(c), { ok: true, sites: 0, changed: 0 });
  });

  test('lowerSubsystemBuffer lowers OS and subsystem floor to 6.1 without touching ImageVersion or lower floors', async () => {
    const { lowerSubsystemBuffer, readHeader } = await import('../tools/win7/subsystem.mjs');
    const buf = makeSyntheticPe({});
    const opt = buf.readUInt32LE(0x3c) + 4 + 20;
    buf.writeUInt16LE(10, opt + 40); buf.writeUInt16LE(0, opt + 42);
    buf.writeUInt16LE(7, opt + 44); buf.writeUInt16LE(3, opt + 46);
    buf.writeUInt16LE(10, opt + 48); buf.writeUInt16LE(2, opt + 50);
    const r = lowerSubsystemBuffer(buf);
    assert.ok(r.changed > 0);
    const h = readHeader(buf);
    assert.equal(h.MajorSubsystemVersion, 6);
    assert.equal(h.MinorSubsystemVersion, 1);
    assert.equal(h.MajorOperatingSystemVersion, 6);
    assert.equal(h.MinorOperatingSystemVersion, 0, 'existing lower minor floor is never raised');
    assert.equal(h.MajorImageVersion, 7);
    assert.equal(h.MinorImageVersion, 3);
    assert.equal(lowerSubsystemBuffer(buf).changed, 0, 'idempotent on second run');

    const low = makeSyntheticPe({});
    lowerSubsystemBuffer(low);
    assert.equal(readHeader(low).MajorSubsystemVersion, 0, 'does not raise zero/unset floor');
  });

  test('buildOpenAiPatchYaml emits valid llm-pi-ai openai-completions overlay and default model selection', async () => {
    const { buildOpenAiPatchYaml } = await import('../tools/win7/llmprobe.mjs');
    const y = buildOpenAiPatchYaml({ baseUrl: 'http://192.168.0.112:8080/v1/', model: 'qwen3.8-flash-next-iq3_s' });
    assert.ok(y.includes('api: openai-completions'));
    assert.ok(y.includes('baseURL: "http://192.168.0.112:8080/v1"'), 'trailing slash normalized, no double /v1//');
    assert.ok(!y.includes('/v1//'));
    assert.ok(y.includes('id: "qwen3.8-flash-next-iq3_s"'));
    assert.ok(y.includes('provider: local-qwen'));
    assert.ok(y.includes('model: "qwen3.8-flash-next-iq3_s"'));
    assert.ok(y.startsWith('- id: llm-pi-ai\n') && y.endsWith('\n') && !y.includes('\t'));
  });

  test('chooseWin7Home prefers DSH_WIN7_* and ignores ambient persistent registry DSH_HOME across all three overlays', async () => {
    const { chooseWin7Home: c1 } = await import('../overlay/apps/cli/src/win7-process-env.ts');
    const { chooseWin7Home: c2 } = await import('../overlay/apps/desktop/src/win7-process-env-shared.ts');
    const { chooseWin7Home: c3 } = await import('../overlay/apps/desktop-host/src/win7-process-env.ts');
    const fallback = 'C:\\win7-default';
    const persistent = ['C:\\official-persist', 'C:\\official-hklm'];
    for (const choose of [c1, c2, c3]) {
      assert.equal(typeof choose, 'function');
      assert.equal(choose('C:\\dedicated', 'C:\\official-persist', persistent, fallback), 'C:\\dedicated');
      assert.equal(choose('', 'C:\\official-persist', persistent, fallback), fallback, 'ambient HKCU persistent DSH_HOME ignored');
      assert.equal(choose('   ', undefined, persistent, fallback), fallback);
      assert.equal(choose(undefined, 'C:\\official-hklm', persistent, fallback), fallback, 'ambient HKLM persistent DSH_HOME ignored');
      assert.equal(choose(undefined, 'C:\\explicit-process', persistent, fallback), 'C:\\explicit-process', 'explicit per-process DSH_HOME differs from registry and is honored');
      assert.equal(choose(undefined, 'C:\\explicit-process', [], fallback), 'C:\\explicit-process');
      assert.equal(choose(undefined, 'c:/explicit-process/', ['C:\\EXPLICIT-PROCESS\\'], fallback), fallback, 'case/slash/trailing-separator normalization match');
    }
  });
  test('overlay applyWin7BundledEnv isolates child DSH_HOME and DSH_AGENTS_HOME after scrub', async (t) => {
    const { applyWin7BundledEnv } = await import('../overlay/packages/subprocess/subprocess-local/src/win7/runtime-env.ts');
    const saved = { ...process.env };
    const dir = tempDir(t);
    try {
      delete process.env.DSH_WIN7_HOME;
      delete process.env.DSH_WIN7_AGENTS_HOME;
      process.env.DSH_WIN7_RESOURCES = path.join(dir, 'not-a-bundle');
      const passthrough = { PATH: 'C:\\Windows\\System32', DSH_HOME: 'D:\\sentinel' };
      assert.equal(applyWin7BundledEnv(passthrough), passthrough);

      const res = path.join(dir, 'resources');
      fs.mkdirSync(path.join(res, 'win7-kit'), { recursive: true });
      process.env.DSH_WIN7_RESOURCES = res;
      process.env.DSH_HOME = 'D:\\official-ambient-home';
      process.env.DSH_AGENTS_HOME = 'D:\\official-ambient-agents';

      const out1 = applyWin7BundledEnv({ PATH: 'C:\\Windows\\System32' });
      assert.equal(out1.DSH_HOME, path.join(os.homedir(), '.dsh-win7'));
      assert.equal(out1.DSH_AGENTS_HOME, path.join(os.homedir(), '.agents-win7'));
      assert.equal(out1.DSH_WIN7_COMPAT, '1');
      assert.equal(out1.DSH_HOME, out1.DSH_WIN7_HOME);

      process.env.DSH_WIN7_HOME = 'D:\\win7-env-home';
      process.env.DSH_WIN7_AGENTS_HOME = 'D:\\win7-env-agents';
      const out2 = applyWin7BundledEnv({ PATH: 'C:\\Windows\\System32' });
      assert.equal(out2.DSH_HOME, 'D:\\win7-env-home');
      assert.equal(out2.DSH_AGENTS_HOME, 'D:\\win7-env-agents');

      const out3 = applyWin7BundledEnv({ PATH: 'C:\\Windows\\System32', DSH_HOME: 'D:/explicit-tool-home', DSH_AGENTS_HOME: 'D:/explicit-tool-agents' });
      assert.equal(out3.DSH_HOME, 'D:/explicit-tool-home');
      assert.equal(out3.DSH_WIN7_HOME, 'D:/explicit-tool-home');
      assert.equal(out3.DSH_AGENTS_HOME, 'D:/explicit-tool-agents');
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });

  test('Win7 isolation and upgrade contracts are pinned in patches, overlay and NSIS scripts', () => {
    const read = (rel) => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
    const p0001 = read('patches/20-build/0001-win7-packaging-identity.patch');
    assert.ok(p0001.includes("guid: 'e0f68cf3-0f6d-54ca-ae26-44167b38c760'"), 'explicit NSIS guid pinned without changing appId');
    assert.ok(p0001.includes("productName: 'DeepSeek Harness Win7'"), 'packaged package.json productName pinned');
    assert.ok(p0001.includes('dsh-win7.cmd') && p0001.includes("bin', 'dsh-win7.cmd'"), 'root and bin dsh-win7.cmd shims generated');
    assert.ok(p0001.includes('DeepSeek-Harness-win7') && p0001.includes('!insertmacro GetDParameter $1') && p0001.includes('HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation'), 'default -win7 path respects /D= and registered InstallLocation');
    assert.ok(p0001.includes('-  Call un.CleanRegistration') && p0001.includes('un.BeginCleanup runs un.CleanRegistration before UninstallPayload'), 'customUnInstall leaves registration cleanup to un.BeginCleanup before payload deletion');

    const p0005 = read('patches/10-win7/0005-powershell-helper-compat.patch');
    assert.ok(p0005.includes('Software\\DeepSeekHarnessWin7\\Command'), 'PATH OwnerKey isolated');
    assert.ok(p0005.includes('Global\\DeepSeekHarnessWin7.Command.'), 'PATH mutex isolated');
    assert.ok(p0005.includes('DeleteValue') || p0005.includes('DeleteRegValue SHELL_CONTEXT "Software\\DeepSeekHarness\\Command" PathWasAbsent'), 'legacy OwnerKey migration cleans all 3 values');
    assert.ok(p0005.includes('DeepSeek Harness Win7.exe') && p0005.includes('HKCU') || p0005.includes('SHELL_CONTEXT "Software\\DeepSeekHarness\\Command" Directory'), 'legacy migration gated on Win7 main exe');
    assert.ok(p0005.includes('ReadEnvStr $UnHome DSH_WIN7_HOME') && p0005.includes('!ifndef DSH_WIN7_COMPAT'), 'uninstaller protects isolated home and skips package-name userData cleanup');

    const p0003 = read('patches/20-build/0003-win7-installer-nsis-compat.patch');
    assert.ok(p0003.includes("Object.defineProperty(AppInfo.prototype, 'updaterCacheDirName'") && p0003.includes("'DeepSeek-Harness-win7-updater'"), 'AppInfo.updaterCacheDirName overridden on Win7 so NSIS installer cache and logs share isolated updater dir');
    assert.ok(/\+  Call un\.CleanRegistration\n(?:[^\n]*\n){0,4}[^\n]*UninstallPayload/.test(p0003), 'un.CleanRegistration runs before UninstallPayload while bundled pwsh.exe still exists');

    const p0006 = read('patches/10-win7/0006-bootstrap-bundled-process-env.patch');
    assert.ok(p0006.includes("app.setAsDefaultProtocolClient(process.env.DSH_WIN7_COMPAT === '1' ? 'dsh-win7' : 'dsh')"), 'runtime setAsDefaultProtocolClient never registers official dsh scheme on Win7');
    assert.ok(p0006.includes("resolveRoot(configured, { DSH_WIN7_HOME: override }, 'DSH_WIN7_HOME', defaultDshHome)") && p0006.includes("resolveRoot(configured, { DSH_WIN7_AGENTS_HOME: override }, 'DSH_WIN7_AGENTS_HOME', defaultAgentsHome)"), 'home-paths Win7 branches prioritize DSH_WIN7_* overrides over official env');

    const deskEnv = read('overlay/apps/desktop/src/win7-process-env.ts');
    assert.ok(deskEnv.indexOf('bootstrapWin7ProcessEnv()') < deskEnv.indexOf("app.setPath('userData'"), 'bootstrap sets compat before userData path override');
    assert.ok(deskEnv.includes("app.setName('DeepSeek Harness Win7')") && deskEnv.includes("app.setAppUserModelId('dev.deepseek-harness-win7.app')"));
    assert.ok(!deskEnv.includes("app.getPath('appData')") && deskEnv.includes('process.env.APPDATA') && deskEnv.includes('AppData'), 'userData derives from APPDATA env (never PathService getPath(appData) which fails pre-ready on Win7)');

    const rtEnv = read('overlay/packages/subprocess/subprocess-local/src/win7/runtime-env.ts');
    assert.ok(rtEnv.includes('out.DSH_HOME = home') && rtEnv.includes('out.DSH_AGENTS_HOME = agentsHome'), 'child env restores isolated homes after scrub');
  });

  test('coexistprobe pure helpers, VxKex IFEO subkey format and script/param contracts hold', async () => {
    const {
      COEXIST_ALL_STEPS, COEXIST_SETUP_STEPS, COEXIST_MATRIX_STEPS, COEXIST_IDENTITY,
      vxkexIfeoSubName, assertSafeCoexistPaths, buildCoexistStepPlan, coexistScriptForStep, buildCoexistPsCommand, parseCertutilSha256,
    } = await import('../tools/win7/coexistprobe.mjs');

    assert.equal(parseCertutilSha256('SHA256 hash of file x:\r\n  3FEC F421 897D F506 03E2 A559 CA90 0212 B527 4D62 9AB2 621D BA8C 6447 8A5D 2E0F\r\nCertUtil: ok'), '3fecf421897df50603e2a559ca900212b5274d629ab2621dba8c64478a5d2e0f');
    assert.equal(parseCertutilSha256('SHA256 的 hash:\r\n3fecf421897df50603e2a559ca900212b5274d629ab2621dba8c64478a5d2e0f\r\nCertUtil: 完成'), '3fecf421897df50603e2a559ca900212b5274d629ab2621dba8c64478a5d2e0f');
    assert.equal(parseCertutilSha256('not a hash output'), null);

    assert.equal(COEXIST_ALL_STEPS.length, COEXIST_SETUP_STEPS.length + COEXIST_MATRIX_STEPS.length);
    assert.equal(new Set(COEXIST_ALL_STEPS).size, COEXIST_ALL_STEPS.length);
    assert.equal(vxkexIfeoSubName('D:\\Apps\\DeepSeek Harness.exe'), vxkexIfeoSubName('d:\\apps\\deepseek harness.exe'), 'case-insensitive deterministic VxKex subkey suffix');
    assert.match(vxkexIfeoSubName('C:\\x\\DeepSeek Harness.exe'), /^VxKex_[0-9A-F]{16}$/);

    assert.equal(assertSafeCoexistPaths({ dest: 'D:\\Code\\deepseek-harness-win7-test', upDir: 'D:\\Code\\deepseek-harness-win7-test\\coexist-probe' }), true);
    for (const bad of [
      { dest: 'D:\\Code\\has space', upDir: 'D:\\Code\\has space\\coexist-probe' },
      { dest: 'E:\\Code\\x', upDir: 'E:\\Code\\x\\coexist-probe' },
      { dest: 'D:\\Code\\x\\', upDir: 'D:\\Code\\x\\\\coexist-probe' },
      { dest: 'D:\\Code\\x', upDir: 'D:\\Code\\x' },
    ]) assert.throws(() => assertSafeCoexistPaths(bad));

    const full = buildCoexistStepPlan();
    assert.deepEqual(full, COEXIST_ALL_STEPS);
    const skip = buildCoexistStepPlan({ skipOfficialInstall: true });
    assert.ok(!skip.includes('install-official') && skip.includes('adapt-vxkex-and-test-official'));
    assert.throws(() => buildCoexistStepPlan({ onlySteps: 'nope' }), /unknown coexistprobe step/);
    assert.throws(() => buildCoexistStepPlan({ skipOfficialInstall: true, onlySteps: 'install-official' }), /conflicts/);

    assert.equal(coexistScriptForStep('install-official'), 'coexist_official_setup.ps1');
    assert.equal(coexistScriptForStep('coexist-gui-side-by-side'), 'coexist_matrix.ps1');
    assert.equal(coexistScriptForStep('cleanup-coexist-staging'), 'coexist_matrix.ps1');
    assert.throws(() => coexistScriptForStep('unknown'));

    const cmd = buildCoexistPsCommand({ upDir: 'D:\\Code\\x\\coexist-probe', step: 'coexist-gui-side-by-side', baseUrl: 'http://192.168.0.112:8080/v1', model: 'm', apiKey: 'k' });
    assert.ok(cmd.endsWith('-ApiKey "k"') && cmd.includes('-File "D:\\Code\\x\\coexist-probe\\coexist_matrix.ps1"'));

    const psParamNames = (psFile) => {
      const src = fs.readFileSync(new URL('../tests/smoke/win7/' + psFile, import.meta.url), 'utf8');
      const m = /param\(([\s\S]*?)\)/.exec(src);
      assert.ok(m, psFile + ' must declare param() block');
      return new Set([...m[1].matchAll(/\$([A-Za-z][A-Za-z0-9]*)/g)].map((x) => x[1].toLowerCase()));
    };
    const assertCmdParamsDeclared = (psCmd, psFile) => {
      const declared = psParamNames(psFile);
      const passed = [...psCmd.matchAll(/-([A-Za-z][A-Za-z0-9]*)\s+"/g)]
        .map((x) => x[1].toLowerCase())
        .filter((n) => n !== 'file');
      assert.ok(passed.length >= 8, 'parsed multiple named script args from command');
      for (const p of passed) assert.ok(declared.has(p), psFile + ' param() missing -' + p + ' passed by command');
    };
    for (const s of [...COEXIST_ALL_STEPS, 'cleanup-coexist-staging']) {
      const c = buildCoexistPsCommand({ upDir: 'D:\\Code\\x\\coexist-probe', step: s, baseUrl: 'http://b', model: 'm', apiKey: 'k' });
      assertCmdParamsDeclared(c, coexistScriptForStep(s));
    }

    const psCommon = fs.readFileSync(new URL('../tests/smoke/win7/coexist_common.ps1', import.meta.url), 'utf8');
    assert.ok([...Buffer.from(psCommon)].every((b) => b < 128), 'coexist_common.ps1 pure ASCII');
    assert.ok(psCommon.includes('Set-HklmDword $subRel \'GlobalFlag\' 256') && psCommon.includes('Set-HklmDword $subRel \'VerifierFlags\' -2147483648') && psCommon.includes('Set-HklmString $subRel \'VerifierDlls\' \'kexdll.dll\''));
    assert.ok(psCommon.includes('.Substring(0, 16).ToUpperInvariant()') && psCommon.includes('$exeFullPath.ToLowerInvariant()'), 'PS VxKex subkey formula matches JS vxkexIfeoSubName');

    const setupPs = fs.readFileSync(new URL('../tests/smoke/win7/coexist_official_setup.ps1', import.meta.url), 'utf8');
    const samplerPs = fs.readFileSync(new URL('../tests/smoke/win7/coexist_sample_runner.ps1', import.meta.url), 'utf8');
    const matrixPs = fs.readFileSync(new URL('../tests/smoke/win7/coexist_matrix.ps1', import.meta.url), 'utf8');
    assert.ok(setupPs.includes('C:\\Program Files\\VxKex\\VxKexLdr.exe') && setupPs.includes('--disable-direct-composition --disable-gpu-compositing') && setupPs.includes('.Arguments'), 'official desktop shortcut adapted with Win7 compositor args and launched via VxKex VxKexLdr launcher');
    assert.ok(samplerPs.includes("ContainsKey('launcherExe')") && samplerPs.includes('maxDiffRatio') && samplerPs.includes('ClientDiffRatio') && samplerPs.includes('GetClientRect') && samplerPs.includes('ClientToScreen'), 'GUI sampler supports launcherExe and client-rect pixel-diff painted-content proof');
    assert.ok(psCommon.includes('function Get-ProcsUnderDir') && !psCommon.includes('return ,$list'), 'Get-ProcsUnderDir returns flat array via return $list so callers @(Get-ProcsUnderDir) never get nested single-element wrapper (PS2 trap)');
    assert.ok(matrixPs.includes("'launcherExe'") || matrixPs.includes('launcherExe ='), 'matrix launches official via VxKexLdr launcherExe while Win7 GUI has none');
    assert.ok(COEXIST_IDENTITY.officialGuid !== COEXIST_IDENTITY.win7Guid && COEXIST_IDENTITY.officialDownloadUrl.includes('download.deepseek.com'));

    const cliSrc = fs.readFileSync(new URL('../tools/cli.mjs', import.meta.url), 'utf8');
    assert.ok(cliSrc.includes("coexistprobe: { file: 'win7/coexistprobe.mjs'") && cliSrc.includes("'skip-official-install'"), 'cli registers coexistprobe and its boolean flag');
  });

  test('windows-directory-installer Win7 AppInfo updaterCacheDirName override isolates NSIS store files', async () => {
    const { spawnSync } = await import('node:child_process');
    const { pathToFileURL } = await import('node:url');
    const srcScript = path.resolve('work/apps/desktop/scripts/windows-directory-installer.mjs');
    assert.ok(fs.existsSync(srcScript), 'work tree script exists (run work prepare first)');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-w7-appinfo-'));
    try {
      fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'dsh-w7-appinfo-test', type: 'module' }));
      fs.copyFileSync(srcScript, path.join(tmp, 'windows-directory-installer.mjs'));
      const abl = path.join(tmp, 'node_modules', 'app-builder-lib');
      fs.mkdirSync(path.join(abl, 'out', 'targets', 'nsis'), { recursive: true });
      fs.mkdirSync(path.join(abl, 'out', 'toolsets'), { recursive: true });
      fs.writeFileSync(path.join(abl, 'package.json'), JSON.stringify({ name: 'app-builder-lib', version: '0.0.0-test', main: 'index.cjs' }));
      fs.writeFileSync(path.join(abl, 'index.cjs'), 'module.exports = {};\n');
      fs.writeFileSync(path.join(abl, 'out', 'targets', 'nsis', 'NsisTarget.js'), 'class NsisTarget { async computeFinalScript(s) { return s; } }\nmodule.exports = { NsisTarget };\n');
      fs.writeFileSync(path.join(abl, 'out', 'toolsets', '7zip.js'), 'exports.getPath7za = async () => "7za.exe";\n');
      fs.writeFileSync(path.join(abl, 'out', 'appInfo.js'), [
        'class AppInfo {',
        '  constructor(info) { this.metadata = info.metadata; }',
        '  get updaterCacheDirName() { return `${this.metadata.name.replace(/[\\\\/:*?"<>|]/g, "")}-updater`; }',
        '}',
        'module.exports = { AppInfo };',
        '',
      ].join('\n'));
      const scriptUrl = pathToFileURL(path.join(tmp, 'windows-directory-installer.mjs')).href;
      const code = [
        'import { createRequire } from "node:module";',
        'const require = createRequire(process.cwd() + "/package.json");',
        'const m = await import(process.argv[1]);',
        'm.installWindowsDirectoryInstaller();',
        'const { AppInfo } = require("app-builder-lib/out/appInfo.js");',
        'const a = new AppInfo({ metadata: { name: "@deepseek-ai/dsh-desktop", version: "0.3.0-rc.4" } });',
        'console.log(a.updaterCacheDirName);',
      ].join(String.fromCharCode(10));
      const runWith = (compat) => {
        const env = { ...process.env };
        if (compat === undefined) delete env.DSH_WIN7_COMPAT; else env.DSH_WIN7_COMPAT = compat;
        const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, scriptUrl], { cwd: tmp, env, encoding: 'utf8', timeout: 60000, windowsHide: true });
        assert.equal(r.status, 0, r.stderr);
        return r.stdout.trim();
      };
      assert.equal(runWith('1'), 'DeepSeek-Harness-win7-updater');
      assert.equal(runWith(undefined), '@deepseek-aidsh-desktop-updater');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
  test('upgradeprobe identity constants match UUID v5 and PS driver, plan and path safety checks work', async () => {
    const crypto = await import('node:crypto');
    const { WIN7_IDENTITY, UPGRADE_STEPS, buildStepPlan, assertSafeUpgradePaths, timeoutForStep, formatStepMarkdown, psCommand } = await import('../tools/win7/upgradeprobe.mjs');

    const uuidV5 = (name) => {
      const ns = Buffer.from('50e065bc313411e69bab38c9862bdaf3', 'hex');
      const h = crypto.createHash('sha1').update(Buffer.concat([ns, Buffer.from(name, 'utf8')])).digest().subarray(0, 16);
      h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
      const x = h.toString('hex');
      return [x.slice(0, 8), x.slice(8, 12), x.slice(12, 16), x.slice(16, 20), x.slice(20, 32)].join('-');
    };
    assert.equal(WIN7_IDENTITY.Win7Guid, uuidV5(WIN7_IDENTITY.Win7AppId));
    assert.equal(WIN7_IDENTITY.OfficialGuid, uuidV5(WIN7_IDENTITY.OfficialAppId));
    assert.notEqual(WIN7_IDENTITY.Win7Guid, WIN7_IDENTITY.OfficialGuid);

    const psText = fs.readFileSync(new URL('../tests/smoke/win7/upgrade_probe.ps1', import.meta.url), 'utf8');
    assert.ok([...Buffer.from(psText)].every((b) => b < 128), 'upgrade_probe.ps1 must stay pure ASCII for PS2');
    for (const [k, v] of Object.entries(WIN7_IDENTITY)) {
      assert.ok(psText.includes(`$script:${k} = '${v}'`), `PS constant $script:${k} matches WIN7_IDENTITY (${v})`);
    }

    const full = buildStepPlan();
    assert.equal(full.length, UPGRADE_STEPS.length);
    assert.equal(new Set(full).size, full.length);
    assert.ok(full.includes('old-default-to-new-default-upgrade') && full.includes('final-uninstall-audit'));
    const noOld = buildStepPlan({ skipOld: true });
    assert.ok(!noOld.some((s) => s.startsWith('old-') && s.includes('default-to-new')) && !noOld.includes('old-custom-install'));
    assert.deepEqual(buildStepPlan({ onlySteps: 'default-install,preconditions' }), ['preconditions', 'default-install']);
    assert.throws(() => buildStepPlan({ onlySteps: 'nonexistent-step' }), /unknown upgradeprobe step/);
    assert.throws(() => buildStepPlan({ skipOld: true, onlySteps: 'old-custom-install' }), /--skip-old conflicts/);

    const okPath = { dest: 'D:\\Code\\deepseek-harness-win7-test', upDir: 'D:\\Code\\deepseek-harness-win7-test\\upgrade-probe' };
    assert.equal(assertSafeUpgradePaths(okPath), true);
    for (const bad of [
      { dest: 'D:\\Code\\a b', upDir: 'D:\\Code\\a b\\upgrade-probe' },
      { dest: 'C:\\Code\\x', upDir: 'C:\\Code\\x\\upgrade-probe' },
      { dest: 'D:\\Code\\x\\..\\y', upDir: 'D:\\Code\\x\\..\\y\\upgrade-probe' },
      { dest: 'D:\\Code\\x\\', upDir: 'D:\\Code\\x\\\\upgrade-probe' },
      { dest: 'D:\\Code\\x', upDir: 'D:\\Code\\x' },
    ]) assert.throws(() => assertSafeUpgradePaths(bad));

    assert.ok(timeoutForStep('model-home') > timeoutForStep('preconditions'));
    assert.ok(timeoutForStep('default-install') > timeoutForStep('gui-isolation'));
    const mdPass = formatStepMarkdown({ name: 'a', ok: true, elapsedMs: 5, detail: 'ok', sshExit: 0, extra: { x: 'y'.repeat(15000) } });
    assert.ok(mdPass.includes('## a — PASS') && mdPass.includes('truncated in Markdown'));
    assert.ok(formatStepMarkdown({ name: 'b', skipped: true, detail: 'skip' }).includes('## b — SKIP'));
    const cmd = psCommand(okPath.upDir, 'default-install', { baseUrl: 'http://192.168.0.112:8080/v1', model: 'm1', apiKey: 'k1' });
    assert.ok(cmd.endsWith('-ApiKey "k1"') && cmd.includes(`-File "${okPath.upDir}\\upgrade_probe.ps1"`), 'PS invocation ends with quoted token and has File script');
    const upParamSrc = psText.match(/param\(([\s\S]*?)\)/);
    assert.ok(upParamSrc, 'upgrade_probe.ps1 has param()');
    const upParams = new Set([...upParamSrc[1].matchAll(/\$([A-Za-z][A-Za-z0-9]*)/g)].map((x) => x[1].toLowerCase()));
    for (const m of cmd.matchAll(/-([A-Za-z][A-Za-z0-9]*)\s+"/g)) {
      const nm = m[1].toLowerCase();
      if (nm !== 'file') assert.ok(upParams.has(nm), 'upgrade_probe.ps1 missing param ' + nm);
    }

    const driverSrc = fs.readFileSync(new URL('../tests/smoke/win7/upgrade_probe_driver.cjs', import.meta.url), 'utf8');
    assert.doesNotThrow(() => new Function(driverSrc), 'upgrade_probe_driver.cjs parses cleanly');
    assert.ok(driverSrc.includes('dsh-home-paths') && driverSrc.includes('dsh-subprocess-local'));
  });

  test('buildStepEnv prepends isolated bsdtar dir so drive-letter tar paths never hit GNU tar host parsing', async () => {
    if (process.platform !== 'win32') return;
    const { spawnSync } = await import('node:child_process');
    const { ensureBsdtarFirstDir, buildStepEnv } = await import('../tools/build/run.mjs');
    const dir = ensureBsdtarFirstDir();
    assert.ok(dir && fs.existsSync(path.join(dir, 'tar.exe')), 'bsdtar shim dir contains tar.exe');
    assert.deepEqual(fs.readdirSync(dir), ['tar.exe'], 'bsdtar shim dir holds ONLY tar.exe (never shadows GNU find/sort)');
    const cfg = JSON.parse(fs.readFileSync('config/build.json', 'utf8'));
    const env = buildStepEnv(cfg, { self: '0.1.0', upstream: '0.3.0' });
    assert.equal(env.PATH.split(path.delimiter)[0], dir, 'bsdtar dir is first on build PATH');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-w7-bsd-'));
    try {
      fs.writeFileSync(path.join(tmp, 'pkg.json'), '{"version":"0.3.0-rc.4"}');
      const archive = path.join(tmp, 'pack.tgz');
      const r1 = spawnSync('tar', ['-czf', archive, '-C', tmp, 'pkg.json'], { env, encoding: 'utf8', windowsHide: true });
      assert.equal(r1.status, 0, r1.stderr);
      assert.ok(/^[A-Za-z]:/.test(archive), 'archive path contains drive colon');
      const r2 = spawnSync('tar', ['-xOzf', archive, 'pkg.json'], { env, encoding: 'utf8', windowsHide: true });
      assert.equal(r2.status, 0, `tar -xOzf with drive-colon path must work: ${r2.stderr}`);
      assert.equal(JSON.parse(r2.stdout).version, '0.3.0-rc.4');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('release upload naming, sha256sums format and release notes body helpers hold', async () => {
    const { releaseTag, releaseTitle, releaseAssetName, formatSha256Sums, buildReleaseBody } = await import('../tools/release/upload.mjs');
    assert.equal(releaseTag('0.1.0', '0.3.0-rc.4'), 'v0.1.0+upstream-0.3.0-rc.4');
    assert.equal(releaseTitle('0.1.0', '0.3.0-rc.4'), 'v0.1.0 (DeepSeek Harness 0.3.0-rc.4)');
    assert.equal(releaseAssetName('0.1.0', '0.3.0-rc.4'), 'deepseek-harness-win7-0.1.0+upstream-0.3.0-rc.4-win-x64.exe');
    const hex = 'b41466baf4d2cef97fa7d313098e8b89e12229268121c4820a748816a56c26f8';
    assert.equal(formatSha256Sums([{ name: 'a.exe', sha256: hex.toUpperCase() }]), `${hex}  a.exe\n`);
    assert.throws(() => formatSha256Sums([{ name: 'bad.exe', sha256: 'xyz' }]), /invalid sha256/);
    const tag = 'v0.1.0+upstream-0.3.0-rc.4';
    const body = buildReleaseBody({ repo: 'yuunnn-w/deepseek-harness-win7', tag, version: '0.1.0', upstreamVersion: '0.3.0-rc.4', assetName: 'a+b.exe', size: 502388581, sha256: hex, sumsName: 'SHA256SUMS.txt', generatedNotes: '# Gen\nbody\n' });
    assert.ok(body.includes('a%2Bb.exe') && body.includes(hex) && body.includes('479.12 MiB') && body.endsWith('# Gen\nbody\n'), 'release body carries encoded download URL, sha256, size and generated notes');
    assert.ok(body.includes(`releases/download/${encodeURIComponent(tag)}/`), 'release body URL-encodes tag + characters');
    const cliSrc = fs.readFileSync(new URL('../tools/cli.mjs', import.meta.url), 'utf8');
    assert.ok(cliSrc.includes("upload: { file: 'release/upload.mjs'") && cliSrc.includes("'force'") && cliSrc.includes("release-gate"), 'cli registers release upload, ci release-gate and boolean flags');
  });
});

describe('release build metadata markers and deterministic tag selection', () => {
  const meta = { patchVersion: '0.1.0', ourSha: 'aaa1111222233334444555566667777888899990', upstreamCommit: '9e7a0955611d0ce6ad198b8b750cbb90ee1d120b', upstreamVersion: '0.3.0-rc.4', upstreamReleaseTag: 'dsh-v0.3.0-rc.4' };

  test('build meta marker round-trips and rejects malformed bodies safely', async () => {
    const { formatBuildMetaMarker, parseBuildMetaMarker } = await import('../tools/release/meta.mjs');
    const text = `${formatBuildMetaMarker(meta)}\n# Title\nbody`;
    assert.deepEqual(parseBuildMetaMarker(text), meta);
    assert.equal(parseBuildMetaMarker('no marker'), null);
    assert.equal(parseBuildMetaMarker('<!-- dsh-win7-build-meta:{broken -->'), null);
    assert.equal(parseBuildMetaMarker(null), null);
  });

  test('chooseReleaseTag reuses free or identical build, never overwrites unrelated tags', async () => {
    const { chooseReleaseTag } = await import('../tools/release/meta.mjs');
    const { formatBuildMetaMarker: fmt } = await import('../tools/release/meta.mjs');
    assert.equal(chooseReleaseTag({ version: '0.1.0', upstreamVersion: '0.3.0-rc.4', ourSha: meta.ourSha, upstreamCommit: meta.upstreamCommit, releases: [] }), 'v0.1.0+upstream-0.3.0-rc.4');
    const sameBody = fmt(meta);
    assert.equal(chooseReleaseTag({
      version: '0.1.0', upstreamVersion: '0.3.0-rc.4', ourSha: meta.ourSha, upstreamCommit: meta.upstreamCommit,
      releases: [{ tag_name: 'v0.1.0+upstream-0.3.0-rc.4', body: sameBody }],
    }), 'v0.1.0+upstream-0.3.0-rc.4');
    const conflict = [
      { tag_name: 'v0.1.0+upstream-0.3.0-rc.4', body: 'manual unrelated release' },
      { tag_name: 'v0.1.0+upstream-0.3.0-rc.4-g9e7a095', body: 'older build' },
      { tag_name: 'v0.1.0+upstream-0.3.0-rc.4-g9e7a095-waaa1111', body: 'another' },
    ];
    assert.equal(chooseReleaseTag({ version: '0.1.0', upstreamVersion: '0.3.0-rc.4', ourSha: meta.ourSha, upstreamCommit: meta.upstreamCommit, releases: conflict }), 'v0.1.0+upstream-0.3.0-rc.4-g9e7a095-waaa1111-2');
  });

  test('renderCiNotes states CI scope honestly and never embeds historical verdict text', async () => {
    const { renderCiNotes } = await import('../tools/release/upload.mjs');
    const out = renderCiNotes({
      version: '0.1.0', upstreamVersion: '0.3.0-rc.5', upstreamCommit: '42235f1263a2e7bd2e07617d27f498dcbb77a261', ourSha: meta.ourSha,
      prep: { upstream: { repository: 'https://github.com/deepseek-ai/deepseek-harness.git' }, patches: [{ rel: '10-win7/0001-a.patch' }], byTopic: { '10-win7': 1 } },
    });
    assert.ok(out.includes('`0.3.0-rc.5`') && out.includes('42235f1263a2e7bd2e07617d27f498dcbb77a261'));
    assert.ok(out.includes('未在真机 Windows 7 SP1 实机上重跑') && !out.includes('连续两轮 13/13 PASS'));
  });
});

describe('release CI gate decision contract (triggers, once-per-state, failure suppression)', () => {
  const base = {
    eventName: 'schedule',
    currentMainSha: 'our-main-1',
    eventHeadSha: 'our-main-1',
    configuredPinCommit: 'pin-rc4',
    pinUpstreamVersion: '0.3.0-rc.4',
    latestUpstreamRelease: { tag: 'dsh-v0.3.0-rc.4', version: '0.3.0-rc.4', commit: 'pin-rc4' },
    upstreamMasterSha: 'pin-rc4',
    upstreamMasterVersion: '0.3.0-rc.4',
    manualRef: null,
    lastBuild: null,
    builtRecords: [{ ourSha: 'our-main-0', upstreamCommit: 'pin-rc4', upstreamVersion: '0.3.0-rc.4', upstreamReleaseTag: 'dsh-v0.3.0-rc.4' }],
  };
  let decideReleaseBuild;
  before(async () => {
    ({ decideReleaseBuild } = await import('../tools/ci/release-gate.mjs'));
  });

  test('builds a new upstream GitHub release exactly once (prereleases included)', () => {
    const rc5 = { tag: 'dsh-v0.3.0-rc.5', version: '0.3.0-rc.5', commit: 'up-rc5' };
    const d1 = decideReleaseBuild({ ...base, latestUpstreamRelease: rc5 });
    assert.equal(d1.run, true);
    assert.equal(d1.reason, 'upstream-new-release');
    assert.equal(d1.upstreamCommit, 'up-rc5');
    assert.equal(d1.upstreamVersion, '0.3.0-rc.5');
    assert.equal(d1.upstreamReleaseTag, 'dsh-v0.3.0-rc.5');
    const d2 = decideReleaseBuild({
      ...base, latestUpstreamRelease: rc5,
      builtRecords: [...base.builtRecords, { ourSha: 'our-main-1', upstreamCommit: 'up-rc5', upstreamVersion: '0.3.0-rc.5', upstreamReleaseTag: 'dsh-v0.3.0-rc.5' }],
    });
    assert.equal(d2.run, false, 'second poll after rc.5 was built must not rebuild rc.5');
  });

  test('does not build older-version side maintenance tags below pin version', () => {
    const older = { tag: 'dsh-v0.2.9', version: '0.2.9', commit: 'up-old' };
    const d = decideReleaseBuild({ ...base, latestUpstreamRelease: older });
    assert.equal(d.run, false);
  });

  test('builds a new upstream master commit once when master differs from configured pin', () => {
    const d1 = decideReleaseBuild({ ...base, upstreamMasterSha: 'up-master-new' });
    assert.equal(d1.run, true);
    assert.equal(d1.reason, 'upstream-main-branch-commit');
    assert.equal(d1.upstreamCommit, 'up-master-new');
    assert.equal(d1.upstreamRef, 'up-master-new');
    const d2 = decideReleaseBuild({
      ...base, upstreamMasterSha: 'up-master-new',
      builtRecords: [...base.builtRecords, { ourSha: 'our-main-1', upstreamCommit: 'up-master-new', upstreamVersion: '0.3.0-rc.4', upstreamReleaseTag: '' }],
    });
    assert.equal(d2.run, false);
    assert.equal(d2.reason, 'no-new-upstream-release-or-branch-commit');
  });

  test('upstream new release wins over branch build and does not require version > pin when unbuilt tag matches version', () => {
    const rcSameVerNewTag = { tag: 'dsh-v0.3.0-rc.4-repack', version: '0.3.0-rc.4-repack', commit: 'up-repack' };
    const d = decideReleaseBuild({ ...base, latestUpstreamRelease: rcSameVerNewTag, upstreamMasterSha: 'up-master-new' });
    assert.equal(d.reason, 'upstream-new-release');
    assert.equal(d.upstreamReleaseTag, 'dsh-v0.3.0-rc.4-repack');
  });

  test('failure suppression blocks retrying the SAME failed upstream commit until main advances', () => {
    const rc5 = { tag: 'dsh-v0.3.0-rc.5', version: '0.3.0-rc.5', commit: 'up-rc5' };
    const failing = { lastBuild: { conclusion: 'failure', headSha: 'our-main-1', aheadByOnMain: 0, upstreamCommit: 'up-rc5' } };
    const dRel = decideReleaseBuild({ ...base, ...failing, latestUpstreamRelease: rc5 });
    assert.equal(dRel.run, false);
    assert.equal(dRel.reason, 'previous-build-failed-main-has-no-new-commits');
    const dMaster = decideReleaseBuild({ ...base, ...failing, latestUpstreamRelease: rc5, upstreamMasterSha: 'up-rc5', upstreamMasterVersion: '0.3.0-rc.5' });
    assert.equal(dMaster.run, false);
    assert.equal(dMaster.reason, 'previous-build-failed-main-has-no-new-commits');
    const dTimeout = decideReleaseBuild({
      ...base,
      lastBuild: { conclusion: 'timed_out', headSha: 'our-main-1', aheadByOnMain: 0, upstreamCommit: 'up-rc5' },
      latestUpstreamRelease: rc5,
    });
    assert.equal(dTimeout.run, false);
    // Older failed runs without a recorded upstream commit stay conservative until main advances.
    const unknown = decideReleaseBuild({ ...base, lastBuild: { conclusion: 'failure', headSha: 'our-main-1', aheadByOnMain: 0 }, latestUpstreamRelease: rc5 });
    assert.equal(unknown.run, false);
    assert.equal(unknown.reason, 'previous-build-failed-main-has-no-new-commits');
  });

  test('failure suppression still attempts a NEW upstream release/master commit once (no main commit needed)', () => {
    const failing = { lastBuild: { conclusion: 'failure', headSha: 'our-main-1', aheadByOnMain: 0, upstreamCommit: 'up-rc5' } };
    const rc6 = { tag: 'dsh-v0.3.0-rc.6', version: '0.3.0-rc.6', commit: 'up-rc6' };
    const dRel = decideReleaseBuild({ ...base, ...failing, latestUpstreamRelease: rc6, upstreamMasterSha: 'up-rc6', upstreamMasterVersion: '0.3.0-rc.6' });
    assert.equal(dRel.run, true);
    assert.equal(dRel.reason, 'upstream-new-release');
    assert.equal(dRel.upstreamCommit, 'up-rc6');
    // Latest release is the same failed commit, but master moved to a different new commit -> master is attempted.
    const rc5 = { tag: 'dsh-v0.3.0-rc.5', version: '0.3.0-rc.5', commit: 'up-rc5' };
    const dMaster = decideReleaseBuild({ ...base, ...failing, latestUpstreamRelease: rc5, upstreamMasterSha: 'up-master-new' });
    assert.equal(dMaster.run, true);
    assert.equal(dMaster.reason, 'upstream-main-branch-commit');
    assert.equal(dMaster.upstreamCommit, 'up-master-new');
  });

  test('a release whose tag commit was already built (e.g. by a main push) is not rebuilt', () => {
    const rc1 = { tag: 'dsh-v0.4.0-rc.1', version: '0.4.0-rc.1', commit: 'up-rc1' };
    const d = decideReleaseBuild({
      ...base,
      latestUpstreamRelease: rc1,
      upstreamMasterSha: 'up-rc1',
      upstreamMasterVersion: '0.4.0-rc.1',
      builtRecords: [...base.builtRecords, { ourSha: 'our-main-1', upstreamCommit: 'up-rc1', upstreamVersion: '0.4.0-rc.1', upstreamReleaseTag: '' }],
    });
    assert.equal(d.run, false);
    assert.equal(d.reason, 'no-new-upstream-release-or-branch-commit');
  });

  test('new commit on our main re-arms after failure and builds per spec (push and poll)', () => {
    const failedBeforePush = { lastBuild: { conclusion: 'failure', headSha: 'our-main-0', aheadByOnMain: 1, upstreamCommit: 'up-master-new' } };
    const dPush = decideReleaseBuild({ ...base, ...failedBeforePush, eventName: 'push', currentMainSha: 'our-main-2', eventHeadSha: 'our-main-2', configuredPinCommit: 'pin-new' });
    assert.equal(dPush.run, true);
    assert.equal(dPush.reason, 'our-main-new-commit');
    assert.equal(dPush.upstreamCommit, 'pin-new');
    // After main advanced, a subsequent upstream poll (not push) also builds once if new upstream state exists.
    const dPoll = decideReleaseBuild({ ...base, ...failedBeforePush, upstreamMasterSha: 'up-master-new' });
    assert.equal(dPoll.run, true);
  });

  test('main push builds once per (ourSha, upstreamCommit), skips superseded runs and already-built commits', () => {
    const d1 = decideReleaseBuild({ ...base, eventName: 'push', currentMainSha: 'our-main-9', eventHeadSha: 'our-main-9' });
    assert.equal(d1.run, true);
    assert.equal(d1.reason, 'our-main-new-commit');
    const dup = decideReleaseBuild({
      ...base, eventName: 'push', currentMainSha: 'our-main-9', eventHeadSha: 'our-main-9',
      builtRecords: [...base.builtRecords, { ourSha: 'our-main-9', upstreamCommit: 'pin-rc4', upstreamVersion: '0.3.0-rc.4', upstreamReleaseTag: '' }],
    });
    assert.equal(dup.run, false);
    assert.equal(dup.reason, 'this-main-commit-already-built');
    const stale = decideReleaseBuild({ ...base, eventName: 'push', currentMainSha: 'our-main-10', eventHeadSha: 'our-main-9' });
    assert.equal(stale.run, false);
    assert.equal(stale.reason, 'superseded-by-newer-main-push');
  });

  test('gate-skipped and cancelled builds never trigger failure suppression; manual ref dedups by commit', () => {
    assert.equal(decideReleaseBuild({ ...base, lastBuild: { conclusion: 'cancelled', headSha: 'x', aheadByOnMain: 0 } }).run, false); // no new upstream state anyway
    const withNewUp = decideReleaseBuild({ ...base, lastBuild: { conclusion: 'cancelled', headSha: 'x', aheadByOnMain: 0 }, upstreamMasterSha: 'up-master-new' });
    assert.equal(withNewUp.run, true, 'cancelled build must not lock out new upstream builds');
    const m1 = decideReleaseBuild({ ...base, manualRef: { commit: 'manual-up-1', ref: 'dsh-v0.3.0-rc.5', version: '0.3.0-rc.5', upstreamReleaseTag: 'dsh-v0.3.0-rc.5' } });
    assert.equal(m1.run, true);
    assert.equal(m1.reason, 'manual-upstream-ref');
    const m2 = decideReleaseBuild({ ...base, manualRef: { commit: 'manual-up-1', ref: 'dsh-v0.3.0-rc.5', version: '0.3.0-rc.5' }, builtRecords: [...base.builtRecords, { ourSha: 'x', upstreamCommit: 'manual-up-1' }] });
    assert.equal(m2.run, false);
    assert.equal(m2.reason, 'upstream-commit-already-built');
  });

  test('versionFromReleaseTag strips dsh-v and v prefixes', async () => {
    const { versionFromReleaseTag: f } = await import('../tools/ci/release-gate.mjs');
    assert.equal(f('dsh-v0.3.0-rc.5'), '0.3.0-rc.5');
    assert.equal(f('v0.3.0'), '0.3.0');
  });
});

describe('GitHub workflow static contracts (case-insensitive env keys, release job naming)', () => {
  /** Zero-dependency block-mapping scanner catching GitHub's "X is already defined" case-insensitive env collisions. */
  function findDuplicateEnvKeys(text) {
    const errors = [];
    const stack = [{ indent: -1, isEnv: false, keys: new Set(), literal: false }];
    const lines = String(text).split(/\r?\n/);
    lines.forEach((raw, idx) => {
      const top = stack[stack.length - 1];
      const indent = raw.length - raw.trimStart().length;
      if (top.literal) {
        if (raw.trim() === '' || indent > top.indent) return;
        stack.pop();
      }
      if (raw.trim() === '' || /^\s*#/.test(raw)) return;
      let s = raw.trimStart();
      let col = indent;
      while (s.startsWith('- ')) {
        col += 2;
        s = s.slice(2).trimStart();
      }
      const m = /^([A-Za-z_][A-Za-z0-9_-]*):(?:\s+(.*))?$/.exec(s);
      if (!m) return;
      const [, key, rest] = m;
      const val = (rest ?? '').trim();
      while (stack.length > 1 && col <= stack[stack.length - 1].indent) stack.pop();
      const parent = stack[stack.length - 1];
      if (parent.isEnv) {
        const lk = key.toLowerCase();
        if (parent.keys.has(lk)) errors.push(`line ${idx + 1}: env key '${key}' collides case-insensitively`);
        parent.keys.add(lk);
      }
      if (val.startsWith('|') || val.startsWith('>')) {
        stack.push({ indent: col, isEnv: false, keys: new Set(), literal: true });
      } else if (val === '' || val.startsWith('#')) {
        stack.push({ indent: col, isEnv: key === 'env', keys: new Set(), literal: false });
      }
    });
    return errors;
  }

  test('self-test of scanner catches mixed-case duplicate env keys and ignores run blocks', () => {
    const bad = 'jobs:\n  a:\n    env:\n      HTTPS_PROXY: x\n      https_proxy: y\n';
    assert.equal(findDuplicateEnvKeys(bad).length, 1);
    const good = 'jobs:\n  a:\n    env:\n      HTTPS_PROXY: x\n    steps:\n      - run: |\n          FOO: bar\n          foo: baz\n';
    assert.deepEqual(findDuplicateEnvKeys(good), []);
  });

  test('all committed workflow files have zero case-insensitive env duplicates and release.yml matches gate contract', () => {
    const wfDir = new URL('../.github/workflows/', import.meta.url);
    for (const f of fs.readdirSync(wfDir).filter((n) => n.endsWith('.yml') || n.endsWith('.yaml'))) {
      const txt = fs.readFileSync(new URL(f, wfDir), 'utf8');
      assert.deepEqual(findDuplicateEnvKeys(txt), [], `${f} has case-insensitive duplicate env keys`);
    }
    const rel = fs.readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
    assert.ok(rel.includes('name: build-and-release'), 'release.yml build job name must match gate scan name build-and-release');
    assert.ok(!rel.includes('tags:\n      -'), 'release.yml must not trigger on tag pushes');
    assert.ok(rel.includes('needs.decide.outputs.run'), 'release.yml build gated by decide outputs');
    assert.ok(!rel.includes('git push'), 'release.yml must never push commits back to main');
  });
});

describe('release retention pruning (keep latest 2 non-draft releases, delete tags, never break CI)', () => {
  test('selectReleasesToPrune keeps newest two by published_at and prunes the rest deterministically', async () => {
    const { selectReleasesToPrune } = await import('../tools/release/prune.mjs');
    const rels = [
      { id: 11, tag_name: 'v1-old', published_at: '2026-12-20T00:00:00Z', draft: false },
      { id: 14, tag_name: 'v4-newest', published_at: '2026-12-23T00:00:00Z', draft: false },
      { id: 15, tag_name: 'draft-ignored', published_at: '2026-12-24T00:00:00Z', draft: true },
      { id: 12, tag_name: 'v2', published_at: '2026-12-21T00:00:00Z', draft: false },
      { id: 13, tag_name: 'v3', published_at: '2026-12-22T00:00:00Z', draft: false },
    ];
    const p = selectReleasesToPrune(rels, { keep: 2 });
    assert.deepEqual(p.keep.map((r) => r.tag_name), ['v4-newest', 'v3']);
    assert.deepEqual(p.prune.map((r) => r.tag_name), ['v2', 'v1-old']);
    assert.equal(p.nonDraftCount, 4);

    const few = selectReleasesToPrune(rels.slice(0, 1).concat(rels[2]), { keep: 2 });
    assert.equal(few.keep.length, 1);
    assert.equal(few.prune.length, 0, 'draft is ignored and a single non-draft release is kept');
  });

  test('protectTag is never pruned and kept-set size never exceeds keep; tie-break uses id desc', async () => {
    const { selectReleasesToPrune } = await import('../tools/release/prune.mjs');
    const sameTime = [
      { id: 20, tag_name: 't20', published_at: '2026-12-23T01:00:00Z', draft: false },
      { id: 22, tag_name: 't22', published_at: '2026-12-23T01:00:00Z', draft: false },
      { id: 21, tag_name: 't21', published_at: '2026-12-23T01:00:00Z', draft: false },
    ];
    assert.deepEqual(selectReleasesToPrune(sameTime, { keep: 2 }).keep.map((r) => r.tag_name), ['t22', 't21']);
    const prot = selectReleasesToPrune(sameTime, { keep: 2, protectTag: 't20' });
    assert.deepEqual(prot.keep.map((r) => r.tag_name).sort(), ['t20', 't22']);
    assert.deepEqual(prot.prune.map((r) => r.tag_name), ['t21']);
    assert.throws(() => selectReleasesToPrune(sameTime, { keep: 0 }), /keep must be an integer >= 1/);
  });

  test('release.yml runs retention step after publish and upload.mjs prunes after verification', () => {
    const rel = fs.readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
    const pubIdx = rel.indexOf('- name: publish GitHub release');
    const pruneIdx = rel.indexOf('tools/cli.mjs release prune --keep=2');
    assert.ok(pubIdx > -1 && pruneIdx > pubIdx, 'release.yml prune step must appear after publish step');
    const upSrc = fs.readFileSync(new URL('../tools/release/upload.mjs', import.meta.url), 'utf8');
    assert.ok(upSrc.indexOf("await import('./prune.mjs')") > upSrc.indexOf('post-upload release verification failed'), 'upload.mjs prunes only after release verification passes');
    assert.ok(fs.existsSync(new URL('../tools/release/prune.mjs', import.meta.url)), 'prune.mjs exists');
  });

  test('post-publish steps in release.yml never flip a published release to failure (upload-artifact contract)', () => {
    const rel = fs.readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
    const pubIdx = rel.indexOf('- name: publish GitHub release');
    const afterPub = rel.slice(pubIdx);
    const artifactBlocks = afterPub.split(/\n      - /).filter((s) => s.includes('actions/upload-artifact@v4'));
    assert.ok(artifactBlocks.length >= 2 && artifactBlocks.every((s) => !s.includes('D:/')), 'no post-publish upload-artifact path references out-of-workspace D:/ paths');
    const steps = afterPub.split(/\n      - /).slice(1);
    for (const s of steps) {
      assert.ok(s.includes('continue-on-error: true'), `post-publish step must have continue-on-error: true -> ${s.split('\n')[0]}`);
    }
    assert.ok(steps.length >= 3, 'expected prune + two diagnostic artifact upload steps after publish');
  });

  test('prune IO deletes old releases AND encoded tag refs, ignores drafts, survives API errors without throwing', async () => {
    const { run: pruneRun } = await import('../tools/release/prune.mjs');
    const rels = [
      { id: 11, tag_name: 'v0.1.0+upstream-0.3.0-rc.1', published_at: '2026-12-20T00:00:00Z', draft: false },
      { id: 12, tag_name: 'v0.1.0+upstream-0.3.0-rc.2', published_at: '2026-12-21T00:00:00Z', draft: false },
      { id: 13, tag_name: 'v0.1.0+upstream-0.3.0-rc.3', published_at: '2026-12-22T00:00:00Z', draft: false },
      { id: 14, tag_name: 'v0.1.0+upstream-0.3.0-rc.4', published_at: '2026-12-23T00:00:00Z', draft: false },
      { id: 15, tag_name: 'draft-new', published_at: '2026-12-24T00:00:00Z', draft: true },
    ];
    const calls = [];
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (url, opts = {}) => {
        const u = String(url);
        const method = opts.method || 'GET';
        calls.push({ method, url: u });
        if (method === 'GET') return { ok: true, status: 200, json: async () => rels, text: async () => JSON.stringify(rels) };
        if (u.endsWith('/releases/12')) return { ok: false, status: 500, json: async () => ({}), text: async () => 'simulated server error' };
        return { ok: true, status: 204, json: async () => ({}), text: async () => '' };
      };
      const out = await pruneRun({ '--keep': '2', '--protect-tag': 'v0.1.0+upstream-0.3.0-rc.4', '--repo': 'o/r' }, { token: 'fake-token' });
      assert.equal(out.ok, true, 'prune IO never fails the caller job');
      assert.deepEqual(out.kept, ['v0.1.0+upstream-0.3.0-rc.4', 'v0.1.0+upstream-0.3.0-rc.3']);
      assert.deepEqual(out.pruned, ['v0.1.0+upstream-0.3.0-rc.1']);
      assert.equal(out.warnings.length, 1);
      assert.ok(out.warnings[0].includes('id=12'), 'release 12 delete failure recorded as warning with its id');
      const delUrls = calls.filter((c) => c.method === 'DELETE').map((c) => c.url);
      assert.ok(delUrls.includes('https://api.github.com/repos/o/r/releases/11'), 'oldest release 11 deleted');
      assert.ok(delUrls.includes('https://api.github.com/repos/o/r/releases/12'), 'release 12 delete attempted');
      assert.ok(!delUrls.some((u) => /\/releases\/(13|14|15)$/.test(u)), 'kept and draft releases never deleted');
      assert.ok(delUrls.includes('https://api.github.com/repos/o/r/git/refs/tags/v0.1.0%2Bupstream-0.3.0-rc.1'), 'tag ref URL encodes + and is deleted');
      assert.ok(!delUrls.some((u) => u.includes('/git/refs/tags/v0.1.0%2Bupstream-0.3.0-rc.2')), 'tag not deleted when its release delete failed');

      globalThis.fetch = async () => ({ ok: false, status: 403, json: async () => ({}), text: async () => 'forbidden' });
      const out2 = await pruneRun({ '--keep': '2', '--repo': 'o/r' }, { token: 'fake-token' });
      assert.equal(out2.ok, true);
      assert.equal(out2.warnings.length, 1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
