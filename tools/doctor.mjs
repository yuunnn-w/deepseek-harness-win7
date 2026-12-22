// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make doctor` — read-only report of what this repository's build and verification steps need,
// and what is already present. Uses the same paths as toolchain/, vendor/ and redist staging.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exists, log, readJson, resolveRepo, sha256File } from './lib/fsx.mjs';
import { UPSTREAM_CACHE, VENDOR_DIR, WORK_DIR } from './lib/paths.mjs';
import { findAnalyzer } from './win7/depends.mjs';
import { exportsDir } from './win7/symbols.mjs';
import { toolchainPaths } from './toolchain/prepare.mjs';

function probe(command, args = ['--version'], env) {
  const r = spawnSync(command, args, { encoding: 'utf8', shell: false, env: env ?? process.env, windowsHide: true });
  if (r.error) return { ok: false, detail: 'not found' };
  return { ok: r.status === 0, detail: (r.stdout || r.stderr || '').trim().split('\n')[0] || `exit ${r.status}` };
}

export async function run() {
  const rows = [];
  const add = (name, ok, detail, required) => rows.push({ name, ok, detail, required });
  const tc = toolchainPaths();

  add('node (running tools)', true, `v${process.versions.node} (isolated build node: ${existsSync(tc.nodeExe) ? 'ready' : 'missing — run `make toolchain`'})`, true);
  const git = probe('git');
  add('git', git.ok, git.detail, true);

  const tcNodeOk = existsSync(tc.nodeExe);
  const tcPnpmOk = existsSync(tc.pnpmCjs);
  const tcPwshOk = existsSync(tc.pwshExe);
  add('isolated Node 24.22.3 (.cache/toolchain)', tcNodeOk, tcNodeOk ? tc.nodeExe : 'run `make toolchain`', true);
  add('isolated pnpm 11.28.5 (.cache/toolchain)', tcPnpmOk, tcPnpmOk ? tc.pnpmCjs : 'run `make toolchain`', true);
  add('isolated pwsh 7.2.24 (.cache/toolchain)', tcPwshOk, tcPwshOk ? tc.pwshExe : 'run `make toolchain`', false);

  const mingw = probe('x86_64-w64-mingw32-gcc', ['--version']);
  add('MinGW-w64 gcc (compat kit + installer C helper)', mingw.ok, mingw.ok ? mingw.detail : 'add MinGW-w64 (e.g. w64devkit) to PATH or set DSH_WIN7_KIT_CC', true);

  const dotnet = probe('dotnet', ['--list-sdks']);
  add('dotnet SDK (upstream cua-windows native helper publish)', dotnet.ok, dotnet.ok ? dotnet.detail.replace(/\n/g, ', ') : 'install .NET SDK (upstream packaging runs dotnet publish for cua-windows)', true);

  // VS 2022 (17.x) MSVC is pinned in Win7 mode so Electron/node-gyp and installer x86 helpers match ABI expectations.
  const pf86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const vswhere = path.join(pf86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  let vs22 = false, vsDetail = vswhere;
  if (existsSync(vswhere)) {
    const r = spawnSync(vswhere, ['-version', '[17.0,18.0)', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], { encoding: 'utf8', windowsHide: true });
    vs22 = r.status === 0 && Boolean(r.stdout.trim());
    vsDetail = vs22 ? r.stdout.trim() : 'Visual Studio 2022 (17.x) C++ workload not found via vswhere';
  }
  add('Visual Studio 2022 (17.x) MSVC x86/x64 tools', vs22, vsDetail, true);

  const redistDir = resolveRepo('vendor', 'win7-redist');
  let redistCount = 0;
  if (existsSync(redistDir)) redistCount = readdirSync(redistDir).filter((f) => f.endsWith('.dll')).length;
  add('app-local UCRT + VC redist staging (vendor/win7-redist)', redistCount >= 24, `${redistCount} DLL(s) staged (re-verified from Windows SDK / VS2022 Redist on every apply)`, true);

  const analyzer = findAnalyzer();
  add('YY.Depends.Analyzer (optional second-opinion PE report)', Boolean(analyzer), analyzer ?? 'run `make vendor`', false);
  const tables = exportsDir();
  const yy = existsSync(path.join(tables, '6.1.7600.txt'));
  add('Windows 6.1/6.2/10.0 export dumps (vendor/yy-thunks/Config/x64)', yy, yy ? tables : 'run `make vendor`', true);

  const manifest = await exists(path.join(VENDOR_DIR, 'manifest.json'));
  add('vendor manifest (vendor/manifest.json)', manifest, manifest ? 'present' : 'missing vendor/manifest.json', true);
  const cache = await exists(UPSTREAM_CACHE);
  add('upstream cache (.cache/upstream.git)', cache, cache ? 'present' : 'run `make sync PROXY=http://127.0.0.1:7890`', true);
  const work = await exists(WORK_DIR);
  add('work tree (work/)', work, work ? 'present — disposable, rebuild with `make work`' : 'run `make work`', false);
  const upstream = await readJson(resolveRepo('upstream.json'));
  add('upstream pin', Boolean(upstream?.tracking?.commit), `${upstream.tracking.pin} @ ${upstream.tracking.commit.slice(0, 12)}`, true);
  void sha256File;
  void os;

  let failures = 0;
  log('build host check (read-only)');
  for (const row of rows) {
    if (!row.ok && row.required) failures += 1;
    const mark = row.ok ? '  ok  ' : row.required ? ' MISS ' : ' opt  ';
    log(`${mark} ${row.name}${row.ok ? (row.detail ? ` — ${row.detail}` : '') : ` — ${row.detail}`}`);
  }
  log(failures ? `${failures} required item(s) missing` : 'all required build-host tools present');
  return { ok: failures === 0, rows };
}
