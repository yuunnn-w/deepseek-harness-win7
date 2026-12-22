// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Derived from kimi-code-win7 (Copyright (c) 2026 kimi-code-win7 contributors, MITNC-1.0).
// Reads PE import tables (static + delay, including .pyd extensions) and reports what Win7 SP1 x64
// cannot satisfy, using the real Windows 6.1 export dump as the definition of what Win7 has.
// Also computes complete per-api-set forwarder plans: when a PE imports N names from an api-set
// Win7 does not know, the shipped forwarder DLL must export ALL N names (not only missing ones).
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { exists, fail, log, resolveRepo } from '../lib/fsx.mjs';
import { PeFile, flattenImports } from '../lib/pe.mjs';
import { CONFIG } from '../lib/paths.mjs';
import { loadWin7Table, makeWin7Resolvers, isApiSetName, isCrtName, isHostProvidedModule, normDll, dllStem, excludedPeFileNames, excludedPathSubstrings } from '../lib/win7table.mjs';
import { readFileSync } from 'node:fs';
import { unpackedDir } from '../lib/artifact.mjs';

let cachedVcNames = null;
function vcRedistNames() {
  if (cachedVcNames) return cachedVcNames;
  try {
    const m = JSON.parse(readFileSync(resolveRepo('config', 'redist-manifest.json'), 'utf8'));
    cachedVcNames = new Set(Object.keys(m.vc?.files ?? {}).map((x) => x.toLowerCase()));
  } catch { cachedVcNames = new Set(['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'concrt140.dll']); }
  return cachedVcNames;
}

const WIN7_SYSTEM_DLLS_FALLBACK = new Set([
  'advapi32.dll', 'bcrypt.dll', 'cfgmgr32.dll', 'comctl32.dll', 'comdlg32.dll', 'credui.dll',
  'crypt32.dll', 'dbghelp.dll', 'dwmapi.dll', 'gdi32.dll', 'gdiplus.dll', 'iphlpapi.dll',
  'kernel32.dll', 'kernelbase.dll', 'msimg32.dll', 'msvcrt.dll', 'ncrypt.dll', 'ntdll.dll',
  'ole32.dll', 'oleaut32.dll', 'pdh.dll', 'psapi.dll', 'secur32.dll', 'sechost.dll', 'setupapi.dll',
  'shell32.dll', 'shlwapi.dll', 'user32.dll', 'userenv.dll', 'uxtheme.dll', 'version.dll',
  'winhttp.dll', 'wininet.dll', 'winmm.dll', 'wtsapi32.dll', 'ws2_32.dll', 'dwrite.dll', 'netapi32.dll',
  'rpcrt4.dll', 'powrprof.dll', 'shcore.dll', 'gdiplus.dll', 'winusb.dll', 'opengl32.dll', 'dxgi.dll', 'd3d11.dll',
]);

export const APISET_PREFIXES = ['api-ms-win-', 'ext-ms-win-', 'api-ms-', 'ext-ms-'];
export const KIT_MODULE = 'win7fixups.dll';
export const isCrtSet = isCrtName;
export const isApiSet = isApiSetName;

async function loadWin7Exports() {
  try {
    const { availableVersions, loadExports } = await import('./symbols.mjs');
    return availableVersions().includes('6.1') ? await loadExports('6.1') : null;
  } catch {
    return null;
  }
}

export function isPePath(name) {
  return /\.(exe|dll|node|pyd)$/i.test(name);
}

export async function walk(dir, depth = 0, out = [], maxDepth = 12) {
  if (depth > maxDepth) return out;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    const relCheck = `/${full.replaceAll(String.fromCharCode(92), '/')}/`;
    if (excludedPathSubstrings().some((sub) => relCheck.includes(sub))) continue;
    if (entry.isDirectory()) await walk(full, depth + 1, out, maxDepth);
    else if (isPePath(entry.name) && !excludedPeFileNames().has(entry.name.toLowerCase())) out.push(full);
  }
  return out;
}

export function recordSymbol(map, entry) {
  if (!map.has(entry.name)) map.set(entry.name, { ...entry, seenIn: new Set() });
  map.get(entry.name).seenIn.add(entry.host);
}

export async function collectImports(dir, tableArg, options = {}) {
  const allMachines = options.allMachines === true;
  const table = tableArg ?? (await loadWin7Table());
  const win7Exports = await loadWin7Exports();
  const resolvers = makeWin7Resolvers({ table, win7Exports });
  const { isKitImpl, concreteHostStem } = resolvers;
  const vcNames = vcRedistNames();
  const byDelayOrdinal = new Map(table.functions.filter((f) => f.delayOrdinal).map((f) => [String(f.delayOrdinal), f.name]));

  const files = await walk(dir, 0, [], options.maxDepth ?? 12);
  if (!files.length) fail(`no PE files under ${dir}`);
  const shipped = new Set(files.map((f) => path.basename(f).toLowerCase()));

  const perBinary = [];
  const skipped = [];
  const kitNeeds = new Map();     // symbols win7fixups.dll itself must provide
  const unhandledMap = new Map(); // names with no Win7 home and no kit implementation
  const crtBinaries = new Set();
  const unknownDlls = new Map();
  const absentImporters = new Map();
  const apiSetImports = new Map(); // setStem (without .dll) -> Set of imported names from sets Win7 does not know
  let total = 0;

  for (const file of files) {
    let pe;
    try {
      pe = await PeFile.open(file);
    } catch {
      continue;
    }
    if (!pe.isPe) continue;
    const arch = pe.ntHeader.machine;
    if (arch && arch !== 'x64' && !allMachines) {
      skipped.push({ file, machine: arch });
      continue;
    }
    const staticFlat = flattenImports(pe.imports());
    const staticNameKeys = new Set();
    for (const [sd, sNames] of staticFlat) for (const sn of sNames) staticNameKeys.add(`${normDll(sd)}!${sn}`);
    const flat = flattenImports([...pe.imports(), ...pe.delayImports()]);
    const findings = [];
    for (const [dllRaw, names] of flat) {
      const dll = normDll(dllRaw);
      if (isHostProvidedModule(dll)) continue; // host process executable exports (napi_* etc.)

      if (dll === KIT_MODULE) {
        if (options.kitExports) {
          for (const name of names) {
            if (options.kitExports.has(name)) continue;
            if (String(name).startsWith('#') && byDelayOrdinal.has(String(name).slice(1))) continue;
            findings.push({ kind: 'kit-name-unexplained', dll, name });
            recordSymbol(unhandledMap, { name, host: dll, strategy: 'undefined', kit: 'unknown' });
          }
        }
        continue;
      }
      if (shipped.has(dll)) continue; // shipped module's own export table is checked by `win7 graph`

      const knownAbsentSet = (table.dllsNotOnWin7 ?? []).some((d) => normDll(d.name) === dll);
      if (isApiSet(dll) || knownAbsentSet) {
        const seen = absentImporters.get(dll) ?? [];
        if (!seen.includes(file)) seen.push(file);
        absentImporters.set(dll, seen);
      }

      const isUnknownModule = win7Exports
        ? (!win7Exports.has(dll) && !isApiSet(dll) && !isCrtSet(dll) && !vcNames.has(dll))
        : (!WIN7_SYSTEM_DLLS_FALLBACK.has(dll) && !isApiSet(dll) && !isCrtSet(dll) && !vcNames.has(dll) && !(table.dllsNotOnWin7 ?? []).some((d) => normDll(d.name) === dll));
      if (isUnknownModule) {
        unknownDlls.set(dll, (unknownDlls.get(dll) ?? 0) + 1);
        findings.push({ kind: 'unknown-dll', dll });
      }

      // UCRT names: satisfied by Microsoft app-local UCRT (ucrtbase.dll + api-ms-win-crt-*.dll), verified by win7 graph.
      if (isCrtSet(dll)) {
        for (const name of names) {
          total += 1;
          findings.push({ kind: 'needs-crt-redist', dll, name });
        }
        crtBinaries.add(file);
        continue;
      }

      for (const name of names) total += 1;

      if (vcNames.has(dll)) {
        for (const name of names) findings.push({ kind: 'needs-vc-redist', dll, name });
        continue;
      }

      // Case A: api-set names.
      if (isApiSet(dll)) {
        const setOnWin7 = win7Exports ? win7Exports.get(dll) : null;
        if (setOnWin7) {
          for (const name of names) {
            if (setOnWin7.has(name)) continue;
            const bare = String(name).startsWith('#') ? String(name).slice(1) : name;
            if (String(name).startsWith('#') && byDelayOrdinal.has(bare)) {
              recordSymbol(kitNeeds, { name: byDelayOrdinal.get(bare), host: dll, strategy: 'fail-open', kit: 'win7fixups', covered: true });
              continue;
            }
            if (isKitImpl(name)) {
              findings.push({ kind: 'needs-kit', dll, name, covered: true, kit: 'win7fixups' });
              recordSymbol(kitNeeds, { name, host: dll, strategy: 'emulate', kit: 'win7fixups', covered: true });
            } else {
              findings.push({ kind: 'missing-in-win7-apiset', dll, name });
              recordSymbol(unhandledMap, { name, host: dll, strategy: 'undefined', kit: 'unknown' });
            }
          }
        } else {
          // Win7 apisetschema does not know this set: we ship a complete local forwarder DLL for it.
          const setStem = dllStem(dll);
          if (!apiSetImports.has(setStem)) apiSetImports.set(setStem, new Set());
          const bucket = apiSetImports.get(setStem);
          for (const name of names) {
            bucket.add(name);
            if (String(name).startsWith('#')) {
              findings.push({ kind: 'ordinal-in-missing-apiset', dll, name });
              recordSymbol(unhandledMap, { name, host: dll, strategy: 'undefined', kit: 'unknown' });
              continue;
            }
            if (isKitImpl(name)) {
              findings.push({ kind: 'api-set-kit-member', dll, name });
              recordSymbol(kitNeeds, { name, host: dll, strategy: 'emulate', kit: 'win7fixups', covered: true });
            } else if (concreteHostStem(name, (table.functions.find((f) => f.name === name) ?? {}).host)) {
              findings.push({ kind: 'api-set-host-member', dll, name });
            } else {
              findings.push({ kind: 'missing-api-set-member', dll, name });
              recordSymbol(unhandledMap, { name, host: dll, strategy: 'undefined', kit: 'unknown' });
            }
          }
        }
        continue;
      }

      // Case B: ordinary named DLLs.
      const modSet = win7Exports ? win7Exports.get(dll) : undefined;
      const moduleExistsOnWin7 = win7Exports ? Boolean(modSet) : (WIN7_SYSTEM_DLLS_FALLBACK.has(dll) && !(table.dllsNotOnWin7 ?? []).some((d) => normDll(d.name) === dll));

      for (const name of names) {
        if (modSet && modSet.has(name)) continue; // exported by that module on Win7 6.1
        if (String(name).startsWith('#')) {
          if (!moduleExistsOnWin7) {
            findings.push({ kind: 'ordinal-from-absent-module', dll, name });
            recordSymbol(unhandledMap, { name, host: dll, strategy: 'undefined', kit: 'unknown' });
          }
          continue;
        }
        if (isKitImpl(name)) {
          findings.push({ kind: 'needs-kit-covered', dll, name });
          const row = table.functions.find((f) => f.name === name);
          recordSymbol(kitNeeds, { name, host: dll, strategy: row?.strategy ?? 'emulate', kit: 'win7fixups', covered: true });
          continue;
        }
        if (!moduleExistsOnWin7 && concreteHostStem(name)) {
          // Absent DLL (e.g. combase.dll) whose symbol lives in another Win7 DLL: shimimports forwards it.
          findings.push({ kind: 'absent-module-shim-forward', dll, name });
          continue;
        }
        if (!moduleExistsOnWin7 && !staticNameKeys.has(`${dll}!${name}`)) {
          // Delay-only import from a DLL absent on Win7 (e.g. Skia's optional d3d12.dll GPU backend):
          // Windows resolves delay-load thunks on first call, not at image load time, so module
          // loading is unaffected (CPU/GDI paths never touch the absent DLL).
          findings.push({ kind: 'delay-optional-absent-module', dll, name });
          continue;
        }
        findings.push({ kind: 'missing-on-win7', dll, name });
        recordSymbol(unhandledMap, { name, host: dll, strategy: 'undefined', kit: 'unknown' });
      }
    }
    perBinary.push({
      file: path.relative(resolveRepo('.'), file).replace(/\\/g, '/'),
      machine: arch,
      format: pe.ntHeader.magic,
      dlls: [...flat.keys()].sort(),
      importCount: [...flat.values()].reduce((n, s) => n + s.size, 0),
      findings: findings.sort((a, b) => String(a.name ?? a.dll).localeCompare(String(b.name ?? b.dll))),
    });
  }

  const needsKit = [...kitNeeds.values()]
    .map((m) => ({ ...m, seenIn: [...m.seenIn].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const unhandled = [...unhandledMap.values()]
    .map((m) => ({ ...m, seenIn: [...m.seenIn].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const apiSetForwardPlan = [...apiSetImports.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([set, names]) => ({ set, names: [...names].sort() }));

  const report = {
    scannedDir: path.resolve(dir).replace(/\\/g, '/'),
    binaries: perBinary.length,
    importsSeen: total,
    needsKit,
    unhandled,
    apiSetForwardPlan,
    absentDlls: [...absentImporters.keys()].sort(),
    absentImporters: [...absentImporters.entries()].map(([dll, files]) => ({ dll, files })).sort((a, b) => a.dll.localeCompare(b.dll)),
    ucrtImporters: [...crtBinaries].map((f) => path.relative(resolveRepo('.'), f).replace(/\\/g, '/')),
    unknownDlls: [...unknownDlls.entries()].sort((a, b) => b[1] - a[1]),
    skippedNonTargetArch: skipped.map((s) => ({ file: path.relative(resolveRepo('.'), s.file).replace(/\\/g, '/'), machine: s.machine })),
    binariesWithFindings: perBinary.filter((b) => b.findings.some((f) => !['needs-crt-redist', 'api-set-host-member', 'absent-module-shim-forward', 'api-set-kit-member', 'needs-kit-covered', 'needs-kit', 'delay-optional-absent-module'].includes(f.kind))).map((b) => b.file),
  };
  return { report, perBinary };
}

/** Emit .def files for complete api-set forwarders: every imported name is forwarded to win7fixups (kit impl) or its real Win7 host DLL. */
export async function emitCompleteApiSetDefs(apiSetPlan, outDir, { win7Exports, table, cExports } = {}) {
  const { loadExports, availableVersions } = await import('./symbols.mjs');
  const win7 = win7Exports ?? (availableVersions().includes('6.1') ? await loadExports('6.1') : null);
  const tbl = table ?? (await loadWin7Table());
  const resolvers = makeWin7Resolvers({ table: tbl, win7Exports: win7, cExports });
  const { isKitImpl, concreteHostStem } = resolvers;
  await mkdir(outDir, { recursive: true });
  const written = [];
  const problems = [];
  for (const { set, names } of apiSetPlan) {
    if (isCrtSet(`${set}.dll`)) continue; // Microsoft UCRT api-ms-win-crt-*.dll are shipped verbatim, never generated
    const lines = [];
    for (const name of names) {
      if (String(name).startsWith('#')) {
        problems.push(`${set}!${name}: ordinal import from a missing api-set cannot be forwarded by name`);
        continue;
      }
      if (isKitImpl(name)) {
        lines.push(`  ${name}=win7fixups.${name}`);
        continue;
      }
      const row = tbl.functions.find((f) => f.name === name);
      const hostStem = concreteHostStem(name, row?.host);
      if (!hostStem) {
        problems.push(`${set}!${name}: no kit implementation and no Windows 7 host DLL exports it`);
        continue;
      }
      lines.push(`  ${name}=${hostStem}.${name}`);
    }
    const file = path.join(outDir, `${set}.def`);
    await writeFile(file, `EXPORTS\n${lines.join('\n')}\n`, 'utf8');
    written.push({ set, file, names: [...names] });
  }
  if (problems.length) fail(`api-set forwarder definition problems:\n  ${problems.join('\n  ')}`);
  return written;
}

export async function emitDefs(plan, outDir) {
  await mkdir(outDir, { recursive: true });
  const written = [];
  for (const { set, names } of plan) {
    const body = ['EXPORTS', ...names.map((n) => `  ${n}=win7fixups.${n}`)].join('\n');
    const file = path.join(outDir, `${set}.def`);
    await writeFile(file, `${body}\n`, 'utf8');
    written.push({ set, file, names });
  }
  return written;
}

export async function run(argv) {
  const dirs = (argv['--dir'] ? [argv['--dir']] : argv._?.length ? argv._ : null) ?? (await defaultDir(argv));
  if (!dirs || !dirs.length) fail('nothing to scan — pass --dir <directory> (repeat or comma/space separate via --dir a --dir b)');

  const table = await loadWin7Table();
  const merged = {
    scannedDirs: [], binaries: 0, importsSeen: 0, needsKit: [], unhandled: [], ucrtImporters: [],
    unknownDlls: [], binariesWithFindings: [], apiSetForwardPlan: [], skippedNonTargetArch: [],
  };
  const kitMap = new Map();
  const unMap = new Map();
  const setMap = new Map();
  const unMapByName = (arr) => new Map(arr.map((x) => [x.name, x]));

  for (const dir of dirs) {
    const abs = path.resolve(dir);
    if (!(await exists(abs))) fail(`scan directory does not exist: ${abs}`);
    const { report } = await collectImports(abs, table, { allMachines: argv['--all-machines'] === true });
    merged.scannedDirs.push(report.scannedDir);
    merged.binaries += report.binaries;
    merged.importsSeen += report.importsSeen;
    for (const item of report.needsKit) {
      const prev = kitMap.get(item.name);
      if (!prev) kitMap.set(item.name, { ...item, seenIn: [...item.seenIn] });
      else prev.seenIn = [...new Set([...prev.seenIn, ...item.seenIn])].sort();
    }
    const u = unMapByName([...unMap.values()]);
    void u;
    for (const item of report.unhandled) {
      const prev = unMap.get(item.name);
      if (!prev) unMap.set(item.name, { ...item, seenIn: [...item.seenIn] });
      else prev.seenIn = [...new Set([...prev.seenIn, ...item.seenIn])].sort();
    }
    for (const { set, names } of report.apiSetForwardPlan) {
      if (!setMap.has(set)) setMap.set(set, new Set());
      const s = setMap.get(set);
      for (const n of names) s.add(n);
    }
    merged.ucrtImporters.push(...report.ucrtImporters);
    merged.skippedNonTargetArch.push(...report.skippedNonTargetArch);
  }

  merged.needsKit = [...kitMap.values()].sort((a, b) => a.name.localeCompare(b.name));
  merged.unhandled = [...unMap.values()].sort((a, b) => a.name.localeCompare(b.name));
  merged.apiSetForwardPlan = [...setMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([set, s]) => ({ set, names: [...s].sort() }));
  merged.binariesWithFindings = [...new Set(merged.binariesWithFindings)].sort();

  await mkdir(resolveRepo('reports'), { recursive: true });
  const reportPath = path.resolve(argv['--out'] ?? resolveRepo('reports', 'win7-imports.json'));
  await writeFile(reportPath, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');

  log(`win7-imports: scanned ${merged.scannedDirs.join(', ')}`);
  log(`  ${merged.binaries} PE file(s), ${merged.importsSeen} import entries; non-x64 skipped: ${merged.skippedNonTargetArch.length}`);
  log(`  symbols needing kit implementation (covered): ${merged.needsKit.filter((x) => x.kit === 'win7fixups').length}`);
  log(`  api-set forwarder DLLs needed for sets Win7 lacks: ${merged.apiSetForwardPlan.length}`);
  for (const { set, names } of merged.apiSetForwardPlan) log(`    ${set}.dll -> ${names.length} exported name(s)`);
  log(`  UCRT importers covered by app-local UCRT redist: ${new Set(merged.ucrtImporters).size} file(s)`);
  log(`  UNHANDLED symbols (no Win7 export, no kit implementation): ${merged.unhandled.length}`);
  for (const m of merged.unhandled.slice(0, 80)) log(`    ${m.name.padEnd(36)} via ${m.host}`);
  log(`  report: ${reportPath}`);

  if (merged.unhandled.length && argv['--report-only'] !== true) {
    fail(`${merged.unhandled.length} imported symbol(s) have no Win7 resolution`);
  }
  return { ok: merged.unhandled.length === 0 || argv['--report-only'] === true, ...merged };
}

async function defaultDir(argv) {
  const candidates = [
    unpackedDir(),
    resolveRepo('work', 'apps', 'desktop', '.desktop-build', 'targets', 'win-x64', 'artifacts', 'win-unpacked'),
  ];
  for (const c of candidates) if (await exists(c)) return [c];
  if (argv['--system']) return [path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')];
  return null;
}
