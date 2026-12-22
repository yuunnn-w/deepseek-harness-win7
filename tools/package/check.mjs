// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make package-check` — assert what the shipped application contains, by reading the packed
// artifact (app.asar + unpacked runtime trees + NSIS inputs) instead of trusting build logs.
// Assertions live in config/package-assertions.json (data), not in this file.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fail, log, readJson, resolveRepo } from '../lib/fsx.mjs';
import { CONFIG } from '../lib/paths.mjs';
import { findAsar, readAsarFile, readAsarIndex } from '../lib/asar.mjs';
import { PeFile } from '../lib/pe.mjs';
import { unpackedDir } from '../lib/artifact.mjs';
import { excludedPathSubstrings } from '../lib/win7table.mjs';
import { retargetProcessPrng } from '../win7/procprng.mjs';
import { lookupImage } from '../win7/lookup.mjs';
import { patchUserAgentPlatformHint } from '../win7/useragent.mjs';

const MAX_SCAN_BYTES = 32 * 1024 * 1024;

/** Locate a module DLL next to the target, in an ancestor directory, or in resources/win7-kit. */
export function findKitModule(dir, target, modName) {
  const direct = path.join(path.dirname(target), modName);
  if (existsSync(direct)) return direct;
  let cur = path.dirname(target);
  const rootResolved = path.resolve(dir);
  for (let i = 0; i < 10; i += 1) {
    const cand = path.join(cur, modName);
    if (existsSync(cand)) return cand;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
    if (cur.length < rootResolved.length) break;
  }
  const bundle = path.join(dir, 'resources', 'win7-kit', modName);
  if (existsSync(bundle)) return bundle;
  const atRoot = path.join(dir, modName);
  if (existsSync(atRoot)) return atRoot;
  return direct;
}

