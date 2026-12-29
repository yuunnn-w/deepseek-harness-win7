// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `node tools/cli.mjs win7 upgradeprobe [--installer <new.exe>] [--old-installer <previous.exe>] [--dest D:\Code\deepseek-harness-win7-test]`
//
// Real Windows 7 verification of installer upgradeability and full isolation from an official install:
//   - fresh install to the default path (no /D=): asserts it lands at <Programs>\DeepSeek-Harness-win7;
//   - official coexistence: compares ~/.dsh, HKCU/HKLM dsh:// protocol, official uninstall key & guid key,
//     official Electron userData (%APPDATA%\@deepseek-ai\dsh-desktop), official updater cache, official
//     PATH OwnerKey, HKCU Environment Path and desktop/start-menu shortcuts before/after every step
//     (absent official traces are simulated with hash-checked sentinels and removed afterwards);
//   - home/env isolation: shipped home-paths lib + real Cordis subprocess bash child env + real headless
//     model runs (DSH_WIN7_HOME override, ambient official DSH_HOME/DSH_AGENTS_HOME ignored);
//   - PATH command ownership (Software\DeepSeekHarnessWin7\Command), GUI userData/deep-link isolation;
//   - upgrades: same-path repeat install (keeps user files/nested dirs/junction targets inside the install dir,
//     removes obsolete payload, writes the install manifest), relocation upgrade (/D= to a new dir), real previous
//     installer -> new installer in-place custom-path upgrade (incl. legacy OwnerKey migration; the old-phase is
//     generation-aware: legacy 0.1.0 has no shims + old space-containing default dir, modern 0.1.1+ has shims +
//     -win7 default dir), previous default install upgraded via new default installer without duplicating installs;
//   - uninstall leaves official traces and shortcuts identical to baseline, then removes probe sentinels.
// Writes incremental Markdown/JSON evidence to reports/manual/win7-upgradeprobe-<stamp>.{md,json}.

import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { fail, log, resolveRepo, sha256File, timestamp } from '../lib/fsx.mjs';
import { REPORTS_DIR } from '../lib/paths.mjs';
import { findArtifact } from '../lib/artifact.mjs';
import { encodeScript, tcpCheck } from './hostprobe.mjs';
import { buildOpenAiPatchYaml, DEFAULT_LLM_BASE_URL, DEFAULT_LLM_MODEL } from './llmprobe.mjs';

export const WIN7_IDENTITY = Object.freeze({
  Win7AppId: 'dev.deepseek-harness-win7.app',
  Win7Guid: 'e0f68cf3-0f6d-54ca-ae26-44167b38c760',
  OfficialAppId: 'com.deepseek.harness',
  OfficialGuid: '7808434f-469e-5eba-848e-edf64d3b94ce',
  DefaultDirName: 'DeepSeek-Harness-win7',
  OldDefaultDirName: 'DeepSeek Harness Win7',
  ProtocolScheme: 'dsh-win7',
  OfficialProtocol: 'dsh',
  HomeDirName: '.dsh-win7',
  AgentsHomeDirName: '.agents-win7',
  OwnerKeyRel: 'Software\\DeepSeekHarnessWin7\\Command',
  LegacyOwnerKeyRel: 'Software\\DeepSeekHarness\\Command',
  UserDataDirName: 'DeepSeek Harness Win7',
  OfficialUpdaterDirName: '@deepseek-aidsh-desktop-updater',
  Win7UpdaterDirName: 'DeepSeek-Harness-win7-updater',
});

export const UPGRADE_STEPS = Object.freeze([
  'preconditions',
  'default-install',
  'env-isolation',
  'ambient-registry-env',
  'model-home',
  'path-owner',
  'gui-isolation',
  'repeat-upgrade',
  'relocate-upgrade',
  'uninstall-relocated',
  'old-custom-install',
  'old-to-new-custom-upgrade',
  'uninstall-upgraded-custom',
  'old-default-to-new-default-upgrade',
  'final-uninstall-audit',
]);

const OLD_PHASE_STEPS = new Set([
  'old-custom-install',
  'old-to-new-custom-upgrade',
  'uninstall-upgraded-custom',
  'old-default-to-new-default-upgrade',
]);

