// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make win7-hostprobe` / `node tools/cli.mjs win7 hostprobe [action]` — drive a real Windows 7 SP1
// machine over SSH with repeatable, non-destructive steps under D:\Code, recording evidence to
// reports/manual/ after every step (the target host may power off at any time).
//
// Design guarantees:
//  * reachability is checked by BOTH a raw TCP socket connect to SSH port AND an SSH BatchMode exec;
//    if unreachable, exact evidence (commands, exit codes, stderr, socket errors, timestamps) is saved
//    to reports/manual/win7-unreachable-evidence.txt and the run returns ok:false (exit 1) without
//    pretending host tests ran;
//  * remote scripts are uploaded with UTF-8 BOM (.ps1) so Windows PowerShell on Win7 parses UTF-8
//    regardless of the console codepage; scripts use PowerShell 2.0 + .NET 2.0-compatible constructs;
//  * probe child processes run with a sanitized PATH (C:\Windows\System32;C:\Windows only) and isolated
//    APPDATA/LOCALAPPDATA/USERPROFILE/TEMP/DSH_HOME under WIN7_DEST, so preinstalled Node/Python/Git/pwsh
//    on the test machine can never make a broken bundle pass; module lists and Node sharedObjects verify
//    win7fixups.dll and ucrtbase.dll come from inside the installation directory;
//  * GUI runs in interactive Session 1 via a one-shot Scheduled Task (/IT + schtasks /Run), never in SSH
//    Session 0, and cleans up only processes launched from the test install directory.
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fail, log, resolveRepo, sha256File, timestamp } from '../lib/fsx.mjs';
import { REPORTS_DIR } from '../lib/paths.mjs';
import { findArtifact } from '../lib/artifact.mjs';
import { run as kitBuild } from '../kit/build.mjs';
import { run as kitSmoke } from '../kit/smoke.mjs';

export const ALL_STEPS = [
  'preconditions', 'install', 'kit-smoke', 'node', 'python', 'pwsh',
  'posix', 'office', 'terminal', 'sandbox0', 'cli', 'web', 'gui', 'uninstall',
];

const SCRIPT_FILES = [
  { local: 'tests/smoke/win7/probe.ps1', remoteName: 'probe.ps1', psBom: true },
  { local: 'tests/smoke/win7/ps-common.ps1', remoteName: 'ps-common.ps1', psBom: true },
  { local: 'tests/smoke/win7/gui_launch.ps1', remoteName: 'gui_launch.ps1', psBom: true },
  { local: 'tests/smoke/win7/pwsh_probe.ps1', remoteName: 'pwsh_probe.ps1', psBom: true },
  { local: 'tests/smoke/win7/py_probe.py', remoteName: 'py_probe.py', psBom: false },
  { local: 'tests/smoke/win7/node_probe.cjs', remoteName: 'node_probe.cjs', psBom: false },
  { local: 'tests/smoke/win7/terminal_probe.mjs', remoteName: 'terminal_probe.mjs', psBom: false },
  { local: 'tests/smoke/win7/sandbox_probe.mjs', remoteName: 'sandbox_probe.mjs', psBom: false },
];

const STEP_TIMEOUTS_MS = {
  preconditions: 60000,
  install: 960000,
  'kit-smoke': 300000,
  node: 120000,
  python: 360000,
  pwsh: 120000,
  posix: 240000,
  office: 420000,
  terminal: 150000,
  sandbox0: 180000,
  cli: 240000,
  web: 240000,
  gui: 300000,
  uninstall: 180000,
  events: 90000,
};

/** Convert script text to CRLF + UTF-8 BOM (for Windows PowerShell) or plain UTF-8 without BOM. */
export function encodeScript(text, bom) {
  const crlf = String(text).replace(/\r?\n/g, '\r\n');
  const body = Buffer.from(crlf, 'utf8');
  return bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body;
}

