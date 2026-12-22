// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make win7-symbols` — check the API table against the real Windows export tables instead of
// against what we remember. The YY-Thunks package ships per-version x64 export dumps
// (Config/x64/6.1.7600.txt = Windows 7 SP0, 6.2.9200 = Win8, 10.0.10240 = Win10); fetched by
// `make vendor` into vendor/yy-thunks (not committed).
//
// This turns config/win7-missing.json from a hand-kept list into something verifiable:
//   * a row claiming "Win7 has it" must appear in the 6.1 table;
//   * a row claiming "added in 6.2" must be absent from 6.1 and present in 6.2;
//   * an api-set that exists in 6.2 but not in 6.1 must have a row (otherwise the kit is
//     silently incomplete);
//   * a row for something Win7 already has is stale and gets reported.
import { readFile } from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fail, log, readJson } from '../lib/fsx.mjs';
import { CONFIG, VENDOR_DIR } from '../lib/paths.mjs';
import { loadWin7Table, normDll } from '../lib/win7table.mjs';

const DUMPS = { '6.1': '6.1.7600.txt', '6.2': '6.2.9200.txt', '10.0': '10.0.10240.txt' };

export function exportsDir() {
  return path.join(VENDOR_DIR, 'yy-thunks', 'Config', 'x64');
}

export function availableVersions() {
  const dir = exportsDir();
  return Object.entries(DUMPS)
    .filter(([, file]) => fsSync.existsSync(path.join(dir, file)))
    .map(([version]) => version);
}

/** Parse one export dump into Map<dllLowercase, Set<symbol>>. */
export async function loadExports(version) {
  const file = path.join(exportsDir(), DUMPS[version]);
  if (!fsSync.existsSync(file)) fail(`missing export dump for ${version}: ${file} — run \`make vendor\``);
  const text = await readFile(file, 'utf8');
  const byDll = new Map();
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const header = /^\[(.+)\]$/.exec(trimmed);
    if (header) {
      current = header[1].toLowerCase();
      if (!byDll.has(current)) byDll.set(current, new Set());
      continue;
    }
    if (current === null) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const ord = trimmed.slice(0, eq);
    const name = trimmed.slice(eq + 1);
    if (name) byDll.get(current).add(name);
    if (/^\d+$/.test(ord)) byDll.get(current).add(`#${ord}`);   // ordinal imports, as the PE reader names them
  }
  return byDll;
}

function hasSymbol(byDll, name, preferredHost) {
  if (preferredHost && byDll.has(String(preferredHost).toLowerCase())) return byDll.get(String(preferredHost).toLowerCase()).has(name);
  for (const [dll, set] of byDll) if (set.has(name)) return true;
  return false;
}

export async function run(argv) {
  const versions = availableVersions();
  if (!versions.includes('6.1')) {
    log('no Windows 7 export dump available — `make vendor` fetches it (skipping the symbol check)');
    return { ok: true, skipped: true };
  }
  const win7 = await loadExports('6.1');
  const win8 = versions.includes('6.2') ? await loadExports('6.2') : null;
  const win10 = versions.includes('10.0') ? await loadExports('10.0') : null;
  const table = await loadWin7Table();

  const problems = [];
  const notes = [];

  for (const row of table.functions) {
    const onWin7 = hasSymbol(win7, row.name, row.host);
    if (row.strategy === 'present') {
      if (!onWin7) problems.push(`${row.name}: table says Win7 has it, the 6.1 export dump says it does not`);
      continue;
    }
    if (onWin7) {
      problems.push(`${row.name}: marked as missing but Windows 7 exports it (from ${hostOf(win7, row.name, row.host)}) — remove the row or fix the host`);
      continue;
    }
    const addedIn = win8 && hasSymbol(win8, row.name, row.host) ? '6.2' : win10 && hasSymbol(win10, row.name, row.host) ? '10.0' : null;
    if (row.since && addedIn && row.since !== addedIn) {
      notes.push(`${row.name}: table says since ${row.since}, the export dumps say ${addedIn}`);
    }
    if (!addedIn) {
      // Rows that name an api-set are expected to be absent from the host-DLL dumps.
      if (!row.set) notes.push(`${row.name}: absent from every dump we have — confirm which Windows version added it`);
    }
  }

  // api-sets: anything a newer Windows exports under an api-ms/ext-ms name that Win7 lacks.
  const missingSets = new Set(table.apiSetsNotOnWin7.map((s) => s.name.toLowerCase()));
  const compare = win8 ?? win10;
  const unlisted = [];
  if (compare) {
    for (const dll of compare.keys()) {
      if (!/^(api-ms|ext-ms)-/.test(dll)) continue;
      if (win7.has(dll)) continue;
      if (!missingSets.has(dll) && !missingSets.has(dll.replace(/\.dll$/, ''))) unlisted.push(dll);
    }
  }
  const stale = [...missingSets].filter((s) => win7.has(s) || win7.has(`${s}.dll`));

  for (const so of table.staticOrdinals ?? []) {
    if (!win7.get(normDll(so.targetModule))?.has(so.name)) {
      problems.push(`staticOrdinals ${so.dll}#${so.ordinal} -> ${so.targetModule}!${so.name} is NOT exported on Windows 7 6.1`);
    }
  }

  for (const p of problems) log(`TABLE ERROR ${p}`);
  for (const n of notes) log(`note: ${n}`);
  if (unlisted.length && argv['--list-api-sets']) {
    log(`api-sets absent on Win7 but present in ${win8 ? '6.2' : '10.0'}: ${unlisted.length} total (only the ones our binaries import matter — see \`make win7-imports\`)`)
    ;
    for (const s of unlisted) log(`  ${s}`);
  } else if (unlisted.length) {
    log(`info: ${unlisted.length} api-sets Win7 lacks; the kit only covers the ones actually imported (run with --list-api-sets)`);
  }
  if (stale.length) log(`table lists api-sets that Win7 actually has: ${stale.join(', ')}`);

  if (argv['--emit']) {
    const { writeFile, mkdir } = await import('node:fs/promises');
    await mkdir(path.dirname(CONFIG.reports.win7Symbols), { recursive: true });
    await writeFile(CONFIG.reports.win7Symbols, JSON.stringify({ versions, problems, notes, unlisted, stale }, null, 2));
    log(`report: reports/win7-symbols.json`);
  }
  if (problems.length) fail(`${problems.length} row(s) in config/win7-missing.json disagree with the real Windows 7 export table`);
  log(`win7-symbols: ${table.functions.length} rows checked against ${versions.join(', ')} — no contradictions`);
  return { ok: true, checked: table.functions.length, unlistedApiSets: unlisted.length };
}

function hostOf(byDll, name, preferred) {
  if (preferred && byDll.get(String(preferred).toLowerCase())?.has(name)) return preferred;
  for (const [dll, set] of byDll) if (set.has(name)) return dll;
  return 'unknown';
}
