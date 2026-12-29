// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Derived from kimi-code-win7 (Copyright (c) 2026 kimi-code-win7 contributors, MITNC-1.0).
// `make build [install|app|dist|kit]` — run a declarative recipe from config/build.json.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fail, log, readJson, resolveRepo } from '../lib/fsx.mjs';
import { toolchainPaths } from '../toolchain/prepare.mjs';

/**
 * Directory prepended to build PATH containing ONLY bsdtar copied from System32\tar.exe.
 * Upstream packaging calls `tar -xOzf <D:\...>` with absolute drive-letter paths, which GNU tar
 * (MSYS2 / Git usr/bin) misreads as `host:file` ("Cannot connect to D: resolve failed"). Keeping
 * this directory limited to tar.exe alone ensures bsdtar wins without shadowing GNU find/sort/ls.
 */
export function ensureBsdtarFirstDir() {
  if (process.platform !== 'win32') return null;
  const systemTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  if (!existsSync(systemTar)) return null;
  const dir = resolveRepo('.cache', 'bsdtar-bin');
  const dest = path.join(dir, 'tar.exe');
  mkdirSync(dir, { recursive: true });
  if (!existsSync(dest)) copyFileSync(systemTar, dest);
  return dir;
}

export async function buildVersions() {
  const self = (await readJson(resolveRepo('package.json'))).version;
  const pin = (await readJson(resolveRepo('upstream.json'))).tracking.pin;
  const upstream = pin.replace(/^dsh-v/, '').replace(/-/g, '.');
  return { self, upstream };
}

export function expandSteps(config, name, seen = []) {
  const recipe = config.recipes[name];
  if (!recipe) fail(`unknown build recipe "${name}" (have: ${Object.keys(config.recipes).join(', ')})`);
  if (seen.includes(name)) fail(`build recipe cycle: ${[...seen, name].join(' -> ')}`);
  const steps = [];
  for (const step of recipe) {
    if (step.uses) steps.push(...expandSteps(config, step.uses, [...seen, name]));
    else steps.push(step);
  }
  return steps;
}

export function buildStepEnv(config, versions, stepEnv = {}) {
  const tc = toolchainPaths();
  const bsdtarDir = ensureBsdtarFirstDir();
  const pathParts = [
    ...(bsdtarDir ? [bsdtarDir] : []),
    tc.nodeDir, tc.binDir, tc.pwshDir,
    resolveRepo('compat', 'out'), resolveRepo('vendor', 'win7-redist'),
    process.env.PATH,
  ].filter(Boolean);
  const proxy = process.env.DSH_WIN7_PROXY ?? process.env.https_proxy ?? process.env.HTTPS_PROXY ?? (process.env.GITHUB_ACTIONS === 'true' ? null : 'http://127.0.0.1:7890');
  const env = {
    ...process.env,
    ...config.env,
    ...stepEnv,
    PATH: pathParts.join(path.delimiter),
    npm_execpath: tc.pnpmCjs,
    npm_node_execpath: tc.nodeExe,
    npm_config_store_dir: process.env.npm_config_store_dir ?? resolveRepo('.cache', 'pnpm-store'),
    NODE_EXE: tc.nodeExe,
    DSH_WIN7_COMPAT: '1',
    DSH_WIN7_KIT_DIR: resolveRepo('compat', 'out'),
    DSH_WIN7_ROOT: resolveRepo('.'),
    DSH_WIN7_CLI: resolveRepo('tools', 'cli.mjs'),
    DSH_WIN7_ELECTRON_SOURCE: resolveRepo('.cache', 'electron-patched'),
    DSH_WIN7_YY_OBJ_X86: resolveRepo('vendor', 'yy-thunks', 'objs', 'x86', 'YY_Thunks_for_Win7.obj'),
    DSH_WIN7_TC_NODE: tc.nodeExe,
    DSH_WIN7_TC_PNPM: tc.pnpmCjs,
    DSH_WIN7_VERSION: versions.self,
    DSH_UPSTREAM_VERSION: versions.upstream,
  };
  // Keep local build artifacts inside the workspace (short, space-free path); CI sets this explicitly.
  if (!env.DSH_WIN7_ARTIFACTS_DIR) env.DSH_WIN7_ARTIFACTS_DIR = path.resolve(resolveRepo('.'), '..', 'out', 'build');
  // Node 24's fetch only honours proxy env vars when NODE_USE_ENV_PROXY=1 (or via curl callers).
  if (stepEnv?.DSH_WIN7_USE_PROXY === '1' || config.env?.DSH_WIN7_USE_PROXY === '1') {
    if (proxy) {
      env.https_proxy = proxy;
      env.http_proxy = proxy;
      env.HTTPS_PROXY = proxy;
      env.HTTP_PROXY = proxy;
      env.NODE_USE_ENV_PROXY = '1';
    } else {
      delete env.https_proxy;
      delete env.http_proxy;
      delete env.HTTPS_PROXY;
      delete env.HTTP_PROXY;
      delete env.NODE_USE_ENV_PROXY;
    }
  }
  delete env.DSH_WIN7_USE_PROXY;
  return env;
}

export async function run(argv) {
  const config = await readJson(resolveRepo('config', 'build.json'));
  const name = argv._?.[0] ?? 'dist';
  const recipe = expandSteps(config, name, []);
  const versions = await buildVersions(); cachedCommit = String((await readJson(resolveRepo("upstream.json"))).tracking.commit ?? "").slice(0, 10);
  const tc = toolchainPaths();
  log(`recipe ${name}: ${recipe.length} step(s)`);
  log(`build identity: deepseek-harness-win7 ${versions.self} + upstream ${versions.upstream} (${pinCommitShort()})`);
  for (const step of recipe) {
    const cwd = path.resolve(resolveRepo('.'), step.cwd);
    const env = buildStepEnv(config, versions, step.env ?? {});
    let cmd = step.cmd;
    let shell = false;
    if (cmd[0] === 'node') cmd = [tc.nodeExe, ...cmd.slice(1)];
    else if (cmd[0] === 'pnpm') cmd = [tc.nodeExe, tc.pnpmCjs, ...cmd.slice(1)];
    if (argv['--dry-run']) {
      log(`  (dry-run) [${step.cwd}] ${cmd.join(' ')}`);
      continue;
    }
    log(`\n--- [${step.cwd}] ${cmd.join(' ')}${step.note ? `\n    note: ${step.note}` : ''}`);
    const r = spawnSync(cmd[0], cmd.slice(1), { cwd, env, stdio: 'inherit', shell, windowsHide: false });
    if (r.error) fail(`step failed to start: ${r.error.message}`);
    if (r.status !== 0) fail(`step exited with ${String(r.status ?? r.signal)}: ${step.cmd.join(' ')}\n${step.hint ?? ''}`);
  }
  return { ok: true, recipe: name };
}

let cachedCommit = null;
function pinCommitShort() {
  return cachedCommit ?? 'pin';
}
