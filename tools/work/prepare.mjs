// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make work` — rebuild the disposable patched tree: pin + overlay + patch series.
import { fail, log } from '../lib/fsx.mjs';
import { git, shortSha } from '../lib/git.mjs';
import { WORK_DIR } from '../lib/paths.mjs';
import { createWorktree, ensureCache, readUpstream } from '../lib/upstream.mjs';
import { applySeriesSequential, stageOverlay } from '../lib/series.mjs';
import { readActiveSeries } from '../lib/patchset.mjs';

export async function run(argv) {
  const doc = await readUpstream();
  const cache = await ensureCache(doc.repository);
  const commit = doc.tracking.commit;
  const check = git(['cat-file', '-e', `${commit}^{commit}`], { cwd: cache, allowFail: true });
  if (check.status !== 0) fail(`pinned commit ${shortSha(commit)} is not in the local cache — run \`make sync\` first`);

  log(`work tree: ${WORK_DIR} @ ${shortSha(commit)}`);
  await createWorktree(cache, WORK_DIR, commit, 'cm-patchset');
  const overlay = await stageOverlay(WORK_DIR);
  log(`overlay staged (${overlay.copied} files, commit ${shortSha(overlay.commit)})`);
  const series = await readActiveSeries();
  const results = await applySeriesSequential(WORK_DIR, { keepGoing: Boolean(argv['--keep-going']) });
  for (const r of results.filter((x) => !x.ok)) log(`FAILED ${r.patch}\n${r.detail}`);
  const applied = results.filter((r) => r.ok).length;
  log(`series: ${applied}/${series.length} patches applied`);
  if (applied !== series.length) return { ok: false, applied, total: series.length };
  log(`tree ready. edit files under work/ then run \`make reroll\` to rewrite patches/series.`);
  return { ok: true, workDir: WORK_DIR, applied, total: series.length };
}
