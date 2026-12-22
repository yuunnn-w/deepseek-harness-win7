// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Derived from kimi-code-win7 (Copyright (c) 2026 kimi-code-win7 contributors, MITNC-1.0).
// Walks the load chain the Windows 7 loader walks: static + delay imports (including .pyd),
// shipped module export tables, PE export forwarders (including ordinal forwards), and real Win7
// 6.1 export tables. Entry images are indexed by full path (never basename alone: venv launchers
// and helper copies share names like python.exe), and duplicate module names resolve in Windows
// search priority order (application directory first, then importing module's directory).
import { readdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs';
import path from 'node:path';
import { fail, log, resolveRepo } from '../lib/fsx.mjs';
import { PeFile } from '../lib/pe.mjs';
import { availableVersions, loadExports } from './symbols.mjs';
import { normDll, isHostProvidedModule, excludedPathSubstrings } from '../lib/win7table.mjs';
import { unpackedDir } from '../lib/artifact.mjs';

async function walkImages(dir, rootDir, out = [], seenDirs = new Set()) {
  let realDir;
  try { realDir = fs.realpathSync(dir).toLowerCase(); } catch { return out; }
  if (seenDirs.has(realDir)) return out;
  seenDirs.add(realDir);
  const relDepth = path.relative(rootDir, dir).split(path.sep).filter(Boolean).length;
  if (relDepth > 16) return out;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    const relCheck = `/${full.replaceAll('\\', '/')}/`;
    if (excludedPathSubstrings().some((sub) => relCheck.includes(sub))) continue;
    let isDir = entry.isDirectory();
    if (!isDir && entry.isSymbolicLink()) {
      try { isDir = fs.statSync(full).isDirectory(); } catch { isDir = false; }
    }
    if (isDir) await walkImages(full, rootDir, out, seenDirs);
    else if (/\.(exe|dll|node|pyd)$/i.test(entry.name)) out.push(path.resolve(full));
  }
  return out;
}

export async function buildIndex(root) {
  const rootAbs = path.resolve(root);
  const byPath = new Map();
  const byBase = new Map();
  for (const file of await walkImages(rootAbs, rootAbs)) {
    let pe;
    try {
      pe = await PeFile.open(file);
      if (!pe.isPe) continue;
      const staticImports = pe.imports();
      const delayImports = pe.delayImports();
      const exportsMap = new Map();
      const ordMap = new Map();
      for (const e of pe.exportTable()) {
        if (e.name) exportsMap.set(e.name, e.forward);
        if (e.ordinal !== undefined) ordMap.set(e.ordinal, e.forward);
      }
      const rec = {
        file,
        pathKey: file.toLowerCase(),
        base: path.basename(file).toLowerCase(),
        exports: exportsMap,
        ordinals: ordMap,
        imports: [...staticImports, ...delayImports].map((imp) => ({
          dll: normDll(imp.dll),
          names: imp.functions.map((f) => f.name).filter((x) => Boolean(x)),
          ords: imp.functions.map((f) => f.ordinal).filter((x) => x !== undefined),
        })),
        importDirRva: pe.ntHeader.importRva,
        delayImportDirRva: pe.ntHeader.delayImportRva,
        delayCount: delayImports.length,
        staticCount: staticImports.length,
      };
      byPath.set(rec.pathKey, rec);
      const base = rec.base;
      if (!byBase.has(base)) byBase.set(base, []);
      byBase.get(base).push(rec);
    } catch {
      continue;
    }
  }
  for (const list of byBase.values()) list.sort((a, b) => a.file.toLowerCase().localeCompare(b.file.toLowerCase()));
  return { byPath, byBase, size: byPath.size };
}

function normModuleKey(moduleKey) {
  const s = String(moduleKey).toLowerCase();
  if (/\.(dll|exe|node|pyd|drv|cpl|sys|ocx)$/i.test(s)) return s;
  return `${s}.dll`;
}

function dirOf(file) {
  return path.dirname(file).toLowerCase();
}

/** Resolve a module import by basename using Windows search priority: entry (application) dir, then importer dir. */
function pickModuleImage(index, dllKey, importerDir, entryDir) {
  const list = index.byBase.get(dllKey) ?? index.byBase.get(path.basename(dllKey).toLowerCase()) ?? [];
  if (!list.length) return null;
  if (list.length === 1) return list[0];
  const inEntryDir = list.find((r) => dirOf(r.file) === entryDir);
  if (inEntryDir) return inEntryDir;
  const inImporterDir = list.find((r) => dirOf(r.file) === importerDir);
  if (inImporterDir) return inImporterDir;
  return list[0];
}

