// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Content scanner used by the audit tools. It answers one question in both directions:
// "what did upstream add that we have to handle?" and "is anything we handle still real?"
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { git } from './git.mjs';
import { COMPANION_ROOTS } from './paths.mjs';

function globToRe(glob) {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

export function matcher(globs) {
  const res = globs.map(globToRe);
  return (rel) => res.some((re) => re.test(rel));
}

const BINARY_SNIFF = /[\u0000]/;

/** Enumerate tracked files of the patched tree (or any git checkout). */
export function listTracked(root, { excludes = [] } = {}) {
  const files = git(['ls-files', '-z'], { cwd: root }).stdout.split('\0').filter(Boolean);
  const skip = matcher([...COMPANION_ROOTS.map((c) => `${c.replace(/\/$/, '')}/**`), ...excludes]);
  return files.filter((f) => !skip(f));
}

/**
 * @param {{root: string, config: {excludes?: string[], signals: Array<{id:string,patterns:string[],globs?:string[],flags?:string}>}}} opts
 */
export async function scanSignals({ root, config }) {
  const files = listTracked(root, { excludes: config.excludes });
  const compiled = config.signals.map((signal) => ({
    signal,
    re: signal.patterns.map((p) => new RegExp(p, signal.flags ?? 'g')),
    includes: signal.globs ? matcher(signal.globs) : null,
  }));
  const bySignal = new Map(compiled.map((c) => [c.signal.id, { id: c.signal.id, title: c.signal.title, decision: c.signal.decision ?? 'watch', policyNote: c.signal.notes ?? null, files: new Map(), hits: 0 }]));
  for (const rel of files) {
    let text;
    try {
      const buf = await readFile(path.join(root, rel));
      if (buf.length > 2_000_000 || BINARY_SNIFF.test(buf.subarray(0, 512).toString('latin1'))) continue;
      text = buf.toString('utf8');
    } catch {
      continue;
    }
    for (const { signal, re, includes } of compiled) {
      if (includes && !includes(rel)) continue;
      let count = 0;
      const samples = [];
      for (const expr of re) {
        expr.lastIndex = 0;
        let m;
        while ((m = expr.exec(text))) {
          count += 1;
          if (samples.length < 3) {
            const line = text.slice(0, m.index).split('\n').length;
            samples.push({ file: rel, line, match: m[0].slice(0, 120) });
          }
          if (count > 500) break;
        }
      }
      if (!count) continue;
      const entry = bySignal.get(signal.id);
      entry.hits += count;
      const fileEntry = entry.files.get(rel) ?? { file: rel, count: 0, samples: [] };
      fileEntry.count += count;
      fileEntry.samples.push(...samples.slice(0, 2));
      entry.files.set(rel, fileEntry);
    }
  }
  return [...bySignal.values()]
    .map((entry) => ({
      ...entry,
      files: [...entry.files.values()].sort((a, b) => b.count - a.count || a.file.localeCompare(b.file)),
      fileCount: entry.files.size,
    }))
    .sort((a, b) => b.hits - a.hits);
}

/** Compare a fresh scan against the stored baseline: what upstream added / removed. */
export function diffAgainstBaseline(baseline, current) {
  const before = new Map((baseline?.signals ?? []).map((s) => [s.id, s]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const signal of current) {
    const old = before.get(signal.id);
    const oldFiles = new Set((old?.files ?? []).map((f) => f.file));
    const newFiles = new Set(signal.files.map((f) => f.file));
    const signalAddedFiles = [...newFiles].filter((f) => !oldFiles.has(f));
    const signalRemovedFiles = [...oldFiles].filter((f) => !newFiles.has(f));
    if (!old) added.push({ id: signal.id, files: [...newFiles] });
    else if (signalAddedFiles.length || signalRemovedFiles.length || old.hits !== signal.hits) {
      changed.push({
        id: signal.id,
        hitsBefore: old.hits,
        hitsAfter: signal.hits,
        addedFiles: signalAddedFiles,
        removedFiles: signalRemovedFiles,
      });
    }
    before.delete(signal.id);
  }
  for (const [id, signal] of before) removed.push({ id, files: (signal.files ?? []).map((f) => f.file) });
  return { added, removed, changed };
}
