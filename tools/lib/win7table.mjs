// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Derived from kimi-code-win7 (Copyright (c) 2026 kimi-code-win7 contributors, MITNC-1.0).
// Loads and validates config/win7-missing.json and provides shared Win7 symbol resolvers used by
// imports.mjs, shimimports.mjs and kit/build.mjs so the three never disagree on what Win7 has.
import { readFileSync } from 'node:fs';
import { fail, readJson, resolveRepo } from './fsx.mjs';
import { CONFIG } from './paths.mjs';

const STRATEGIES = new Set(['forward', 'fallback', 'emulate', 'fail-open', 'present']);
const KITS = new Set(['win7fixups', 'apiset', 'none']);
const CONFIDENCE = new Set(['verified', 'assumed']);

export function normDll(name) {
  const s = String(name ?? '').toLowerCase();
  if (!s) return '';
  return /\.(dll|exe|drv|cpl|sys|ocx|mui|efi)$/.test(s) ? s : `${s}.dll`;
}

export function dllStem(name) {
  return normDll(name).replace(/\.dll$/, '');
}

export function isApiSetName(name) {
  return /^(api-ms-|ext-ms-)/i.test(String(name ?? ''));
}

export function isCrtName(name) {
  const d = String(name ?? '').toLowerCase();
  return d.startsWith('api-ms-win-crt-') || d === 'ucrtbase.dll' || d.startsWith('vcruntime');
}

/** Modules whose symbols are supplied by the host process image / addon loader rather than Windows. */
export function isHostProvidedModule(name) {
  const d = String(name ?? '').toLowerCase();
  return d.endsWith('.exe') || d === 'libnode.dll';
}

export async function loadWin7Table() {
  const table = await readJson(CONFIG.win7Missing);
  const seen = new Set();
  for (const fn of table.functions) {
    const where = `config/win7-missing.json: ${fn.name}`;
    if (!fn.name) fail(`${where}: entry without a name`);
    if (seen.has(fn.name)) fail(`${where}: duplicate row`);
    seen.add(fn.name);
    if (!fn.host) fail(`${where}: missing "host" (which DLL imports it on Win7)`);
    if (!STRATEGIES.has(fn.strategy)) fail(`${where}: strategy must be one of ${[...STRATEGIES].join(' | ')}`);
    if (!KITS.has(fn.kit)) fail(`${where}: kit must be one of ${[...KITS].join(' | ')}`);
    if (!CONFIDENCE.has(fn.confidence)) fail(`${where}: confidence must be verified | assumed`);
    if (fn.kit === 'apiset' && !fn.set) fail(`${where}: kit=apiset requires "set" (the api-set name the symbol belongs to)`);
    if (fn.strategy === 'present' && fn.kit !== 'none') fail(`${where}: a symbol Win7 already has must not be in a kit`);
  }
  for (const set of table.apiSetsNotOnWin7 ?? []) {
    if (!set.name || !set.kit) fail('config/win7-missing.json: api-set row without name/kit');
    if (!isApiSetName(set.name)) fail(`config/win7-missing.json: ${set.name} is not an api-set name`);
  }
  for (const dll of table.dllsNotOnWin7 ?? []) {
    if (!/\.dll$/.test(dll.name)) fail(`config/win7-missing.json: dllsNotOnWin7 entry ${dll.name} must name a .dll`);
    if (!CONFIDENCE.has(dll.confidence)) fail(`config/win7-missing.json: ${dll.name} needs confidence verified|assumed`);
  }
  for (const r of table.semanticRedirects ?? []) {
    if (!r.name || !r.host || r.kit !== 'win7fixups') fail('config/win7-missing.json: semanticRedirects entries require name, host and kit="win7fixups"');
    if (r.confidence && !CONFIDENCE.has(r.confidence)) fail(`config/win7-missing.json: semanticRedirects ${r.name} confidence must be verified|assumed`);
  }
  for (const r of table.staticOrdinals ?? []) {
    if (!r.dll || !Number.isInteger(r.ordinal) || r.ordinal <= 0 || !r.name || !r.targetModule) {
      fail(`config/win7-missing.json: staticOrdinals row needs dll, positive integer ordinal, name and targetModule: ${JSON.stringify(r)}`);
    }
  }
  return table;
}

export function implementedBy(table, kit) {
  return table.functions.filter((f) => f.kit === kit).map((f) => f.name);
}

