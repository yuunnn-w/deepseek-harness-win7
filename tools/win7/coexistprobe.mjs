// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `node tools/cli.mjs win7 coexistprobe [--official-installer <official.exe>] [--installer <new-win7.exe>] [--old-installer <old-win7.exe>]`
//
// Real Windows 7 side-by-side comparison of OFFICIAL DeepSeek Harness (official signed installer from
// https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe, adapted to Win7 via the machine's installed
// VxKex-NEXT IFEO `UseFilter`/`FilterFullPath` mechanism and desktop shortcut target) against our self-contained
// Windows 7 build (no VxKex, app-local compat kit). Verifies that two products on the same Win7 host have clean,
// non-interfering homes, userData, protocols, IFEO entries, shortcuts, PATH ownership and uninstall entries.
// Writes incremental Markdown/JSON evidence to reports/manual/win7-coexistprobe-<stamp>.{md,json}.

import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import crypto from 'node:crypto';
import { fail, log, resolveRepo, sha256File, timestamp } from '../lib/fsx.mjs';
import { REPORTS_DIR } from '../lib/paths.mjs';
import { findArtifact } from '../lib/artifact.mjs';
import { encodeScript, tcpCheck } from './hostprobe.mjs';
import { buildOpenAiPatchYaml, DEFAULT_LLM_BASE_URL, DEFAULT_LLM_MODEL } from './llmprobe.mjs';

export const COEXIST_IDENTITY = Object.freeze({
  officialAppId: 'com.deepseek.harness',
  officialGuid: '7808434f-469e-5eba-848e-edf64d3b94ce',
  officialExeName: 'DeepSeek Harness.exe',
  officialShortcutName: 'DeepSeek Harness.lnk',
  officialProtocol: 'dsh',
  win7ExeName: 'DeepSeek Harness Win7.exe',
  win7ShortcutName: 'DeepSeek Harness Win7.lnk',
  win7Protocol: 'dsh-win7',
  win7Guid: 'e0f68cf3-0f6d-54ca-ae26-44167b38c760',
  vxKexDir: 'C:\\Program Files\\VxKex',
  vxKexDllSystem32: 'C:\\Windows\\System32\\kexdll.dll',
  officialDownloadUrl: 'https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe',
});

export const COEXIST_SETUP_STEPS = Object.freeze([
  'precheck-official-installer',
  'install-official',
  'adapt-vxkex-and-test-official',
]);

export const COEXIST_MATRIX_STEPS = Object.freeze([
  'official-active-baseline',
  'win7-install-default',
  'coexist-env-and-model',
  'coexist-gui-side-by-side',
  'coexist-upgrade-win7',
  'coexist-uninstall-win7-verify-official',
]);

export const COEXIST_ALL_STEPS = Object.freeze([...COEXIST_SETUP_STEPS, ...COEXIST_MATRIX_STEPS]);

/** Deterministic VxKex_<16HEX> suffix matching coexist_common.ps1 Get-VxKexSubName (VxKex suffix is random; matching is by FilterFullPath). */
export function vxkexIfeoSubName(exeFullPath) {
  const hex = crypto.createHash('sha256').update(String(exeFullPath).toLowerCase(), 'utf8').digest('hex');
  return `VxKex_${hex.slice(0, 16).toUpperCase()}`;
}

export function assertSafeCoexistPaths({ dest, upDir }) {
  if (typeof dest !== 'string' || typeof upDir !== 'string') throw new Error('dest and upDir must be strings');
  if (/\s/.test(dest) || /\s/.test(upDir)) throw new Error('coexistprobe remote paths must not contain whitespace');
  if (/[\\/]$/.test(dest)) throw new Error('dest must not end with a path separator');
  if (!/^D:\\Code\\/i.test(dest)) throw new Error(`dest must live under D:\\Code\\: ${dest}`);
  if (dest.includes('..') || !/^[A-Za-z]:\\/.test(dest)) throw new Error(`dest must be an absolute Windows path without ..: ${dest}`);
  if (upDir !== `${dest}\\coexist-probe`) throw new Error(`upDir must equal <dest>\\coexist-probe: ${upDir}`);
  return true;
}

