// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make package-install-check` — run the NSIS installer we actually ship into a private scratch
// directory, assert against the installed tree with `package check` and non-GUI `win7 runcheck`,
// then silently uninstall and verify the installed files are gone.
//
// Upstream's NSIS installer is per-user by default (running it with /allusers is rejected with exit
// 2 by design; foreign non-empty directories and running apps are also rejected with exit 2). So
// /S /D=<empty dir with no spaces> needs NO elevation and NO UAC prompt. Do not pass -Verb RunAs.
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { fail, log, readJson, resolveRepo } from '../lib/fsx.mjs';
import { findArtifact, unpackedDir } from '../lib/artifact.mjs';
import { run as packageCheck } from './check.mjs';

const sha256 = (file) => crypto.createHash('sha256').update(readFileSync(file)).digest('hex');

export async function run(argv) {
  let version = argv['--version'] ?? null;
  if (!version) {
    try {
      version = (await readJson(resolveRepo('work', 'apps', 'desktop', 'package.json'))).version ?? null;
    } catch { /* fall back to newest installer */ }
  }
  const installer = argv['--installer'] ? path.resolve(argv['--installer']) : findArtifact(version);
  if (!installer || !existsSync(installer)) {
    fail(`no installer found for ${version} — build it first (\`make build-dist\`) or pass --installer`);
  }
  const work = argv['--into'] ? path.resolve(argv['--into']) : resolveRepo('.cache', 'ic');
  if (work.includes(' ')) fail(`install-check scratch path must not contain spaces (NSIS /D=): ${work}`);
  // Do not delete a pre-existing directory unless we created it or it is inside our .cache.
  const ownedScratch = work.startsWith(path.resolve(resolveRepo('.cache'))) || argv['--clean-scratch'] === true;
  if (existsSync(work)) {
    if (!ownedScratch && readdirSync(work).length) fail(`refusing to reuse non-empty external scratch directory ${work}`);
    rmSync(work, { recursive: true, force: true });
  }
  const target = work;
  // Intentionally do not pre-create `target`: upstream NSIS rejects foreign pre-existing directories.
  const startedAll = Date.now();

  log(`installer: ${installer.replace(/\\/g, '/')} (${statSync(installer).size} bytes)`);
  const r = spawnSync(installer, ['/S', `/D=${target}`], { stdio: 'inherit', windowsHide: true, timeout: 900000 });
  if (r.error) fail(`could not run the installer: ${r.error.message}`);
  if (r.status !== 0) fail(`the installer exited with ${r.status} after ${((Date.now() - startedAll) / 1000).toFixed(1)}s`);
  log(`silent per-user install finished in ${((Date.now() - startedAll) / 1000).toFixed(1)}s`);

  const exe = path.join(target, 'DeepSeek Harness Win7.exe');
  if (!existsSync(exe)) fail('the installer reported success but "DeepSeek Harness Win7.exe" is not in the target directory');
  const manifest = path.join(target, '.dsh-win7-install-manifest');
  if (!existsSync(manifest)) fail('the installer did not write .dsh-win7-install-manifest');
  const manifestText = readFileSync(manifest, 'utf16le');
  for (const entry of ['DeepSeek Harness Win7.exe', 'resources\\app.asar']) {
    if (!manifestText.includes(entry)) fail(`install manifest is missing ${entry}`);
  }

  const against = argv['--against'] ? path.resolve(argv['--against']) : unpackedDir();
  const builtExe = path.join(against, 'DeepSeek Harness Win7.exe');
  if (existsSync(builtExe)) {
    const same = sha256(exe) === sha256(builtExe);
    if (!same && argv['--against']) fail('installed executable bytes differ from --against build tree');
    log(same
      ? '  installed executable sha256 matches unpacked build tree'
      : '  note: installed executable differs from local unpacked tree (installer came from a different build; content assertions still apply)');
  }

  let problemText = null;
  try {
    await packageCheck({ ...argv, '--dir': target });
  } catch (error) {
    problemText = String(error.message).split('\n')[0];
  }

  if (!problemText && argv['--no-runcheck'] !== true) {
    try {
      const { run: runcheck } = await import('../win7/runcheck.mjs');
      const rc = await runcheck({ ...argv, '--dir': target });
      if (rc && rc.ok === false) problemText = `win7 runcheck against installed tree failed (${rc.failed ?? 'failure'})`;
    } catch (error) {
      problemText = `win7 runcheck against installed tree: ${String(error.message).split('\n')[0]}`;
    }
  }

  // Uninstall: match upstream's own smoke test — run `Uninstall DeepSeek Harness Win7.exe /S`, wait
  // for the launcher process, then poll for the payload executable to disappear.
  const uninstaller = path.join(target, 'Uninstall DeepSeek Harness Win7.exe');
  let uninstallOk = false;
  if (existsSync(uninstaller)) {
    const u = spawnSync(uninstaller, ['/S'], { stdio: 'inherit', windowsHide: true, timeout: 120000 });
    log(`uninstaller exited with status ${u.status ?? 'unknown'}`);
    uninstallOk = waitUntil(() => !existsSync(exe), 30000);
    log(uninstallOk
      ? '  installed main executable removed by uninstaller'
      : '  WARNING: installed main executable still present after uninstall');
    removeTree(work);
  } else {
    log(`note: expected uninstaller not found at ${uninstaller}`);
  }

  if (problemText || !uninstallOk) {
    log(`kept installed tree for inspection: ${target.replace(/\\/g, '/')}`);
    fail(`installed application check failed: ${problemText ?? 'uninstaller did not remove installed files'}`);
  }
  log('install-check: the shipped installer installs, runs and uninstalls cleanly');
  return { ok: true, target: existsSync(target) ? target : null };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitUntil(pred, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pred()) return true;
    await sleep(250);
  }
  return pred();
}

function removeTree(dir) {
  let left = false;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EBUSY') { left = true; break; }
      const until = Date.now() + 500;
      while (Date.now() < until) { /* brief sync backoff */ }
    }
  }
  if (existsSync(dir)) log(`note: ${dir} could not be fully removed yet (held by uninstaller cleanup); left under scratch`);
  void left;
}
