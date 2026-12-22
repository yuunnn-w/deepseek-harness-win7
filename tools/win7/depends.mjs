// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make gate DIR=...` / `win7 depends` — second-opinion static import check with YY.Depends.Analyzer
// (/Target:6.1.7600). NOTE: YY.Depends.Analyzer uses its own external export library and does not
// resolve app-local api-set forwarder DLLs staged next to binaries; the authoritative transitive
// gate for this project is `win7 graph` + `win7 imports` + `package check`. `--report-only` keeps
// exit status non-fatal for exploratory reports.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { readFile, readdir, writeFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { exists, fail, log, resolveRepo } from '../lib/fsx.mjs';
import { REPORTS_DIR, VENDOR_DIR } from '../lib/paths.mjs';
import { unpackedDir } from '../lib/artifact.mjs';
import { excludedPeFileNames, excludedPathSubstrings } from '../lib/win7table.mjs';

const ANALYZER_CANDIDATES = [
  process.env.DSH_WIN7_DEPENDS_ANALYZER,
  path.join(VENDOR_DIR, 'yy-thunks', 'YY.Depends.Analyzer.exe'),
].filter(Boolean);

export function findAnalyzer() {
  return ANALYZER_CANDIDATES.find((c) => fs.existsSync(c)) ?? null;
}

async function walk(dir, depth = 0, out = []) {
  if (depth > 10) return out;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    const absCheck = `/${full.replace(/\\/g, '/')}/`;
    if (excludedPathSubstrings().some((sub) => absCheck.includes(sub))) continue;
    if (entry.isDirectory()) await walk(full, depth + 1, out);
    else if (/\.(exe|dll|node|pyd)$/i.test(entry.name) && !excludedPeFileNames().has(entry.name.toLowerCase())) out.push(full);
  }
  return out;
}

export async function run(argv) {
  const reportOnly = argv['--report-only'] === true;
  const ANALYZER = findAnalyzer();
  const dir = path.resolve(argv['--dir'] ?? argv._?.[0] ?? unpackedDir());
  if (!(await exists(dir))) fail(`nothing to check under ${dir}`);

  if (!ANALYZER) {
    log('no YY.Depends.Analyzer found — falling back to `win7 imports` + `win7 graph` guidance');
    const { run: imports } = await import('./imports.mjs');
    const report = await imports({ ...argv, '--dir': dir, '--report-only': true });
    const unhandled = report?.unhandled?.length ?? report?.report?.unhandled?.length ?? 0;
    return { ok: reportOnly || unhandled === 0, verified: false, unhandled };
  }

  const files = await walk(dir);
  const results = [];
  for (const file of files) {
    const r = spawnSync(ANALYZER, [file, '/Target:6.1.7600', '/IgnoreReady'], { stdio: 'pipe', encoding: 'utf8' });
    const reportPath = `${file}.md`;
    let rows = [];
    try {
      if (await exists(reportPath)) {
        const md = await readFile(reportPath, 'utf8');
        rows = md
          .split(/\r?\n/)
          .filter((line) => line.startsWith('|') && !/^\|\s*-+/.test(line) && !/API|名称|Name/i.test(line))
          .slice(0, 40);
        await mkdir(path.join(REPORTS_DIR, 'analyzer'), { recursive: true });
        await writeFile(path.join(REPORTS_DIR, 'analyzer', `${path.basename(file)}.md`), md);
      }
    } finally {
      // Never leave analyzer sidecar .md files inside a package tree.
      await rm(reportPath, { force: true }).catch(() => {});
    }
    results.push({ file: path.relative(resolveRepo('.'), file).replace(/\\/g, '/'), rows, exit: r.status });
  }
  const failed = results.filter((x) => x.rows.length > 0);
  await mkdir(REPORTS_DIR, { recursive: true });
  await writeFile(path.join(REPORTS_DIR, 'win7-depends.json'), `${JSON.stringify({ dir: dir.replace(/\\/g, '/'), checked: results.length, failedCount: failed.length, failed }, null, 2)}\n`);
  log(`depends: ${results.length} binary(ies), ${failed.length} flagged (YY external-table view; cross-check with \`win7 graph\`)`);
  if (failed.length && !reportOnly) fail(`${failed.length} binary(ies) flagged by YY.Depends.Analyzer (re-run with --report-only to collect report, or use \`win7 graph\` for app-local forwarders)`);
  return { ok: failed.length === 0 || reportOnly, checked: results.length, failed };
}
