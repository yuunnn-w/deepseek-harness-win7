// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Where a built installer for this repository actually lands. A person may copy the installer into
// dist/ to publish by hand, while upstream's package-target script writes electron-builder's output
// into work/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/. A finder that checks
// only one directory makes a green build fail `install-check` or `hostprobe` with "no installer".
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { resolveRepo } from './fsx.mjs';
import { DIST_DIR } from './paths.mjs';

export const UNSIGNED_ROOT = resolveRepo('work', 'apps', 'desktop', '.desktop-build', 'targets', 'win-x64', 'unsigned-artifacts');
const WORKSPACE_BUILD_DIR = path.resolve(resolveRepo('.'), '..', 'out', 'build');
export const WIN7_UNSIGNED_ROOT = process.env.DSH_WIN7_ARTIFACTS_DIR
  ? path.resolve(process.env.DSH_WIN7_ARTIFACTS_DIR)
  : (existsSync(WORKSPACE_BUILD_DIR) ? WORKSPACE_BUILD_DIR : path.join(path.parse(resolveRepo('.')).root, 'dsh-win7-out'));
export const ARTIFACTS_ROOT = resolveRepo('work', 'apps', 'desktop', '.desktop-build', 'targets', 'win-x64', 'artifacts');

export function unpackedDir() {
  return path.join(WIN7_UNSIGNED_ROOT, 'win-unpacked');
}

export function artifactSearchDirs() {
  return [
    DIST_DIR,
    WIN7_UNSIGNED_ROOT,
    WORKSPACE_BUILD_DIR,
    UNSIGNED_ROOT,
    ARTIFACTS_ROOT,
    resolveRepo('work', 'apps', 'desktop', 'dist-app'),
  ];
}

/** Newest NSIS installer .exe (never a .blockmap or .sha256 sidecar), optionally filtered by version. */
export function findArtifact(version) {
  const safeVersion = version ? String(version).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : null;
  const strict = safeVersion ? new RegExp(`^deepseek-harness-win7-${safeVersion}.*-win-x64.*\\.exe$`, 'i') : null;
  const loose = /^deepseek-harness-win7-.+\.exe$/i;
  const found = [];
  for (const dir of artifactSearchDirs()) {
    let names;
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!loose.test(name) || !name.toLowerCase().endsWith('.exe')) continue;
      if (strict && !strict.test(name)) continue;
      found.push(path.join(dir, name));
    }
  }
  // If version-prefixed match found nothing (e.g. upstream buildVersion rewrites the version string),
  // fall back to the loose Win7 product name so install-check / hostprobe still find the artifact.
  if (!found.length && strict) return findArtifact(null);
  found.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return found[0] ?? null;
}
