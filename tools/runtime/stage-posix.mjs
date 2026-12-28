// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Stage the bundled POSIX + Git runtime (latest Git for Windows MinGit, non-busybox) into a target
// directory. Produces bash (usr/bin/bash.exe and bin/bash.exe from the bash binary), git, GNU coreutils
// and Win7-shimmed msys runtime, with kit + UCRT/VC DLLs staged into every executable directory.
// Versions are never downgraded to fit Win7: missing Win8+ OS primitives are absorbed by win7fixups.
import { rm, cp, copyFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { exists, fail, log, readJson, resolveRepo, sha256File } from '../lib/fsx.mjs';
import { VENDOR_DIR } from '../lib/paths.mjs';
import { extractZipAll } from '../lib/zip.mjs';
import { downloadFile } from '../toolchain/prepare.mjs';
import { run as applyWin7 } from '../win7/apply.mjs';
import { run as graphRun } from '../win7/graph.mjs';

export async function ensureMinGitArchive() {
  const manifest = await readJson(resolveRepo('vendor', 'manifest.json'));
  const art = manifest.artifacts.find((a) => a.name.startsWith('mingit-'));
  if (!art) fail('vendor/manifest.json is missing mingit artifact');
  const archive = path.join(VENDOR_DIR, 'downloads', path.basename(art.url));
  await downloadFile(art.url, archive, { sha256: art.sha256 });
  return { archive, artifact: art };
}

export async function ensurePortableGitTools() {
  const manifest = await readJson(resolveRepo('vendor', 'manifest.json'));
  const art = manifest.artifacts.find((a) => a.name.startsWith('portablegit-'));
  if (!art) fail('vendor/manifest.json is missing portablegit artifact');
  const root = resolveRepo(art.into);
  const tools = (art.extract?.targets ?? []).map((target) => {
    const file = path.join(root, target);
    return { name: path.basename(target), target, file };
  });
  if (tools.length === 0) fail('portablegit artifact declares no extract.targets');
  for (const tool of tools) {
    if (!(await exists(tool.file))) fail(`PortableGit tool missing: ${tool.file} — run \`node tools/cli.mjs vendor fetch --no-clean\``);
  }
  return { root, artifact: art, tools };
}

export async function run(argv) {
  const target = path.resolve(argv['--into'] ?? argv._?.[0] ?? '');
  if (!target || target === path.parse(target).root) fail('usage: posix --into <target-posix-dir>');
  const { archive, artifact } = await ensureMinGitArchive();
  const portableGit = await ensurePortableGitTools();

  const staging = `${target}.staging-${process.pid}`;
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  const extracted = extractZipAll(archive, staging);
  log(`posix: extracted ${extracted.extracted} files from ${path.basename(archive)} (${artifact.name})`);

  // MinGit ships usr/bin/sh.exe (the GNU bash binary in sh mode) and omits usr/bin/bash.exe.
  // Provide canonical bash names by copying the binary (zero version change, argv[0] selects bash mode).
  const shExe = path.join(staging, 'usr', 'bin', 'sh.exe');
  if (!(await exists(shExe))) fail(`MinGit layout changed: ${shExe} is missing`);
  const usrBash = path.join(staging, 'usr', 'bin', 'bash.exe');
  await mkdir(path.dirname(usrBash), { recursive: true });
  if (!(await exists(usrBash))) await copyFile(shExe, usrBash);
  const binDir = path.join(staging, 'bin');
  await mkdir(binDir, { recursive: true });
  await copyFile(usrBash, path.join(binDir, 'bash.exe'));
  if (!(await exists(path.join(binDir, 'sh.exe')))) await copyFile(shExe, path.join(binDir, 'sh.exe'));

  // Upstream MinGit omits base64.exe and sha256sum.exe; stage the matching GNU coreutils 9.0 tools from the
  // same Git for Windows release's PortableGit archive (sha256-pinned in vendor/manifest.json).
  const usrBin = path.join(staging, 'usr', 'bin');
  const stagedExtraTools = [];
  for (const tool of portableGit.tools) {
    const dest = path.join(usrBin, tool.name);
    if (!(await exists(dest))) await copyFile(tool.file, dest);
    stagedExtraTools.push(tool.name);
  }
  log(`posix: staged extra coreutils tools from ${portableGit.artifact.name}: ${stagedExtraTools.join(', ')}`);

  await rm(target, { recursive: true, force: true });
  await mkdir(path.dirname(target), { recursive: true });
  await cp(staging, target, { recursive: true });
  await rm(staging, { recursive: true, force: true });

  // Win7 PE compatibility pass + kit/redist staging into exe directories.
  await applyWin7({ '--dir': target, '--stage': 'exes' });

  // Make the full GPL-3.0 license text trivially findable at top level for GPL-3 components (bash/coreutils/msys2-runtime);
  // the file itself comes verbatim from MinGit's own usr/share/licenses/gcc-libs/COPYING3 (no network fetch needed).
  const gpl3Src = path.join(target, 'usr', 'share', 'licenses', 'gcc-libs', 'COPYING3');
  if (await exists(gpl3Src)) await copyFile(gpl3Src, path.join(target, 'COPYING.GPL-3.0.txt'));

  // Host-side runtime smoke from a neutral cwd with clean PATH (no system Git/bash).
  const cleanPath = [path.join(target, 'usr', 'bin'), path.join(target, 'mingw64', 'bin'), path.join(target, 'cmd'), path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'), process.env.SystemRoot ?? 'C:\\Windows'].join(path.delimiter);
  const bashExe = path.join(target, 'usr', 'bin', 'bash.exe');
  const script = 'echo POSIX_BASH_OK BASH=$BASH_VERSION; echo COREUTILS=$(ls --version | head -1); sed --version | head -1; grep --version | head -1; awk --version 2>&1 | head -1; git --version; echo BASE64=$(base64 --version | head -1); echo SHA256SUM=$(sha256sum --version | head -1); echo B64=$(printf win7-posix | base64); echo SHA=$(printf win7-posix | sha256sum | cut -d" " -f1); echo roundtrip > "$TEMP/dsh_posix_probe.txt" && cat "$TEMP/dsh_posix_probe.txt" && rm -f "$TEMP/dsh_posix_probe.txt"';
  const br = spawnSync(bashExe, ['--noprofile', '--norc', '-c', script], { cwd: os.tmpdir(), env: { ...process.env, PATH: cleanPath, MSYS_NO_PATHCONV: '1' }, encoding: 'utf8', timeout: 60_000 });
  log(`posix host bash probe exit=${br.status}:\n${(br.stdout || '').trim()}\n${(br.stderr || '').trim().slice(0, 600)}`);
  if (br.status !== 0 || !(br.stdout || '').includes('POSIX_BASH_OK')) fail('bundled bash failed host runtime smoke after Win7 PE patch');
  const probeOut = br.stdout || '';
  const expectedSha = createHash('sha256').update('win7-posix').digest('hex');
  if (!probeOut.includes('BASE64=base64 (GNU coreutils) 9.0')) fail('bundled base64.exe is missing or not GNU coreutils 9.0');
  if (!probeOut.includes('SHA256SUM=sha256sum (GNU coreutils) 9.0')) fail('bundled sha256sum.exe is missing or not GNU coreutils 9.0');
  if (!probeOut.includes('B64=d2luNy1wb3NpeA==')) fail('bundled base64.exe encode probe failed');
  if (!probeOut.includes(`SHA=${expectedSha}`)) fail('bundled sha256sum.exe hash probe failed');

  // Host git init/add/commit roundtrip.
  const gitExe = path.join(target, 'cmd', 'git.exe');
  const repoDir = path.join(os.tmpdir(), `dsh-posix-git-probe-${process.pid}`);
  await rm(repoDir, { recursive: true, force: true });
  await mkdir(repoDir, { recursive: true });
  const env = { ...process.env, PATH: cleanPath };
  const runGit = (args) => spawnSync(gitExe, ['-C', repoDir, '-c', 'user.email=win7@dsh.invalid', '-c', 'user.name=dsh-win7-probe', ...args], { env, encoding: 'utf8', timeout: 60_000 });
  runGit(['init']);
  await writeFile(path.join(repoDir, 'probe.txt'), 'win7-posix-git\n');
  runGit(['add', 'probe.txt']);
  const ci = runGit(['commit', '-m', 'probe']);
  const lg = runGit(['log', '--format=%s', '-n', '1']);
  await rm(repoDir, { recursive: true, force: true });
  if (ci.status !== 0 || (lg.stdout || '').trim() !== 'probe') fail(`bundled git commit probe failed: ${ci.stderr}\n${lg.stderr}`);
  log('posix host git init/add/commit/log probe: PASS');

  // Static Win7 load-chain closure gate on key entry images.
  const entries = ['usr/bin/bash.exe', 'usr/bin/sh.exe', 'usr/bin/base64.exe', 'usr/bin/sha256sum.exe', 'cmd/git.exe'];
  const graph = await graphRun({ '--root': target, '--entry': entries });
  if (!graph.ok) fail(`posix Win7 load-chain gate failed (${graph.problems} unresolved edges)`);

  const meta = {
    artifact: artifact.name,
    version: artifact.name.replace(/^mingit-|-win-x64$/g, ''),
    sha256: artifact.sha256,
    bash: (br.stdout.match(/BASH=(\S+)/) ?? [])[1] ?? null,
    base64: (br.stdout.match(/BASE64=(.+)/) ?? [])[1]?.trim() ?? null,
    sha256sum: (br.stdout.match(/SHA256SUM=(.+)/) ?? [])[1]?.trim() ?? null,
    extraTools: stagedExtraTools,
    extraToolsSource: portableGit.artifact.name,
    filesCopied: extracted.extracted,
  };
  await writeFile(path.join(target, 'posix-runtime.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');
  log(`posix runtime ready at ${target}: bash ${meta.bash}, artifact ${artifact.name}`);
  return { ok: true, target, ...meta };
}
