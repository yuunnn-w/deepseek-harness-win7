// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make reroll` — rewrite patches/ from the commits currently stacked in work/.
// Patches are generated, not hand-written: edit in work/, then reroll. Filenames are derived
// from the commit subjects (`<topic>/<NNNN>: summary`), so a reroll can never silently
// rename or lose a series entry.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fail, log, resolveRepo } from '../lib/fsx.mjs';
import { git, shortSha } from '../lib/git.mjs';
import { PATCHES_DIR, WORK_DIR } from '../lib/paths.mjs';
import { readActiveSeries } from '../lib/patchset.mjs';

export async function run(argv) {
  if (!gitOkWork()) fail('no work tree — run `make work` first');
  const series = await readActiveSeries();
  const base = findOverlayCommit();
  const out = git(
    [
      'format-patch',
      '--stdout',
      '--no-signature',
      '--from=deepseek-harness-win7 patchset <patchset@deepseek-harness-win7.invalid>',
      `${base}..HEAD`,
    ],
    { cwd: WORK_DIR },
  ).stdout;

  const chunks = splitPatches(out);
  if (chunks.length !== series.length) {
    fail(
      `work/ has ${chunks.length} commits above the overlay base but the series lists ${series.length}.\n` +
        `Rebuild the tree with \`make work\` and re-apply your edits — never commit extra changes into work/.`,
    );
  }
  const written = [];
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    const subject = subjectOf(chunk);
    const m = /^([0-9]{2}-[a-z0-9]+)\/([0-9]{4}):\s+(.+)$/.exec(subject);
    if (!m) fail(`commit ${i + 1} subject "${subject}" does not follow "<topic>/<NNNN>: summary" (see patches/README.md)`);
    const rel = series[i];
    const expected = `${m[1]}/${m[2]}-`;
    if (!rel.startsWith(expected)) {
      fail(`commit ${i + 1} is "${subject}" but series entry ${i + 1} is ${rel} — fix the subject or reorder the series`);
    }
    const target = path.join(PATCHES_DIR, rel);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, chunk.endsWith('\n') ? chunk : `${chunk}\n`, 'utf8');
    written.push(rel);
  }
  for (const rel of written) log(`rewrote ${rel}`);
  if (argv['--prune'] !== false) {
    // Nothing to do: reroll writes exactly the series. Kept as a hook for manual cleanup.
  }
  return { ok: true, rewritten: written };
}

function gitOkWork() {
  return git(['rev-parse', '--git-dir'], { cwd: WORK_DIR, allowFail: true }).status === 0;
}

function findOverlayCommit() {
  const logOut = git(['log', '--format=%H %s', '-n', '64'], { cwd: WORK_DIR }).stdout.trim().split('\n');
  const line = logOut.find((l) => / companion: add overlay packages/.test(l));
  if (!line) fail('work tree has no overlay base commit — run `make work` first');
  // The overlay commit is the base: patches are everything stacked above it.
  return line.split(' ')[0];
}

function splitPatches(text) {
  const parts = [];
  let current = null;
  for (const line of text.split('\n')) {
    if (/^From [0-9a-f]{40} Mon Sep 17 00:00:00 2001$/.test(line)) {
      if (current) parts.push(current.join('\n'));
      current = [line];
      continue;
    }
    if (current) current.push(line);
  }
  if (current) parts.push(current.join('\n'));
  return parts.filter(Boolean);
}

function subjectOf(chunk) {
  const lines = chunk.split(/\r?\n/);
  const at = lines.findIndex((l) => /^Subject:\s*/.test(l));
  if (at === -1) return '';
  let subject = lines[at].replace(/^Subject:\s*/, '');
  for (let i = at + 1; i < lines.length && /^\s+/.test(lines[i]); i += 1) subject += ` ${lines[i].trim()}`;
  return subject.replace(/^\[[^\]]*\]\s*/, '').trim();
}
