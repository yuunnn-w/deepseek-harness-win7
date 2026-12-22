// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Derived from kimi-code-win7 (Copyright (c) 2026 kimi-code-win7 contributors, MITNC-1.0).
// Upstream access: a bare mirror under .cache/ plus disposable work trees.
// The pin lives in upstream.json; nothing from upstream is ever committed into this repo.
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fail, readJson, timestamp, writeJson } from './fsx.mjs';
import { git, gitOk } from './git.mjs';
import { CONFIG, UPSTREAM_CACHE } from './paths.mjs';

export async function readUpstream() {
  const doc = await readJson(CONFIG.upstream);
  if (!doc?.tracking?.pin) fail('upstream.json is missing tracking.pin');
  return doc;
}

export async function ensureCache(url) {
  await mkdir(path.dirname(UPSTREAM_CACHE), { recursive: true });
  if (!gitOk(UPSTREAM_CACHE)) {
    git(['init', '--bare', '--quiet', UPSTREAM_CACHE]);
    git(['remote', 'add', 'origin', url], { cwd: UPSTREAM_CACHE });
  } else {
    const current = git(['remote', 'get-url', 'origin'], { cwd: UPSTREAM_CACHE }).stdout.trim();
    if (current !== url) git(['remote', 'set-url', 'origin', url], { cwd: UPSTREAM_CACHE });
  }
  if (process.platform === 'win32') git(['config', 'core.longpaths', 'true'], { cwd: UPSTREAM_CACHE });
  return UPSTREAM_CACHE;
}

export function pinRef(ref) {
  return `refs/cm-pin/${String(ref).replace(/[^A-Za-z0-9._-]/g, '_')}`;
}

export function hasCommit(cache, commit) {
  return git(['cat-file', '-e', `${commit}^{commit}`], { cwd: cache, allowFail: true }).status === 0;
}

/** Fetch `ref` (or an exact commit sha) from origin and point pinRef(ref) at it. */
export async function fetchRef(cache, ref, { depth = 0, sha = null } = {}) {
  const want = sha ?? ref;
  const args = ['fetch', '--progress', '--no-tags'];
  if (depth) args.push(`--depth=${depth}`);
  args.push('origin', `${want}:${pinRef(ref)}`);
  let result = git(args, { cwd: cache, allowFail: true });
  if (result.status !== 0 && !sha) {
    result = git(['fetch', '--progress', '--no-tags', 'origin', want], { cwd: cache, allowFail: true });
    if (result.status === 0) git(['update-ref', pinRef(ref), git(['rev-parse', 'FETCH_HEAD'], { cwd: cache }).stdout.trim()], { cwd: cache });
  }
  if (result.status !== 0) fail(`cannot fetch ${want} from upstream:\n${result.stderr || result.stdout}`);
  return resolveCommit(cache, pinRef(ref));
}

export function resolveCommit(cache, ref) {
  const sha = git(['rev-list', '-n', '1', ref], { cwd: cache }).stdout.trim();
  if (!sha) fail(`ref ${ref} did not resolve to a commit`);
  return sha;
}

export function resolveFetched(cache, ref) {
  const local = git(['rev-list', '-n', '1', pinRef(ref)], { cwd: cache, allowFail: true });
  if (local.status === 0 && local.stdout.trim()) return local.stdout.trim();
  const direct = git(['rev-list', '-n', '1', ref], { cwd: cache, allowFail: true });
  if (direct.status === 0 && direct.stdout.trim()) return direct.stdout.trim();
  fail(`${ref} is not available in .cache/upstream.git — run \`make sync\``);
}

export async function createWorktree(cache, workDir, commit, branch) {
  await removeWorktree(cache, workDir);
  await mkdir(path.dirname(workDir), { recursive: true });
  // Standalone non-bare clone (not `git worktree add` from a core.bare=true mirror): upstream's
  // lefthook installer and packaging commit checks expect a normal .git directory with its own config.
  const originUrl = git(['remote', 'get-url', 'origin'], { cwd: cache, allowFail: true }).stdout.trim() || undefined;
  git(['clone', '--quiet', '--no-checkout', cache, workDir]);
  git(['checkout', '-q', '-B', branch, commit], { cwd: workDir });
  if (originUrl) git(['remote', 'set-url', 'origin', originUrl], { cwd: workDir });
  git(['config', 'core.longpaths', 'true'], { cwd: workDir });
  git(['config', 'core.autocrlf', 'false'], { cwd: workDir });
  git(['config', 'user.name', 'deepseek-harness-win7 patchset'], { cwd: workDir });
  git(['config', 'user.email', 'patchset@deepseek-harness-win7.invalid'], { cwd: workDir });
  git(['config', 'core.safecrlf', 'false'], { cwd: workDir });
  return workDir;
}

export async function removeWorktree(cache, workDir) {
  git(['worktree', 'remove', '--force', workDir], { cwd: cache, allowFail: true });
  await rm(workDir, { recursive: true, force: true });
  git(['worktree', 'prune'], { cwd: cache, allowFail: true });
}

export async function writeSyncReport(record) {
  await writeJson(CONFIG.reports.sync, { ...record, generatedAt: timestamp() });
}