export function tcpCheck(host, port, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve({ ...r, elapsedMs: Date.now() - started }); } };
    let sock;
    try {
      sock = net.createConnection({ host, port, timeout: timeoutMs });
    } catch (e) {
      done({ ok: false, error: e.message, code: e.code ?? 'SYNC_ERROR' });
      return;
    }
    sock.on('connect', () => { sock.destroy(); done({ ok: true }); });
    sock.on('timeout', () => { sock.destroy(); done({ ok: false, error: `TCP connect timed out after ${timeoutMs}ms`, code: 'ETIMEDOUT' }); });
    sock.on('error', (err) => { sock.destroy(); done({ ok: false, error: err.message, code: err.code ?? 'TCP_ERROR' }); });
  });
}

function hostSpec(env = process.env) {
  const rawHost = env.WIN7_HOST ?? '192.168.0.107';
  const user = env.WIN7_USER ?? (rawHost.includes('@') ? rawHost.split('@')[0] : 'azusa');
  const bareHost = rawHost.includes('@') ? rawHost.split('@')[1] : rawHost;
  const port = Number(env.WIN7_PORT ?? 22);
  const dest = env.WIN7_DEST ?? 'D:\\Code\\deepseek-harness-win7-test';
  if (dest.includes(' ')) fail(`WIN7_DEST must not contain spaces (NSIS /D= and schtasks /TR): ${dest}`);
  if (!/^D:\\Code\\/i.test(dest)) fail(`WIN7_DEST must live under D:\\Code\\ per test safety policy: ${dest}`);
  return { user, bareHost, target: `${user}@${bareHost}`, port, dest, connectTimeoutSec: Number(env.WIN7_CONNECT_TIMEOUT_SEC ?? 10) };
}

function sshExec(spec, remoteCommand, timeoutMs = 120000) {
  const started = Date.now();
  const args = [
    '-p', String(spec.port),
    '-o', 'BatchMode=yes',
    '-o', `ConnectTimeout=${spec.connectTimeoutSec}`,
    '-o', 'StrictHostKeyChecking=accept-new',
    spec.target,
    remoteCommand,
  ];
  const r = spawnSync('ssh', args, {
    encoding: 'latin1',
    maxBuffer: 64 * 1024 * 1024,
    timeout: timeoutMs,
    windowsHide: true,
  });
  return {
    ok: !r.error && r.status === 0,
    status: r.status,
    signal: r.signal ?? null,
    error: r.error ? r.error.message : null,
    stdout: Buffer.from(r.stdout ?? '', 'latin1').toString('utf8'),
    stderr: Buffer.from(r.stderr ?? '', 'latin1').toString('utf8'),
    command: `ssh ${args.join(' ')}`,
    elapsedMs: Date.now() - started,
  };
}

function scpCopy(spec, localPath, remotePath) {
  const localAbs = path.resolve(localPath);
  const srcName = path.basename(localAbs);
  const dst = String(remotePath).replace(/\\/g, '/');
  const started = Date.now();
  // Default SFTP transport (verified on the target Win7 OpenSSH server); local basename avoids
  // any D:/drive colon being misparsed as user@host, and works with both MSYS and Win32 scp clients.
  const args = [
    '-P', String(spec.port),
    '-o', 'BatchMode=yes',
    '-o', `ConnectTimeout=${spec.connectTimeoutSec}`,
    '-o', 'StrictHostKeyChecking=accept-new',
    srcName, `${spec.target}:${dst}`,
  ];
  const r = spawnSync('scp', args, { cwd: path.dirname(localAbs), encoding: 'utf8', timeout: 1800000, windowsHide: true });
  return {
    ok: !r.error && r.status === 0,
    status: r.status,
    stderr: r.stderr ?? '',
    error: r.error ? r.error.message : null,
    elapsedMs: Date.now() - started,
  };
}

function scpDownload(spec, remotePath, localPath) {
  const src = String(remotePath).replace(/\\/g, '/');
  const localAbs = path.resolve(localPath);
  const dstName = path.basename(localAbs);
  mkdirSync(path.dirname(localAbs), { recursive: true });
  const args = [
    '-P', String(spec.port),
    '-o', 'BatchMode=yes',
    '-o', `ConnectTimeout=${spec.connectTimeoutSec}`,
    '-o', 'StrictHostKeyChecking=accept-new',
    `${spec.target}:${src}`, dstName,
  ];
  const r = spawnSync('scp', args, { cwd: path.dirname(localAbs), encoding: 'utf8', timeout: 300000, windowsHide: true });
  return { ok: !r.error && r.status === 0, status: r.status, stderr: r.stderr ?? '' };
}

