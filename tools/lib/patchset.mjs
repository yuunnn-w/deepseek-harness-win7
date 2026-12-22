// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// The patch series and its metadata contract. `patches/series` is the single source of
// truth for order; each .patch is a git format-patch mail whose commit-message body
// carries machine-readable trailers (see docs/patch-policy.md).
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fail, readText } from './fsx.mjs';
import { COMPANION_ROOTS, PATCHES_DIR } from './paths.mjs';

export const SERIES_FILE = path.join(PATCHES_DIR, 'series');

export const TOPICS = {
  '10-win7': 'Make DeepSeek Harness run on Windows 7 with bundled runtimes and internal capability degradation.',
  '20-build': 'Packaging, native-toolchain, PE compat staging and installer changes.',
  '30-runtime': 'Runtime layout and behaviour changes that are neither build-only nor generic.',
  '90-hold': 'Workarounds kept for provenance only; not applied (listed with a leading `!`).',
};

export const UPSTREAM_STATES = ['not-required', 'proposed', 'pending', 'merged', 'declined', 'reverted'];

export function topicOf(relPath) {
  return relPath.split('/')[0];
}

/** Returns the ordered list of relative patch paths. Entries prefixed with `!` are disabled. */
export async function readSeries() {
  let text;
  try {
    text = await readText(SERIES_FILE);
  } catch {
    fail(`missing patches/series — the patch set has no order (see patches/README.md)`);
  }
  const entries = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const disabled = line.startsWith('!');
    entries.push({ relPath: (disabled ? line.slice(1) : line).trim(), disabled });
  }
  return entries;
}

export async function readActiveSeries() {
  return (await readSeries()).filter((entry) => !entry.disabled).map((entry) => entry.relPath);
}

const HEADER_END = /^\s*$/;
const DIFFSTAT_OR_DIFF = /^(---|\d+ files? changed|diff --git|Index:)/;

/**
 * Parses the mail-format header, subject, body and trailers of one patch file.
 * @param {string} relPath path relative to patches/
 */
export async function parsePatch(relPath) {
  const text = await readFile(path.join(PATCHES_DIR, relPath), 'utf8');
  const lines = text.split(/\r?\n/);
  let i = 0;
  const headers = {};
  for (; i < lines.length; i += 1) {
    if (HEADER_END.test(lines[i])) break;
    const m = /^(From|From:|To:|Date:|Subject:|MIME-Version:|Content-Type:|Content-Transfer-Encoding:)\s*(.*)$/.exec(lines[i]);
    if (!m) {
      // RFC 822 folding: git wraps long Subject headers onto an indented continuation line.
      const cont = /^\s+(.*)$/.exec(lines[i]);
      if (cont && headers.Subject !== undefined) headers.Subject += ` ${cont[1].trim()}`;
      continue;
    }
    headers[m[1].replace(':', '')] = m[2].trim();
  }
  const bodyLines = [];
  const trailers = {};
  for (; i < lines.length; i += 1) {
    if (DIFFSTAT_OR_DIFF.test(lines[i])) break;
    const m = /^([A-Z][A-Za-z-]*):\s*(.*)$/.exec(lines[i]);
    if (m && TRAILER_KEYS.has(m[1])) {
      trailers[m[1]] = m[2];
      continue;
    }
    bodyLines.push(lines[i]);
  }
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].map((m) => m[2]);
  const diffLines = (text.match(/^[-+][^-+]/gm) ?? []).length;
  const subject = (headers.Subject || '').replace(/^\[PATCH[^\]]*\]\s*/i, '').trim();
  return {
    relPath,
    subject,
    body: bodyLines.join('\n').trim(),
    trailers,
    files,
    diffLines,
    bytes: Buffer.byteLength(text),
  };
}

export const TRAILER_KEYS = new Set(['Upstream', 'Topic', 'Risk', 'Verified', 'Anchors', 'Overlay', 'Blocking']);

/**
 * Static contract checks. Returns a list of `{ level, message }`; `error` findings must be
 * fixed before the series may be applied in CI.
 */
export function lintPatch(patch, { index, total } = {}) {
  const findings = [];
  const add = (level, message) => findings.push({ level, patch: patch.relPath, message });
  const topic = topicOf(patch.relPath);
  const base = path.basename(patch.relPath);

  if (!TOPICS[topic]) add('error', `unknown topic directory "${topic}" (allowed: ${Object.keys(TOPICS).join(', ')})`);
  if (!/^\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*\.patch$/.test(base)) {
    add('error', 'file name must be <NNNN>-<kebab-slug>.patch');
  }
  {
    const expectedSubject = `${topic}/${base.slice(0, 4)}:`;
    if (!patch.subject.startsWith(expectedSubject)) {
      add('error', `subject must start with "${expectedSubject}" (got "${patch.subject}")`);
    }
  }
  if (patch.subject.length > 80) add('error', 'subject longer than 80 characters');
  if (patch.trailers.Topic !== topic) add('error', `missing/incorrect "Topic: ${topic}" trailer`);
  if (!UPSTREAM_STATES.includes(patch.trailers.Upstream ?? '')) {
    add('error', `missing "Upstream:" trailer (allowed: ${UPSTREAM_STATES.join(' | ')})`);
  }
  if (patch.body.length < 20) add('error', 'body must state why the patch exists and what it must not grow into');
  if (!/^\d{4}-\d{2}-\d{2}([ 	]+[0-9a-f]{7,40})?$/.test(patch.trailers.Verified ?? '')) {
    add('warn', 'missing "Verified: YYYY-MM-DD <sha>" trailer — drift detection has no baseline');
  }
  if (patch.files.length === 0) add('error', 'patch contains no diff');
  if (patch.diffLines > 400) add('error', `patch is ${patch.diffLines} lines: split it or move the change to overlay/`);
  else if (patch.diffLines > 120) add('warn', `patch is ${patch.diffLines} lines — an edition/platform change this large usually belongs in L0/L1`);
  if (patch.files.some((f) => COMPANION_ROOTS.some((root) => f.startsWith(root)))) {
    add('error', `code under ${COMPANION_ROOTS.join('/')} is added by overlay/, never by a patch`);
  }
  if (patch.files.includes('pnpm-lock.yaml')) add('warn', 'lockfile edits should come from a regenerated install, not a patch');
  if (index !== undefined && total !== undefined && index >= total) add('error', 'series index out of range');
  return findings;
}