export function readKitCExports() {
  const src = readFileSync(resolveRepo('compat', 'src', 'win7fixups.c'), 'utf8');
  const out = new Set();
  for (const m of src.matchAll(/__declspec\s*\(\s*dllexport\s*\)\s*[^;{]*?\b([A-Za-z_]\w*)\s*\(/g)) out.add(m[1]);
  return out;
}

let cachedExcludedSubstrings = null;
/** Normalized forward-slash path substrings of trees excluded from Win7 PE patching and gates. */
export function excludedPathSubstrings() {
  if (cachedExcludedSubstrings) return cachedExcludedSubstrings;
  try {
    const m = JSON.parse(readFileSync(resolveRepo('config', 'win7-exclusions.json'), 'utf8'));
    cachedExcludedSubstrings = (m.excludedPathSubstrings ?? []).map((x) => String(x.path ?? '').split(String.fromCharCode(92)).join('/')).filter(Boolean);
  } catch { cachedExcludedSubstrings = []; }
  return cachedExcludedSubstrings;
}

let cachedExcludedNames = null;
/** Lowercase basenames of PE files excluded by config/win7-exclusions.json (never run on Win7). */
export function excludedPeFileNames() {
  if (cachedExcludedNames) return cachedExcludedNames;
  try {
    const m = JSON.parse(readFileSync(resolveRepo('config', 'win7-exclusions.json'), 'utf8'));
    cachedExcludedNames = new Set((m.excludedFileNames ?? []).map((x) => String(x.name ?? '').toLowerCase()).filter(Boolean));
  } catch { cachedExcludedNames = new Set(); }
  return cachedExcludedNames;
}

let cachedRedistDlls = null;
/** VC++ runtime DLL basenames (lowercase) shipped app-locally from config/redist-manifest.json. */
export function redistRuntimeDllNames() {
  if (cachedRedistDlls) return cachedRedistDlls;
  try {
    const m = JSON.parse(readFileSync(resolveRepo('config', 'redist-manifest.json'), 'utf8'));
    cachedRedistDlls = new Set(Object.keys(m.vc?.files ?? {}).map((x) => x.toLowerCase()));
  } catch {
    cachedRedistDlls = new Set(['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'concrt140.dll']);
  }
  return cachedRedistDlls;
}

const PREFERRED_HOSTS = [
  'kernel32.dll', 'ntdll.dll', 'advapi32.dll', 'user32.dll', 'ole32.dll', 'shlwapi.dll', 'ws2_32.dll',
  'secur32.dll', 'crypt32.dll', 'gdi32.dll', 'shell32.dll', 'version.dll', 'winmm.dll', 'iphlpapi.dll',
  'dwmapi.dll', 'psapi.dll', 'powrprof.dll', 'bcrypt.dll', 'bcryptprimitives.dll', 'comctl32.dll',
  'oleaut32.dll', 'rpcrt4.dll', 'netapi32.dll', 'dbghelp.dll', 'setupapi.dll', 'userenv.dll',
  'wtsapi32.dll', 'cfgmgr32.dll', 'credui.dll', 'winhttp.dll', 'wininet.dll', 'dwrite.dll', 'uxtheme.dll',
  'shcore.dll', 'msvcrt.dll', 'ucrtbase.dll', 'pdh.dll', 'normaliz.dll',
];

/**
 * Build the single source of truth for symbol ownership:
 * - isKitImpl(name): compat kit answers it in C (win7-missing.json row, semanticRedirect, or __declspec(dllexport));
 * - concreteHostStem(name, preferredHost): stem of a real Win7 6.1 non-api-set DLL exporting `name` (or null).
 */
export function makeWin7Resolvers({ table, win7Exports, cExports = readKitCExports() }) {
  const byFunction = new Map(table.functions.map((f) => [f.name, f]));
  const semanticKitNames = new Set((table.semanticRedirects ?? []).filter((r) => r.kit === 'win7fixups').map((r) => r.name));

  function isKitImpl(name) {
    if (!name || name.startsWith('#')) return false;
    const row = byFunction.get(name);
    if (row && row.kit === 'win7fixups' && row.strategy !== 'present') return true;
    if (semanticKitNames.has(name)) return true;
    if (cExports && cExports.has(name)) return true;
    return false;
  }

  function concreteHostStem(name, preferredHost = null) {
    if (!name || name.startsWith('#') || !win7Exports) return null;
    if (preferredHost) {
      const p = normDll(preferredHost);
      if (p && !isApiSetName(p) && !isCrtName(p) && win7Exports.get(p)?.has(name)) return dllStem(p);
    }
    for (const h of PREFERRED_HOSTS) if (win7Exports.get(h)?.has(name)) return dllStem(h);
    for (const [dll, set] of win7Exports) {
      if (isApiSetName(dll) || isCrtName(dll)) continue;
      if (set.has(name)) return dllStem(dll);
    }
    return null;
  }

  return { byFunction, semanticKitNames, isKitImpl, concreteHostStem };
}
