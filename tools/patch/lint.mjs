// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make patch-lint` — the series contract, enforced statically (no upstream fetch needed).
import { exists, log, resolveRepo } from '../lib/fsx.mjs';
import { lintPatch, parsePatch, readSeries } from '../lib/patchset.mjs';
import path from 'node:path';

export async function run() {
  const entries = await readSeries();
  const findings = [];
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.relPath)) findings.push({ level: 'error', patch: entry.relPath, message: 'duplicate series entry' });
    seen.add(entry.relPath);
    const abs = path.join(resolveRepo('patches'), entry.relPath);
    if (!(await exists(abs))) {
      findings.push({ level: 'error', patch: entry.relPath, message: 'listed in patches/series but the file is missing' });
      continue;
    }
    const patch = await parsePatch(entry.relPath);
    findings.push(...lintPatch(patch));
  }
  // Orphan detection: patch files on disk that the series never applies.
  const { listFiles } = await import('../lib/fsx.mjs');
  const onDisk = (await listFiles(resolveRepo('patches'))).filter((f) => f.endsWith('.patch'));
  for (const orphan of onDisk.filter((f) => !seen.has(f))) {
    findings.push({ level: 'error', patch: orphan, message: 'present on disk but absent from patches/series' });
  }
  const errors = findings.filter((f) => f.level === 'error');
  const warnings = findings.filter((f) => f.level === 'warn');
  for (const f of findings) log(`${f.level === 'error' ? 'ERROR' : 'warn '} ${f.patch}: ${f.message}`);
  log(`patch-lint: ${entries.length} series entries, ${errors.length} errors, ${warnings.length} warnings`);
  return { ok: errors.length === 0, errors: errors.length, warnings: warnings.length, findings };
}
