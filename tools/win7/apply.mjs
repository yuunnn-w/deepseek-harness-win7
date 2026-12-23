// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `win7 apply` — the single ordered Windows 7 binary compatibility pipeline for a directory tree.
// Used by upstream preparation hooks (prepare-runtime, prepare-dsh, posix staging) and by recipes,
// so a tree is patched BEFORE its runtime descriptor hashes and ASAR unpack lists are computed.
//
// Order (each step idempotent):
//   1. relink: reviewed in-place same-DLL name substitutions (IN_PLACE_SAFE).
//   2. shimimports: re-attribute Win7-unresolvable static/delay descriptors to win7fixups.dll.
//   3. dynamic lookups + Chromium UA hint + Node Win10 platform gate + OS/subsystem floor cap to 6.1
//      (in-memory single write per file), followed by sibling .json build-record sha256 refresh.
//   4. cumulative reports (shim forwards/ordinals + api-set forwarder needs) -> kit build.
//   5. stage win7fixups.dll + forwarder DLLs (overwrite) and redist UCRT/VC DLLs (never overwrite an
//      already-present redist DLL in a destination directory, e.g. pwsh's own UCRT) into exe dirs.
import { readdir, readFile, writeFile, copyFile, mkdir } from 'node:fs/promises';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { exists, fail, log, readJson, resolveRepo, sha256File, writeFileReplace } from '../lib/fsx.mjs';
import { COMPAT_DIR } from '../lib/paths.mjs';
import { loadWin7Table, excludedPeFileNames, excludedPathSubstrings, normDll } from '../lib/win7table.mjs';
import { loadExports, availableVersions } from './symbols.mjs';
import { relinkFile, IN_PLACE_SAFE } from './relink.mjs';
import { shimImage, shimPlan } from './shimimports.mjs';
import { retargetProcessPrng } from './procprng.mjs';
import { lookupImage } from './lookup.mjs';
import { patchUserAgentPlatformHint } from './useragent.mjs';
import { patchNodePlatformCheck } from './nodeskip.mjs';
import { lowerSubsystemBuffer } from './subsystem.mjs';
import { run as kitBuild } from '../kit/build.mjs';
import { run as stageRedist } from '../kit/ucrt.mjs';
import { isPePath } from './imports.mjs';

const KIT_OUT = path.join(COMPAT_DIR, 'out');
const REDIST_DIR = path.resolve(resolveRepo('vendor', 'win7-redist'));

export function isKitBasename(name) {
  const b = name.toLowerCase();
  return b === 'win7fixups.dll' || b.startsWith('api-ms-') || b.startsWith('ext-ms-');
}

/** CPython's Lib/venv/scripts/nt holds unpatched venv launcher templates; neither patch them nor stage DLLs beside them. */
export function isVenvTemplatePath(fullPath) {
  const p = `/${String(fullPath).replace(/\\/g, '/').toLowerCase()}/`;
  return p.includes('/lib/venv/scripts/') || p.includes('/pip/_vendor/distlib/');
}

export async function walkPeFiles(root, { excludes = [], includeNonX64 = false, pe = null } = {}) {
  const { PeFile } = await import('../lib/pe.mjs');
  const out = [];
  const seenRealDirs = new Set();
  const pathExcluded = (full, relPosix) => {
    const absCheck = `/${full.replace(/\\/g, '/')}/`;
    return isVenvTemplatePath(full) || excludes.some((ex) => relPosix.startsWith(ex) || relPosix.includes(`/${ex}`) || absCheck.includes(ex)) ||
      excludedPathSubstrings().some((sub) => absCheck.includes(sub));
  };
  async function walk(dir, depth) {
    if (depth > 14) return;
    let realDir;
    try { realDir = fs.realpathSync(dir); } catch { return; }
    if (seenRealDirs.has(realDir.toLowerCase())) return;
    seenRealDirs.add(realDir.toLowerCase());
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, e.name);
      const relPosix = path.relative(root, full).split(path.sep).join('/');
      let isDir = e.isDirectory();
      if (!isDir && e.isSymbolicLink()) {
        try { isDir = fs.statSync(full).isDirectory(); } catch { isDir = false; }
      }
      if (isDir) {
        if (pathExcluded(full, relPosix)) continue;
        await walk(full, depth + 1);
      } else if (isPePath(e.name)) {
        if (isKitBasename(e.name) || e.name.toLowerCase() === 'kit-smoke.exe' || excludedPeFileNames().has(e.name.toLowerCase())) continue;
        if (pathExcluded(full, relPosix)) continue;
        if (!includeNonX64) {
          try {
            const p = pe ?? new PeFile(fs.readFileSync(full), full);
            if (p.ntHeader.machine !== 'x64') continue;
          } catch { continue; }
        }
        out.push(full);
      }
    }
  }
  await walk(root, 0);
  return out.sort();
}

