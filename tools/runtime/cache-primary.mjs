// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Pre-fetch every sha256-locked primary-runtime asset (Node 24.22.3, python-build-standalone CPython,
// Windows wheels) into a persistent .cache/runtime-assets/ directory and hardlink/copy them into
// upstream's sha256-addressed download cache (`<cache>/<sha256>`). Upstream then never downloads
// over flaky GitHub routes during prepare:runtime and re-verifies every file sha256 itself.
import { mkdir, link, copyFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { exists, fail, log, readJson, resolveRepo } from '../lib/fsx.mjs';
import { WORK_DIR } from '../lib/paths.mjs';
import { downloadFile } from '../toolchain/prepare.mjs';

async function placeHardlink(src, dest) {
  await mkdir(path.dirname(dest), { recursive: true });
  if (await exists(dest)) await rm(dest, { force: true });
  try { await link(src, dest); } catch { await copyFile(src, dest); }
}

export async function run(argv) {
  const target = argv['--target'] ?? 'win-x64';
  const lock = await readJson(path.join(WORK_DIR, 'scripts', 'primary-runtime', 'lock.json'));
  const t = lock.targets[target];
  if (!t) fail(`primary-runtime lock has no target ${target}`);

  const assetStore = resolveRepo('.cache', 'runtime-assets');
  const namedDir = path.join(assetStore, 'named');
  const shaDir = path.join(assetStore, 'by-sha256');
  await mkdir(namedDir, { recursive: true });
  await mkdir(shaDir, { recursive: true });

  const proxy = process.env.https_proxy ?? process.env.HTTPS_PROXY ?? 'http://127.0.0.1:7890';
  const toolchainArchives = resolveRepo('.cache', 'toolchain', 'archives');

  const items = [];
  // Node zip
  const nodeName = `node-v${lock.nodeVersion}-${t.nodeArchive}`;
  items.push({ url: `https://nodejs.org/dist/v${lock.nodeVersion}/${nodeName}`, name: nodeName, sha256: t.nodeSha256, algo: 'sha256' });

  // Python archive
  const pyName = `cpython-${lock.pythonVersion}+${lock.pythonRelease}-${t.pythonTarget}-install_only_stripped.tar.gz`;
  items.push({
    url: `https://github.com/astral-sh/python-build-standalone/releases/download/${lock.pythonRelease}/${encodeURIComponent(pyName)}`,
    name: pyName, sha256: t.pythonSha256, algo: 'sha256',
  });

  for (const w of [...(t.wheels ?? []), ...(lock.wheels ?? [])]) {
    const wname = path.basename(new URL(w.url).pathname);
    items.push({ url: w.url, name: wname, sha256: w.sha256, algo: 'sha256' });
  }

  const downloadsDest = path.resolve(argv['--cache-dest'] ?? path.join(WORK_DIR, 'apps', 'desktop', '.desktop-build', 'downloads'));
  await mkdir(downloadsDest, { recursive: true });

  for (const item of items) {
    const namedPath = path.join(namedDir, item.name);
    await downloadFile(item.url, namedPath, {
      sha256: item.sha256,
      proxy,
      seedDirs: item.name.startsWith('node-') ? [toolchainArchives, resolveRepo('vendor', 'downloads')] : [],
    });
    const shaPath = path.join(shaDir, item.sha256);
    if (!(await exists(shaPath))) await placeHardlink(namedPath, shaPath);
    await placeHardlink(namedPath, path.join(downloadsDest, item.sha256));
    log(`cache-primary: ready ${item.name} -> downloads/${item.sha256.slice(0, 12)}...`);
  }
  return { ok: true, cached: items.length, dir: downloadsDest };
}