export function buildCoexistStepPlan({ skipOfficialInstall = false, onlySteps = null } = {}) {
  let plan = COEXIST_ALL_STEPS.filter((s) => !(skipOfficialInstall && s === 'install-official'));
  if (onlySteps !== null && onlySteps !== undefined) {
    const wanted = (Array.isArray(onlySteps) ? onlySteps : String(onlySteps).split(',')).map((s) => String(s).trim()).filter(Boolean);
    const unknown = wanted.filter((s) => !COEXIST_ALL_STEPS.includes(s));
    if (unknown.length) throw new Error(`unknown coexistprobe step(s): ${unknown.join(', ')}`);
    if (skipOfficialInstall && wanted.includes('install-official')) throw new Error('--skip-official-install conflicts with install-official in --steps');
    plan = plan.filter((s) => wanted.includes(s));
  }
  return plan;
}

export function coexistScriptForStep(step) {
  if (COEXIST_SETUP_STEPS.includes(step)) return 'coexist_official_setup.ps1';
  if (COEXIST_MATRIX_STEPS.includes(step) || step === 'cleanup-coexist-staging') return 'coexist_matrix.ps1';
  throw new Error(`no script mapping for coexist step: ${step}`);
}

export function coexistTimeoutForStep(step) {
  if (step === 'install-official' || step === 'adapt-vxkex-and-test-official') return 1500000;
  if (/install|upgrade|env-and-model|side-by-side/.test(step)) return 1200000;
  return 600000;
}

export function buildCoexistPsCommand({ upDir, step, baseUrl, model, apiKey }) {
  const scriptFile = coexistScriptForStep(step);
  const psExe = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  return `${psExe} -NoLogo -NoProfile -ExecutionPolicy Bypass -File "${upDir}\\${scriptFile}" -Step "${step}" -Root "${upDir}" -OfficialInstaller "${upDir}\\in\\official-dsh-installer.exe" -NewWin7Installer "${upDir}\\in\\new-win7-installer.exe" -OldWin7Installer "${upDir}\\in\\old-win7-installer.exe" -BaseUrl "${baseUrl}" -Model "${model}" -ApiKey "${apiKey}"`;
}

export function formatCoexistStepMarkdown(step) {
  const lines = [
    `## ${step.name} — ${step.ok ? 'PASS' : step.skipped ? 'SKIP' : 'FAIL'} (${step.elapsedMs ?? 0} ms)`,
    '',
    `- script: \`${step.script || ''}\``,
    `- detail: ${step.detail || ''}`,
  ];
  if (step.sshExit !== undefined) lines.push(`- remote exit code: ${step.sshExit}`);
  if (step.extra !== undefined && step.extra !== null) {
    let raw = JSON.stringify(step.extra, null, 2);
    if (raw.length > 12000) raw = `${raw.slice(0, 12000)}\n... (truncated in Markdown; full data in JSON report)`;
    lines.push('', '```json', raw, '```');
  }
  lines.push('');
  return lines.join('\n');
}

function hostSpec(env = process.env, destArg = undefined) {
  const rawHost = env.WIN7_HOST ?? '192.168.0.107';
  const user = env.WIN7_USER ?? (rawHost.includes('@') ? rawHost.split('@')[0] : 'azusa');
  const bareHost = rawHost.includes('@') ? rawHost.split('@')[1] : rawHost;
  const port = Number(env.WIN7_PORT ?? 22);
  const dest = destArg ? String(destArg) : (env.WIN7_DEST ?? 'D:\\Code\\deepseek-harness-win7-test');
  const upDir = `${dest}\\coexist-probe`;
  assertSafeCoexistPaths({ dest, upDir });
  return { user, bareHost, target: `${user}@${bareHost}`, port, dest, upDir };
}

