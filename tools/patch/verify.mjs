// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make patch-verify` / `make bump` gate: try every patch alone against a candidate upstream
// ref and classify how well it still applies. This is what makes the series maintainable as
// upstream moves daily — a red row here means "this patch needs a human", not "the build broke".
import { fail, log, writeJson } from '../lib/fsx.mjs';
import { git, shortSha } from '../lib/git.mjs';
import { CONFIG } from '../lib/paths.mjs';
import { createWorktree, ensureCache, fetchRef, readUpstream, removeWorktree, resolveFetched } from '../lib/upstream.mjs';
import { classifyPatch, stageOverlay } from '../lib/series.mjs';
import { readActiveSeries, readSeries } from '../lib/patchset.mjs';
import path from 'node:path';

const VERIFY_DIR = path.resolve(import.meta.dirname, '..', '..', '.cache', 'verify-work');

export async function run(argv) {
  const doc = await readUpstream();
  const ref = argv['--ref'] ?? doc.tracking.pin;
  const cache = await ensureCache(doc.repository);
  if (argv['--fetch'] !== false) await fetchRef(cache, ref, { depth: Number(argv['--depth'] ?? 1) });
  const commit = resolveFetched(cache, ref);
  log(`verifying series against ${shortSha(commit)} (${ref})`);

  const entries = await readSeries();
  await createWorktree(cache, VERIFY_DIR, commit, 'cm-verify');
  await stageOverlay(VERIFY_DIR);
  const base = git(['rev-parse', 'HEAD'], { cwd: VERIFY_DIR }).stdout.trim();

  const results = [];
  for (const rel of entries.map((e) => e.relPath)) {
    git(['checkout', '--force', '--quiet', base], { cwd: VERIFY_DIR });
    git(['clean', '-fd'], { cwd: VERIFY_DIR, allowFail: true });
    const r = await classifyPatch(VERIFY_DIR, rel);
    r.disabled = entries.find((e) => e.relPath === rel)?.disabled ?? false;
    results.push(r);
    const mark = { exact: 'ok      ', '3way': 'drift   ', conflict: 'CONFLICT' }[r.status];
    log(`  ${mark}  ${rel}`);
    if (r.status === 'conflict' && r.conflictedFiles) log(`           files: ${r.conflictedFiles.join(', ')}`);
  }
  await removeWorktree(cache, VERIFY_DIR);

  const summary = {
    ref,
    commit,
    seriesLength: entries.length,
    exact: results.filter((r) => r.status === 'exact').length,
    drifted: results.filter((r) => r.status === '3way').length,
    conflicts: results.filter((r) => r.status === 'conflict').map((r) => r.patch),
    results,
  };
  await writeJson(CONFIG.reports.patchDrift, summary);
  log(`report: reports/patch-drift.json — ${summary.exact} exact, ${summary.drifted} need 3way, ${summary.conflicts.length} conflict`);
  if (summary.conflicts.length && !argv['--report-only']) fail('the series does not apply cleanly to this ref');
  return summary;
}
