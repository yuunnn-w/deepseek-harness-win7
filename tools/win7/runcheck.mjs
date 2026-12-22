// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make win7 runcheck` — prove that the images we edited still load and run.
//
// The static gates (win7 graph, win7 depends) read tables; they cannot see the failure mode that
// matters most for an import rewrite: an image whose import directory is well-formed and whose names
// all exist, but whose arrays moved, so every call site now reaches a different function. That shows
// up as a loader status code, not as an unresolved name. Measured on 2026-12-22: an image where the
// descriptor tables were byte-for-byte identical but placed at a new address refuses to load.
//
// So: run the binaries we touched, on the build host, in the package directory. `exec` probes must
// print what they are expected to print; `alive` probes must still be running after their timeout
// (a GUI process has nothing to print). Either way, exiting with a loader status code fails.
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fail, log, readJson } from '../lib/fsx.mjs';
import { CONFIG } from '../lib/paths.mjs';
import { unpackedDir } from '../lib/artifact.mjs';

const LOADER_CODES = {
  0xc0000135: 'STATUS_DLL_NOT_FOUND',
  0xc0000139: 'STATUS_ENTRYPOINT_NOT_FOUND',
  0xc000013a: 'STATUS_DLL_INIT_FAILED',
  0xc0000005: 'STATUS_ACCESS_VIOLATION',
  0xc0000002: 'STATUS_DATATYPE_MISALIGNMENT',
  0xc000007b: 'STATUS_INVALID_IMAGE_FORMAT',
  0xc000012d: 'STATUS_IMAGE_NOT_AT_BASE',
};

const asUint32 = (value) => (value < 0 ? value + 0x100000000 : value);
const loaderName = (status) => LOADER_CODES[asUint32(status)] ?? null;

/**
 * Stop the whole tree, not just the process we started: a desktop binary leaves renderers and a crash
 * handler behind, and those keep the package's DLLs open - enough to make the next packaging step
 * crawl, and enough to make a later probe measure a half-replaced file.
 */
function killTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

async function probe(image, spec, dir, timeoutMs) {
  const bin = path.join(dir, image);
  // Start it where a program started by the application would be: some other directory. The bundled
  // shell is spawned by the agent with the user's workspace as cwd, and the Windows loader searches
  // the cwd too - inheriting the app's own directory would hide a kit that is not staged next to the
  // executable, which is exactly the failure that matters on the target system.
  const cwd = spec.cwd === 'app' ? dir : os.tmpdir();
  // spec.env is for probes that need the runtime in a different mode (ELECTRON_RUN_AS_NODE runs the
  // shipped Electron as node, which is the only way to load the shipped .node addons and ask them to work).
  const env = { ...process.env, ...(spec.env ?? {}) };
  if (!('PYTHONHOME' in (spec.env ?? {}))) delete env.PYTHONHOME;
  if (!('PYTHONPATH' in (spec.env ?? {}))) delete env.PYTHONPATH;
  const child = spawn(bin, spec.args ?? [], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  const started = Date.now();
  const result = await new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    const timer = setTimeout(() => finish({ kind: 'timeout' }), timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      finish({ kind: 'spawn-failed', message: error.message });
    });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      finish({ kind: 'exited', code, signal });
    });
  });
  if (result.kind === 'timeout') {
    killTree(child);
    return { image, probe: spec.probe, ok: spec.probe === 'alive', detail: `alive after ${timeoutMs - 1}ms (killed)`, output: out.trim().slice(0, 200) };
  }
  if (result.kind === 'spawn-failed') return { image, probe: spec.probe, ok: false, detail: result.message };
  const status = result.code ?? (result.signal ? 0x80000000 : 0);
  const bad = loaderName(status);
  if (bad) return { image, probe: spec.probe, ok: false, detail: `${bad} (0x${asUint32(status).toString(16)})`, output: out.trim().slice(0, 200) };
  const tail = (err.trim() || out.trim()).slice(-400);
  if (spec.probe === 'alive') {
    return { image, probe: spec.probe, ok: false, detail: `stopped by itself (exit ${status}${result.signal ? ` signal ${result.signal}` : ''}) instead of staying up`, output: tail };
  }
  if (status !== 0) {
    return { image, probe: spec.probe, ok: false, detail: `non-zero exit ${status}${err.trim() ? ` (stderr: ${err.trim().split('\n').slice(-3).join(' | ').slice(0, 300)})` : ''}`, output: tail };
  }
  if (spec.expect && !out.includes(spec.expect)) {
    return { image, probe: spec.probe, ok: false, detail: `exit ${status} but nothing matching ${JSON.stringify(spec.expect)} on stdout`, output: tail };
  }
  return { image, probe: spec.probe, ok: true, detail: `exit ${status} in ${Date.now() - started}ms`, output: out.trim().slice(0, 200) };
}

export async function run(argv) {
  const dir = argv['--dir'] ? path.resolve(String(argv['--dir'])) : unpackedDir();
  const file = path.resolve(argv['--probes'] ?? CONFIG.win7RunProbes);
  let spec;
  try {
    spec = await readJson(file);
  } catch {
    log(`no probe list at ${file} — nothing to run`);
    return { ok: true, results: [] };
  }
  const touched = new Set();
  try {
    const report = JSON.parse(await readFile(path.resolve(argv['--report'] ?? CONFIG.reports.win7ShimReport), 'utf8'));
    for (const image of report.images ?? []) touched.add(image.file.split('/').pop().toLowerCase());
  } catch {
    log(`no ${path.basename(CONFIG.reports.win7ShimReport)} — run \`make win7-shimimports\` first; checking the probe list only`);
  }
  const defaultTimeout = Number(argv['--timeout'] ?? 60000);
  const results = [];
  for (const p of spec.probes ?? []) {
    const short = path.basename(p.image).toLowerCase();
    const note = touched.size && !touched.has(short) ? ' (not rewritten in this build)' : '';
    const timeoutMs = p.probe === 'alive' ? (Number(p.waitMs) || defaultTimeout) : defaultTimeout;
    const result = await probe(p.image, p, dir, timeoutMs);
    results.push(result);
    log(`${result.ok ? 'PASS' : 'FAIL'}  ${p.image}${note}: ${result.detail}${result.output ? ` — ${result.output.split('\n')[0]}` : ''}`);
  }
  const failed = results.filter((r) => !r.ok);
  log(`win7-runcheck: ${results.length - failed.length}/${results.length} image(s) load and run`);
  if (failed.length) fail(`${failed.length} rewritten image(s) do not run`);
  return { ok: true, results };
}
