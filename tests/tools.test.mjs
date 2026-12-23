// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Maintainer-tool unit and synthetic-PE tests. Zero external dependencies; runs with `node --test tests/`.
import { test, describe } from 'node:test';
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

  test('overlay bootstrapWin7ProcessEnv is no-op outside layout and augments env inside layout', async (t) => {
    const { bootstrapWin7ProcessEnv } = await import('../overlay/apps/cli/src/win7-process-env.ts');
    const { bootstrapWin7ProcessEnv: bootShared } = await import('../overlay/apps/desktop/src/win7-process-env-shared.ts');
    assert.equal(typeof bootstrapWin7ProcessEnv, 'function');
    const saved = { ...process.env };
    const dir = tempDir(t);
    try {
      delete process.env.DSH_WIN7_COMPAT;
      delete process.env.DSH_HOME;
      delete process.env.NODE_SKIP_PLATFORM_CHECK;
      process.env.DSH_WIN7_RESOURCES = path.join(dir, 'missing-resources');
      process.env.PATH = 'C:\\existing';
      assert.equal(bootstrapWin7ProcessEnv(), undefined);
      assert.equal(bootShared(), undefined);
      assert.equal(process.env.DSH_WIN7_COMPAT, undefined);
      assert.equal(process.env.DSH_HOME, undefined);
      assert.equal(process.env.NODE_SKIP_PLATFORM_CHECK, undefined);
      assert.equal(process.env.PATH, 'C:\\existing');

      const res = path.join(dir, 'resources');
      fs.mkdirSync(path.join(res, 'win7-kit'), { recursive: true });
      fs.mkdirSync(path.join(res, 'runtime', 'pwsh'), { recursive: true });
      fs.writeFileSync(path.join(res, 'runtime', 'pwsh', 'pwsh.exe'), 'MZ');
      fs.mkdirSync(path.join(res, 'runtime', 'posix', 'usr', 'bin'), { recursive: true });
      process.env.DSH_WIN7_RESOURCES = res;
      const got = bootShared();
      assert.equal(got, res);
      assert.equal(process.env.DSH_WIN7_COMPAT, '1');
      assert.equal(process.env.NODE_SKIP_PLATFORM_CHECK, '1');
      assert.equal(process.env.DSH_WIN7_RESOURCES, res);
      assert.equal(process.env.DSH_WIN7_PWSH_EXE, path.join(res, 'runtime', 'pwsh', 'pwsh.exe'));
      assert.ok(process.env.DSH_HOME.endsWith('.dsh-win7'));
      assert.ok(process.env.PATH.startsWith(path.join(res, 'win7-kit')));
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
});
