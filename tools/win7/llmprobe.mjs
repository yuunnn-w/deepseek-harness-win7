// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `node tools/cli.mjs win7 llmprobe [--base-url http://192.168.0.112:8080/v1] [--model <id>] [--installer <exe>]`
//
// Real Windows 7 verification against an OpenAI-compatible local model server (default: the user's LAN
// model at http://192.168.0.112:8080/v1, model qwen3.8-flash-next-iq3_s). Uses upstream's documented
// `llm-pi-ai` provider plugin and `--patch` overlay mechanism (no product code changes or fake provider):
//   - overrides `llm-pi-ai` config `providers` with an `openai-completions` route (`baseURL` from --base-url)
//     and points `agent-default-model` at that route and model;
//   - runs on the real Win7 host via SSH with `PATH=C:\Windows\System32;C:\Windows` and isolated
//     `DSH_HOME`/`APPDATA`/`USERPROFILE`/`TEMP` inside `<WIN7_DEST>\llm-probe`;
//   - verifies Win7 reaches `${baseUrl}/models` directly over HTTP, runs `dsh --profile headless` exact-token
//     chat, then a real file-tool canary read (random canary never appears in the prompt), then silent
//     uninstall cleanup (unless --keep-installed is given).
// Writes incremental Markdown/JSON evidence to reports/manual/win7-llmprobe-<stamp>.{md,json}.

import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { fail, log, resolveRepo, sha256File, timestamp } from '../lib/fsx.mjs';
import { REPORTS_DIR } from '../lib/paths.mjs';
import { findArtifact } from '../lib/artifact.mjs';
import { encodeScript, tcpCheck } from './hostprobe.mjs';

export const DEFAULT_LLM_BASE_URL = 'http://192.168.0.112:8080/v1';
export const DEFAULT_LLM_MODEL = 'qwen3.8-flash-next-iq3_s';
export const LLM_CHAT_TOKEN = 'DSH_WIN7_LLM_OK';

