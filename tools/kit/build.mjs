// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Derived from kimi-code-win7 (Copyright (c) 2026 kimi-code-win7 contributors, MITNC-1.0).
// `make kit` — compile the built-in Windows 7 compat kit into compat/out/:
//   win7fixups.dll               C implementations (-nostdlib, zero UCRT imports)
//   <api-set>.dll                complete pure-.def forwarder DLLs for api-sets Win7 does not know
//                                (every imported name is forwarded to win7fixups or its real Win7 host)
//   win7fixups-forward.def       forwarders/ordinals needed by descriptors re-attributed by shimimports
//   manifest.json                what the kit actually exports (read from built PE export tables)
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile, rm, rename } from 'node:fs/promises';
import path from 'node:path';
import { exists, fail, log, readJson, resolveRepo } from '../lib/fsx.mjs';
import { COMPAT_DIR, WORK_DIR } from '../lib/paths.mjs';
import { loadWin7Table, normDll, makeWin7Resolvers, readKitCExports } from '../lib/win7table.mjs';
import { collectImports, emitCompleteApiSetDefs } from '../win7/imports.mjs';
import { availableVersions, loadExports } from '../win7/symbols.mjs';
import { PeFile } from '../lib/pe.mjs';

const OUT_DIR = path.join(COMPAT_DIR, 'out');
const SOURCE = path.join(COMPAT_DIR, 'src', 'win7fixups.c');
const COMPILER_CANDIDATES = [process.env.DSH_WIN7_KIT_CC, 'x86_64-w64-mingw32-gcc', 'gcc', 'clang'];

function findCompiler() {
  for (const candidate of COMPILER_CANDIDATES.filter(Boolean)) {
    const r = spawnSync(candidate, ['--version'], { stdio: 'ignore' });
    if (!r.error && r.status === 0) return candidate;
  }
  return null;
}

export function kitOutDir() { return OUT_DIR; }

/** Directories whose import tables define the api-set forwarders we must ship. */
async function scanDirs(argv) {
  const explicit = argv['--scan']
    ? (Array.isArray(argv['--scan']) ? argv['--scan'] : [argv['--scan']]).flatMap((s) => String(s).split(path.delimiter)).filter(Boolean)
    : null;
  if (explicit) return { dirs: explicit.map((d) => path.resolve(d)), missing: explicit.filter((d) => !requireFsExists(d)) };

  const configFile = path.join(resolveRepo('config'), 'win7-kit-scan.json');
  const relDirs = (await exists(configFile)) ? (await readJson(configFile)).dirs ?? [] : [];
  const defaults = [
    ...relDirs.map((d) => path.resolve(resolveRepo('.'), d)),
    path.join(WORK_DIR, 'apps', 'desktop', 'native'),
  ];
  const found = [];
  for (const c of defaults) if (await exists(c)) found.push(c);
  return { dirs: [...new Set(found)], missing: [] };
}

import fs from 'node:fs';
function requireFsExists(p) { return fs.existsSync(p); }

export async function verifyImplementations(table) {
  const cExports = readKitCExports();
  const problems = [];
  for (const row of table.functions) {
    if (row.kit !== 'win7fixups') continue;
    if (!cExports.has(row.name)) problems.push(`${row.name} (kit=win7fixups) has no __declspec(dllexport) implementation in compat/src/win7fixups.c`);
  }
  for (const r of table.semanticRedirects ?? []) {
    if (r.kit === 'win7fixups' && !cExports.has(r.name)) problems.push(`semanticRedirect ${r.name} has no implementation in compat/src/win7fixups.c`);
  }
  return problems;
}

export async function checkForwardTargets(forwards, win7) {
  const problems = [];
  for (const f of forwards) {
    const dll = normDll(f.host);
    const set = win7.get(dll);
    if (!set) problems.push(`${f.name}: forwarded to ${dll}, which is not a module on Windows 7`);
    else if (!set.has(f.name)) problems.push(`${f.name}: ${dll} does not export it on Windows 7`);
  }
  return problems;
}

