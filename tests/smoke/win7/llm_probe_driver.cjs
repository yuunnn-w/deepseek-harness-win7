// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Runs on target Windows 7 under bundled node.exe:
//   node.exe llm_probe_driver.cjs <appDir> <llmDir> <baseUrl>
// Verifies real LAN OpenAI-compatible model endpoint from Win7 (direct HTTP, no proxy), then runs two
// packaged dsh headless sessions via the exact dsh.cmd payload (main exe with ELECTRON_RUN_AS_NODE=1
// and dsh-desktop-host cli.js) under clean PATH and isolated DSH_HOME/profile directories:
//   1) chat: exact-token model round-trip through llm-pi-ai openai-completions route;
//   2) tool: model calls harness file tool to read canary.txt containing a random token that is never
//      present in the prompt, proving real tool execution on Win7 feeds real results back to the model.
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [appDir, llmDir, baseUrl] = process.argv.slice(2);
const resultPath = path.join(llmDir, 'llm-probe-result.json');
const workDir = path.join(llmDir, 'work');
const homeDir = path.join(llmDir, 'home');
const modelName = fs.readFileSync(path.join(llmDir, 'model.txt'), 'utf8').trim();
const apiKey = fs.readFileSync(path.join(llmDir, 'api-key.txt'), 'utf8').trim();
const chatToken = 'DSH_WIN7_LLM_OK';

for (const d of [
  workDir, homeDir,
  path.join(homeDir, 'appdata'), path.join(homeDir, 'localappdata'), path.join(homeDir, 'tmp'), path.join(llmDir, 'agents-home'),
]) fs.mkdirSync(d, { recursive: true });

const modelUrl = new URL(baseUrl);
const modelHost = modelUrl.hostname;
const canary = fs.readFileSync(path.join(llmDir, 'canary-expected.txt'), 'utf8').trim();
fs.writeFileSync(path.join(workDir, 'canary.txt'), canary, 'utf8');

const report = {
  startedAt: new Date().toISOString(),
  baseUrl,
  model: modelName,
  cleanPath: 'C:\\Windows\\System32;C:\\Windows',
  appDir,
  models: null,
  chat: null,
  tool: null,
  ok: false,
};

function save() {
  fs.writeFileSync(resultPath, JSON.stringify(report, null, 2), 'utf8');
}

function fetchModels() {
  return new Promise((resolve) => {
    const lib = modelUrl.protocol === 'https:' ? https : http;
    const started = Date.now();
    const req = lib.get(new URL(baseUrl.replace(/\/+$/, '') + '/models'), { timeout: 15000 }, (res) => {
      let body = '';
      res.on('data', (chunk) => { if (body.length < 4 * 1024 * 1024) body += chunk.toString('utf8'); });
      res.on('end', () => {
        let ids = [];
        try { ids = (JSON.parse(body).data || []).map((m) => m.id); } catch (e) { /* non-JSON handled by status/parse check */ }
        resolve({
          ok: res.statusCode === 200 && ids.includes(modelName),
          statusCode: res.statusCode,
          modelIds: ids,
          elapsedMs: Date.now() - started,
          bodySample: body.slice(0, 600),
        });
      });
    });
    req.on('timeout', () => req.destroy(new Error('models request timed out')));
    req.on('error', (err) => resolve({ ok: false, statusCode: null, modelIds: [], elapsedMs: Date.now() - started, error: String(err.message || err) }));
  });
}