/** Build the --patch YAML overlay for llm-pi-ai + agent-default-model (pure, deterministic, unit-tested). */
export function buildOpenAiPatchYaml({ baseUrl, model, apiKeyEnv = 'LOCAL_QWEN_API_KEY' }) {
  if (!baseUrl || !model) fail('buildOpenAiPatchYaml requires baseUrl and model');
  const cleanBase = String(baseUrl).replace(/\/+$/, '');
  const esc = (s) => String(s).replace(/"/g, '\\"');
  return [
    '- id: llm-pi-ai',
    '  config:',
    '    providers:',
    '      local-qwen:',
    '        displayName: Local OpenAI Gateway (win7 llmprobe)',
    `        apiKeyEnv: ${apiKeyEnv}`,
    '        api: openai-completions',
    `        baseURL: "${esc(cleanBase)}"`,
    '        defaultContextWindow: 1048576',
    '        defaultMaxTokens: 8192',
    '        models:',
    `          - id: "${esc(model)}"`,
    `            name: "${esc(model)}"`,
    '            contextWindow: 1048576',
    '',
    '- id: agent-default-model',
    '  config:',
    '    provider: local-qwen',
    `    model: "${esc(model)}"`,
    '',
  ].join('\n');
}

function hostSpec(env = process.env) {
  const rawHost = env.WIN7_HOST ?? '192.168.0.107';
  const user = env.WIN7_USER ?? (rawHost.includes('@') ? rawHost.split('@')[0] : 'azusa');
  const bareHost = rawHost.includes('@') ? rawHost.split('@')[1] : rawHost;
  const port = Number(env.WIN7_PORT ?? 22);
  const dest = env.WIN7_DEST ?? 'D:\\Code\\deepseek-harness-win7-test';
  if (dest.includes(' ')) fail(`WIN7_DEST must not contain spaces: ${dest}`);
  if (!/^D:\\Code\\/i.test(dest)) fail(`WIN7_DEST must live under D:\\Code\\: ${dest}`);
  return { user, bareHost, target: `${user}@${bareHost}`, port, dest };
}

function sshExec(spec, remoteCommand, timeoutMs = 180000) {
  const started = Date.now();
  const r = spawnSync('ssh', [
    '-p', String(spec.port), '-o', 'BatchMode=yes', '-o', `ConnectTimeout=10`,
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

function scpCopy(spec, localPath, remoteWin) {
  const localAbs = path.resolve(localPath);
  const dst = String(remoteWin).replace(/\\/g, '/');
  const r = spawnSync('scp', [
    '-P', String(spec.port), '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=accept-new',
    path.basename(localAbs), `${spec.target}:${dst}`,
  ], { cwd: path.dirname(localAbs), encoding: 'utf8', timeout: 900000, windowsHide: true });
  return { ok: !r.error && r.status === 0, status: r.status, stderr: r.stderr ?? '' };
}

function readRemoteJson(spec, remotePath) {
  const r = sshExec(spec, `cmd /c type "${remotePath}"`, 30000);
  if (!r.ok) return null;
  try { return JSON.parse(r.stdout.replace(/^\uFEFF/, '')); } catch { return null; }
}

function fetchModelsDirect(baseUrl) {
  return new Promise((resolve) => {
    const u = new URL(baseUrl.replace(/\/+$/, '') + '/models');
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(u, { timeout: 15000 }, (res) => {
      let body = '';
      res.on('data', (c) => { if (body.length < 4 * 1024 * 1024) body += c.toString('utf8'); });
      res.on('end', () => {
        let ids = [];
        try { ids = (JSON.parse(body).data || []).map((m) => m.id); } catch { /* non-JSON */ }
        resolve({ ok: res.statusCode === 200 && ids.length > 0, statusCode: res.statusCode, modelIds: ids });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ ok: false, statusCode: null, modelIds: [], error: e.message }));
  });
}

const INSTALL_PS = [
  'param([string]$App, [string]$Installer)',
  '$p = Start-Process -FilePath $Installer -ArgumentList (\'/S /D=\' + $App) -Wait -PassThru -WindowStyle Hidden',
  '$rc = 1',
  'if ($p -ne $null) { $rc = $p.ExitCode }',
  '$main = Join-Path $App \'DeepSeek Harness Win7.exe\'',
  'Write-Output (\'INSTALL_RC=\' + $rc + \' MAIN_EXISTS=\' + (Test-Path $main))',
  'if ($rc -ne 0 -or -not (Test-Path $main)) { exit 1 }',
  'exit 0',
].join('\r\n') + '\r\n';

const RUN_PS = [
  'param([string]$Node, [string]$Driver, [string]$App, [string]$LlmDir, [string]$BaseUrl)',
  '& $Node $Driver $App $LlmDir $BaseUrl',
  'exit $LASTEXITCODE',
].join('\r\n') + '\r\n';

const UNINSTALL_PS = [
  'param([string]$App)',
  '$un = Join-Path $App \'Uninstall DeepSeek Harness Win7.exe\'',
  'if (-not (Test-Path $un)) { Write-Output \'NO_UNINSTALLER\'; exit 1 }',
  'Start-Process -FilePath $un -ArgumentList \'/S\' -WindowStyle Hidden | Out-Null',
  '$deadline = (Get-Date).AddSeconds(90)',
  'while ((Get-Date) -lt $deadline) {',
  '  $mainGone = -not (Test-Path (Join-Path $App \'DeepSeek Harness Win7.exe\'))',
  '  if ($mainGone -and -not (Test-Path $App)) { break }',
  '  Start-Sleep -Milliseconds 500',
  '}',
  '$left = Test-Path $App',
  'Write-Output (\'UNINSTALL_APP_LEFT=\' + $left)',
  'if ($left) { exit 1 }',
  'exit 0',
].join('\r\n') + '\r\n';

export async function run(argv) {
  const spec = hostSpec(process.env);
  const baseUrl = String(argv['--base-url'] ?? DEFAULT_LLM_BASE_URL);
  const model = String(argv['--model'] ?? DEFAULT_LLM_MODEL);
  const apiKey = String(argv['--api-key'] ?? 'local-dummy');
  const keepInstalled = argv['--keep-installed'] === true;
  const skipInstall = argv['--skip-install'] === true;
  const manualDir = path.join(REPORTS_DIR, 'manual');
  mkdirSync(manualDir, { recursive: true });
  const stamp = timestamp().replace(/[:.]/g, '-');
  const mdFile = path.join(manualDir, `win7-llmprobe-${stamp}.md`);
  const jsonFile = path.join(manualDir, `win7-llmprobe-${stamp}.json`);

  const tcp = await tcpCheck(spec.bareHost, spec.port, 8000);
  if (!tcp.ok) {
    writeFileSync(jsonFile, JSON.stringify({ ok: false, unreachable: true, tcp }, null, 2) + '\n', 'utf8');
    fail(`Windows 7 host ${spec.target}:${spec.port} unreachable over TCP (elapsed ${tcp.elapsedMs}ms): ${tcp.error ?? tcp.code}`);
  }

  const installer = argv['--installer'] ? path.resolve(argv['--installer']) : (skipInstall ? null : findArtifact());
  if (!skipInstall && (!installer || !existsSync(installer))) fail('installer not found — pass --installer <path> or --skip-install');
  const installerSha = installer ? await sha256File(installer) : null;

  const state = { startedAt: new Date().toISOString(), host: spec, baseUrl, model, installer, installerSha256: installerSha, steps: [] };
  const writeReport = (summary = null) => {
    const md = [
      `# Windows 7 local OpenAI model probe — ${stamp}`,
      '',
      `- host: \`${spec.target}:${spec.port}\``,
      `- dest: \`${spec.dest}\``,
      `- model endpoint: \`${baseUrl}\`  model: \`${model}\``,
      `- installer: \`${installer ? path.basename(installer) : 'reused (--skip-install)'}\` sha256: \`${installerSha ?? 'n/a'}\``,
      summary ? `- result: **${summary.ok ? 'PASS' : 'FAIL'}**` : '- status: in progress',
      '',
      ...state.steps.flatMap((s) => [`## ${s.name} — ${s.ok ? 'PASS' : 'FAIL'} (${s.elapsedMs ?? 0} ms)`, '', '```', s.text, '```', '']),
    ].join('\n');
    writeFileSync(mdFile, md, 'utf8');
    writeFileSync(jsonFile, JSON.stringify({ ...state, summary }, null, 2) + '\n', 'utf8');
  };
  const record = (name, ok, text, elapsedMs = 0, extra = null) => {
    state.steps.push({ name, ok: Boolean(ok), elapsedMs, text, extra });
    writeReport();
    log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${text.split('\n')[0].slice(0, 200)}`);
  };

  const llmDir = `${spec.dest}\\llm-probe`;
  sshExec(spec, `mkdir ${llmDir} ${llmDir}\\in`);
  const dirCheck = sshExec(spec, `dir /ad /b ${spec.dest}`);
  if (!dirCheck.stdout.toLowerCase().includes('llm-probe')) fail('could not create remote llm-probe directory');

  const installRes = { ok: true, skipped: skipInstall };
  if (!skipInstall) {
    const upInstaller = scpCopy(spec, installer, `${llmDir}\\in\\installer.exe`);
    if (!upInstaller.ok) fail(`failed to upload installer: ${upInstaller.stderr}`);
    const installerRemote = `${llmDir}\\in\\installer.exe`;
    const psLocal = path.join(mkdirSyncTmp(), 'llm-install.ps1');
    writeFileSync(psLocal, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(INSTALL_PS, 'utf8')]));
    scpCopy(spec, psLocal, `${llmDir}\\llm-install.ps1`);
    const r = sshExec(spec, `C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "${llmDir}\\llm-install.ps1" -App "${spec.dest}\\app" -Installer "${installerRemote}"`, 960000);
    installRes.ok = r.status === 0 && r.stdout.includes('MAIN_EXISTS=True');
    installRes.output = r.stdout.trim();
    record('install', installRes.ok, `installer rc=${r.status} ${installRes.output}`, r.elapsedMs);
    if (!installRes.ok) writeReport({ ok: false });
    if (!installRes.ok) return { ok: false, report: mdFile, jsonReport: jsonFile };
  }

  // Upload patch, task files, driver and PowerShell wrappers.
  const stage = resolveRepo('.cache', `llmprobe-${stamp}`);
  mkdirSync(stage, { recursive: true });
  const hostProbe = await fetchModelsDirect(baseUrl);
  const canary = `CANARY_${crypto.randomBytes(8).toString('hex')}`;
  const patchYaml = buildOpenAiPatchYaml({ baseUrl, model });
  const files = [
    { name: 'local-qwen.patch.yml', data: Buffer.from(patchYaml, 'utf8') },
    { name: 'model.txt', data: Buffer.from(model, 'utf8') },
    { name: 'api-key.txt', data: Buffer.from(apiKey, 'utf8') },
    { name: 'canary-expected.txt', data: Buffer.from(canary, 'utf8') },
    { name: 'task-chat.txt', data: Buffer.from(`Reply with exactly this token and nothing else: ${LLM_CHAT_TOKEN}`, 'utf8') },
    { name: 'task-tool.txt', data: Buffer.from('Read the file canary.txt in the current working directory using your available tools. It contains a single canary token. Reply with ONLY that exact token and nothing else.', 'utf8') },
    { name: 'llm_probe_driver.cjs', data: readFileSync(resolveRepo('tests', 'smoke', 'win7', 'llm_probe_driver.cjs')) },
  ];
  for (const f of files) {
    const lp = path.join(stage, f.name);
    writeFileSync(lp, f.data);
    const r = scpCopy(spec, lp, `${llmDir}\\${f.name}`);
    if (!r.ok) fail(`upload failed ${f.name}: ${r.stderr}`);
  }
  for (const [name, body] of [['run-llm-probe.ps1', RUN_PS], ['uninstall-llm.ps1', UNINSTALL_PS]]) {
    const lp = path.join(stage, name);
    writeFileSync(lp, encodeScript(body, true));
    const r = scpCopy(spec, lp, `${llmDir}\\${name}`);
    if (!r.ok) fail(`upload failed ${name}: ${r.stderr}`);
  }

  const appDir = `${spec.dest}\\app`;
  const nodeExe = `${appDir}\\resources\\runtime\\primary-runtime\\dependencies\\node\\bin\\node.exe`;
  const runCmd = `C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "${llmDir}\\run-llm-probe.ps1" -Node "${nodeExe}" -Driver "${llmDir}\\llm_probe_driver.cjs" -App "${appDir}" -LlmDir "${llmDir}" -BaseUrl "${baseUrl}"`;
  log('running local OpenAI model probe on real Win7 (models -> chat -> tool canary)...');
  const runRes = sshExec(spec, runCmd, 900000);
  const remoteJson = readRemoteJson(spec, `${llmDir}\\llm-probe-result.json`);
  const driverOk = runRes.status === 0 && remoteJson && remoteJson.ok === true;
  record(
    'llm-runtime',
    driverOk,
    `ssh exit=${runRes.status} modelsOk=${remoteJson?.models?.ok} chatOk=${remoteJson?.chat?.ok} toolOk=${remoteJson?.tool?.ok} homeIsoOk=${remoteJson?.homeIsolation?.ok}\n` +
      `stdout:\n${runRes.stdout}\n--- driver stderr tail ---\n${(remoteJson?.tool?.stderrTail || '').slice(-4000)}`,
    runRes.elapsedMs,
    { hostModels: hostProbe, remote: remoteJson },
  );

  let uninstallOk = true;
  if (!keepInstalled && !skipInstall) {
    const u = sshExec(spec, `C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "${llmDir}\\uninstall-llm.ps1" -App "${appDir}"`, 150000);
    uninstallOk = u.status === 0 && u.stdout.includes('UNINSTALL_APP_LEFT=False');
    record('uninstall-cleanup', uninstallOk, `exit=${u.status} ${u.stdout.trim()} ${u.stderr.slice(0, 300)}`, u.elapsedMs);
  }

  const summary = { ok: Boolean(installRes.ok && driverOk && uninstallOk) };
  writeReport(summary);
  log(`win7 llmprobe summary: ${summary.ok ? 'PASS' : 'FAIL'} -> ${mdFile.replace(/\\/g, '/')}`);
  return { ok: summary.ok, report: mdFile, jsonReport: jsonFile, summary };
}

function mkdirSyncTmp() {
  const d = resolveRepo('.cache', 'llmprobe-helpers');
  mkdirSync(d, { recursive: true });
  return d;
}
