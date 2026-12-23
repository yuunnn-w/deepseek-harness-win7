// CJS probe run by bundled node.exe or DeepSeek Harness Win7.exe (ELECTRON_RUN_AS_NODE=1):
//   <exe> [env ELECTRON_RUN_AS_NODE=1] node_probe.cjs <outDir> <installDir>
// Verifies embedded Node version, os.hostname() (Win7 GetHostNameW routing), node:sqlite, file roundtrip,
// koffi native module loading (when DSH_KOFFI_DIR given) and in-process loaded DLL origins.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const [outDirArg, installDirArg] = process.argv.slice(2);
const outDir = path.resolve(outDirArg);
const installDir = path.resolve(installDirArg);
const installPrefix = installDir.replace(/[\\/]+$/, '') + path.sep;
const isWin7 = process.platform === 'win32' && os.release().startsWith('6.1.');

const res = {
  execPath: process.execPath,
  nodeVersion: process.versions.node,
  electronVersion: process.versions.electron ?? null,
  hostname: os.hostname(),
  ok: false,
};

try {
  if (process.versions.node !== '24.22.3') throw new Error(`unexpected embedded node version ${process.versions.node}`);
  if (!res.hostname) throw new Error('os.hostname() returned empty string');

  const sqlite = require('node:sqlite');
  const db = new sqlite.DatabaseSync(':memory:');
  const row = db.prepare('select 6 * 7 as answer').get();
  db.close();
  if (Number(row.answer) !== 42) throw new Error(`node:sqlite wrong answer ${row.answer}`);
  res.sqlite = true;

  const testFile = path.join(outDir, 'node-roundtrip.txt');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(testFile, 'dsh-win7-node-roundtrip');
  if (fs.readFileSync(testFile, 'utf8') !== 'dsh-win7-node-roundtrip') throw new Error('file roundtrip mismatch');

  if (process.env.DSH_KOFFI_DIR) {
    const koffi = require(process.env.DSH_KOFFI_DIR);
    if (typeof koffi.func !== 'function' && typeof koffi.load !== 'function') {
      throw new Error('koffi loaded but exports neither func nor load');
    }
    const lib = koffi.load('kernel32.dll');
    const fn = lib.func('uint32_t __stdcall GetCurrentProcessId()');
    const pid = fn();
    if (pid !== process.pid) throw new Error(`koffi FFI GetCurrentProcessId mismatch: ${pid} != ${process.pid}`);
    res.koffiFfi = `GetCurrentProcessId via koffi=${pid}`;
  }

  const shared = process.report.getReport().sharedObjects || [];
  res.sharedObjectsCount = shared.length;
  const lower = (s) => String(s).toLowerCase();
  const instLow = lower(installPrefix);
  const kitMods = shared.filter((s) => /win7fixups\.dll$/i.test(s));
  const ucrtMods = shared.filter((s) => /ucrtbase\.dll$/i.test(s));
  res.kitModules = kitMods;
  res.ucrtModules = ucrtMods;
  res.kitFromInstall = kitMods.length > 0 && kitMods.every((s) => lower(s).startsWith(instLow));
  res.ucrtFromInstall = ucrtMods.length > 0 && ucrtMods.every((s) => lower(s).startsWith(instLow));
  res.ucrtOutsideInstall = ucrtMods.filter((s) => !lower(s).startsWith(instLow));
  res.ucrtFromSystem32 = ucrtMods.some((s) => /\\system32\\ucrtbase\.dll$/i.test(s));
  res.isWin7 = isWin7;
  res.kexModules = shared.filter((s) => /kexdll|verifier\.dll|vfbasics|kxcryp|kexbase|pykex|kxgui/i.test(s));

  if (!res.kitFromInstall) throw new Error(`win7fixups.dll not loaded from install dir: ${JSON.stringify(kitMods)}`);
  // node.exe and Electron are built with /MT (static CRT, 0 ucrt imports) so ucrtbase.dll may legitimately
  // not appear among loaded modules; whenever a native addon does load ucrtbase.dll dynamically it must
  // come from inside the install directory and never from System32.
  if (res.ucrtFromSystem32 || res.ucrtOutsideInstall.length > 0) {
    throw new Error(`ucrtbase.dll loaded from outside install dir: ${JSON.stringify(ucrtMods)}`);
  }
  if (res.kexModules.length) throw new Error(`VxKex modules present: ${JSON.stringify(res.kexModules)}`);

  res.ok = true;
} catch (error) {
  res.error = String(error && error.stack ? error.stack : error);
}

fs.mkdirSync(outDir, { recursive: true });
const tag = process.versions.electron ? 'electron-node' : 'node';
fs.writeFileSync(path.join(outDir, `${tag}-result.json`), JSON.stringify(res, null, 2), 'utf8');
console.log(`NODE_PROBE_${res.ok ? 'OK' : 'FAIL'} ${tag} ${JSON.stringify(res)}`);
process.exit(res.ok ? 0 : 1);