/** Validate remote staging root safety before any recursive rmdir is ever issued. */
export function assertSafeUpgradePaths({ dest, upDir }) {
  if (typeof dest !== 'string' || typeof upDir !== 'string') throw new Error('dest and upDir must be strings');
  if (/\s/.test(dest) || /\s/.test(upDir)) throw new Error('upgradeprobe remote paths must not contain whitespace');
  if (/[\\/]$/.test(dest)) throw new Error('dest must not end with a path separator: ' + dest);
  if (!/^D:\\Code\\/i.test(dest)) throw new Error(`dest must live under D:\\Code\\: ${dest}`);
  if (/(\.\.|:$|^[/\\])/.test(dest)) throw new Error(`dest must be an absolute normalized Windows path: ${dest}`);
  if (upDir !== `${dest}\\upgrade-probe`) throw new Error(`upDir must be exactly <dest>\\upgrade-probe: ${upDir}`);
  return true;
}

/** Compute ordered functional step plan (cleanup-sentinels is always appended by the runner in finally). */
export function buildStepPlan({ skipOld = false, onlySteps = null } = {}) {
  let plan = UPGRADE_STEPS.filter((s) => !(skipOld && OLD_PHASE_STEPS.has(s)));
  if (onlySteps !== null && onlySteps !== undefined) {
    const wanted = (Array.isArray(onlySteps) ? onlySteps : String(onlySteps).split(',')).map((s) => String(s).trim()).filter(Boolean);
    const unknown = wanted.filter((s) => !UPGRADE_STEPS.includes(s));
    if (unknown.length) throw new Error(`unknown upgradeprobe step(s): ${unknown.join(', ')}`);
    if (skipOld && wanted.some((s) => OLD_PHASE_STEPS.has(s))) throw new Error('--skip-old conflicts with requested old-version steps');
    plan = plan.filter((s) => wanted.includes(s));
  }
  return plan;
}

export function timeoutForStep(step) {
  if (step === 'cleanup-sentinels') return 600000;
  if (step === 'model-home' || step === 'ambient-registry-env') return 900000;
  if (/install|upgrade/.test(step)) return 960000;
  return 480000;
}

