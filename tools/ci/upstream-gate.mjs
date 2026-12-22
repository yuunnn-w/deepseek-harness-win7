// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `upstream-sync` gate. Two rules:
//   1. run only when upstream has published a dsh-v* tag newer than the tag our pin already contains;
//   2. do not re-run a failing pipeline when our repository has not changed since that failure.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { resolveRepo } from '../lib/fsx.mjs';
import { readUpstream } from '../lib/upstream.mjs';
import { compareTags, hasSemverTag } from '../upstream/bump.mjs';

const GITHUB_OUTPUT = process.env.GITHUB_OUTPUT;

function out(pairs) {
  if (!GITHUB_OUTPUT) {
    console.log(JSON.stringify(pairs, null, 2));
    return;
  }
  writeFileSync(GITHUB_OUTPUT, Object.entries(pairs).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', 'utf8');
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.error) throw new Error(`${cmd}: ${r.error.message}`);
  return r;
}

/** All upstream tags matching the tracking pattern, sorted oldest -> newest by dsh semver. */
export function upstreamTags(repository, pattern) {
  const r = run('git', ['ls-remote', '--tags', '--refs', repository, pattern], { maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ls-remote failed: ${r.stderr}`);
  const tags = r.stdout
    .split('\n')
    .map((line) => (line.split('\t')[1] ?? '').replace('refs/tags/', '').trim())
    .filter(Boolean);
  return tags.sort(compareTags);
}

/** Newest upstream tag matching the tracking pattern (or null when the repo has no tags yet). */
export function newestUpstreamTag(repository, pattern) {
  const tags = upstreamTags(repository, pattern);
  return tags.length ? tags.at(-1) : null;
}

export async function previousRun(repository, workflowFile) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) return null;
  const url = `https://api.github.com/repos/${repository}/actions/workflows/${encodeURIComponent(workflowFile)}/runs?per_page=5`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'deepseek-harness-win7-ci-gate' } });
  if (!res.ok) throw new Error(`GitHub API ${res.status} while reading workflow runs`);
  const body = await res.json();
  const prior = (body.workflow_runs ?? []).filter((r) => r.status === 'completed' && r.name !== undefined);
  return prior.length ? { conclusion: prior[0].conclusion, headSha: prior[0].head_sha, createdAt: prior[0].created_at } : null;
}

/**
 * Pure decision: `effectivePin` is the tag our pin is based on when tracking a branch like master
 * (otherwise `pin`). If no tags exist upstream at all, `run: false`.
 */
export function decide({ newest, pin, effectivePin = pin, headSha, previous }) {
  if (!newest) return { run: false, reason: 'no-upstream-tags', detail: { pin, newest } };
  const baseTag = hasSemverTag(effectivePin) ? effectivePin : (hasSemverTag(pin) ? pin : null);
  const ahead = baseTag ? compareTags(newest, baseTag) > 0 : true;
  if (!ahead) return { run: false, reason: 'no-new-upstream-release', detail: { pin: baseTag, newest } };
  if (previous && previous.conclusion !== 'success' && previous.headSha === headSha) {
    return {
      run: false,
      reason: 'previous-run-failed-and-repo-unchanged',
      detail: { previousConclusion: previous.conclusion, previousRunHead: previous.headSha, headSha },
    };
  }
  return { run: true, reason: 'new-upstream-release-available', detail: { pin: baseTag ?? pin, newest } };
}

/** Resolve remote branch HEAD sha via `git ls-remote` (works for branch pins like `master`). */
export function branchHeadSha(repository, branch) {
  const r = run('git', ['ls-remote', repository, `refs/heads/${branch}`], { maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ls-remote failed for branch ${branch}: ${r.stderr}`);
  const line = r.stdout.split('\n').map((l) => l.trim()).find((l) => l.endsWith(`refs/heads/${branch}`));
  if (!line) throw new Error(`remote branch refs/heads/${branch} not found on ${repository}`);
  return line.split(/\s+/)[0];
}

/** Branch-tracking decision (pin is a branch name such as master; compare commit sha directly). */
export function decideBranch({ branch, latestSha, pinCommit, headSha, previous }) {
  if (!latestSha || latestSha === pinCommit) {
    return { run: false, reason: 'branch-already-at-pin', detail: { branch, pinCommit, latestSha } };
  }
  if (previous && previous.conclusion !== 'success' && previous.headSha === headSha) {
    return { run: false, reason: 'previous-run-failed-and-repo-unchanged', detail: { previousConclusion: previous.conclusion, previousRunHead: previous.headSha, headSha } };
  }
  return { run: true, reason: 'upstream-branch-advanced', detail: { branch, pinCommit, latestSha } };
}

export async function run_({ headSha, workflowFile }) {
  const doc = await readUpstream();
  const repository = process.env.GITHUB_REPOSITORY;
  const previous = repository && workflowFile ? await previousRun(repository, workflowFile) : null;
  if (!hasSemverTag(doc.tracking.pin)) {
    const branch = doc.tracking.pin || doc.tracking.channel || 'master';
    const latestSha = branchHeadSha(doc.repository, branch);
    const d = decideBranch({ branch, latestSha, pinCommit: doc.tracking.commit, headSha, previous });
    return { ...d, newest: latestSha, pin: doc.tracking.pin, refToBump: branch, label: `${branch}-${latestSha.slice(0, 8)}` };
  }
  const newest = newestUpstreamTag(doc.repository, doc.tracking.refPattern);
  const effectivePin = doc.tracking.pin;
  const decision = decide({ newest, pin: doc.tracking.pin, effectivePin, headSha, previous });
  return { ...decision, newest, pin: doc.tracking.pin, refToBump: newest, label: newest };
}

async function main() {
  const headSha = process.env.GIT_SHA ?? run('git', ['rev-parse', 'HEAD'], { cwd: resolveRepo('.') }).stdout.trim();
  const workflowFile = process.env.WORKFLOW_NAME ?? 'upstream-sync.yml';
  const result = await run_({ headSha, workflowFile });
  console.log(`gate: ${result.reason} pin=${result.pin} refToBump=${result.refToBump} newest=${result.newest}`);
  out({
    run: result.run ? 'true' : 'false',
    upstream_tag: result.refToBump ?? '',
    upstream_label: result.label ?? String(result.refToBump ?? '').replace(/[^A-Za-z0-9._-]/g, '-'),
    current_pin: result.pin,
    reason: result.reason,
  });
  return result;
}

if (process.argv[1] && path.basename(process.argv[1]).startsWith('upstream-gate')) {
  main().catch((error) => {
    console.error(`gate error: ${error.message}`);
    out({ run: 'true', upstream_tag: '', current_pin: '', reason: 'gate-failed-open' });
  });
}