export async function run(argv) {
  const table = await loadWin7Table();
  const OUT_DIR_LOCAL = `${OUT_DIR}.staging-${process.pid}`;
  await rm(OUT_DIR_LOCAL, { recursive: true, force: true });
  await mkdir(OUT_DIR_LOCAL, { recursive: true });

  const implementationProblems = await verifyImplementations(table);
  for (const p of implementationProblems) log(`TABLE/SOURCE MISMATCH: ${p}`);

  const win7 = availableVersions().includes('6.1') ? await loadExports('6.1') : new Map();
  const cExports = readKitCExports();
  const { isKitImpl } = makeWin7Resolvers({ table, win7Exports: win7.size ? win7 : null, cExports });

  const { dirs, missing } = await scanDirs(argv);
  const setMap = new Map();
  for (const dir of dirs) {
    if (!(await exists(dir))) { log(`scan dir missing (skipping): ${dir}`); continue; }
    try {
      const { report } = await collectImports(dir, table);
      log(`kit scan: ${dir} -> ${report.binaries} x64 PE file(s), ${report.apiSetForwardPlan.length} unknown api-set(s)`);
      for (const { set, names } of report.apiSetForwardPlan) {
        if (!setMap.has(set)) setMap.set(set, new Set());
        const bucket = setMap.get(set);
        for (const n of names) bucket.add(n);
      }
    } catch (error) {
      if (/^no PE files under /.test(error?.message ?? '')) {
        log(`scan skipped ${dir} (no PE files there yet)`);
        continue;
      }
      log(`scan failed for ${dir}: ${error.message}`);
      implementationProblems.push(`scan failed for ${dir}: ${error.message}`);
    }
  }
  const apiSetPlan = [...setMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([set, s]) => ({ set, names: [...s].sort() }));
  const defs = await emitCompleteApiSetDefs(apiSetPlan, OUT_DIR_LOCAL, { win7Exports: win7, table, cExports });

  // Forwards for descriptors re-attributed to win7fixups.dll by shimimports (cumulative report).
  const shimReportFile = argv['--shim-report'] ?? resolveRepo('reports', 'win7-shimimports.json');
  const extraForwardsMap = new Map();
  const extraOrdinalsMap = new Map();
  if (await exists(shimReportFile)) {
    const rep = await readJson(shimReportFile);
    for (const item of rep.apiSetForwardPlan ?? []) {
      if (!setMap.has(item.set)) setMap.set(item.set, new Set());
      for (const n of item.names) setMap.get(item.set).add(n);
    }
    const mergedPlan = [...setMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([set, s]) => ({ set, names: [...s].sort() }));
    // Re-emit complete .def files if merged report added api-set names beyond initial scan.
    const currentDefCount = defs.length;
    if (mergedPlan.length !== currentDefCount || mergedPlan.some((p) => p.names.length !== (apiSetPlan.find((x) => x.set === p.set)?.names.length ?? 0))) {
      defs.splice(0, defs.length, ...(await emitCompleteApiSetDefs(mergedPlan, OUT_DIR_LOCAL, { win7Exports: win7, table, cExports })));
    }
    for (const f of rep.forwards ?? []) {
      if (isKitImpl(f.name) || cExports.has(f.name)) continue;
      const key = f.name;
      if (extraForwardsMap.has(key) && extraForwardsMap.get(key).host !== f.host) {
        fail(`shim report wants ${key} forwarded to both ${extraForwardsMap.get(key).host} and ${f.host}`);
      }
      extraForwardsMap.set(key, f);
    }
    for (const o of rep.ordinals ?? []) {
      if (!o.name || !o.ordinal || !cExports.has(o.name)) fail(`kit ordinal export ${JSON.stringify(o)} must name a kit C implementation`);
      extraOrdinalsMap.set(`${o.name}@${o.ordinal}`, o);
    }
  } else {
    // Also honour function table rows marked kit=win7fixups when table rows want forwarding? No: table rows have C implementations.
  }
  // Log the FINAL merged forwarder list that is actually compiled below (after shim-report merge).
  for (const d of defs) log(`api-set forwarder: ${d.set}.dll (${d.names.length} exported names)`);
  const extraForwards = [...extraForwardsMap.values()].sort((a, b) => a.name.localeCompare(b.name));
  const extraOrdinals = [...extraOrdinalsMap.values()].sort((a, b) => a.ordinal - b.ordinal);
  const forwardProblems = await checkForwardTargets(extraForwards, win7);
  if (forwardProblems.length) fail(`forwarder target check failed:\n  ${forwardProblems.join('\n  ')}`);

  const forwardDef = path.join(OUT_DIR_LOCAL, 'win7fixups-forward.def');
  if (extraForwards.length || extraOrdinals.length) {
    const lines = [
      ...extraForwards.map((f) => `  ${f.name}=${dllStemLocal(f.host)}.${f.name}`),
      ...extraOrdinals.map((o) => `  ${o.name} @${o.ordinal}`),
    ];
    await writeFile(forwardDef, `EXPORTS\n${lines.join('\n')}\n`, 'utf8');
    log(`win7fixups-forward.def: ${extraForwards.length} host forwarder(s), ${extraOrdinals.length} ordinal export(s)`);
  }

  const compiler = findCompiler();
  if (!compiler) fail(`no MinGW-w64 C compiler found on PATH (looked for ${COMPILER_CANDIDATES.filter(Boolean).join(', ')}; set DSH_WIN7_KIT_CC)`);

  const problems = [...implementationProblems];
  const built = [];
  const commonFlags = ['-shared', '-nostdlib', '-Wl,--entry=0', '-Wl,--build-id=none', '-Wl,--no-insert-timestamp'];

  const outMain = path.join(OUT_DIR_LOCAL, 'win7fixups.dll');
  const mainArgs = [
    '-shared', '-O2', '-static', '-nostdlib', '-fno-builtin', '-Wl,--entry=0', '-Wl,--build-id=none', '-Wl,--no-insert-timestamp',
    '-D_WIN32_WINNT=0x0601', '-DWINVER=0x0601', '-DNTDDI_VERSION=0x06010000',
    SOURCE, '-o', outMain,
    ...((extraForwards.length || extraOrdinals.length) ? [path.join(OUT_DIR_LOCAL, 'win7fixups-forward.def')] : []),
    '-lshlwapi', '-lkernel32', '-luser32', '-lgdi32', '-ladvapi32', '-lgcc',
  ];
  log(`building win7fixups.dll with ${compiler}`);
  const rMain = spawnSync(compiler, mainArgs, { stdio: 'inherit', cwd: COMPAT_DIR });
  if (rMain.status !== 0) fail(`kit build failed (${compiler} exit ${rMain.status})`);
  built.push('win7fixups.dll');

  const empty = path.join(OUT_DIR_LOCAL, '_forwarder-unit.c');
  await writeFile(empty, '/* forwarder translation unit: the export table is the whole payload */\n', 'utf8');
  for (const def of defs) {
    const dll = path.join(OUT_DIR_LOCAL, `${def.set}.dll`);
    const r = spawnSync(compiler, [...commonFlags, empty, def.file, '-o', dll], { stdio: 'inherit', cwd: COMPAT_DIR });
    if (r.status !== 0) fail(`building ${def.set}.dll failed (exit ${r.status})`);
    built.push(`${def.set}.dll`);
  }

  // Real PE verification of what was actually produced on disk.
  const kitPe = new PeFile(await readFileBuf(outMain), outMain);
  const kitExportSet = new Set(kitPe.exportTable().filter((e) => e.name).map((e) => e.name));
  const kitOrdinals = new Set(kitPe.exportTable().map((e) => e.ordinal));

  const checkOwnImportsClean = async (file) => {
    const pe = await PeFile.open(file);
    for (const imp of pe.imports()) {
      const d = normDll(imp.dll);
      if (/api-ms-win-crt|^ucrtbase|^vcruntime|^msvcp/i.test(d)) problems.push(`${path.basename(file)} imports CRT DLL ${d}`);
      if (isApiSetCheck(d)) {
        // Kit imports from Win7-known api-sets? Our -nostdlib kit links -lkernel32 etc., never api-set.
        problems.push(`${path.basename(file)} imports api-set ${d} — link directly against system DLLs only`);
      }
      const set = win7.get(d);
      for (const fn of imp.functions) {
        if (fn.name) {
          if (set && !set.has(fn.name)) problems.push(`${path.basename(file)} imports ${d}!${fn.name}, missing on Windows 7`);
          if (!set && win7.size && !isApiSetCheck(d) && !d.endsWith('.exe')) problems.push(`${path.basename(file)} imports from ${d}, which Win7 does not have`);
        }
      }
    }
  };
  await checkOwnImportsClean(outMain);

  const forwarderExports = {};
  for (const def of defs) {
    const file = path.join(OUT_DIR_LOCAL, `${def.set}.dll`);
    const pe = await PeFile.open(file);
    const expNames = new Set(pe.exportTable().filter((e) => e.name).map((e) => e.name));
    forwarderExports[`${def.set}.dll`] = [...expNames].sort();
    for (const n of def.names) if (!expNames.has(n)) problems.push(`${def.set}.dll missing expected export ${n}`);
    if (pe.imports().length > 0) problems.push(`${def.set}.dll has non-empty import table (${pe.imports().map((i) => i.dll).join(', ')}) — pure forwarders must have none`);
    for (const e of pe.exportTable()) {
      if (!e.forward) continue;
      const targetDll = normDll(e.forward.dll);
      if (targetDll === 'win7fixups.dll') {
        if (!kitExportSet.has(e.forward.symbol)) problems.push(`${def.set}.dll forwards ${e.name} to win7fixups.${e.forward.symbol}, which win7fixups.dll does not export`);
      } else if (win7.size) {
        const set = win7.get(targetDll);
        if (!set || !set.has(e.forward.symbol)) problems.push(`${def.set}.dll forwards ${e.name} to ${e.forward.dll}.${e.forward.symbol}, missing on Windows 7`);
      }
    }
  }

  // Every forwarder that forwards into win7fixups by name must find that name in kit's real exports.
  for (const f of extraForwards) {
    if (!kitExportSet.has(f.name)) problems.push(`shim forwarder ${f.name} is not in win7fixups.dll export table`);
  }
  for (const o of extraOrdinals) {
    if (!kitOrdinals.has(Number(o.ordinal))) problems.push(`ordinal ${o.ordinal} (${o.name}) is not in win7fixups.dll ordinal export table`);
  }

  const manifestFiles = built.map((file) => {
    const isKit = file === 'win7fixups.dll';
    return {
      file,
      kind: isKit ? 'implementations' : 'forwarder',
      exports: isKit ? [...kitExportSet].sort() : (forwarderExports[file] ?? []),
    };
  });
  const manifest = {
    kitVersion: 2,
    target: table.target,
    compiler,
    scanned: dirs.map((d) => d.replace(/\\/g, '/')),
    forwardDefs: defs.map((d) => d.set),
    files: manifestFiles,
    problems,
  };
  await writeFile(path.join(OUT_DIR_LOCAL, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  for (const p of problems.slice(0, 40)) log(`KIT PROBLEM: ${p}`);
  if (problems.length) { await rm(OUT_DIR_LOCAL, { recursive: true, force: true }); fail(`kit self-check failed with ${problems.length} problem(s)`); }
  // Preserve kit-smoke.exe across the atomic directory swap so `kit build` after `kit smoke` never
  // deletes the smoke executable that hostprobe's kitUploadFiles() looks for in compat/out/.
  const smokeExePath = path.join(OUT_DIR, 'kit-smoke.exe');
  const smokeExeBuf = await readFile(smokeExePath).catch(() => null);
  await rm(OUT_DIR, { recursive: true, force: true });
  await rename(OUT_DIR_LOCAL, OUT_DIR);
  if (smokeExeBuf) await writeFile(smokeExePath, smokeExeBuf);
  log(`kit: ${built.length} DLL(s) built and self-verified -> compat/out/`);
  return { ok: true, built: built.length, files: manifestFiles, problems: [] };
}

import { readFile } from 'node:fs/promises';
async function readFileBuf(p) { return readFile(p); }
function dllStemLocal(d) { return normDll(d).replace(/\.dll$/, ''); }
function isApiSetCheck(d) { return d.startsWith('api-ms-') || d.startsWith('ext-ms-'); }