export function formatStepMarkdown(step) {
  const lines = [
    `## ${step.name} — ${step.ok ? 'PASS' : step.skipped ? 'SKIP' : 'FAIL'} (${step.elapsedMs ?? 0} ms)`,
    '',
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
  const upDir = `${dest}\\upgrade-probe`;
  assertSafeUpgradePaths({ dest, upDir });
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

export function psCommand(upDir, step, ctx) {
  const psExe = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  return psExe + ' -NoLogo -NoProfile -ExecutionPolicy Bypass -File "' + upDir + '\\upgrade_probe.ps1" -Step "' + step + '" -Root "' + upDir + '" -NewInstaller "' + upDir + '\\in\\new-installer.exe" -OldInstaller "' + upDir + '\\in\\old-installer.exe" -BaseUrl "' + ctx.baseUrl + '" -Model "' + ctx.model + '" -ApiKey "' + ctx.apiKey + '"';
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, ms);
}

export async function run(argv) {
  const spec = hostSpec(process.env, argv['--dest']);
  const skipOld = argv['--skip-old'] === true;
  const onlySteps = argv['--steps'] ? String(argv['--steps']) : null;
  const stopOnFailure = argv['--no-stop-on-failure'] !== true;
  let plan;
  try {
    plan = buildStepPlan({ skipOld, onlySteps });
  } catch (e) {
    fail(e.message);
  }
  const stepCtx = {
    baseUrl: String(argv['--base-url'] ?? DEFAULT_LLM_BASE_URL),
    model: String(argv['--model'] ?? DEFAULT_LLM_MODEL),
    apiKey: String(argv['--api-key'] ?? 'local-dummy'),
  };

  const manualDir = path.join(REPORTS_DIR, 'manual');
  mkdirSync(manualDir, { recursive: true });
  const stamp = timestamp().replace(/[:.]/g, '-');
  const mdFile = path.join(manualDir, `win7-upgradeprobe-${stamp}.md`);
  const jsonFile = path.join(manualDir, `win7-upgradeprobe-${stamp}.json`);
  const evidenceDir = path.join(manualDir, `win7-upgradeprobe-${stamp}-files`);
  mkdirSync(evidenceDir, { recursive: true });

  const tcp = await tcpCheck(spec.bareHost, spec.port, 8000);
  if (!tcp.ok) {
    writeFileSync(jsonFile, JSON.stringify({ ok: false, unreachable: true, tcp }, null, 2) + '\n', 'utf8');
    fail(`Windows 7 host ${spec.target}:${spec.port} unreachable over TCP (${tcp.elapsedMs}ms): ${tcp.error ?? tcp.code}`);
  }

  const installer = argv['--installer'] ? path.resolve(String(argv['--installer'])) : findArtifact();
  if (!installer || !existsSync(installer)) fail('new installer not found — build dist first or pass --installer <exe>');
  const defaultOld = resolveRepo('.cache', 'old-installer-340ec249.exe');
  const oldInstaller = argv['--old-installer']
    ? path.resolve(String(argv['--old-installer']))
    : (existsSync(defaultOld) ? defaultOld : null);
  if (!skipOld && (!oldInstaller || !existsSync(oldInstaller))) {
    fail('old installer not found — pass --old-installer <previous Win7 installer.exe> (or --skip-old for coexistence-only)');
  }

  const installerSha = await sha256File(installer);
  const oldInstallerSha = oldInstaller && !skipOld ? await sha256File(oldInstaller) : null;
  const localNewSize = statSync(installer).size;
  const localOldSize = oldInstaller ? statSync(oldInstaller).size : 0;

  const state = {
    startedAt: new Date().toISOString(),
    host: spec,
    baseUrl: stepCtx.baseUrl,
    model: stepCtx.model,
    skipOld,
    plan,
    installer: path.basename(installer),
    installerSha256: installerSha,
    oldInstaller: oldInstaller ? path.basename(oldInstaller) : null,
    oldInstallerSha256: oldInstallerSha,
    steps: [],
    officialAudit: null,
    cleanup: null,
    stagingRemoved: false,
  };
  const writeReport = (summary = null) => {
    const lines = [
      `# Windows 7 upgrade & official-isolation probe — ${stamp}`,
      '',
      `- host: \`${spec.target}:${spec.port}\` (test root \`${spec.dest}\`, probe staging \`${spec.upDir}\`)`,
      `- new installer: \`${state.installer}\` sha256: \`${installerSha}\``,
      `- old installer: \`${state.oldInstaller ?? 'skipped'}\` sha256: \`${oldInstallerSha ?? 'n/a'}\``,
      `- local model: \`${stepCtx.baseUrl}\` (\`${stepCtx.model}\`)`,
      summary ? `- result: **${summary.ok ? 'PASS' : 'FAIL'}** (passed ${summary.passed}/${summary.totalPlanned} planned steps, skipped ${summary.skipped}, cleanupOk=${summary.cleanupOk}, stagingRemoved=${summary.stagingRemoved})` : '- status: in progress',
      '',
      ...state.steps.map(formatStepMarkdown),
    ];
    writeFileSync(mdFile, lines.join('\n'), 'utf8');
    writeFileSync(jsonFile, JSON.stringify({ ...state, summary }, null, 2) + '\n', 'utf8');
  };

  const runRemoteStep = (step, timeoutMs = timeoutForStep(step)) => {
    const r = sshExec(spec, psCommand(spec.upDir, step, stepCtx), timeoutMs);
    let j = readRemoteJson(spec, `${spec.upDir}\\results\\${step}.json`);
    if (!j) {
      // One retry after short pause in case script host just released the file.
      sleepMs(1500);
      j = readRemoteJson(spec, `${spec.upDir}\\results\\${step}.json`);
    }
    const ok = Boolean(j && j.ok === true && r.status === 0);
    return { r, j, ok };
  };

  // 1. Clean any staging left by a previous interrupted upgradeprobe run (only <dest>\upgrade-probe).
  const upDir = spec.upDir;
  const prevProbe = `${upDir}\\upgrade_probe.ps1`;
  const prevCheck = sshExec(spec, `cmd /c if exist "${prevProbe}" echo PREV_PRESENT`, 30000);
  if (prevCheck.stdout.includes('PREV_PRESENT')) {
    log('previous upgradeprobe staging found — running its cleanup-sentinels before reset...');
    sshExec(spec, `C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "${prevProbe}" -Step cleanup-sentinels -Root "${upDir}" -NewInstaller "${upDir}\\in\\new-installer.exe" -OldInstaller "${upDir}\\in\\old-installer.exe"`, 420000);
  }
  sshExec(spec, `cmd /c if exist "${upDir}" rmdir /s /q "${upDir}"`, 180000);
  sshExec(spec, `mkdir ${spec.dest} ${upDir} ${upDir}\\tmp ${upDir}\\home ${upDir}\\appdata ${upDir}\\localappdata ${upDir}\\out ${upDir}\\in ${upDir}\\results`, 30000);
  const dirList = sshExec(spec, `dir /ad /b ${spec.dest}`, 30000);
  if (!dirList.stdout.toLowerCase().includes('upgrade-probe')) fail(`could not create remote staging dir: ${upDir}`);

  writeReport();

  let aborted = false;
  let cleanupResult = { ok: false };
  try {
    // 2. Upload scripts, payload driver, patch overlay and installers (with remote byte-size verification).
    const uploadBuf = (localName, buf, remotePath) => {
      const lp = path.join(evidenceDir, localName);
      writeFileSync(lp, buf);
      const up = scpCopy(spec, lp, remotePath);
      if (!up.ok) fail(`upload failed for ${localName}: ${up.stderr}`);
    };
    const smokeDir = resolveRepo('tests', 'smoke', 'win7');
    for (const psName of ['ps-common.ps1', 'upgrade_probe.ps1', 'gui_launch.ps1']) {
      uploadBuf(psName, encodeScript(readFileSync(path.join(smokeDir, psName), 'utf8'), true), `${upDir}\\${psName}`);
    }
    uploadBuf('upgrade_probe_driver.cjs', readFileSync(path.join(smokeDir, 'upgrade_probe_driver.cjs')), `${upDir}\\upgrade_probe_driver.cjs`);
    uploadBuf('local-qwen.patch.yml', Buffer.from(buildOpenAiPatchYaml({ baseUrl: stepCtx.baseUrl, model: stepCtx.model }), 'utf8'), `${upDir}\\in\\local-qwen.patch.yml`);

    const upNew = scpCopy(spec, installer, `${upDir}\\in\\new-installer.exe`);
    if (!upNew.ok) fail(`failed to upload new installer: ${upNew.stderr}`);
    const remoteNewSize = remoteFileSize(spec, `${upDir}\\in\\new-installer.exe`);
    if (remoteNewSize !== localNewSize) fail(`new installer upload size mismatch: remote=${remoteNewSize} local=${localNewSize}`);

    if (oldInstaller && !skipOld) {
      const upOld = scpCopy(spec, oldInstaller, `${upDir}\\in\\old-installer.exe`);
      if (!upOld.ok) fail(`failed to upload old installer: ${upOld.stderr}`);
      const remoteOldSize = remoteFileSize(spec, `${upDir}\\in\\old-installer.exe`);
      if (remoteOldSize !== localOldSize) fail(`old installer upload size mismatch: remote=${remoteOldSize} local=${localOldSize}`);
    } else {
      // Script precondition only checks OldInstaller when non-empty; point to new installer as harmless placeholder.
      const linkPs = `C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoProfile -Command "Copy-Item -LiteralPath '${upDir}\\in\\new-installer.exe' -Destination '${upDir}\\in\\old-installer.exe'"`;
      sshExec(spec, linkPs, 120000);
    }

    const executed = [];
    for (const step of plan) {
      const t0 = Date.now();
      const { r, j, ok } = runRemoteStep(step);
      const rec = {
        name: step,
        ok,
        sshExit: r.status,
        elapsedMs: Date.now() - t0,
        detail: j && j.detail ? String(j.detail) : (r.error || `no result JSON (stdout=${r.stdout.slice(-300)}, stderr=${r.stderr.slice(-300)})`),
        extra: j ? j.extra : null,
      };
      state.steps.push(rec);
      executed.push(step);
      writeReport();
      log(`${ok ? 'PASS' : 'FAIL'} ${step} (${rec.elapsedMs} ms): ${rec.detail.slice(0, 220)}`);
      if (!ok && stopOnFailure) {
        aborted = true;
        for (const remaining of plan.slice(plan.indexOf(step) + 1)) {
          state.steps.push({ name: remaining, ok: false, skipped: true, elapsedMs: 0, detail: 'skipped after earlier step failure (use --no-stop-on-failure to continue)' });
        }
        break;
      }
    }

    state.officialAudit = readRemoteJson(spec, `${upDir}\\official-audit.json`);
  } finally {
    // Always attempt remote cleanup-sentinels to restore PATH and remove probe-owned sentinels.
    const cRun = runRemoteStep('cleanup-sentinels', timeoutForStep('cleanup-sentinels'));
    cleanupResult = {
      name: 'cleanup-sentinels',
      ok: cRun.ok,
      sshExit: cRun.r.status,
      elapsedMs: cRun.r.elapsedMs,
      detail: cRun.j?.detail ?? 'cleanup result missing',
      extra: cRun.j?.extra ?? null,
    };
    state.cleanup = cleanupResult;
    state.steps.push(cleanupResult);
    writeReport();

    // Download audit, baseline and screenshots before removing staging.
    const downloads = [];
    for (const rel of ['official-audit.json', 'baseline.json', 'out\\gui-shot-1.png', 'out\\gui-shot-2.png']) {
      const localRel = rel.replace(/^out\\/, '');
      const d = scpDownload(spec, `${upDir}\\${rel}`, path.join(evidenceDir, localRel));
      downloads.push({ remote: rel, ok: d.ok });
    }
    state.downloads = downloads;
    writeReport();

    // Remove staging directory (strictly validated <D:\Code\...\upgrade-probe>) and verify gone.
    sshExec(spec, `cmd /c if exist "${upDir}" rmdir /s /q "${upDir}"`, 180000);
    const chk = sshExec(spec, `cmd /c if exist "${upDir}" (echo UP_STILL_EXISTS) else (echo UP_GONE)`, 30000);
    state.stagingRemoved = chk.stdout.includes('UP_GONE');
    if (!state.stagingRemoved) {
      // Fallback retry after handles close.
      sshExec(spec, `cmd /c rmdir /s /q "${upDir}"`, 120000);
      const chk2 = sshExec(spec, `cmd /c if exist "${upDir}" (echo UP_STILL_EXISTS) else (echo UP_GONE)`, 30000);
      state.stagingRemoved = chk2.stdout.includes('UP_GONE');
    }
  }

  const functionalSteps = state.steps.filter((s) => s.name !== 'cleanup-sentinels');
  const executedFunctional = functionalSteps.filter((s) => !s.skipped);
  const passed = executedFunctional.filter((s) => s.ok).length;
  const skipped = functionalSteps.filter((s) => s.skipped).length;
  const auditOk = !plan.includes('final-uninstall-audit')
    || Boolean(state.officialAudit && (!state.officialAudit.officialBaselineMismatches || state.officialAudit.officialBaselineMismatches.length === 0));
  const summary = {
    ok: Boolean(
      !aborted
      && skipped === 0
      && executedFunctional.length === plan.length
      && passed === plan.length
      && cleanupResult.ok
      && state.stagingRemoved
      && auditOk,
    ),
    passed,
    totalPlanned: plan.length,
    skipped,
    cleanupOk: cleanupResult.ok,
    stagingRemoved: state.stagingRemoved,
    aborted,
  };
  writeReport(summary);
  log(`win7 upgradeprobe summary: ${summary.ok ? 'PASS' : 'FAIL'} (${summary.passed}/${summary.totalPlanned}, cleanupOk=${summary.cleanupOk}, stagingRemoved=${summary.stagingRemoved}) -> ${mdFile.replace(/\\/g, '/')}`);
  return { ok: summary.ok, report: mdFile, jsonReport: jsonFile, summary };
}
