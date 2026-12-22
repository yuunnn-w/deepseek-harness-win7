// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make toolchain` — prepare the hermetic build-host toolchain in .cache/toolchain/:
// Node 24.22.3 (upstream's exact nodejs.org sha256), pnpm 11.28.5, portable PowerShell 7.2.24.
// System Node (which may not satisfy upstream's engines field) is never modified.
import { spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile, readFile, rm, cp, rename, access } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { exists, fail, log, readJson, sha256File } from '../lib/fsx.mjs';
import { TOOLCHAIN_DIR } from '../lib/paths.mjs';
import { extractZipAll } from '../lib/zip.mjs';

export async function downloadFile(url, target, { sha256 = null, proxy = null, seedDirs = [] } = {}) {
  await mkdir(path.dirname(target), { recursive: true });
  if (await exists(target)) {
    if (!sha256 || (await sha256File(target)) === sha256) return target;
    await rm(target, { force: true });
  }
  const baseName = path.basename(target);
  for (const dir of seedDirs) {
    const seed = path.join(dir, baseName);
    if (await exists(seed)) {
      const { copyFile } = await import('node:fs/promises');
      await copyFile(seed, target);
      if (!sha256 || (await sha256File(target)) === sha256) {
        log(`seeded ${baseName} from local verified cache ${seed}`);
        return target;
      }
      log(`seed ${seed} had wrong sha256; ignoring`);
      await rm(target, { force: true });
    }
  }
  const tmp = `${target}.part`;
  await rm(tmp, { force: true });
  log(`download: ${url}`);
  const proxies = [proxy, process.env.https_proxy, process.env.HTTPS_PROXY].filter(Boolean);
  for (const p of [...proxies, null]) {
    const args = ['-fsSL', '--retry', '2', '--connect-timeout', '20', '--max-time', '900', '--speed-limit', '10240', '--speed-time', '60', '-o', tmp];
    if (p) args.push('--proxy', p);
    args.push(url);
    const r = spawnSync('curl', args, { stdio: 'inherit' });
    if (r.status === 0) {
      if (!sha256 || (await sha256File(tmp)) === sha256) {
        await rename(tmp, target);
        return target;
      }
      log(`sha256 mismatch for download via ${p ?? 'direct'} — trying next route`);
      await rm(tmp, { force: true });
    }
  }
  try {
    const envProxy = proxies[0];
    if (envProxy) process.env.NODE_USE_ENV_PROXY = '1';
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(900_000) });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(tmp));
    if (sha256 && (await sha256File(tmp)) !== sha256) throw new Error('sha256 mismatch after fetch');
    await rename(tmp, target);
    return target;
  } catch (error) {
    await rm(tmp, { force: true });
    fail(`download failed for ${url}: ${error.message}`);
  }
}

async function extractTarGz(archive, dest) {
  await rm(dest, { recursive: true, force: true });
  await mkdir(dest, { recursive: true });
  // bsdtar (C:\Windows\System32\tar.exe on modern Windows) and GNU tar both read .tgz; pass relative name to avoid drive-colon parsing.
  const r = spawnSync('tar', ['-xzf', path.basename(archive), '-C', dest], { cwd: path.dirname(archive), stdio: 'inherit' });
  if (r.status !== 0) fail(`tar extract failed for ${archive}`);
}

export function toolchainPaths() {
  const base = TOOLCHAIN_DIR;
  return {
    nodeDir: path.join(base, 'node-v24.22.3'),
    nodeExe: path.join(base, 'node-v24.22.3', 'node.exe'),
    pnpmDir: path.join(base, 'pnpm-11.28.5'),
    pnpmCjs: path.join(base, 'pnpm-11.28.5', 'bin', 'pnpm.cjs'),
    pwshDir: path.join(base, 'pwsh-7.2.24'),
    pwshExe: path.join(base, 'pwsh-7.2.24', 'pwsh.exe'),
    binDir: path.join(base, 'bin'),
  };
}