function runHeadless(taskText) {
  const mainExe = path.join(appDir, 'DeepSeek Harness Win7.exe');
  const cliJs = path.join(appDir, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');
  const patchFile = path.join(llmDir, 'local-qwen.patch.yml');
  const env = {
    ELECTRON_RUN_AS_NODE: '1',
    PATH: 'C:\\Windows\\System32;C:\\Windows',
    SystemRoot: 'C:\\Windows',
    windir: 'C:\\Windows',
    SystemDrive: 'C:',
    COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    USERPROFILE: homeDir,
    HOME: homeDir,
    APPDATA: path.join(homeDir, 'appdata'),
    LOCALAPPDATA: path.join(homeDir, 'localappdata'),
    TEMP: path.join(homeDir, 'tmp'),
    TMP: path.join(homeDir, 'tmp'),
    DSH_HOME: path.join(llmDir, 'official-dsh-home-sentinel'),
    DSH_WIN7_HOME: path.join(llmDir, 'dsh-home'),
    DSH_AGENTS_HOME: path.join(llmDir, 'official-agents-sentinel'),
    DSH_WIN7_AGENTS_HOME: path.join(llmDir, 'agents-home'),
    DSH_WIN7_RESOURCES: path.join(appDir, 'resources'),
    LOCAL_QWEN_API_KEY: apiKey,
    NO_PROXY: `${modelHost},127.0.0.1,localhost`,
    no_proxy: `${modelHost},127.0.0.1,localhost`,
  };
  // Launcher flags (--profile, --patch) must precede headless app flags (--approval-policy) because
  // launcher commander switches to pass-through once an unknown app flag is encountered.
  const args = ['--expose-internals', cliJs, '--profile', 'headless', '--patch', patchFile, '--approval-policy', 'never', '-'];
  const started = Date.now();
  const r = spawnSync(mainExe, args, {
    cwd: workDir, env, input: taskText, encoding: 'utf8', timeout: 240000, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
  });
  return {
    status: r.status,
    signal: r.signal ?? null,
    timedOut: Boolean(r.error && (r.error.code === 'ETIMEDOUT' || r.signal === 'SIGTERM')),
    error: r.error ? String(r.error.message || r.error) : null,
    elapsedMs: Date.now() - started,
    stdout: (r.stdout || '').slice(-8000),
    stderrTail: (r.stderr || '').slice(-12000),
  };
}

(async () => {
  report.models = await fetchModels();
  save();
  console.log(`LLM_PROBE_MODELS ok=${report.models.ok} status=${report.models.statusCode} ids=${JSON.stringify(report.models.modelIds)}`);

  if (report.models.ok) {
    const chatTask = fs.readFileSync(path.join(llmDir, 'task-chat.txt'), 'utf8');
    report.chat = runHeadless(chatTask);
    report.chat.expected = chatToken;
    report.chat.ok = report.chat.status === 0 && !report.chat.timedOut && report.chat.stdout.trim() === chatToken;
    save();
    console.log(`LLM_PROBE_CHAT ok=${report.chat.ok} exit=${report.chat.status} ms=${report.chat.elapsedMs} out=${JSON.stringify(report.chat.stdout.trim())}`);

    const toolTask = fs.readFileSync(path.join(llmDir, 'task-tool.txt'), 'utf8');
    report.tool = runHeadless(toolTask);
    report.tool.expectedCanary = canary;
    report.tool.ok = report.tool.status === 0 && !report.tool.timedOut && report.tool.stdout.trim() === canary;
    save();
    console.log(`LLM_PROBE_TOOL ok=${report.tool.ok} exit=${report.tool.status} ms=${report.tool.elapsedMs} canaryMatched=${report.tool.ok}`);
  }

  const win7HomeDir = path.join(llmDir, 'dsh-home');
  const officialDshSentinel = path.join(llmDir, 'official-dsh-home-sentinel');
  const officialAgentsSentinel = path.join(llmDir, 'official-agents-sentinel');
  const win7HomeEntries = fs.existsSync(win7HomeDir) ? fs.readdirSync(win7HomeDir).length : 0;
  report.homeIsolation = {
    win7HomeDir,
    win7HomeExists: fs.existsSync(win7HomeDir),
    win7HomeEntries,
    officialDshHomeTouched: fs.existsSync(officialDshSentinel),
    officialAgentsHomeTouched: fs.existsSync(officialAgentsSentinel),
  };
  report.homeIsolation.ok = Boolean(
    report.homeIsolation.win7HomeExists
    && report.homeIsolation.win7HomeEntries > 0
    && !report.homeIsolation.officialDshHomeTouched
    && !report.homeIsolation.officialAgentsHomeTouched,
  );
  console.log(`LLM_PROBE_HOME_ISOLATION ok=${report.homeIsolation.ok} win7HomeExists=${report.homeIsolation.win7HomeExists} officialTouched=${report.homeIsolation.officialDshHomeTouched || report.homeIsolation.officialAgentsHomeTouched}`);
  report.ok = Boolean(report.models && report.models.ok && report.chat && report.chat.ok && report.tool && report.tool.ok && report.homeIsolation.ok);
  report.finishedAt = new Date().toISOString();
  save();
  process.exit(report.ok ? 0 : 1);
})();
