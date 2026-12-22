// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make check` — validates the committed series without touching work/node_modules:
// patch contract -> overlay rules -> sequential git am --3way of the full series in a scratch
// worktree -> Win7 surface audit + status claims -> Win7 API table vs real Windows export dumps.
import path from 'node:path';
import { fail, log } from './lib/fsx.mjs';
import { run as lint } from './patch/lint.mjs';
import { run as checkOverlay } from './overlay/check.mjs';
import { run as checkSymbols } from './win7/symbols.mjs';
import { run as audit } from './audit/surface.mjs';
import { createWorktree, ensureCache, readUpstream, removeWorktree } from './lib/upstream.mjs';
import { stageOverlay, applySeriesSequential } from './lib/series.mjs';
import { readActiveSeries } from './lib/patchset.mjs';

export async function run(argv) {
  const steps = [];
  const step = async (name, fn) => {
    log(`\n=== ${name} ===`);
    const ok = await fn();
    steps.push({ name, ok: Boolean(ok) });
    return ok;
  };

  await step('patch contract', async () => (await lint(argv))?.ok !== false);
  await step('overlay rules', async () => (await checkOverlay(argv))?.ok !== false);

  const doc = await readUpstream();
  const cache = await ensureCache(doc.repository);
  const checkDir = path.resolve(import.meta.dirname, '..', '.cache', 'check-series');
  await step('series applies sequentially and surface baseline', async () => {
    let ok = true;
    try {
      await createWorktree(cache, checkDir, doc.tracking.commit, 'cm-check-series');
      await stageOverlay(checkDir);
      const results = await applySeriesSequential(checkDir, { keepGoing: true });
      for (const r of results) if (!r.ok) log(`FAILED ${r.patch}\n${r.detail}`);
      const failed = results.filter((r) => !r.ok);
      const seriesCount = (await readActiveSeries()).length;
      log(`sequential series: ${results.length - failed.length}/${seriesCount} applied`);
      if (failed.length || results.length !== seriesCount) return false;
      const auditResult = await audit({ '--win7': true, '--root': checkDir });
      return auditResult?.ok !== false && !(auditResult?.report?.statusFindings?.length);
    } finally {
      await removeWorktree(cache, checkDir);
    }
  });

  await step('win7 table matches the real export dumps', async () => (await checkSymbols(argv))?.ok !== false);

  const bad = steps.filter((s) => !s.ok);
  log(`\ncheck: ${steps.length - bad.length}/${steps.length} steps passed`);
  if (bad.length) fail(`failing: ${bad.map((b) => b.name).join(', ')}`);
  return { ok: true, steps };
}