function asArray(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v.flatMap(asArray) : [v];
}

async function refreshJsonHashRecords(dir, file) {
  const base = path.basename(file).replace(/\.(node|dll|exe)$/i, '');
  const candidates = [path.join(dir, `${path.basename(file)}.json`), path.join(dir, `${base}.json`)];
  for (const jf of candidates) {
    if (!(await exists(jf))) continue;
    try {
      const text = await readFile(jf, 'utf8');
      const j = JSON.parse(text);
      if (j && typeof j.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(j.sha256)) {
        const sha = await sha256File(file);
        if (j.sha256.toLowerCase() !== sha) {
          j.sha256 = sha;
          await writeFileReplace(jf, JSON.stringify(j, null, 2) + '\n', 'utf8');
        }
      }
    } catch {}
  }
}

export async function run(argv) {
  const dirs = [...asArray(argv['--dir']), ...asArray(argv._)].map((d) => path.resolve(d));
  if (!dirs.length) fail('usage: node tools/cli.mjs win7 apply --dir <root> [--dir <root2>] [--exclude <rel-substr>] [--stage exes|none]');

  // 1. Redist staging from pristine Microsoft sources (always resets redist dir to clean sha256-verified files).
  await stageRedist({});
  const redistPe = await walkPeFiles(REDIST_DIR, { includeNonX64: false });

  const table = await loadWin7Table();
  const win7 = availableVersions().includes('6.1') ? await loadExports('6.1') : new Map();
  const plan = await shimPlan();
  const rewrites = table.functions
    .filter((f) => f.strategy === 'fallback' && f.forwardTo && f.kit === 'win7fixups')
    .map((f) => ({ from: f.name, to: f.forwardTo, dll: String(f.host).replace(/\.dll$/i, '') + '.dll' }))
    .filter((r) => IN_PLACE_SAFE[r.from] && IN_PLACE_SAFE[r.from].to === r.to && IN_PLACE_SAFE[r.from].dll === r.dll);

  const excludes = asArray(argv['--exclude']).map(String).map((s) => s.replace(/\\/g, '/'));
  // DLLs shipped by the distribution outside this particular --dir tree (e.g. Electron's d3dcompiler_47.dll
  // imported by app-cast helper inside dsh tree). win7 graph still verifies their full import closure.
  const extraShippedDlls = new Set(asArray(argv['--shipped-dll']).flatMap((v) => String(v).split(',')).map((s) => normDll(s)).filter(Boolean));
  const shimReportPath = path.resolve(argv['--shim-report'] ?? resolveRepo('reports', 'win7-shimimports.json'));

  // Existing cumulative report keeps forwards/ordinals from earlier roots (e.g. runtime patched before dsh).
  let prior = { forwards: [], ordinals: [], apiSetForwardPlan: [] };
  if (await exists(shimReportPath)) prior = await readJson(shimReportPath);
  const forwardMap = new Map((prior.forwards ?? []).map((f) => [f.name, f]));
  const ordinalMap = new Map((prior.ordinals ?? []).map((o) => [`${o.name}@${o.ordinal}`, o]));
  const apiSetMap = new Map((prior.apiSetForwardPlan ?? []).map((x) => [x.set, new Set(x.names)]));

  const addApiSetPlan = (planArr) => {
    for (const { set, names } of planArr ?? []) {
      if (!apiSetMap.has(set)) apiSetMap.set(set, new Set());
      for (const n of names) apiSetMap.get(set).add(n);
    }
  };

  const patchFiles = async (files, rootForShipped, shippedBasenames) => {
    let relinkChanges = 0;
    let shimChanges = 0;
    let dynChanges = 0;
    let filesModified = 0;
    let subsysFiles = 0;
    const refusals = [];
    const ordinalSkips = [];
    for (const file of files) {
      let fileChanged = false;
      const r = await relinkFile(file, rewrites);
      if (r.changed) { relinkChanges += r.changed; fileChanged = true; }

      const s = await shimImage(file, plan, { win7, policyRows: table.functions, table, shipped: shippedBasenames });
      for (const p of s.problems ?? []) fail(`${file}: shim verification failed: ${p}`);
      if (s.fatalRefusal) refusals.push({ file: path.relative(resolveRepo('.'), file).replace(/\\/g, '/'), reason: s.reason });
      for (const sk of s.skipped ?? []) ordinalSkips.push({ file: path.basename(file), ...sk });
      if (s.changed) { shimChanges += s.changed; fileChanged = true; }
      for (const f of s.forwards ?? []) {
        const prev = forwardMap.get(f.name);
        if (prev && prev.host !== f.host) fail(`${path.basename(file)}: ${f.name} forward conflict ${prev.host} vs ${f.host}`);
        forwardMap.set(f.name, f);
      }
      for (const o of s.ordinals ?? []) ordinalMap.set(`${o.name}@${o.ordinal}`, o);

      // Dynamic in-memory transforms on one read/write.
      let buf = await readFile(file);
      let dynDirty = false;
      const { readKitCExports } = await import('../lib/win7table.mjs');
      const kitExportsHint = [...new Set([
        ...forwardMap.keys(),
        ...readKitCExports(),
      ])];

      const p = retargetProcessPrng(buf, { moduleName: 'win7fixups.dll', kitExports: kitExportsHint });
      if (p.ok && p.changed > 0) dynDirty = true;

      // lookupImage writes per-site before finishing its loop -> run on a scratch copy and commit only on ok.
      // Pre-check for UTF-16 module strings avoids allocating scratch copies for binaries that cannot match.
      const ws2Str = Buffer.from('ws2_32.dll\0', 'utf16le');
      if (buf.includes(ws2Str) || buf.includes(Buffer.from('win7fixups.dll\0', 'utf16le'))) {
        const candL = Buffer.from(buf);
        const l = lookupImage(candL, { moduleName: 'win7fixups.dll', sourceModule: 'ws2_32.dll', procName: 'GetHostNameW' });
        if (!l.ok && l.sites > 0) fail(`${file}: GetHostNameW lookup retarget incomplete: ${l.reason}`);
        if (l.ok && l.changed > 0) { buf = candL; dynDirty = true; }
      }

      // Non-Chromium runtimes (e.g. Bun-based CLIs) do not use Chromium's CHECK sequence; if procprng
      // found no checked sites, retarget only verified GetProcAddress("ProcessPrng") lea sites.
      if (p.sites === 0 && buf.includes(Buffer.from('bcryptprimitives.dll\0', 'utf16le'))) {
        const candP = Buffer.from(buf);
        const lp = lookupImage(candP, { moduleName: 'win7fixups.dll', sourceModule: 'bcryptprimitives.dll', procName: 'ProcessPrng' });
        if (lp.ok && lp.changed > 0) { buf = candP; dynDirty = true; }
      }

      const u = patchUserAgentPlatformHint(buf, {});
      if (!u.ok) fail(`${file}: useragent patch failed: ${u.reason ?? 'unknown'}`);
      if (u.changed > 0) dynDirty = true;

      const isNodeExe = path.basename(file).toLowerCase() === 'node.exe';
      const ns = patchNodePlatformCheck(buf, { requireSites: isNodeExe ? 1 : 0 });
      if (!ns.ok) fail(`${file}: node platform-check patch failed: ${ns.reason ?? 'unknown'}`);
      if (ns.changed > 0) dynDirty = true;

      const sub = lowerSubsystemBuffer(buf, { major: 6, minor: 1 });
      if (sub.changed > 0) {
        dynDirty = true;
        subsysFiles += 1;
      }

      if (dynDirty) {
        await writeFileReplace(file, buf);
        dynChanges += 1;
        fileChanged = true;
      }
      if (fileChanged) {
        filesModified += 1;
        await refreshJsonHashRecords(path.dirname(file), file);
      }
    }
    void rootForShipped;
    if (refusals.length && argv['--allow-unresolved'] !== true) {
      const detail = refusals.map((x) => `  ${x.file}\n    ${x.reason}`).join('\n');
      fail(`shimimports refused ${refusals.length} file(s) with unresolved import slots:\n${detail}`);
    }
    const noisyOrdinalSkips = ordinalSkips.filter((x) => (x.names?.length ?? 0) > 0);
    if (noisyOrdinalSkips.length) log(`note: ${noisyOrdinalSkips.length} static descriptor(s) kept due to ordinal imports: ${noisyOrdinalSkips.map((x) => `${x.file}:${x.dll}[${(x.names ?? []).join(',')}]`).slice(0, 10).join('; ')}`);
    return { scanned: files.length, relinkChanges, shimChanges, dynChanges, filesModified, subsysFiles, refusals: refusals.length, ordinalSkips: ordinalSkips.length };
  };

  // Patch redist VC DLLs first (their descriptors may reference win7fixups or forwards; kit forwarders staged later).
  log('applying Win7 PE pass to redist runtime DLLs...');
  await patchFiles(redistPe, REDIST_DIR, new Set(redistPe.map((f) => path.basename(f).toLowerCase())));

  const stats = [];
  for (const dir of dirs) {
    if (!(await exists(dir))) fail(`apply target directory does not exist: ${dir}`);
    const files = await walkPeFiles(dir, { excludes });
    if (!files.length && argv['--allow-empty-dir'] !== true) {
      fail(`apply target has 0 matching x64 PE files: ${dir} (check extraction and --exclude filters)`);
    }
    const shipped = new Set([...files.map((f) => path.basename(f).toLowerCase()), ...extraShippedDlls]);
    log(`applying Win7 PE pass to ${dir} (${files.length} x64 PE file(s))...`);
    const st = await patchFiles(files, dir, shipped);
    log(`  -> relinked ${st.relinkChanges}, re-attributed ${st.shimChanges}, dynamic-patched files ${st.dynChanges}, subsystem-lowered ${st.subsysFiles}, modified ${st.filesModified}`);
    stats.push({ dir, ...st });
  }

  // Also compute api-set needs across all roots (collectImports on kit-only scan dirs).
  if (!argv['--no-api-set-scan']) {
    const { collectImports } = await import('./imports.mjs');
    for (const dir of [REDIST_DIR, ...dirs]) {
      const { report } = await collectImports(dir, table);
      addApiSetPlan(report.apiSetForwardPlan);
    }
  }

  // Persist cumulative shim + api-set report for kit build and later hooks.
  const reportOut = {
    generatedBy: 'tools/win7/apply.mjs',
    target: 'win7fixups',
    forwards: [...forwardMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
    ordinals: [...ordinalMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
    apiSetForwardPlan: [...apiSetMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([set, s]) => ({ set, names: [...s].sort() })),
    roots: [...new Set([...(prior.roots ?? []), ...dirs])],
    stats,
  };
  await mkdir(path.dirname(shimReportPath), { recursive: true });
  await writeFile(shimReportPath, JSON.stringify(reportOut, null, 2) + '\n', 'utf8');

  // Build kit covering every api-set and descriptor requirement accumulated so far.
  let kitResult = null;
  if (argv['--no-kit-build'] !== true) {
    const scanDirs = [REDIST_DIR, ...new Set(reportOut.roots)].filter((d) => fs.existsSync(d));
    kitResult = await kitBuild({ '--scan': scanDirs.join(path.delimiter), '--shim-report': shimReportPath });
    if (!kitResult.ok) fail('kit build failed inside apply');
  }

  const kitDllFiles = (kitResult?.files ?? []).map((f) => f.file).filter((f) => f.endsWith('.dll'));
  const removeStaleForwarders = async (dest) => {
    const keep = new Set(kitDllFiles.map((f) => f.toLowerCase()));
    for (const name of await readdir(dest).catch(() => [])) {
      const low = name.toLowerCase();
      if (!(low.startsWith('api-ms-') || low.startsWith('ext-ms-')) || !low.endsWith('.dll')) continue;
      if (low.startsWith('api-ms-win-crt-')) continue; // Microsoft UCRT stubs, not kit forwarders
      if (low === 'win7fixups.dll') continue;
      if (!keep.has(low)) await fs.promises.rm(path.join(dest, name), { force: true });
    }
  };

  // Stage kit + redist into target directories when --stage is not 'none'. Crucially, refresh kit DLLs into
  // exe directories of ALL cumulative roots (prior.roots), not just current --dir: kit forwarder tables grow
  // cumulatively across roots, and leaving an earlier smaller win7fixups.dll in another root causes
  // ERROR_PROC_NOT_FOUND (127) when a binary loads by searching that root.
  if (argv['--stage'] !== 'none' && kitResult) {
    const alsoStage = asArray(argv['--also-stage']).map((d) => path.resolve(String(d)));
    const destSet = new Set([...dirs, ...alsoStage, ...(prior.roots ?? []).map((d) => path.resolve(String(d)))]);
    const walkRoots = [...new Set([...(prior.roots ?? []).map((d) => path.resolve(String(d))), ...dirs])].filter((d) => fs.existsSync(d));
    async function collectExeDirs(rootDir) {
      const out = new Set();
      async function visit(d, depth) {
        if (depth > 14) return;
        for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
          const full = path.join(d, e.name);
          const relPosix = path.relative(rootDir, full).split(path.sep).join('/');
          const absCheck = `/${full.replace(/\\/g, '/')}/`;
          const excluded = isVenvTemplatePath(full) || excludes.some((ex) => relPosix.startsWith(ex) || relPosix.includes(`/${ex}`) || absCheck.includes(ex)) || excludedPathSubstrings().some((sub) => absCheck.includes(sub));
          if (e.isDirectory()) {
            if (excluded) continue;
            await visit(full, depth + 1);
          } else if (/\.exe$/i.test(e.name) && !isKitBasename(e.name) && !excludedPeFileNames().has(e.name.toLowerCase()) && !excluded) {
            out.add(path.dirname(full));
          }
        }
      }
      await visit(rootDir, 0);
      return out;
    }
    for (const wr of walkRoots) {
      for (const ed of await collectExeDirs(wr)) destSet.add(ed);
    }

    const redistFiles = (await readdir(REDIST_DIR)).filter((f) => f.endsWith('.dll'));
    let stagedDirs = 0;
    for (const dest of destSet) {
      if (!(await exists(dest))) continue;
      const destCheck = `/${dest.replace(/\\/g, '/')}/`;
      if (excludedPathSubstrings().some((sub) => destCheck.includes(sub)) || isVenvTemplatePath(dest)) continue;
      await mkdir(dest, { recursive: true });
      for (const f of kitDllFiles) await copyFile(path.join(KIT_OUT, f), path.join(dest, f));
      for (const f of redistFiles) {
        const target = path.join(dest, f);
        if (await exists(target)) continue; // never clobber upstream's own redist (e.g. pwsh's ucrtbase)
        await copyFile(path.join(REDIST_DIR, f), target);
      }
      await removeStaleForwarders(dest);
      stagedDirs += 1;
    }
    log(`staged kit (${kitDllFiles.length} DLLs) + redist (${redistFiles.length} DLLs) into ${stagedDirs} directories`);
  }

  // --kit-dir: pure final-kit synchronization (overwrite kit DLLs, remove stale forwarders, no redist, no PE scan),
  // works with any --stage value. Used for directories copied from .cache/electron-patched before later roots expanded kit.
  const kitOnlyDirs = asArray(argv['--kit-dir']).map((d) => path.resolve(String(d))).filter(Boolean);
  if (kitResult && kitOnlyDirs.length) {
    let n = 0;
    for (const dest of kitOnlyDirs) {
      if (!(await exists(dest))) continue;
      const destCheck = `/${dest.replace(/\\/g, '/')}/`;
      if (excludedPathSubstrings().some((sub) => destCheck.includes(sub)) || isVenvTemplatePath(dest)) continue;
      for (const f of kitDllFiles) await copyFile(path.join(KIT_OUT, f), path.join(dest, f));
      await removeStaleForwarders(dest);
      n += 1;
    }
    log(`kit-dir sync: refreshed ${kitDllFiles.length} kit DLLs in ${n} explicit directories`);
  }

  return { ok: true, stats, kitFiles: kitResult?.built ?? 0 };
}