export async function run(argv) {
  const spec = await readJson(CONFIG.packageAssertions);
  const dir = path.resolve(argv['--dir'] ?? argv._?.[0] ?? unpackedDir());
  if (!existsSync(dir)) fail(`nothing packaged under ${dir} — run \`make build-app\` or \`make build-dist\` first`);

  const problems = [];
  let checked = 0;
  let index = null;
  const archive = path.join(dir, spec.asar ?? 'resources/app.asar');
  if (spec.asar && existsSync(archive)) {
    index = readAsarIndex(archive);
    log(`archive index: ${spec.asar} — ${index.files.size} entries, ${[...index.files.values()].reduce((n, e) => n + (e.size || 0), 0)} packed bytes`);
    spotCheckIntegrity(archive, index, problems);
  } else if (spec.asar) {
    problems.push(`missing archive: ${spec.asar}`);
  }

  for (const entry of spec.mustExist ?? []) {
    checked += 1;
    const full = path.join(dir, entry.path);
    if (!existsSync(full)) {
      problems.push(`${entry.path} is not in the package (${entry.why})`);
      continue;
    }
    const size = statSync(full).isDirectory() ? -1 : statSync(full).size;
    if (size >= 0 && entry.minBytes && size < entry.minBytes) {
      problems.push(`${entry.path} is ${size} bytes, expected at least ${entry.minBytes} (${entry.why})`);
    } else {
      log(`  present: ${entry.path}${size >= 0 ? ` (${size} bytes)` : ' (directory)'}`);
    }
  }

  for (const entry of spec.mustNotExist ?? []) {
    checked += 1;
    if (existsSync(path.join(dir, entry.path))) problems.push(`${entry.path} must not be in the package (${entry.why})`);
    else log(`  absent: ${entry.path}`);
  }

  for (const entry of spec.mustTargetKitProcessPrng ?? []) {
    checked += 2;
    const target = path.join(dir, entry.path);
    const modName = entry.module ?? 'win7fixups.dll';
    const kitPath = findKitModule(dir, target, modName);
    if (!existsSync(target) || !existsSync(kitPath)) {
      problems.push(`${entry.path} or ${modName} missing for ProcessPrng routing check (${entry.why})`);
      continue;
    }
    const kit = new PeFile(readFileSync(kitPath));
    if (!kit.exports().includes('ProcessPrng')) {
      problems.push(`${modName} next to ${entry.path} does not export ProcessPrng (${entry.why})`);
    } else {
      log(`  kit exports ProcessPrng: ${path.relative(dir, kitPath).replace(/\\/g, '/')}`);
    }
    const probe = retargetProcessPrng(Buffer.from(readFileSync(target)), { moduleName: modName, kitExports: kit.exports() });
    if (!probe.ok || probe.sites < 1 || probe.changed !== 0) {
      problems.push(`${entry.path} does not route checked ProcessPrng lookups to ${modName} (${probe.ok ? `sites=${probe.sites}, wouldRewrite=${probe.changed}` : probe.reason}) — ${entry.why}`);
    } else {
      log(`  ${entry.path}: ${probe.sites} checked ProcessPrng lookup site(s) already target ${modName}`);
    }
  }

  for (const entry of spec.mustRouteLookup ?? []) {
    checked += 2;
    const target = path.join(dir, entry.path);
    const modName = entry.module ?? 'win7fixups.dll';
    const procName = entry.proc ?? 'GetHostNameW';
    const sourceModule = entry.sourceModule ?? 'ws2_32.dll';
    const kitPath = findKitModule(dir, target, modName);
    if (!existsSync(target) || !existsSync(kitPath)) {
      problems.push(`${entry.path} or ${modName} missing for ${procName} lookup routing check (${entry.why})`);
      continue;
    }
    const kit = new PeFile(readFileSync(kitPath));
    if (!kit.exports().includes(procName)) {
      problems.push(`${modName} next to ${entry.path} does not export ${procName} (${entry.why})`);
    } else {
      log(`  kit exports ${procName}: ${path.relative(dir, kitPath).replace(/\\/g, '/')}`);
    }
    const probe = lookupImage(Buffer.from(readFileSync(target)), { moduleName: modName, sourceModule, procName, verify: true });
    if (!probe.ok || probe.sites < 1) {
      problems.push(`${entry.path} does not route dynamic ${sourceModule}!${procName} lookups to ${modName} (${probe.reason ?? `sites=${probe.sites}`}) — ${entry.why}`);
    } else {
      log(`  ${entry.path}: ${probe.sites} dynamic ${procName} lookup site(s) already target ${modName}`);
    }
  }

  for (const entry of spec.mustImportFromKit ?? []) {
    checked += 2;
    const target = path.join(dir, entry.path);
    const modName = (entry.module ?? 'win7fixups.dll').toLowerCase();
    const kitPath = findKitModule(dir, target, entry.module ?? 'win7fixups.dll');
    if (!existsSync(target) || !existsSync(kitPath)) {
      problems.push(`${entry.path} or ${entry.module} missing for mustImportFromKit check (${entry.why})`);
      continue;
    }
    const kitExp = new PeFile(readFileSync(kitPath)).exportTable().find((e) => e.name === entry.symbol);
    if (!kitExp || kitExp.forward) {
      problems.push(`${entry.module} does not export ${entry.symbol} as a real implementation (${entry.why})`);
    } else {
      log(`  kit exports ${entry.symbol} (implementation): ${entry.module}`);
    }
    const pe = new PeFile(readFileSync(target));
    const fromKit = pe.imports().some((d) => d.dll.toLowerCase() === modName && d.functions.some((f) => f.name === entry.symbol));
    const stillOnOrig = entry.host && pe.imports().some((d) => d.dll.toLowerCase() === String(entry.host).toLowerCase() && d.functions.some((f) => f.name === entry.symbol));
    if (!fromKit || stillOnOrig) {
      problems.push(`${entry.path}: ${entry.symbol} importedFromKit=${fromKit} stillOnHost(${entry.host})=${stillOnOrig} (${entry.why})`);
    } else {
      log(`  ${entry.path}: ${entry.symbol} bound from ${entry.module}${entry.host ? ` (and no longer on ${entry.host})` : ''}`);
    }
  }

  for (const entry of spec.mustPatchUserAgentHint ?? []) {
    checked += 1;
    const target = path.join(dir, entry.path);
    if (!existsSync(target)) {
      problems.push(`${entry.path} missing for User-Agent contract hint check (${entry.why})`);
      continue;
    }
    const probe = patchUserAgentPlatformHint(Buffer.from(readFileSync(target)), { verify: true });
    if (!probe.ok || probe.sites < 1) {
      problems.push(`${entry.path} User-Agent contract hint pre-WIN10 branch is not patched (${probe.reason ?? 'sites=0'}) — ${entry.why}`);
    } else {
      log(`  ${entry.path}: ${probe.sites} User-Agent contract hint pre-WIN10 branch(es) patched`);
    }
  }

  for (const entry of spec.mustRequireFirstInArchive ?? []) {
    checked += 1;
    if (!index) continue;
    const hits = exactAsarHits(index, entry.path);
    if (!hits.length) {
      problems.push(`${entry.path} is not inside ${spec.asar} (${entry.why})`);
      continue;
    }
    for (const h of hits) {
      const text = safeText(readAsarFile(archive, index, h, MAX_SCAN_BYTES));
      const m = /require\(\s*["'](\.\/[^"']+)["']\s*\)/.exec(text);
      if (!m || m[1] !== entry.module) {
        problems.push(`${h}: first local chunk require is ${m ? m[1] : 'none'}, expected ${entry.module} — ${entry.why}`);
      } else {
        log(`  ${h}: first local require is ${entry.module} (at char ${m.index})`);
      }
    }
  }

  for (const entry of spec.mustBeInArchive ?? []) {
    checked += 1;
    if (!index) continue;
    const hits = exactAsarHits(index, entry.path);
    if (!hits.length) {
      problems.push(`${entry.path} is not inside ${spec.asar} (${entry.why})`);
      continue;
    }
    const tooSmall = hits.filter((h) => entry.minBytes && index.files.get(h).size < entry.minBytes);
    if (tooSmall.length) problems.push(`${entry.path} is present but too small: ${tooSmall.map((h) => `${h}=${index.files.get(h).size}`).join(', ')}`);
    else log(`  in archive: ${hits.join(', ')} (${hits.reduce((n, h) => n + index.files.get(h).size, 0)} bytes)`);
  }

  for (const entry of spec.mustNotBeInArchive ?? []) {
    checked += 1;
    if (!index) continue;
    const hits = exactAsarHits(index, entry.path);
    if (hits.length) problems.push(`${entry.path} must not be shipped: ${hits.join(', ')} (${entry.why})`);
    else log(`  not in archive: ${entry.path}`);
  }

  for (const group of spec.noStringsIn ?? []) {
    const [kind, needle] = splitWhere(group.where);
    const sources = kind === 'archive' ? archiveSources(archive, index, needle, group.extensions) : dirSources(dir, needle, group.extensions);
    if (!sources.length) {
      problems.push(`${group.where}: nothing to scan (${group.why})`);
      continue;
    }
    let hits = 0;
    for (const source of sources) {
      for (const needleText of group.strings) {
        if (source.text.includes(needleText)) {
          hits += 1;
          problems.push(`${source.name} still contains "${needleText}" (${group.why})`);
        }
      }
      checked += 1;
    }
    log(`  scanned ${sources.length} file(s) under ${group.where} for ${group.strings.length} forbidden string(s): ${hits ? `${hits} hit(s)` : 'clean'}`);
  }

  for (const group of spec.mustContain ?? []) {
    const [kind, needle] = splitWhere(group.where);
    const rawSources = kind === 'archive' ? archiveSources(archive, index, needle, group.extensions) : dirSources(dir, needle, group.extensions);
    const sources = group.exclude?.length ? rawSources.filter((s) => !group.exclude.some((e) => s.name.endsWith(e))) : rawSources;
    if (!sources.length) {
      problems.push(`${group.where}: nothing to scan for mustContain (${group.why})`);
      continue;
    }
    for (const needleText of group.strings) {
      checked += 1;
      const hit = sources.find((s) => s.text.includes(needleText));
      if (!hit) problems.push(`${group.where}: none of the ${sources.length} file(s) contain "${needleText}" (${group.why})`);
      else log(`  contains "${needleText}": ${hit.name} under ${group.where}`);
    }
  }

  const graphEntries = (spec.mustResolveGraph ?? []).map((e) => (typeof e === 'string' ? e : e.path));
  if (graphEntries.length) {
    const { run: graphRun } = await import('../win7/graph.mjs');
    const g = await graphRun({
      '--root': dir,
      '--entry': graphEntries,
      '--out': resolveRepo('reports', 'win7-graph.json'),
    });
    checked += graphEntries.length;
    if (!g || g.ok === false) problems.push(`win7 graph reported ${g?.problems ?? 'unresolved'} unresolved edge(s) from shipped entry images`);
    else log(`  win7 graph: ${graphEntries.length} shipped entry chain(s) all resolve with 0 unresolved edges`);
  }

  if (spec.strictImportAudit === true) {
    const { collectImports } = await import('../win7/imports.mjs');
    const { loadWin7Table } = await import('../lib/win7table.mjs');
    const table = await loadWin7Table();
    const rootKit = path.join(dir, 'win7fixups.dll');
    const kitDll = existsSync(rootKit) ? rootKit : findKitModule(dir, path.join(dir, 'DeepSeek Harness Win7.exe'), 'win7fixups.dll');
    const kitExports = existsSync(kitDll) ? new Set(new PeFile(readFileSync(kitDll)).exports()) : undefined;
    const { report } = await collectImports(dir, table, { kitExports });
    checked += 1;
    log(`  win7 imports audit: ${report.binaries} PE file(s), ${report.importsSeen} import entries, ${report.unhandled.length} unhandled`);
    if (report.unhandled.length) {
      for (const u of report.unhandled.slice(0, 20)) problems.push(`unhandled import ${u.name} from ${u.host} (${u.seenIn?.join(', ')})`);
    }
  }

  // Built-in invariant: every copy of win7fixups.dll in the package must be byte-identical, and every same-named
  // non-CRT api-ms-*/ext-ms-* forwarder DLL must be byte-identical everywhere. Catches stale earlier-generation
  // kit forwarders surviving in an Electron/runtime dir (which otherwise fail with ERROR_PROC_NOT_FOUND 127 at load).
  {
    const kitBundleDir = path.join(dir, 'resources', 'win7-kit');
    const ownForwarders = new Set();
    if (existsSync(kitBundleDir)) {
      for (const f of readdirSync(kitBundleDir)) {
        const low = f.toLowerCase();
        if ((low.startsWith('api-ms-') || low.startsWith('ext-ms-')) && low.endsWith('.dll') && !low.startsWith('api-ms-win-crt-')) ownForwarders.add(low);
      }
    }
    const groups = new Map();
    const stack = [dir];
    while (stack.length) {
      const cur = stack.pop();
      const relDirCheck = `/${path.relative(dir, cur).replace(/\\/g, '/')}/`;
      if (excludedPathSubstrings().some((sub) => relDirCheck.includes(sub))) continue;
      for (const e of readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, e.name);
        const childCheck = `${relDirCheck}${e.name.toLowerCase()}/`;
        if (excludedPathSubstrings().some((sub) => childCheck.includes(sub))) continue;
        if (e.isDirectory()) { stack.push(full); continue; }
        const low = e.name.toLowerCase();
        if (low !== 'win7fixups.dll' && !ownForwarders.has(low)) continue;
        const sum = crypto.createHash('sha256').update(readFileSync(full)).digest('hex');
        if (!groups.has(low)) groups.set(low, { hashes: new Set(), paths: [] });
        const g = groups.get(low);
        g.hashes.add(sum);
        if (g.paths.length < 8) g.paths.push(path.relative(dir, full).replace(/\\/g, '/'));
      }
    }
    for (const [name, g] of groups) {
      checked += 1;
      if (g.hashes.size > 1) problems.push(`inconsistent kit/forwarder DLL ${name}: ${g.hashes.size} different versions in package (e.g. ${g.paths.join(', ')})`);
    }
    log(`  kit consistency: ${groups.size} distinct kit/forwarder DLL names checked — all copies byte-identical: ${[...groups.values()].every((g) => g.hashes.size === 1)}`);
  }

  log(`package-check: ${checked} assertion(s) over ${dir.replace(/\\/g, '/')}`);
  if (problems.length) {
    for (const problem of problems) log(`FAIL ${problem}`);
    fail(`the packaged application does not match config/package-assertions.json (${problems.length} problem(s))`);
  }
  log('package-check: the shipped artifact is what we say it is');
  return { ok: true, problems };
}