function readRemoteUtf8(spec, remoteWinPath) {
  const r = sshExec(spec, `cmd /c type "${remoteWinPath}"`, 60000);
  if (r.status !== 0) return { ok: false, text: '', detail: r.stderr || r.error || `status ${r.status}` };
  const text = String(r.stdout ?? '').replace(/^\uFEFF/, '');
  return { ok: true, text, detail: '' };
}

function localUploadDir() {
  const dir = resolveRepo('.cache', 'hostprobe-upload');
  mkdirSync(dir, { recursive: true });
  return dir;
}

function kitUploadFiles() {
  const dir = resolveRepo('compat', 'out');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.dll') || f === 'kit-smoke.exe').sort().map((f) => path.join(dir, f));
}

export function formatUnreachableEvidence({ spec, tcp, ssh, nowIso, context }) {
  return [
    'deepseek-harness-win7 — Windows 7 host reachability evidence',
    `recorded at (ISO): ${nowIso}`,
    `context: ${context}`,
    `target host: ${spec.target}:${spec.port}  (bare host: ${spec.bareHost})`,
    `test destination dir (not touched when unreachable): ${spec.dest}`,
    '',
    `1) Raw TCP connect to ${spec.bareHost}:${spec.port} (timeout 8000 ms):`,
    `   ok=${tcp.ok} code=${tcp.code ?? 'none'} elapsedMs=${tcp.elapsedMs} error=${tcp.error ?? 'none'}`,
    '',
    '2) SSH BatchMode exec:',
    `   command: ${ssh.command}`,
    `   exit/status: ${ssh.status} signal=${ssh.signal ?? 'none'} spawnError=${ssh.error ?? 'none'} elapsedMs=${ssh.elapsedMs}ms`,
    `   stderr: ${(ssh.stderr || '').trim() || '(empty)'}`,
    `   stdout: ${(ssh.stdout || '').trim() || '(empty)'}`,
    '',
    'Interpretation: host did not accept SSH connections at probe time (powered off / network down).',
    'No files on the target host were created, modified or deleted by this reachability probe.',
    'When the machine is powered on and reachable, run:',
    '   node tools/cli.mjs win7 hostprobe',
    'to execute the full end-to-end Windows 7 verification matrix.',
    '='.repeat(78),
    '',
  ].join('\n');
}

export async function probeReachability(spec, { writeEvidence = true, context = 'win7 hostprobe' } = {}) {
  const tcp = await tcpCheck(spec.bareHost, spec.port, 8000);
  // Note: use bare `ver` rather than `cmd /c ver` — Windows OpenSSH over MSYS/wrapped ssh can mangle
  // trailing bare token as `ver"`; `ver` alone is handled directly by the remote cmd shell cleanly.
  const ssh = tcp.ok
    ? sshExec(spec, 'ver', 30000)
    : { ok: false, status: null, signal: null, error: `skipped SSH because TCP ${spec.port} connect failed`, stdout: '', stderr: '', command: `ssh -p ${spec.port} ${spec.target} ver`, elapsedMs: 0 };
  const reachable = tcp.ok && ssh.ok;
  const manualDir = path.join(REPORTS_DIR, 'manual');
  mkdirSync(manualDir, { recursive: true });
  let evidenceFile = null;
  if (writeEvidence) {
    const nowIso = new Date().toISOString();
    if (reachable) {
      evidenceFile = path.join(manualDir, 'win7-reachable-evidence.txt');
      writeFileSync(evidenceFile, [
        `Windows 7 host reachable check — ${nowIso}`,
        `host ${spec.target}:${spec.port}`,
        `TCP connect ok=${tcp.ok} elapsedMs=${tcp.elapsedMs}`,
        `SSH 'ver' ok=${ssh.ok} status=${ssh.status} elapsedMs=${ssh.elapsedMs}`,
        `stdout: ${ssh.stdout.trim()}`,
        '',
      ].join('\n'), 'utf8');
    } else {
      evidenceFile = path.join(manualDir, 'win7-unreachable-evidence.txt');
      const block = formatUnreachableEvidence({ spec, tcp, ssh, nowIso, context });
      writeFileSync(evidenceFile, `${block}\n`, 'utf8');
      // Also keep an append-only history of all probes over time.
      const hist = path.join(manualDir, 'win7-reachability-history.log');
      writeFileSync(hist, block, { flag: 'a' });
    }
  }
  return { reachable, tcp, ssh, evidenceFile };
}