export async function run(argv) {
  const spec = await readJson(path.resolve(import.meta.dirname, '..', '..', 'config', 'toolchain.json'));
  const archives = path.join(TOOLCHAIN_DIR, 'archives');
  await mkdir(archives, { recursive: true });
  const proxy = argv['--proxy'] ?? process.env.https_proxy ?? process.env.HTTPS_PROXY ?? null;

  // 1. Node 24.22.3
  const nodeArchive = path.join(archives, spec.node.archive);
  await downloadFile(spec.node.url, nodeArchive, { sha256: spec.node.sha256, proxy });
  const nodeDir = path.join(TOOLCHAIN_DIR, spec.node.dir);
  const nodeExe = path.join(nodeDir, 'node.exe');
  let nodeVer = '';
  if (await exists(nodeExe)) {
    const r = spawnSync(nodeExe, ['-v'], { encoding: 'utf8' });
    nodeVer = (r.stdout ?? '').trim();
  }
  if (nodeVer !== `v${spec.node.version}`) {
    const staging = path.join(TOOLCHAIN_DIR, '.node-extract');
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });
    const res = extractZipAll(nodeArchive, staging);
    log(`extracted ${res.extracted} files from Node archive`);
    await rm(nodeDir, { recursive: true, force: true });
    await mkdir(nodeDir, { recursive: true });
    const inner = path.join(staging, spec.node.stripPrefix.replace(/\/$/, ''));
    const { readdir } = await import('node:fs/promises');
    for (const entry of await readdir(inner)) await cp(path.join(inner, entry), path.join(nodeDir, entry), { recursive: true });
    await rm(staging, { recursive: true, force: true });
  }
  log(`node toolchain: ${spawnSync(nodeExe, ['-v'], { encoding: 'utf8' }).stdout.trim()}`);

  // 2. pnpm 11.28.5
  const pnpmArchive = path.join(archives, spec.pnpm.archive);
  await downloadFile(spec.pnpm.url, pnpmArchive, { sha256: spec.pnpm.sha256, proxy });
  const pnpmDir = path.join(TOOLCHAIN_DIR, spec.pnpm.dir);
  const pnpmCjs = path.join(pnpmDir, 'bin', 'pnpm.cjs');
  let pnpmVer = '';
  if (await exists(pnpmCjs)) {
    const r = spawnSync(nodeExe, [pnpmCjs, '--version'], { encoding: 'utf8' });
    pnpmVer = (r.stdout ?? '').trim();
  }
  if (pnpmVer !== spec.pnpm.version) {
    const staging = path.join(TOOLCHAIN_DIR, '.pnpm-extract');
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });
    // npm tarballs are gzip'd tar with 'package/' prefix.
    const r = spawnSync('tar', ['-xzf', pnpmArchive], { cwd: staging, encoding: 'utf8' });
    if (r.status !== 0) {
      // Fall back to PowerShell .NET tar extraction via node child_process if GNU tar is unusual.
      const tarExe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
      const r2 = spawnSync(tarExe, ['-xzf', pnpmArchive], { cwd: staging, encoding: 'utf8' });
      if (r2.status !== 0) fail(`pnpm tar extraction failed: ${r.stderr} ${r2.stderr}`);
    }
    await rm(pnpmDir, { recursive: true, force: true });
    await mkdir(pnpmDir, { recursive: true });
    const inner = path.join(staging, spec.pnpm.stripPrefix.replace(/\/$/, ''));
    const { readdir } = await import('node:fs/promises');
    for (const entry of await readdir(inner)) await cp(path.join(inner, entry), path.join(pnpmDir, entry), { recursive: true });
    await rm(staging, { recursive: true, force: true });
  }
  const pv = spawnSync(nodeExe, [pnpmCjs, '--version'], { encoding: 'utf8' });
  log(`pnpm toolchain: ${(pv.stdout ?? '').trim()} (rc=${pv.status})`);
  if (pv.status !== 0 || pv.stdout.trim() !== spec.pnpm.version) fail('pnpm toolchain failed verification');

  // 3. Portable PowerShell 7.2.24 for host packaging steps (`pwsh` preflight).
  const pwshDir = path.join(TOOLCHAIN_DIR, spec.pwsh.dir);
  const pwshExe = path.join(pwshDir, 'pwsh.exe');
  let psVer = '';
  if (await exists(pwshExe)) {
    const r = spawnSync(pwshExe, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()'], { encoding: 'utf8' });
    psVer = (r.stdout ?? '').trim();
  }
  if (psVer !== spec.pwsh.version) {
    const pwshArchive = path.join(archives, spec.pwsh.archive);
    await downloadFile(spec.pwsh.url, pwshArchive, { sha256: spec.pwsh.sha256, proxy, seedDirs: [path.resolve(import.meta.dirname, '..', '..', 'vendor', 'downloads')] });
    await rm(pwshDir, { recursive: true, force: true });
    await mkdir(pwshDir, { recursive: true });
    const res = extractZipAll(pwshArchive, pwshDir);
    log(`extracted ${res.extracted} files from PowerShell archive`);
    psVer = spawnSync(pwshExe, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()'], { encoding: 'utf8' }).stdout.trim();
  }
  log(`pwsh toolchain: ${psVer}`);

  // 4. Stable .cmd / sh shims for pnpm that always use the toolchain Node.
  const binDir = path.join(TOOLCHAIN_DIR, 'bin');
  await mkdir(binDir, { recursive: true });
  const winNode = nodeExe.replace(/\//g, '\\');
  const winPnpm = pnpmCjs.replace(/\//g, '\\');
  await writeFile(path.join(binDir, 'pnpm.cmd'), `@echo off\r\n"${winNode}" "${winPnpm}" %*\r\n`, 'utf8');
  await writeFile(path.join(binDir, 'pnpm'), `#!/bin/sh\nexec "${nodeExe.replace(/\\/g, '/')}" "${pnpmCjs.replace(/\\/g, '/')}" "$@"\n`, { mode: 0o755 });
  await writeFile(path.join(binDir, 'node.cmd'), `@echo off\r\n"${winNode}" %*\r\n`, 'utf8');

  void readFile; void access;
  return {
    ok: true,
    nodeExe, nodeDir, pnpmCjs, pnpmDir, pwshExe, pwshDir, binDir,
    paths: toolchainPaths(),
  };
}
