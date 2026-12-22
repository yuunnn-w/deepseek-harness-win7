// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Applying the series. Two modes:
//   sequential — real build tree: pin → overlay commit → one commit per patch (git am --3way).
//   isolate    — drift report: try every patch alone against pin+overlay and classify how well
//                it still applies (exact / 3way / conflict). This is what `make bump` gates on.
import path from 'node:path';
import { fail, readText } from './fsx.mjs';
import { git } from './git.mjs';
import { PATCHES_DIR } from './paths.mjs';
import { copyOverlayTo } from './overlay.mjs';
import { readActiveSeries } from './patchset.mjs';

const OVERLAY_COMMIT_MESSAGE = 'companion: add overlay packages (not an upstream patch)';

export async function stageOverlay(workDir) {
  const staged = await copyOverlayTo(workDir);
  git(['add', '-A'], { cwd: workDir });
  git(
    ['commit', '-q', '--no-verify', '--allow-empty', '-m', `${OVERLAY_COMMIT_MESSAGE}\n\nstaged files: ${staged.copied}`],
    { cwd: workDir },
  );
  return { ...staged, commit: git(['rev-parse', 'HEAD'], { cwd: workDir }).stdout.trim() };
}

export async function applySeriesSequential(workDir, { keepGoing = false } = {}) {
  const series = await readActiveSeries();
  const results = [];
  for (const rel of series) {
    const file = path.join(PATCHES_DIR, rel);
    const res = git(['am', '--3way', '--quiet', file], { cwd: workDir, allowFail: true });
    const ok = res.status === 0;
    results.push({ patch: rel, ok, detail: ok ? '' : `${res.stdout}\n${res.stderr}`.trim() });
    if (!ok) {
      if (!keepGoing) {
        git(['am', '--abort'], { cwd: workDir, allowFail: true });
        fail(
          `patch ${rel} does not apply to this upstream pin.\n` +
            `Fix it in the work tree and run \`make reroll\`, or rebase the series with \`make bump REF=...\`.`,
        );
      }
      git(['am', '--abort'], { cwd: workDir, allowFail: true });
    }
  }
  return results;
}

/** Classify one patch against the current checkout without leaving changes behind. */
export async function classifyPatch(workDir, rel) {
  const file = path.join(PATCHES_DIR, rel);
  const exact = git(['apply', '--check', '--verbose', file], { cwd: workDir, allowFail: true });
  if (exact.status === 0) return { patch: rel, status: 'exact' };
  const merged = git(['apply', '--check', '--3way', file], { cwd: workDir, allowFail: true });
  if (merged.status === 0) return { patch: rel, status: '3way' };
  const conflict = git(['apply', '--3way', file], { cwd: workDir, allowFail: true });
  const conflicted = git(['diff', '--name-only', '--diff-filter=U'], { cwd: workDir }).stdout.trim().split('\n').filter(Boolean);
  git(['checkout', '--force', '--', '.'], { cwd: workDir, allowFail: true });
  git(['clean', '-fd'], { cwd: workDir, allowFail: true });
  git(['am', '--abort'], { cwd: workDir, allowFail: true });
  return {
    patch: rel,
    status: 'conflict',
    conflictedFiles: conflicted.length ? conflicted : undefined,
    message: `${conflict.stdout}\n${conflict.stderr}`.trim().split('\n').slice(0, 6).join('\n'),
  };
}

export async function describePatch(workDir, rel) {
  const file = path.join(PATCHES_DIR, rel);
  const text = await readText(file);
  const subject = /^\[PATCH[^\]]*\]\s*(.+)$/m.exec(text)?.[1] ?? rel;
  return subject;
}