function resolveExport(index, win7, moduleKey, name, ordinal, depth, via, importerDir, entryDir, enqueued) {
  const dll = normModuleKey(moduleKey);
  const chain = [...via, dll];
  const shipped = pickModuleImage(index, dll, importerDir, entryDir);
  const systemTable = win7?.get(dll);
  if (!shipped && !systemTable) return { ok: false, module: dll, kind: 'module-unavailable', via: chain };

  if (shipped) {
    enqueued.add(shipped.pathKey);
    if (name !== undefined) {
      if (!shipped.exports.has(name)) {
        if (systemTable?.has(name)) return { ok: true };
        return { ok: false, module: dll, kind: 'symbol-not-exported', via: chain };
      }
      const forward = shipped.exports.get(name);
      if (!forward) return { ok: true };
      if (depth > 8) return { ok: false, module: dll, kind: 'forward-loop', via: chain };
      const nextMod = normModuleKey(forward.dll || dll);
      const nextName = forward.symbol?.startsWith('#') ? undefined : forward.symbol;
      const nextOrd = forward.symbol?.startsWith('#') ? Number(forward.symbol.slice(1)) : undefined;
      return resolveExport(index, win7, nextMod, nextName, nextOrd, depth + 1, chain, dirOf(shipped.file), entryDir, enqueued);
    }
    if (!shipped.ordinals.has(ordinal)) {
      if (systemTable?.has('#' + ordinal)) return { ok: true };
      return { ok: false, module: dll, kind: 'ordinal-not-exported', via: chain };
    }
    const forward = shipped.ordinals.get(ordinal);
    if (!forward) return { ok: true };
    if (depth > 8) return { ok: false, module: dll, kind: 'forward-loop', via: chain };
    const nextMod = normModuleKey(forward.dll || dll);
    const nextName = forward.symbol?.startsWith('#') ? undefined : forward.symbol;
    const nextOrd = forward.symbol?.startsWith('#') ? Number(forward.symbol.slice(1)) : undefined;
    return resolveExport(index, win7, nextMod, nextName, nextOrd, depth + 1, chain, dirOf(shipped.file), entryDir, enqueued);
  }

  if (name !== undefined) return systemTable.has(name) ? { ok: true } : { ok: false, module: dll, kind: 'not-on-windows-7', via: chain };
  return systemTable.has('#' + ordinal) ? { ok: true } : { ok: false, module: dll, kind: 'ordinal-not-on-windows-7', via: chain };
}

export async function resolveChain({ root, entry, index, win7 }) {
  const rootAbs = path.resolve(root);
  const entryAbs = path.isAbsolute(entry) ? path.resolve(entry) : path.resolve(rootAbs, entry);
  const entryImage = index.byPath.get(entryAbs.toLowerCase()) ?? null;
  const startLabel = entryImage ? entryImage.base : normModuleKey(path.basename(entryAbs));

  if (!entryImage) {
    // Allow bare-basename entry for callers passing just "foo.exe" with a unique match in index.
    const byName = index.byBase.get(path.basename(entryAbs).toLowerCase());
    if (!byName || !byName.length) {
      return { entry: startLabel, imagesVisited: 0, unresolved: [{ module: startLabel, kind: 'entry-not-found', chain: [String(entry)] }] };
    }
  }
  const rootImage = entryImage ?? index.byBase.get(path.basename(entryAbs).toLowerCase())[0];
  const entryDir = dirOf(rootImage.file);
  const seen = new Set();
  const unresolved = [];
  const queue = [[rootImage, [rootImage.base]]];
  let visitedImages = 0;

  while (queue.length) {
    const [image, chain] = queue.shift();
    if (seen.has(image.pathKey)) continue;
    seen.add(image.pathKey);
    visitedImages += 1;
    const imageDir = dirOf(image.file);
    for (const imp of image.imports) {
      const target = imp.dll;
      if (isHostProvidedModule(target)) {
        if (target === 'libnode.dll') {
          const hostExports = rootImage.exports;
          for (const name of imp.names) {
            if (!hostExports.has(name)) unresolved.push({ module: target, name, kind: 'not-exported-by-host-image', chain: [...chain, target] });
          }
        }
        continue;
      }
      const enqueued = new Set();
      const record = (r) => {
        if (!r.ok) unresolved.push({ module: r.module ?? target, ...(r.name !== undefined ? { name: r.name } : {}), kind: r.kind, chain: [...chain, ...(r.via ?? [])] });
      };
      for (const name of imp.names) record({ ...resolveExport(index, win7, target, name, undefined, 0, [...chain], imageDir, entryDir, enqueued), name });
      for (const ord of imp.ords) record(resolveExport(index, win7, target, undefined, ord, 0, [...chain], imageDir, entryDir, enqueued));

      // Enqueue shipped target module plus any shipped forwarder targets so their imports are walked too.
      const shippedTarget = pickModuleImage(index, target, imageDir, entryDir);
      if (shippedTarget) enqueued.add(shippedTarget.pathKey);
      for (const pk of enqueued) {
        if (seen.has(pk)) continue;
        const rec = index.byPath.get(pk);
        if (rec) queue.push([rec, [...chain, rec.base]]);
      }
      // Record module-unavailable once per target module per chain even if module is absent.
      if (!shippedTarget && !win7?.has(target) && !imp.names.length && !imp.ords.length) {
        unresolved.push({ module: target, kind: 'module-unavailable', chain: [...chain, target] });
      }
    }
  }

  // Deduplicate identical unresolved edges per entry for clean reports and accurate problem counts.
  const dedup = new Map();
  for (const u of unresolved) {
    const k = `${u.module}|${u.name ?? ''}|${u.kind}|${(u.chain ?? []).join('>')}`;
    const shortKey = `${u.module}|${u.name ?? ''}|${u.kind}`;
    if (!dedup.has(shortKey)) dedup.set(shortKey, u);
  }
  return { entry: rootImage.base, imagesVisited: visitedImages, unresolved: [...dedup.values()] };
}

