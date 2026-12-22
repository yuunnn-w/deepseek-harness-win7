// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make package-manifest` / `make package-manifest-diff` — a machine-readable fingerprint of a
// packaged tree, and the comparison of two of them.
//
// Why: two builds of the same recipe on two machines produced packages that differ by megabytes
// (see reports/manual/win7-verdict.md). "The build is not reproducible" and "that runner installed
// different prebuilt binaries" are different claims with different fixes, and copying a directory
// to compare it is not even reliable — `cp -r` on Windows drops hard links and leaves an incomplete
// tree behind. A manifest of (path, size, sha256) is cheap, survives the copy problem, and makes the
// difference a list of files instead of an argument.
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fail, log, readJson, resolveRepo } from '../lib/fsx.mjs';
import { REPORTS_DIR } from '../lib/paths.mjs';
import { unpackedDir } from '../lib/artifact.mjs';

const DEFAULT_TARGET = unpackedDir();
const MANIFEST = path.join(REPORTS_DIR, 'package-manifest.json');

function walk(dir, base, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

function sha256(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(file);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export async function run(argv) {
  const mode = argv._?.[0] ?? 'write';
  if (mode === 'compare') return compare(argv);

  const target = argv['--dir'] ? path.resolve(argv['--dir']) : DEFAULT_TARGET;
  if (!existsSync(target)) fail(`no packaged tree at ${target} - run \`make build dist\` first`);
  const files = walk(target, target).sort();
  const entries = [];
  for (const rel of files) {
    const full = path.join(target, rel);
    entries.push({ path: rel, size: statSync(full).size, sha256: await sha256(full) });
  }
  const manifest = {
    generatedAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    root: path.basename(target),
    head: process.env.DSH_WIN7_HEAD ?? null,
    files: entries,
    totalBytes: entries.reduce((n, e) => n + e.size, 0),
  };
  const out = argv['--out'] ? path.resolve(argv['--out']) : MANIFEST;
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  log(`package-manifest: ${entries.length} file(s), ${manifest.totalBytes} bytes -> ${out.replace(/\\/g, '/')}`);
  return { ok: true, files: entries.length, bytes: manifest.totalBytes, out };
}

async function compare(argv) {
  const aPath = resolveRepo(argv['--a'] ?? 'reports/package-manifest-a.json');
  const bPath = resolveRepo(argv['--b'] ?? MANIFEST);
  for (const p of [aPath, bPath]) if (!existsSync(p)) fail(`missing manifest: ${p.replace(/\\/g, '/')}`);
  const a = await readJson(aPath);
  const b = await readJson(bPath);
  const byPath = (m) => new Map(m.files.map((f) => [f.path, f]));
  const av = byPath(a);
  const bv = byPath(b);
  const onlyA = [...av.keys()].filter((k) => !bv.has(k));
  const onlyB = [...bv.keys()].filter((k) => !av.has(k));
  const changed = [...av.keys()].filter((k) => bv.has(k) && av.get(k).sha256 !== bv.get(k).sha256);
  log(`compare: ${a.files.length} vs ${b.files.length} file(s) — ${onlyA.length} only in A, ${onlyB.length} only in B, ${changed.length} differ by content`);
  for (const [list, label] of [[onlyA, 'only A'], [onlyB, 'only B'], [changed, 'differ']]) {
    for (const file of list.slice(0, 40)) {
      const sizeA = av.get(file)?.size ?? '—';
      const sizeB = bv.get(file)?.size ?? '—';
      log(`  ${label}: ${file} (A ${sizeA} bytes vs B ${sizeB})`);
    }
  }
  const identical = !onlyA.length && !onlyB.length && !changed.length;
  log(identical ? 'package-manifest-diff: the two trees are byte-identical' : 'package-manifest-diff: the two trees are NOT identical');
  return { ok: true, identical, onlyA, onlyB, changed };
}
