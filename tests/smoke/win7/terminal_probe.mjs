// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Pipe-backed interactive terminal probe run by bundled Node on target Windows 7:
//   node.exe terminal_probe.mjs <installDir> <workDir> <outDir>
// Exercises the real LocalSubprocessRuntime.spawnTerminal path (which routes to PipeTerminalHandle on Win7).
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const [installDir, workDir, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });

function findPackageDir(root, pkgName) {
  if (process.env.DSH_TEST_SUBPROCESS_DIR && existsSync(join(process.env.DSH_TEST_SUBPROCESS_DIR, 'package.json'))) {
    return process.env.DSH_TEST_SUBPROCESS_DIR;
  }
  const directCandidates = [
    join(root, 'resources', 'app.asar', 'dsh', 'node_modules', pkgName),
    join(root, 'resources', 'app.asar.unpacked', 'dsh', 'node_modules', pkgName),
    join(root, 'resources', 'app.asar.unpacked', 'node_modules', pkgName),
    join(root, 'resources', 'node_modules', pkgName),
  ];
  for (const c of directCandidates) if (existsSync(join(c, 'package.json'))) return c;

  const found = [];
  const walk = (dir, depth) => {
    if (found.length || depth > 7) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (found.length) break;
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === '@deepseek-ai') {
          const sub = join(full, pkgName.replace(/^@deepseek-ai\//, ''));
          if (existsSync(join(sub, 'package.json'))) { found.push(sub); return; }
        }
        if (e.name !== 'pwsh' && e.name !== 'python' && e.name !== 'node') walk(full, depth + 1);
      }
    }
  };
  walk(join(root, 'resources'), 0);
  if (!found.length) throw new Error(`cannot locate package directory for ${pkgName} under ${root}`);
  return found[0];
}

async function loadCordis(fromPkgDir) {
  const req = createRequire(join(fromPkgDir, 'package.json'));
  const entry = req.resolve('@deepseek-ai/cordis');
  const mod = await import(pathToFileURL(entry).href);
  const Ctx = mod.Context ?? mod.default?.Context;
  if (typeof Ctx !== 'function') throw new Error('cordis Context export not found');
  return Ctx;
}

const result = { ok: false };
let fiber;
try {
  const subDir = findPackageDir(installDir, '@deepseek-ai/dsh-subprocess-local');
  const subPkg = JSON.parse(readFileSync(join(subDir, 'package.json'), 'utf8'));
  const subEntry = join(subDir, subPkg.main ?? 'lib/index.js');
  const subMod = await import(pathToFileURL(subEntry).href);
  const RuntimeClass = subMod.default ?? subMod.LocalSubprocessRuntime;
  if (typeof RuntimeClass !== 'function') throw new Error('LocalSubprocessRuntime export not found');
  const Context = await loadCordis(subDir);

  const ctx = new Context();
  fiber = await ctx.plugin(RuntimeClass);
  const runtime = ctx.subprocess ?? ctx.get('subprocess');
  if (!runtime || typeof runtime.spawnTerminal !== 'function') throw new Error('ctx.subprocess.spawnTerminal unavailable');

  const resources = join(installDir, 'resources');
  const bash = process.env.DSH_TEST_POSIX_BASH || join(resources, 'runtime', 'posix', 'usr', 'bin', 'bash.exe');
  if (!existsSync(bash)) throw new Error(`bundled bash not found at ${bash}`);

  process.env.DSH_WIN7_RESOURCES = resources;
  const handle = await runtime.spawnTerminal({
    argv: [bash, '--noprofile', '--norc'],
    cwd: workDir,
    rows: 24,
    cols: 80,
    terminalType: 'dumb',
    graceMs: 500,
    env: { PATH: [dirname(bash), join(resources, 'runtime', 'posix', 'bin'), 'C:\\Windows\\System32', 'C:\\Windows'].join(';') },
  });

  result.pid = handle.pid;
  result.ctor = handle.constructor.name;
  result.hasTerminals = true;

  let collected = '';
  handle.output.on('data', (chunk) => { collected += chunk.toString('utf8'); });
  await new Promise((r) => setTimeout(r, 300));
  await handle.write('echo PIPE_MARK_$((21*2))\n');

  const deadline = Date.now() + 15000;
  while (!collected.includes('PIPE_MARK_42') && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
  }
  result.sawExpectedOutput = collected.includes('PIPE_MARK_42');
  result.outputSample = collected.slice(-400);

  const nodeExe = join(resources, 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin', 'node.exe');
  if (existsSync(nodeExe)) {
    await handle.write(`"${nodeExe.replace(/\\/g, '/')}" -e "setTimeout(()=>{},3000)"\n`);
    await new Promise((r) => setTimeout(r, 600));
    const busy = await handle.inspectActivity();
    const fg = await handle.inspectForeground();
    result.busyDuringChild = busy.state === 'busy';
    result.foregroundChildPid = fg?.processGroupId ?? null;
    result.foregroundIsChild = fg !== undefined && fg.processGroupId !== handle.pid;
    let after = busy;
    const afterDeadline = Date.now() + 12000;
    while (Date.now() < afterDeadline) {
      after = await handle.inspectActivity();
      if (after.state !== 'busy') break;
      await new Promise((r) => setTimeout(r, 150));
    }
    result.activityAfterChild = after.state;
    result.busyClearedAfterChild = after.state !== 'busy';
  } else {
    result.activitySkipped = `bundled node not found at ${nodeExe}`;
  }

  await handle.terminate();
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('terminal done did not settle')), 6000));
  result.outcome = await Promise.race([handle.done, timeout]);
  result.runningAfterTerminate = Boolean(handle.running);
  const activityOk = result.activitySkipped !== undefined
    || (result.busyDuringChild === true && result.foregroundIsChild === true && result.busyClearedAfterChild === true);
  result.ok = result.sawExpectedOutput && activityOk && result.runningAfterTerminate === false;
} catch (error) {
  result.error = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
} finally {
  if (fiber && typeof fiber.dispose === 'function') {
    try { await fiber.dispose(); } catch (e) { result.disposeError = String(e); }
  }
}

writeFileSync(join(outDir, 'terminal-result.json'), JSON.stringify(result, null, 2), 'utf8');
console.log(`TERM_PROBE_${result.ok ? 'OK' : 'FAIL'} ${JSON.stringify(result)}`);
process.exitCode = result.ok ? 0 : 1;