function splitWhere(where) {
  const at = where.indexOf(':');
  return at < 0 ? ['dir', where] : [where.slice(0, at), where.slice(at + 1)];
}

function exactAsarHits(index, relPath) {
  if (!index) return [];
  const want = String(relPath).replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  return [...index.files.keys()].filter((p) => p.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase() === want);
}

function archiveSources(archive, index, prefix, extensions = []) {
  if (!index) return [];
  const hits = findAsar(index, prefix.endsWith('/') ? prefix : `${prefix}/`);
  return hits
    .filter((p) => !extensions.length || extensions.some((e) => p.toLowerCase().endsWith(e)))
    .map((name) => ({ name, text: safeText(readAsarFile(archive, index, name, MAX_SCAN_BYTES)) }));
}

function dirSources(root, rel, extensions = []) {
  const base = path.join(root, rel);
  if (!existsSync(base)) return [];
  const out = [];
  const stack = [base];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (!extensions.length || extensions.some((e) => entry.name.endsWith(e))) {
        if (statSync(full).size <= MAX_SCAN_BYTES) out.push({ name: path.relative(root, full).replace(/\\/g, '/'), text: safeText(readFileSync(full)) });
      }
    }
  }
  return out;
}

function safeText(buf) {
  return buf.toString('latin1');
}

function spotCheckIntegrity(archive, index, problems) {
  let verified = 0;
  for (const name of index.files.keys()) {
    const entry = index.files.get(name);
    if (!entry.sha256 || !entry.size || entry.size > 2 * 1024 * 1024 || entry.offset === null) continue;
    const hash = crypto.createHash('sha256').update(readAsarFile(archive, index, name, entry.size)).digest('hex');
    if (hash !== entry.sha256) problems.push(`${name}: bytes in the archive do not match the index hash`);
    if (++verified >= 5) break;
  }
  log(`  index hashes verified for ${verified} entry(ies)`);
}