async function pushAll(spec, installer) {
  const steps = [];
  const record = (name, ok, detail) => {
    steps.push({ name, ok, detail });
    if (!ok) fail(`push step "${name}" failed: ${detail}`);
    log(`push ${name}: ok (${detail})`);
  };

  // Plain unquoted mkdir works reliably over OpenSSH cmd shell (paths have no spaces by policy).
  // `mkdir` returns 1 when directories already exist, so verify actual directory listing rather than exit code alone.
  const mk = sshExec(spec, `mkdir ${spec.dest} ${spec.dest}\\in ${spec.dest}\\kit ${spec.dest}\\out ${spec.dest}\\results ${spec.dest}\\tmp`);
  const ls = sshExec(spec, `dir /ad /b ${spec.dest}`);
  const names = new Set(String(ls.stdout ?? '').split(/\r?\n/).map((s) => s.trim().toLowerCase()).filter(Boolean));
  const dirsReady = ls.status === 0 && names.has('in') && names.has('kit') && names.has('results') && names.has('out');
  record('mkdir-remote', dirsReady, dirsReady
    ? `in/kit/out/results verified present (mkdir rc=${mk.status ?? '?'})`
    : `mkdir rc=${mk.status} err=${mk.stderr || ''} dir rc=${ls.status} out=${(ls.stdout || '').slice(0, 200)}`);

  await kitBuild({});
  await kitSmoke({});
  for (const f of kitUploadFiles()) {
    const dst = `${spec.dest}\\kit\\${path.basename(f)}`;
    const r = scpCopy(spec, f, dst);
    if (!r.ok) record(`scp-kit-${path.basename(f)}`, false, r.stderr || r.error || `status ${r.status}`);
  }
  record('upload-kit', true, `${kitUploadFiles().length} kit files -> ${spec.dest}\\kit`);

  const stageDir = localUploadDir();
  for (const item of SCRIPT_FILES) {
    const localPath = resolveRepo(...item.local.split('/'));
    const text = fsReadText(localPath);
    const out = path.join(stageDir, item.remoteName);
    writeFileSync(out, encodeScript(text, item.psBom));
    const dst = `${spec.dest}\\${item.remoteName}`;
    const r = scpCopy(spec, out, dst);
    if (!r.ok) record(`scp-${item.remoteName}`, false, r.stderr || r.error || `status ${r.status}`);
  }
  record('upload-scripts', true, `${SCRIPT_FILES.length} scripts uploaded (ps1 with UTF-8 BOM)`);

  if (installer) {
    log(`uploading installer ${installer} (several hundred MB over LAN — may take a few minutes)...`);
    const r = scpCopy(spec, installer, `${spec.dest}\\in\\installer.exe`);
    record('upload-installer', r.ok, r.ok ? `uploaded in ${(r.elapsedMs / 1000).toFixed(1)}s` : (r.stderr || r.error || `status ${r.status}`));
  }
  return steps;
}

function fsReadText(p) { return readFileSync(p, 'utf8'); }

