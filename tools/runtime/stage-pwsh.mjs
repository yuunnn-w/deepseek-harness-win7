// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Stage official portable PowerShell 7.2.24 LTS inside the install directory (no MSI, no admin, no
// modification of system PowerShell). PowerShell 7.2 is the highest PowerShell line supporting Win7
// SP1 because PowerShell 7.3+ ships .NET 7+, which dropped Windows 7 support.
// The official zip already ships app-local ucrtbase.dll and api-ms-win-crt-*.dll next to pwsh.exe, and
// its binaries were verified running on bare Windows 7 SP1 x64 (6.1.7601) with clean PATH and zero
// VxKex/verifier modules loaded. Keep these Microsoft-signed binaries byte-identical (no PE rewrite).
import { rm, mkdir, cp, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { exists, fail, log, readJson, resolveRepo, sha256File } from '../lib/fsx.mjs';
import { VENDOR_DIR } from '../lib/paths.mjs';
import { extractZipAll } from '../lib/zip.mjs';
import { downloadFile } from '../toolchain/prepare.mjs';

export async function ensurePwshArchive() {
  const manifest = await readJson(resolveRepo('vendor', 'manifest.json'));
  const art = manifest.artifacts.find((a) => a.name.startsWith('powershell-7.2.24'));
  if (!art) fail('vendor/manifest.json is missing powershell artifact');
  const archive = path.join(VENDOR_DIR, 'downloads', path.basename(art.url));
  await downloadFile(art.url, archive, { sha256: art.sha256, seedDirs: [path.join(resolveRepo('.cache', 'toolchain', 'archives'))] });
  return { archive, artifact: art };
}

export async function run(argv) {
  const target = path.resolve(argv['--into'] ?? argv._?.[0] ?? '');
  if (!target || target === path.parse(target).root) fail('usage: pwsh --into <target-pwsh-dir>');
  const { archive, artifact } = await ensurePwshArchive();

  const staging = `${target}.staging-${process.pid}`;
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  const res = extractZipAll(archive, staging);
  log(`pwsh: extracted ${res.extracted} files from ${path.basename(archive)}`);

  await rm(target, { recursive: true, force: true });
  await mkdir(path.dirname(target), { recursive: true });
  await cp(staging, target, { recursive: true });
  await rm(staging, { recursive: true, force: true });

  const pwshExe = path.join(target, 'pwsh.exe');
  if (!(await exists(pwshExe))) fail(`pwsh.exe missing after extraction at ${pwshExe}`);
  const r = spawnSync(pwshExe, ['-NoProfile', '-NonInteractive', '-Command', 'Write-Output ("PS7_OK " + $PSVersionTable.PSVersion.ToString())'], {
    cwd: os.tmpdir(), env: { ...process.env, PATH: `${path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')};${process.env.SystemRoot ?? 'C:\\Windows'}` },
    encoding: 'utf8', timeout: 60_000,
  });
  log(`pwsh host probe: exit=${r.status} out=${(r.stdout || '').trim()}`);
  if (r.status !== 0 || !(r.stdout || '').includes('PS7_OK 7.2.24')) fail('bundled pwsh failed host smoke');

  await writeFile(path.join(target, 'pwsh-runtime.json'), JSON.stringify({
    artifact: artifact.name, version: '7.2.24', sha256: artifact.sha256, files: res.extracted, pristine: true,
  }, null, 2) + '\n', 'utf8');
  log(`pwsh 7.2.24 staged at ${target} (pristine signed binaries, app-local UCRT included)`);
  return { ok: true, target, version: '7.2.24' };
}
