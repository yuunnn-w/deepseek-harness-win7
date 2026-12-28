// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Windows ACL sandbox probe run by Electron-as-Node on the target Windows 7 machine (Session 0 over SSH):
//   "DeepSeek Harness Win7.exe" sandbox_probe.mjs <installDir> <workDir> <outDir>
// Exercises AclSandbox.init()/spawn() in the real Session 0 context (private sandbox desktop on Win7),
// workspace-write inside/outside writes, read-only denial and inherited-stdio (runner) spawning.
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [installDir, workDir, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
mkdirSync(workDir, { recursive: true });

function findPackageDir(root, pkgName) {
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

const result = { ok: false };
try {
  const pkgDir = findPackageDir(installDir, '@deepseek-ai/dsh-sandbox-windows-acl');
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  const mod = await import(pathToFileURL(join(pkgDir, pkg.main ?? 'lib/index.js')).href);
  const { AclSandbox, workspaceWriteSid } = mod;
  if (typeof AclSandbox !== 'function' || typeof workspaceWriteSid !== 'function') {
    throw new Error('AclSandbox / workspaceWriteSid exports not found');
  }

  const ws = join(workDir, 'ws');
  rmSync(ws, { recursive: true, force: true });
  mkdirSync(ws, { recursive: true });
  const inside = join(ws, 'inside.txt');
  const outside = join(workDir, 'outside.txt');
  const roFile = join(ws, 'ro.txt');
  rmSync(inside, { force: true });
  rmSync(outside, { force: true });
  rmSync(roFile, { force: true });
  const cmd = process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe';

  const sandbox = new AclSandbox({
    writableDirs: [ws],
    tempDir: null,
    mode: 'workspace-write',
    writeSid: workspaceWriteSid(ws),
  });
  await sandbox.init();
  try {
    const pipe = sandbox.spawn({ command: cmd, args: ['/c', 'exit', '7'], cwd: ws });
    result.pipeExit = (await pipe.wait()).exitCode;

    const writeIn = sandbox.spawn({ command: cmd, args: ['/c', 'echo INSIDE>inside.txt'], cwd: ws });
    result.insideExit = (await writeIn.wait()).exitCode;
    result.insideExists = existsSync(inside);

    const writeOut = sandbox.spawn({ command: cmd, args: ['/c', `echo OUTSIDE>${outside}`], cwd: ws });
    result.outsideExit = (await writeOut.wait()).exitCode;
    result.outsideExists = existsSync(outside);

    const inherit = sandbox.spawn({ command: cmd, args: ['/c', 'exit', '7'], cwd: ws, stdio: 'inherit' });
    result.inheritExit = (await inherit.wait()).exitCode;
  } finally {
    sandbox.dispose();
  }

  const readOnly = new AclSandbox({ writableDirs: [ws], tempDir: null, mode: 'read-only' });
  await readOnly.init();
  try {
    const denied = readOnly.spawn({ command: cmd, args: ['/c', 'echo RO>ro.txt'], cwd: ws });
    result.readOnlyExit = (await denied.wait()).exitCode;
    result.readOnlyWrote = existsSync(roFile);
  } finally {
    readOnly.dispose();
  }

  result.ok = result.pipeExit === 7
    && result.insideExit === 0
    && result.insideExists === true
    && result.outsideExists === false
    && result.inheritExit === 7
    && result.readOnlyWrote === false;
} catch (error) {
  result.error = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
}

writeFileSync(join(outDir, 'sandbox-result.json'), JSON.stringify(result, null, 2), 'utf8');
console.log(`SANDBOX_PROBE_${result.ok ? 'OK' : 'FAIL'} ${JSON.stringify(result)}`);
process.exitCode = result.ok ? 0 : 1;