export async function run(argv) {
  const root = argv['--root'] ? path.resolve(argv['--root']) : unpackedDir();
  if (!existsSync(root)) fail(`graph root directory does not exist: ${root} (run a build first or pass --root <dir>)`);
  let entries = argv['--entry'] ?? [];
  if (!Array.isArray(entries)) entries = [entries];
  entries = entries.map(String);
  if (!entries.length && argv._?.length) entries = argv._[0] ? [argv._[0]] : [];
  if (!entries.length) fail('no --entry given (an exe or dll relative to --root, or absolute path)');

  const index = await buildIndex(root);
  const versions = availableVersions();
  const win7 = versions.includes('6.1') ? await loadExports('6.1') : null;
  if (!win7) log('warning: no Windows 7 export dump (run `make vendor`); system-module imports are not verified');

  const knownPath = argv['--known-open'] === false ? null : resolveRepo('config', 'win7-known-open.json');
  const known = knownPath && existsSync(knownPath) ? (JSON.parse(readFileSync(knownPath, 'utf8')).entries ?? []) : [];
  const knownKey = (u) => `${u.module}!${u.name ?? ''}`;
  const matches = (k, u) => k.module.toLowerCase() === u.module.toLowerCase() && (!k.name || k.name === u.name);

  let problems = 0;
  const allUnresolved = [];
  for (const entry of entries) {
    const entryName = path.isAbsolute(entry) ? path.relative(root, entry) : entry;
    const result = await resolveChain({ root, entry: entryName, index, win7 });
    log(`\nchain from ${entryName}: ${result.imagesVisited} image(s) reachable, ${result.unresolved.length} unresolved`);
    const shown = new Set();
    for (const u of result.unresolved) {
      allUnresolved.push({ entry: entryName, ...u });
      const key = `${u.module}|${u.name ?? ''}|${u.kind}`;
      if (shown.has(key)) continue;
      shown.add(key);
      if (known.some((k) => matches(k, u))) {
        log(`  KNOWN OPEN (${knownKey(u)})  via ${u.chain.join(' -> ')}`);
        continue;
      }
      log(`  ${u.kind.padEnd(24)} ${u.module}${u.name ? `!${u.name}` : ''}   via ${u.chain.slice(-6).join(' -> ')}`);
    }
    problems += result.unresolved.filter((u) => !known.some((k) => matches(k, u))).length;
  }
  if (argv['--out']) {
    const { writeFileSync, mkdirSync } = await import('node:fs');
    mkdirSync(path.dirname(path.resolve(argv['--out'])), { recursive: true });
    writeFileSync(argv['--out'], JSON.stringify({ root, entries, problems, unresolved: allUnresolved }, null, 2));
  }
  log(`\nwin7-graph: ${problems} unresolved edge(s) across ${entries.length} chain(s)`);
  if (problems && argv['--report-only'] !== true) fail(`${problems} import(s) cannot be satisfied on Windows 7`);
  return { ok: problems === 0, problems, unresolved: allUnresolved };
}