export async function run(argv) {
  const spec = hostSpec(process.env);
  const explicitAction = argv._?.[0];
  const hasStepFlags = Boolean(argv['--step'] || argv['--steps']);
  const action = explicitAction ?? (hasStepFlags ? 'run' : 'all');
  const manualDir = path.join(REPORTS_DIR, 'manual');

  if (action === 'reachability' || action === 'check') {
    const r = await probeReachability(spec, { context: `hostprobe ${action}` });
    if (!r.reachable) {
      log(`Windows 7 host ${spec.target}:${spec.port} is UNREACHABLE — evidence written to ${r.evidenceFile}`);
      return { ok: false, unreachable: true, evidenceFile: r.evidenceFile };
    }
    log(`Windows 7 host ${spec.target}:${spec.port} is reachable via TCP and SSH.`);
    if (action === 'check') {
      const facts = sshExec(spec, 'cmd /c "ver & echo arch=%PROCESSOR_ARCHITECTURE% & wmic os get Caption,Version,ServicePackMajorVersion,OSArchitecture /format:list"');
      log(facts.stdout);
      return { ok: facts.ok, facts: facts.stdout, evidenceFile: r.evidenceFile };
    }
    return { ok: true, evidenceFile: r.evidenceFile };
  }

  const stamp = timestamp().replace(/[:.]/g, '-');
  const mdFile = path.join(manualDir, `win7-hostprobe-${stamp}.md`);
  const jsonFile = path.join(manualDir, `win7-hostprobe-${stamp}.json`);
  const sections = [];
  const stepResults = [];

  const installerArg = argv['--installer'] ? resolveRepo(argv['--installer']) : null;
  const installer = installerArg ?? (action === 'all' || action === 'push' || argv['--upload-installer'] ? findArtifact() : null);
  const installerSha = installer && existsSync(installer) ? await sha256File(installer) : null;

  const writeReport = (summary = null) => {
    mkdirSync(manualDir, { recursive: true });
    const lines = [
      `# Windows 7 host probe — ${stamp}`,
      '',
      `- host: \`${spec.target}:${spec.port}\``,
      `- dest: \`${spec.dest}\``,
      `- installer: \`${installer ? path.basename(installer) : 'none (reusing already-uploaded payload)'}\` sha256: \`${installerSha ?? 'unknown'}\``,
      `- generated: \`${timestamp()}\``,
      summary ? `- result: **${summary.ok ? 'PASS' : 'FAIL'}** (${summary.passed}/${summary.total} steps passed)` : '- status: in progress (report written incrementally after every step)',
      '',
    ];
    for (const s of sections) {
      lines.push(`## ${s.name} — ${s.ok ? 'PASS' : 'FAIL'} (${s.elapsedMs ?? 0} ms)`, '', '```', String(s.text).trimEnd(), '```', '');
    }
    writeFileSync(mdFile, lines.join('\n'), 'utf8');
    writeFileSync(jsonFile, JSON.stringify({
      generatedAt: new Date().toISOString(), host: spec, installer, installerSha256: installerSha,
      summary, stepResults, sections: sections.map((s) => ({ name: s.name, ok: s.ok, elapsedMs: s.elapsedMs, text: s.text })),
    }, null, 2) + '\n', 'utf8');
  };

  const pushSections = [];
  if (action === 'all' || action === 'push' || argv['--with-push']) {
    const pre = await probeReachability(spec, { context: 'before hostprobe push' });
    writeFileSync(mdFile, `# Windows 7 host probe — ${stamp}\n\nreachability before push: ${pre.reachable}\n`);
    if (!pre.reachable) {
      sections.push({ name: 'reachability', ok: false, elapsedMs: pre.tcp.elapsedMs, text: `Host unreachable. Evidence: ${pre.evidenceFile}\nTCP: ${JSON.stringify(pre.tcp)}\nSSH: ${pre.ssh.stderr || pre.ssh.error || pre.ssh.status}` });
      writeReport({ ok: false, passed: 0, total: 1 });
      log(`host unreachable — evidence: ${pre.evidenceFile}`);
      return { ok: false, unreachable: true, evidenceFile: pre.evidenceFile, report: mdFile };
    }
    try {
      await pushAll(spec, installer);
      sections.push({ name: 'push', ok: true, elapsedMs: 0, text: `Uploaded kit, scripts and ${installer ? 'installer' : '(no installer)'} to ${spec.dest}` });
    } catch (e) {
      sections.push({ name: 'push', ok: false, elapsedMs: 0, text: String(e.message) });
      writeReport({ ok: false, passed: 0, total: 1 });
      return { ok: false, report: mdFile };
    }
    void pushSections;
    writeReport();
    if (action === 'push') return { ok: true, report: mdFile, sections: sections.length };
  }

  let requested = ALL_STEPS;
  if (argv['--steps']) requested = String(argv['--steps']).split(',').map((s) => s.trim()).filter(Boolean);
  else if (argv['--step']) requested = [String(argv['--step'])];
  if (argv['--events']) requested = [...requested, 'events'];

  for (const step of requested) {
    if (step !== 'events' && !ALL_STEPS.includes(step)) fail(`unknown step "${step}" (valid: ${ALL_STEPS.join(', ')}, events)`);
    const timeoutMs = Number(argv['--timeout-ms'] ?? STEP_TIMEOUTS_MS[step] ?? 180000) + 60000;
    const psArgs = step === 'events'
      ? `cmd /c wevtutil qe Application /q:"*[System[Provider[@Name='Application Error']]]" /c:20 /f:text`
      : `C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "${spec.dest}\\probe.ps1" -Step ${step} -Root "${spec.dest}"`;
    log(`\n>>> running step on Win7: ${step}`);
    const r = sshExec(spec, psArgs, timeoutMs);

    // Read back structured per-step JSON written on the target for ground-truth verdict.
    let stepJson = null;
    if (step !== 'events') {
      const jf = readRemoteUtf8(spec, `${spec.dest}\\results\\${step}.json`);
      if (jf.ok && jf.text.trim()) {
        try { stepJson = JSON.parse(jf.text); } catch (e) { log(`warning: could not parse remote result JSON for ${step}: ${e.message}`); }
      }
    }
    const passed = step === 'events' ? true : (stepJson ? stepJson.ok === true : r.ok);
    const detail = stepJson?.detail ?? `exit=${r.status} error=${r.error ?? 'none'}`;
    sections.push({
      name: step,
      ok: passed,
      elapsedMs: r.elapsedMs,
      text: [
        `verdict: ${passed ? 'PASS' : 'FAIL'} — ${detail}`,
        `ssh exit=${r.status} signal=${r.signal ?? 'none'} spawnError=${r.error ?? 'none'}`,
        stepJson ? `remote JSON: ${JSON.stringify(stepJson.extra ?? stepJson, null, 2).slice(0, 12000)}` : '',
        '--- stdout ---',
        r.stdout.slice(0, 16000),
        '--- stderr ---',
        r.stderr.slice(0, 8000),
      ].join('\n'),
    });
    stepResults.push({ name: step, ok: passed, detail, exit: r.status, resultJson: stepJson });

    // Fetch GUI screenshots for visual evidence and reference them from the Markdown report.
    if (step === 'gui' && passed) {
      const shotDir = path.join(manualDir, `win7-hostprobe-${stamp}-shots`);
      for (const sname of ['gui-shot-1.png', 'gui-shot-2.png']) {
        const dl = scpDownload(spec, `${spec.dest}\\out\\${sname}`, path.join(shotDir, sname));
        if (dl.ok) sections[sections.length - 1].text += `\n\nscreenshot saved locally: reports/manual/win7-hostprobe-${stamp}-shots/${sname}\n`;
      }
    }
    writeReport();
  }

  const stepRows = stepResults.filter((s) => s.name !== 'events');
  const passedCount = stepRows.filter((s) => s.ok).length;
  const summary = { ok: stepRows.length > 0 && passedCount === stepRows.length, passed: passedCount, total: stepRows.length };
  writeReport(summary);
  log(`\nhostprobe summary: ${summary.passed}/${summary.total} step(s) passed -> ${mdFile.replace(/\\/g, '/')}`);
  return { ok: summary.ok, ...summary, report: mdFile, jsonReport: jsonFile, stepResults };
}