function sshExec(spec, remoteCommand, timeoutMs = 180000) {
  const started = Date.now();
  const r = spawnSync('ssh', [
    '-p', String(spec.port), '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10',
    '-o', 'StrictHostKeyChecking=accept-new', spec.target, remoteCommand,
  ], { encoding: 'latin1', timeout: timeoutMs, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  return {
    ok: !r.error && r.status === 0,
    status: r.status,
    error: r.error ? r.error.message : null,
    stdout: Buffer.from(r.stdout ?? '', 'latin1').toString('utf8'),
    stderr: Buffer.from(r.stderr ?? '', 'latin1').toString('utf8'),
    elapsedMs: Date.now() - started,
  };
}

function scpCopy(spec, localPath, remoteWin, timeoutMs = 1200000) {
  const localAbs = path.resolve(localPath);
  const dst = String(remoteWin).replace(/\\/g, '/');
  const started = Date.now();
  const r = spawnSync('scp', [
    '-P', String(spec.port), '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=accept-new',
    path.basename(localAbs), `${spec.target}:${dst}`,
  ], { cwd: path.dirname(localAbs), encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
  return { ok: !r.error && r.status === 0, status: r.status, stderr: r.stderr ?? '', elapsedMs: Date.now() - started };
}

function scpDownload(spec, remoteWin, localPath) {
  const src = String(remoteWin).replace(/\\/g, '/');
  const localAbs = path.resolve(localPath);
  mkdirSync(path.dirname(localAbs), { recursive: true });
  const r = spawnSync('scp', [
    '-P', String(spec.port), '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=accept-new',
    `${spec.target}:${src}`, path.basename(localAbs),
  ], { cwd: path.dirname(localAbs), encoding: 'utf8', timeout: 300000, windowsHide: true });
  return { ok: !r.error && r.status === 0, status: r.status, stderr: r.stderr ?? '' };
}

function readRemoteJson(spec, remotePath) {
  const r = sshExec(spec, `cmd /c type "${remotePath}"`, 30000);
  if (!r.ok) return null;
  try { return JSON.parse(r.stdout.replace(/^\uFEFF/, '')); } catch { return null; }
}

function remoteFileSize(spec, remotePath) {
  const ps = `C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoProfile -Command "(Get-Item -LiteralPath '${remotePath}').Length"`;
  const r = sshExec(spec, ps, 30000);
  const n = Number(String(r.stdout).trim());
  return r.status === 0 && Number.isFinite(n) ? n : null;
}

/** Locale-proof parse of `certutil -hashfile <file> SHA256` output (64-hex line ignoring spaces). */
export function parseCertutilSha256(text) {
  for (const line of String(text || '').split(/\r?\n/)) {
    const compact = line.replace(/\s+/g, '');
    if (/^[0-9a-fA-F]{64}$/.test(compact)) return compact.toLowerCase();
  }
  return null;
}

function remoteFileSha256(spec, remotePath, sizeNow) {
  if (sizeNow === null) return null;
  const r = sshExec(spec, `certutil -hashfile "${remotePath}" SHA256`, 180000);
  if (!r.ok) return null;
  return parseCertutilSha256(r.stdout);
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, ms);
}

function verifyOfficialSignatureOnHost(exePath) {
  const script = [
    `$s = Get-AuthenticodeSignature -LiteralPath '${exePath.replace(/'/g, "''")}'`,
    `if ($s -eq $null -or $s.SignerCertificate -eq $null) { Write-Output 'STATUS=None'; exit 1 }`,
    `Write-Output ($s.Status.ToString() + '|' + $s.SignerCertificate.Subject)`,
  ].join('; ');
  const r = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  const text = String(r.stdout || '').trim();
  const [status, subject = ''] = text.split('|');
  return { status, subject, exitCode: r.status, ok: r.status === 0 && status === 'Valid' && subject.includes('DeepSeek') };
}

export async function run(argv) {
  const spec = hostSpec(process.env, argv['--dest']);
  const skipOfficialInstall = argv['--skip-official-install'] === true;
  const reuseInstallers = argv['--reuse-installers'] === true;
  const stopOnFailure = argv['--no-stop-on-failure'] !== true;
  const onlySteps = argv['--steps'] ? String(argv['--steps']) : null;
  let plan;
  try {
    plan = buildCoexistStepPlan({ skipOfficialInstall, onlySteps });
  } catch (e) {
    fail(e.message);
  }

  const baseUrl = String(argv['--base-url'] ?? DEFAULT_LLM_BASE_URL);
  const model = String(argv['--model'] ?? DEFAULT_LLM_MODEL);
  const apiKey = String(argv['--api-key'] ?? 'local-dummy');
  const stepCtx = { baseUrl, model, apiKey };

  const manualDir = path.join(REPORTS_DIR, 'manual');
  mkdirSync(manualDir, { recursive: true });
  const stamp = timestamp().replace(/[:.]/g, '-');
  const mdFile = path.join(manualDir, `win7-coexistprobe-${stamp}.md`);
  const jsonFile = path.join(manualDir, `win7-coexistprobe-${stamp}.json`);
  const evidenceDir = path.join(manualDir, `win7-coexistprobe-${stamp}-files`);
  mkdirSync(evidenceDir, { recursive: true });

  const tcp = await tcpCheck(spec.bareHost, spec.port, 8000);
  if (!tcp.ok) {
    writeFileSync(jsonFile, JSON.stringify({ ok: false, unreachable: true, tcp }, null, 2) + '\n', 'utf8');
    fail(`Windows 7 host ${spec.target}:${spec.port} unreachable over TCP (${tcp.elapsedMs}ms): ${tcp.error ?? tcp.code}`);
  }

  const defaultOfficial = resolveRepo('.cache', 'official', 'dsh-latest-windows-x64.exe');
  const officialInstaller = argv['--official-installer'] ? path.resolve(String(argv['--official-installer'])) : defaultOfficial;
  const newWin7Installer = argv['--installer'] ? path.resolve(String(argv['--installer'])) : findArtifact();
  const defaultOld = resolveRepo('.cache', 'old-installer-340ec249.exe');
  const oldWin7Installer = argv['--old-installer'] ? path.resolve(String(argv['--old-installer'])) : defaultOld;
  for (const [label, p] of [['official installer', officialInstaller], ['new Win7 installer', newWin7Installer], ['old Win7 installer', oldWin7Installer]]) {
    if (!p || !existsSync(p)) fail(`${label} not found at ${p}`);
  }

  const sig = verifyOfficialSignatureOnHost(officialInstaller);
  if (!sig.ok) fail(`official installer signature verification failed: ${JSON.stringify(sig)} — refusing to pass off unofficial binary as official`);

  const officialSha = await sha256File(officialInstaller);
  const newWin7Sha = await sha256File(newWin7Installer);
  const oldWin7Sha = await sha256File(oldWin7Installer);
  const localSizes = {
    official: statSync(officialInstaller).size,
    newWin7: statSync(newWin7Installer).size,
    oldWin7: statSync(oldWin7Installer).size,
  };

  const state = {
    startedAt: new Date().toISOString(), host: spec, baseUrl, model, plan,
    officialInstallerSha256: officialSha, officialSignature: sig,
    newWin7InstallerSha256: newWin7Sha, oldWin7InstallerSha256: oldWin7Sha,
    officialDownloadUrl: COEXIST_IDENTITY.officialDownloadUrl,
    steps: [], guiSummaries: {}, cleanup: null, stagingRemoved: false,
  };
  const writeReport = (summary = null) => {
    const md = [
      `# Windows 7 official (VxKex-adapted) vs Win7 (no VxKex) coexistence probe — ${stamp}`,
      '',
      `- host: \`${spec.target}:${spec.port}\` (probe staging \`${spec.upDir}\`)`,
      `- official installer: sha256 \`${officialSha}\`, Authenticode \`${sig.status}\` signer \`${sig.subject}\`, URL \`${COEXIST_IDENTITY.officialDownloadUrl}\``,
      `- new Win7 installer sha256: \`${newWin7Sha}\`; old Win7 installer sha256: \`${oldWin7Sha}\``,
      `- model for Win7 agent runs: \`${baseUrl}\` (\`${model}\`)`,
      summary ? `- result: **${summary.ok ? 'PASS' : 'FAIL'}** (passed ${summary.passed}/${summary.totalPlanned}, skipped ${summary.skipped}, cleanupOk=${summary.cleanupOk}, stagingRemoved=${summary.stagingRemoved}, officialLeftInstalled=${summary.officialLeftInstalled})` : '- status: in progress',
      '',
      ...state.steps.map(formatCoexistStepMarkdown),
    ].join('\n');
    writeFileSync(mdFile, md, 'utf8');
    writeFileSync(jsonFile, JSON.stringify({ ...state, summary }, null, 2) + '\n', 'utf8');
  };

  const runRemoteStep = (step, timeoutMs = coexistTimeoutForStep(step)) => {
    const scriptFile = coexistScriptForStep(step);
    const r = sshExec(spec, buildCoexistPsCommand({ upDir: spec.upDir, step, ...stepCtx }), timeoutMs);
    let j = readRemoteJson(spec, `${spec.upDir}\\results\\${step}.json`);
    if (!j) {
      sleepMs(1500);
      j = readRemoteJson(spec, `${spec.upDir}\\results\\${step}.json`);
    }
    const ok = Boolean(j && j.ok === true && r.status === 0);
    return { r, j, ok, scriptFile };
  };

  // Clean prior coexist-probe staging via its own cleanup step if present (restores env, removes our installs/IFEO).
  const upDir = spec.upDir;
  const prevMatrix = `${upDir}\\coexist_matrix.ps1`;
  if (sshExec(spec, `cmd /c if exist "${prevMatrix}" echo PREV_M`, 30000).stdout.includes('PREV_M')) {
    log('previous coexistprobe staging found — running its cleanup-coexist-staging before reset...');
    sshExec(spec, buildCoexistPsCommand({ upDir, step: 'cleanup-coexist-staging', ...stepCtx }), 600000);
  }
  sshExec(spec, `cmd /c if exist "${upDir}" rmdir /s /q "${upDir}"`, 180000);
  sshExec(spec, `mkdir ${spec.dest} ${upDir} ${upDir}\\tmp ${upDir}\\home ${upDir}\\appdata ${upDir}\\localappdata ${upDir}\\out ${upDir}\\in ${upDir}\\results`, 30000);
  const dirList = sshExec(spec, `dir /ad /b ${spec.dest}`, 30000);
  if (!dirList.stdout.toLowerCase().includes('coexist-probe')) fail(`could not create remote staging dir: ${upDir}`);
  writeReport();

  const smokeDir = resolveRepo('tests', 'smoke', 'win7');
  const uploadBuf = (name, buf, remotePath) => {
    const lp = path.join(evidenceDir, 'upload-' + name);
    writeFileSync(lp, buf);
    const up = scpCopy(spec, lp, remotePath);
    if (!up.ok) fail(`upload failed for ${name}: ${up.stderr}`);
  };

  let aborted = false;
  try {
    for (const name of ['ps-common.ps1', 'coexist_common.ps1', 'coexist_sample_runner.ps1', 'coexist_official_setup.ps1', 'coexist_matrix.ps1']) {
      uploadBuf(name, encodeScript(readFileSync(path.join(smokeDir, name), 'utf8'), true), `${upDir}\\${name}`);
    }
    uploadBuf('upgrade_probe_driver.cjs', readFileSync(path.join(smokeDir, 'upgrade_probe_driver.cjs')), `${upDir}\\upgrade_probe_driver.cjs`);
    uploadBuf('local-qwen.patch.yml', Buffer.from(buildOpenAiPatchYaml({ baseUrl, model }), 'utf8'), `${upDir}\\in\\local-qwen.patch.yml`);

    const cacheDir = `${spec.dest}\\coexist-installer-cache`;
    if (reuseInstallers) sshExec(spec, `cmd /c if not exist "${cacheDir}" mkdir "${cacheDir}"`, 30000);
    const upList = [
      ['official installer', officialInstaller, `${upDir}\\in\\official-dsh-installer.exe`, localSizes.official, officialSha, `${cacheDir}\\official-dsh-installer.exe`],
      ['new Win7 installer', newWin7Installer, `${upDir}\\in\\new-win7-installer.exe`, localSizes.newWin7, newWin7Sha, `${cacheDir}\\new-win7-installer.exe`],
      ['old Win7 installer', oldWin7Installer, `${upDir}\\in\\old-win7-installer.exe`, localSizes.oldWin7, oldWin7Sha, `${cacheDir}\\old-win7-installer.exe`],
    ];
    for (const [label, localP, remoteP, expectedSize, expectedSha, cacheP] of upList) {
      const cacheSize = reuseInstallers ? remoteFileSize(spec, cacheP) : null;
      if (reuseInstallers && cacheSize === expectedSize) {
        const rSha = remoteFileSha256(spec, cacheP, cacheSize);
        if (rSha && rSha === expectedSha) {
          const cp = sshExec(spec, `cmd /c copy /Y "${cacheP}" "${remoteP}"`, 180000);
          if (cp.ok && remoteFileSize(spec, remoteP) === expectedSize) {
            log(`reused sha256-verified cached ${label} via local NTFS copy (no network re-upload)`);
            continue;
          }
        }
      }
      log(`uploading ${label} (${expectedSize} bytes)...`);
      const up = scpCopy(spec, localP, remoteP);
      if (!up.ok) fail(`failed to upload ${label}: ${up.stderr}`);
      const rSize = remoteFileSize(spec, remoteP);
      if (rSize !== expectedSize) fail(`${label} upload size mismatch: remote=${rSize} local=${expectedSize}`);
      if (reuseInstallers) sshExec(spec, `cmd /c copy /Y "${remoteP}" "${cacheP}"`, 180000);
    }

    for (const step of plan) {
      const t0 = Date.now();
      const { r, j, ok, scriptFile } = runRemoteStep(step);
      const rec = {
        name: step, script: scriptFile, ok, sshExit: r.status, elapsedMs: Date.now() - t0,
        detail: j && j.detail ? String(j.detail) : (r.error || `no result JSON (stdout=${r.stdout.slice(-300)}, stderr=${r.stderr.slice(-300)})`),
        extra: j ? j.extra : null,
      };
      state.steps.push(rec);
      writeReport();
      log(`${ok ? 'PASS' : 'FAIL'} ${step} (${rec.elapsedMs} ms): ${rec.detail.slice(0, 220)}`);
      if (!ok && stopOnFailure) {
        aborted = true;
        const idx = plan.indexOf(step);
        for (const remaining of plan.slice(idx + 1)) {
          state.steps.push({ name: remaining, ok: false, skipped: true, elapsedMs: 0, detail: 'skipped after earlier step failure (use --no-stop-on-failure to continue)' });
        }
        break;
      }
    }

    // Collect gui-sample JSON files for crisp per-process VxKex / kit module summaries.
    const gdir = sshExec(spec, `cmd /c dir /b "${upDir}\\results\\gui-sample-*.json"`, 30000);
    if (gdir.status === 0) {
      for (const fname of gdir.stdout.split(/\r?\n/).map((s) => s.trim()).filter((s) => s.endsWith('.json'))) {
        const gj = readRemoteJson(spec, `${upDir}\\results\\${fname}`);
        if (gj && gj.apps) {
          state.guiSummaries[fname] = {
            ok: gj.ok,
            apps: gj.apps.map((a) => ({
              name: a.name, expectKind: a.expectKind, ok: a.ok,
              lastMain: a.lastMain, maxRenderers: a.maxRenderers, uniqueWindows: a.uniqueWindows, windowsSeen: a.windowsSeen,
              vxKexSeen: a.vxKexSeen, vxKexModuleCount: Array.isArray(a.vxKexModules) ? a.vxKexModules.length : 0,
              kitFromOwnDir: a.kitFromOwnDir, windowsSample: (a.windowsSeen || []).slice(0, 4),
            })),
          };
        }
      }
    }
  } finally {
    const cRun = runRemoteStep('cleanup-coexist-staging', coexistTimeoutForStep('cleanup-coexist-staging'));
    state.cleanup = {
      name: 'cleanup-coexist-staging', script: 'coexist_matrix.ps1', ok: cRun.ok, sshExit: cRun.r.status,
      elapsedMs: cRun.r.elapsedMs, detail: cRun.j?.detail ?? 'cleanup result missing', extra: cRun.j?.extra ?? null,
    };
    state.steps.push(state.cleanup);
    writeReport();

    // Download screenshots and key JSON state files before removing staging.
    const downloads = [];
    const pngList = sshExec(spec, `cmd /c dir /b "${upDir}\\out\\*.png"`, 30000);
    const remotePngs = pngList.status === 0 ? pngList.stdout.split(/\r?\n/).map((s) => s.trim()).filter((s) => s.toLowerCase().endsWith('.png')) : [];
    for (const png of remotePngs) {
      downloads.push({ file: png, ok: scpDownload(spec, `${upDir}\\out\\${png}`, path.join(evidenceDir, png)).ok });
    }
    for (const rel of ['official-adapt.json', 'official-active-baseline.json', 'official-locations.json', 'results\\gui-sample-coexist-side-by-side.json']) {
      downloads.push({ file: rel, ok: scpDownload(spec, `${upDir}\\${rel}`, path.join(evidenceDir, path.basename(rel))).ok });
    }
    state.downloads = downloads;
    writeReport();

    sshExec(spec, `cmd /c if exist "${upDir}" rmdir /s /q "${upDir}"`, 180000);
    let chk = sshExec(spec, `cmd /c if exist "${upDir}" (echo UP_STILL_EXISTS) else (echo UP_GONE)`, 30000);
    state.stagingRemoved = chk.stdout.includes('UP_GONE');
    if (!state.stagingRemoved) {
      sleepMs(3000);
      sshExec(spec, `cmd /c rmdir /s /q "${upDir}"`, 120000);
      chk = sshExec(spec, `cmd /c if exist "${upDir}" (echo UP_STILL_EXISTS) else (echo UP_GONE)`, 30000);
      state.stagingRemoved = chk.stdout.includes('UP_GONE');
    }
  }

  const functional = state.steps.filter((s) => s.name !== 'cleanup-coexist-staging');
  const executed = functional.filter((s) => !s.skipped);
  const passed = executed.filter((s) => s.ok).length;
  const skipped = functional.filter((s) => s.skipped).length;
  const cd = state.cleanup ? String(state.cleanup.detail || '') : '';
  const officialLeftInstalled = cd.includes('officialLeftInstalled=True');
  const officialShortcutKept = cd.includes('officialDesktopShortcutKept=True');
  const officialDshKept = cd.includes('dshProtocolStillOfficial=True');
  const summary = {
    ok: Boolean(
      !aborted && skipped === 0 && executed.length === plan.length && passed === plan.length
      && state.cleanup?.ok && state.stagingRemoved && officialLeftInstalled && officialShortcutKept && officialDshKept,
    ),
    passed, totalPlanned: plan.length, skipped,
    cleanupOk: Boolean(state.cleanup?.ok), stagingRemoved: state.stagingRemoved,
    officialLeftInstalled, officialShortcutKept, officialDshKept, aborted,
  };
  writeReport(summary);
  log(`win7 coexistprobe summary: ${summary.ok ? 'PASS' : 'FAIL'} (${summary.passed}/${summary.totalPlanned}, officialLeftInstalled=${officialLeftInstalled}) -> ${mdFile.replace(/\\/g, '/')}`);
  return { ok: summary.ok, report: mdFile, jsonReport: jsonFile, summary };
}
