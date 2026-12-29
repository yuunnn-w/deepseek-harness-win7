// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Runs on target Windows 7 under the installed Electron main exe (ELECTRON_RUN_AS_NODE=1):
//   "DeepSeek Harness Win7.exe" upgrade_probe_driver.cjs <appDir> <argsJson> <outJson>
// Verifies shipped code directly (no mocks):
//   1. @deepseek-ai/dsh-home-paths lib inside app.asar resolves isolated homes from DSH_WIN7_HOME /
//      DSH_WIN7_AGENTS_HOME (dedicated DSH_WIN7_* wins; DSH_HOME equal to persistent registry DSH_HOME
//      is ignored in favor of ~/.dsh-win7; explicit per-process DSH_HOME differing from registry is honored);
//   2. real Cordis LocalSubprocessRuntime spawn (childEnv) resolves bundled bash.exe from install dir and
//      exports isolated DSH_HOME / DSH_AGENTS_HOME / DSH_WIN7_COMPAT to child shells after DSH_* scrub,
//      while honoring explicit per-call env overrides.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const [appDir, argsFile, outFile] = process.argv.slice(2);
const args = JSON.parse(fs.readFileSync(argsFile, 'utf8'));
const norm = (s) => String(s == null ? '' : s).replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
const normBare = (s) => String(s == null ? '' : s).trim().replace(/[\\/]/g, '').toLowerCase();

function countFilesRecursive(dir) {
  let total = 0;
  if (!fs.existsSync(dir)) return 0;
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) total += 1;
    }
  };
  walk(dir);
  return total;
}

function dirDigest(dir) {
  if (!fs.existsSync(dir)) return '__ABSENT__';
  const rows = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const rel = path.relative(dir, full).replace(/\\/g, '/');
        const hash = require('node:crypto').createHash('sha256').update(fs.readFileSync(full)).digest('hex');
        rows.push(rel + '|' + fs.statSync(full).size + '|' + hash);
      }
    }
  };
  walk(dir);
  rows.sort();
  return rows.length ? rows.join('\n') : '__EMPTY_DIR__';
}

async function runModelMode(appDir, args, outFile) {
  const mainExe = path.join(appDir, 'DeepSeek Harness Win7.exe');
  const cliJs = path.join(appDir, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');
  for (const d of [args.workDir, args.userProfileDir, args.appDataDir, args.localAppDataDir, path.join(args.workDir, 'tmp')]) {
    fs.mkdirSync(d, { recursive: true });
  }
  const beforeDsh = dirDigest(args.officialDshHomeDir);
  const beforeAgents = dirDigest(args.officialAgentsHomeDir);
  const modelUrl = new URL(args.baseUrl);
  const env = {
    ELECTRON_RUN_AS_NODE: '1',
    PATH: 'C:\\Windows\\System32;C:\\Windows',
    SystemRoot: 'C:\\Windows',
    windir: 'C:\\Windows',
    SystemDrive: 'C:',
    COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    USERPROFILE: args.userProfileDir,
    HOME: args.userProfileDir,
    APPDATA: args.appDataDir,
    LOCALAPPDATA: args.localAppDataDir,
    TEMP: path.join(args.workDir, 'tmp'),
    TMP: path.join(args.workDir, 'tmp'),
    DSH_HOME: args.childDshHomeValue ? args.childDshHomeValue : args.officialDshHomeDir,
    DSH_AGENTS_HOME: args.officialAgentsHomeDir,
    DSH_WIN7_RESOURCES: path.join(appDir, 'resources'),
    LOCAL_QWEN_API_KEY: args.apiKey,
    NO_PROXY: modelUrl.hostname + ',127.0.0.1,localhost',
    no_proxy: modelUrl.hostname + ',127.0.0.1,localhost',
  };
  if (args.dshWin7HomeOverride) env.DSH_WIN7_HOME = args.dshWin7HomeOverride;
  if (args.dshWin7AgentsOverride) env.DSH_WIN7_AGENTS_HOME = args.dshWin7AgentsOverride;
  if (args.unsetOfficialHomeEnv === true) {
    delete env.DSH_HOME;
    delete env.DSH_AGENTS_HOME;
  }

  const r = spawnSync(mainExe, ['--expose-internals', cliJs, '--profile', 'headless', '--patch', args.patchFile, '--approval-policy', 'never', '-'], {
    cwd: args.workDir, env, input: args.promptText, encoding: 'utf8', timeout: 240000, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
  });
  const outText = (r.stdout || '').trim();
  const homeCount = countFilesRecursive(args.expectedHomeDir);
  const afterDsh = dirDigest(args.officialDshHomeDir);
  const afterAgents = dirDigest(args.officialAgentsHomeDir);
  const checks = {
    exitCodeZero: r.status === 0 && !r.error,
    exactTokenStdout: outText === args.expectedToken,
    win7HomeWritten: homeCount > 0,
    dotDshNotCreated: !fs.existsSync(path.join(args.userProfileDir, '.dsh')),
    win7DefaultNotCreatedWhenExpected: args.expectWin7DefaultNotCreated !== true || !fs.existsSync(path.join(args.userProfileDir, '.dsh-win7')),
    officialDshHomeUntouched: beforeDsh === afterDsh,
    officialAgentsHomeUntouched: beforeAgents === afterAgents,
  };
  const ok = Object.keys(checks).every((k) => checks[k]);
  const report = {
    ok,
    checks,
    expectedHomeDir: args.expectedHomeDir,
    homeFileCount: homeCount,
    status: r.status,
    error: r.error ? String(r.error.message || r.error) : null,
    stdoutSample: outText.slice(-500),
    stderrTail: (r.stderr || '').slice(-2000),
    finishedAt: new Date().toISOString(),
  };
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2), 'utf8');
  process.exit(ok ? 0 : 1);
}

