// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Overlay = the files this project ADDS to the upstream tree. The directory layout under
// overlay/ mirrors the work tree one-to-one, so there is no mapping table to keep in sync.
// Two invariants: overlay only adds (never overwrites an upstream file), and `README.md`
// files inside overlay/ are documentation for us, not shipped to the work tree.
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { listFiles } from './fsx.mjs';
import { OVERLAY_DIR } from './paths.mjs';
import { git } from './git.mjs';

const DOC_FILES = /(^|\/)README\.md$/;

export async function overlayFiles() {
  const files = await listFiles(OVERLAY_DIR);
  // README.md is documentation for us; files directly under overlay/ are this repo's metadata
  // (ALLOWED_PATHS.json). Anything that should land in the work tree lives inside a directory.
  return files.filter((rel) => !DOC_FILES.test(rel) && rel.includes('/'));
}

/** @param {string} workDir */
export async function copyOverlayTo(workDir, { dryRun = false } = {}) {
  const files = await overlayFiles();
  const collisions = [];
  for (const rel of files) {
    const tracked = git(['cat-file', '-e', `HEAD:${rel}`], { cwd: workDir, allowFail: true });
    if (tracked.status === 0) collisions.push(rel);
  }
  if (collisions.length) {
    throw new Error(
      `overlay files already exist in the upstream tree (they must be patched, not added):\n  ` +
        collisions.join('\n  '),
    );
  }
  if (dryRun) return { copied: 0, planned: files.length };
  for (const rel of files) {
    const target = path.join(workDir, rel);
    const content = await readFile(path.join(OVERLAY_DIR, rel));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
    if (/\.cmd$|\.sh$/.test(rel)) await chmod(target, 0o755);
  }
  return { copied: files.length, planned: files.length };
}

async function chmod(target, mode) {
  try {
    await import('node:fs/promises').then((fs) => fs.chmod(target, mode));
  } catch {}
}

/** Remove a previous overlay commit's files when rebuilding (idempotent `make work`). */
export async function removeOverlayFrom(workDir) {
  for (const rel of await overlayFiles()) {
    await rm(path.join(workDir, rel), { force: true });
  }
}

export async function overlayChecksum() {
  const files = await overlayFiles();
  let hash = '';
  const { createHash } = await import('node:crypto');
  const h = createHash('sha256');
  for (const rel of files) h.update(rel).update('\0').update(await readFile(path.join(OVERLAY_DIR, rel)));
  return h.digest('hex').slice(0, 16);
}

export { copyFile, mkdir, writeFile, DOC_FILES };
