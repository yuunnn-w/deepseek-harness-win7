// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Win7 surface inventory scan + drift diff against a committed baseline.
//   node tools/cli.mjs audit --win7 [--root work] [--update-baseline] [--report-only]
import { exists, fail, log, readJson, writeJson } from '../lib/fsx.mjs';
import { CONFIG, OVERLAY_DIR, WORK_DIR } from '../lib/paths.mjs';
import { diffAgainstBaseline, scanSignals } from '../lib/scanner.mjs';
import { git, shortSha } from '../lib/git.mjs';
import { readUpstream } from '../lib/upstream.mjs';
import { readActiveSeries } from '../lib/patchset.mjs';

export async function run(argv) {
  const configPath = CONFIG.auditWin7Surface;
  const reportPath = CONFIG.reports.win7Surface;
  const baselinePath = CONFIG.reports.baselineWin7Surface;
  const root = argv['--root'] ? String(argv['--root']) : WORK_DIR;

  if (!(await exists(root))) fail(`no tree to scan at ${root} — run \`make work\` or pass --root`);
  const config = await readJson(configPath);
  const doc = await readUpstream();

  const signals = await scanSignals({ root, config });
  const report = {
    kind: 'win7',
    upstreamRef: doc.tracking.pin,
    upstreamCommit: doc.tracking.commit,
    treeCommit: git(['rev-parse', 'HEAD'], { cwd: root, allowFail: true }).status === 0
      ? shortSha(git(['rev-parse', 'HEAD'], { cwd: root }).stdout.trim()) : 'untracked',
    generatedBy: 'tools/audit/surface.mjs --win7',
    totals: { signals: signals.length, files: new Set(signals.flatMap((s) => s.files.map((f) => f.file))).size, hits: signals.reduce((n, s) => n + s.hits, 0) },
    signals,
  };
  report.statusFindings = await checkStatusClaims(config, signals);
  for (const f of report.statusFindings) log(`STATUS CLAIM ${f}`);

  await writeJson(reportPath, report);
  log(`win7: ${report.totals.signals} signals, ${report.totals.files} files, ${report.totals.hits} hits -> ${reportPath.replace(process.cwd() + '/', '')}`);
  for (const s of signals) {
    log(`  ${String(s.hits).padStart(5)}  ${s.fileCount.toString().padStart(3)}f  ${s.id} (${s.status ?? 'watch'}) — ${s.title}`);
  }

  let diff = null;
  if (await exists(baselinePath)) {
    const baseline = await readJson(baselinePath);
    diff = diffAgainstBaseline(baseline, signals);
    const newFiles = diff.changed.flatMap((c) => c.addedFiles);
    if (diff.added.length) log(`\nnew signals configured: ${diff.added.map((a) => a.id).join(', ')}`);
    if (diff.removed.length) log(`signals no longer matching anything: ${diff.removed.map((r) => r.id).join(', ')}`);
    if (newFiles.length) {
      log(`\nupstream added ${newFiles.length} file(s) on surfaces we already track:`);
      for (const c of diff.changed.filter((x) => x.addedFiles.length)) {
        log(`  ${c.id}: ${c.hitsBefore} -> ${c.hitsAfter} hits`);
        for (const f of c.addedFiles.slice(0, 12)) log(`    + ${f}`);
      }
      if (!argv['--update-baseline'] && !argv['--report-only']) fail('audit found new win7 surfaces — decide how to handle them, then run `make audit-baseline`');
    } else if (diff.changed.length) {
      log(`\nhit counts moved on ${diff.changed.length} signal(s), no new files`);
    } else {
      log('\nno new surfaces since baseline');
    }
  } else {
    log(`no baseline yet at ${baselinePath} — run with --update-baseline to create one`);
  }

  if (report.statusFindings.length && argv['--report-only'] !== true) {
    fail(`${report.statusFindings.length} "implemented" claim(s) in ${configPath} have no backing mechanism`);
  }
  if (argv['--update-baseline']) {
    await writeJson(baselinePath, { kind: 'win7', upstreamCommit: doc.tracking.commit, signals });
    log(`baseline updated: ${baselinePath}`);
  }
  return { ok: report.statusFindings.length === 0 || argv['--report-only'] === true, kind: 'win7', report, diff };
}

async function checkStatusClaims(config, scanResults) {
  const table = await readJson(CONFIG.win7Missing).catch(() => ({ functions: [] }));
  const kitNames = new Set([
    ...(table.functions ?? []).filter((f) => f.kit && f.kit !== 'none').map((f) => f.name),
    ...((table.semanticRedirects ?? []).map((r) => r.name)),
  ]);
  const series = new Set(await readActiveSeries());
  const findings = [];
  for (const signal of config.signals) {
    if (!signal.id || !signal.title || !Array.isArray(signal.patterns) || signal.patterns.length === 0) {
      findings.push(`${signal.id ?? '?'}: signal needs id, title and non-empty patterns`);
      continue;
    }
    const status = signal.status;
    if (!['implemented', 'declared', 'unchanged', 'wontfix'].includes(status)) {
      findings.push(`${signal.id}: invalid/missing status (implemented | declared | unchanged | wontfix)`);
      continue;
    }
    if (status !== 'implemented') continue;
    if (!signal.evidence) {
      findings.push(`${signal.id}: an "implemented" claim needs an evidence line (gate or real-Win7 result)`);
    }
    const byPatch = (signal.patches ?? []).some((rel) => series.has(rel));
    const bySymbol = (signal.symbols ?? []).some((name) => kitNames.has(name));
    let byOverlay = false;
    for (const rel of signal.overlay ?? []) {
      if (await exists(`${OVERLAY_DIR}/${rel}`)) byOverlay = true;
    }
    if (!byPatch && !bySymbol && !byOverlay) {
      findings.push(`${signal.id}: claims "implemented" without a series patch in patches[], a kit symbol in symbols[], or an overlay file in overlay[]`);
    }
  }
  void scanResults;
  return findings;
}