(async () => {
  if (process.argv[5] === 'model') {
    await runModelMode(appDir, args, outFile);
    return;
  }
  const report = {
    ok: false,
    checks: {},
    childEnv: null,
    explicitChild: null,
    bashPath: null,
    errors: [],
  };
  const check = (name, cond, detail) => {
    report.checks[name] = { ok: Boolean(cond), detail };
    if (!cond) report.errors.push(name + ': ' + String(detail).slice(0, 400));
  };

  try {
    const base = path.join(appDir, 'resources', 'app.asar', 'dsh', 'node_modules');
    const hpUrl = pathToFileURL(path.join(base, '@deepseek-ai', 'dsh-home-paths', 'lib', 'index.js')).href;
    const hp = await import(hpUrl);

    check('processDshWin7Compat', process.env.DSH_WIN7_COMPAT === '1', 'DSH_WIN7_COMPAT=' + process.env.DSH_WIN7_COMPAT);
    check('defaultDshHome', norm(hp.defaultDshHome()) === norm(args.expectedDefaultHome),
      hp.defaultDshHome() + ' expected ' + args.expectedDefaultHome);
    check('defaultAgentsHome', norm(hp.defaultAgentsHome()) === norm(args.expectedDefaultAgentsHome),
      hp.defaultAgentsHome() + ' expected ' + args.expectedDefaultAgentsHome);
    check('emptyEnvDictUsesDefaultHome', norm(hp.resolveDshHome(undefined, {})) === norm(args.expectedDefaultHome),
      hp.resolveDshHome(undefined, {}) + ' expected ' + args.expectedDefaultHome);
    check('dedicatedWin7EnvBeatsOfficialInDict', norm(hp.resolveDshHome(undefined, { DSH_HOME: args.sentinelOfficialHome, DSH_WIN7_HOME: args.expectedHome })) === norm(args.expectedHome),
      'win7 home dict expected ' + args.expectedHome);
    check('processDshEnvDictHonoredInPureFn', norm(hp.resolveDshHome(undefined, { DSH_HOME: args.explicitEnvHome })) === norm(args.explicitEnvHome),
      hp.resolveDshHome(undefined, { DSH_HOME: args.explicitEnvHome }) + ' expected ' + args.explicitEnvHome);
    check('emptyAgentsEnvDictUsesDefault', norm(hp.resolveAgentsHome(undefined, {})) === norm(args.expectedDefaultAgentsHome),
      hp.resolveAgentsHome(undefined, {}) + ' expected ' + args.expectedDefaultAgentsHome);
    check('dedicatedAgentsEnvBeatsOfficialInDict', norm(hp.resolveAgentsHome(undefined, { DSH_AGENTS_HOME: args.sentinelOfficialAgents, DSH_WIN7_AGENTS_HOME: args.expectedAgentsHome })) === norm(args.expectedAgentsHome),
      'win7 agents dict expected ' + args.expectedAgentsHome);
    check('processAgentsEnvDictHonoredInPureFn', norm(hp.resolveAgentsHome(undefined, { DSH_AGENTS_HOME: args.explicitEnvAgents })) === norm(args.explicitEnvAgents),
      hp.resolveAgentsHome(undefined, { DSH_AGENTS_HOME: args.explicitEnvAgents }) + ' expected ' + args.explicitEnvAgents);
    check('explicitConfiguredHomeWins', norm(hp.resolveDshHome(args.explicitConfiguredHome)) === norm(args.explicitConfiguredHome),
      hp.resolveDshHome(args.explicitConfiguredHome));
    check('displayLabelsWork', typeof hp.dshHomeDisplay(hp.resolveDshHome()) === 'string'
      && typeof hp.agentsHomeDisplay(hp.resolveAgentsHome()) === 'string', 'display labels returned strings');

    const cordisUrl = pathToFileURL(path.join(base, '@deepseek-ai', 'cordis', 'lib', 'index.js')).href;
    const subUrl = pathToFileURL(path.join(base, '@deepseek-ai', 'dsh-subprocess-local', 'lib', 'index.js')).href;
    const cordis = await import(cordisUrl);
    const subMod = await import(subUrl);
    const ctx = new cordis.Context();
    const handles = [];
    try {
      ctx.plugin(subMod.default);
      await new Promise((r) => setTimeout(r, 300));
      const rt = ctx.get('subprocess');
      check('subprocessServicePresent', Boolean(rt) && typeof rt.spawn === 'function', 'subprocess service');

      const bashPath = await rt.resolveExecutable('bash.exe', {});
      report.bashPath = bashPath;
      check('bashResolvedFromInstall', norm(bashPath).indexOf(norm(appDir) + '\\') === 0, bashPath);

      const probeCmd = 'printf "%s|%s|%s" "$DSH_HOME" "$DSH_AGENTS_HOME" "$DSH_WIN7_COMPAT"';
      const runBash = async (envExtra) => {
        const h = rt.spawn({
          argv: ['bash.exe', '-c', probeCmd],
          cwd: args.workDir,
          stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
          graceMs: 10000,
          env: envExtra || {},
        });
        handles.push(h);
        let out = '';
        let err = '';
        if (h.stdout) h.stdout.on('data', (d) => { out += d.toString('utf8'); });
        if (h.stderr) h.stderr.on('data', (d) => { err += d.toString('utf8'); });
        const done = await h.done;
        return { exitCode: done.exitCode, stdout: out.trim(), stderr: err.slice(0, 1000) };
      };
      const decodePipe = (stdout) => {
        const s = String(stdout || '').trim();
        if (!s) return [];
        const parts = s.split('|').map((x) => x.trim());
        return parts.length === 3 ? parts : [];
      };

      const amb = await runBash({});
      const ambLines = decodePipe(amb.stdout);
      report.childEnv = { raw: amb, decoded: ambLines };
      check('childBashExit0', amb.exitCode === 0, 'exit=' + amb.exitCode + ' err=' + amb.stderr);
      check('childBashHomeIsolated', ambLines.length >= 1 && normBare(ambLines[0]) === normBare(args.expectedChildHome),
        JSON.stringify(ambLines) + ' expected ' + args.expectedChildHome);
      check('childBashAgentsHomeIsolated', ambLines.length >= 2 && normBare(ambLines[1]) === normBare(args.expectedChildAgentsHome),
        JSON.stringify(ambLines) + ' expected ' + args.expectedChildAgentsHome);
      check('childBashCompatFlagSet', ambLines.length >= 3 && ambLines[2] === '1',
        JSON.stringify(ambLines));

      const exp = await runBash({ DSH_HOME: args.explicitChildHome });
      const expLines = decodePipe(exp.stdout);
      report.explicitChild = { raw: exp, decoded: expLines };
      check('explicitChildDshHomeHonored', exp.exitCode === 0 && expLines.length >= 1 && normBare(expLines[0]) === normBare(args.explicitChildHome),
        JSON.stringify(expLines) + ' expected ' + args.explicitChildHome);
    } finally {
      for (const h of handles) {
        try { h.terminate(); } catch (e) { /* already exited */ }
      }
    }
  } catch (e) {
    report.errors.push('exception: ' + (e && e.stack ? String(e.stack).slice(0, 1500) : String(e)));
  }

  report.dshHomeFileCount = countFilesRecursive(args.expectedHome);
  report.finishedAt = new Date().toISOString();
  report.ok = report.errors.length === 0;
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2), 'utf8');
  process.exit(report.ok ? 0 : 1);
})();
