// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Gate for .github/workflows/release.yml implementing the release CI contract:
//   1. Triggers: upstream publishes a new GitHub release (incl. prereleases, as upstream ships dsh-v* prereleases),
//      OR upstream's main branch (master) has a new commit, OR our main branch has a new commit. Each qualifying
//      state builds once (deduplicated against published release build-meta markers; never re-runs a commit
//      already built). CI never commits back to main during a build, avoiding self-trigger loops.
//   2. Failure suppression: if the last actual build-and-release job failed and our main branch has NO new
//      commits since that failed run (compare ahead_by == 0), do NOT retry the same failed upstream commit
//      (its SHA is read from the failed run's decide job log). A NEW upstream release or upstream master
//      commit is still attempted once (each upstream state builds once), and a new commit on our main
//      re-arms every build per spec. Gate-skipped and cancelled runs never count as build failures.
//   3. Release naming (in tools/release/meta.mjs): tag, title and asset all carry upstream version and patch version.

import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readJson, resolveRepo } from '../lib/fsx.mjs';
import { readUpstream } from '../lib/upstream.mjs';
import { compareTags } from '../upstream/bump.mjs';
import { parseBuildMetaMarker } from '../release/meta.mjs';

if (!process.env.NODE_USE_ENV_PROXY) process.env.NODE_USE_ENV_PROXY = '1';
if (!process.env.https_proxy && process.env.HTTPS_PROXY) process.env.https_proxy = process.env.HTTPS_PROXY;
if (!process.env.http_proxy && process.env.HTTP_PROXY) process.env.http_proxy = process.env.HTTP_PROXY;

const FAILED_CONCLUSIONS = new Set(['failure', 'timed_out']);

/** Extract numeric version from `dsh-v0.3.0-rc.5` or `v0.3.0-rc.5`. */
export function versionFromReleaseTag(tag) {
  const s = String(tag || '');
  return s.replace(/^dsh-v/i, '').replace(/^v/i, '');
}

/**
 * Pure release-build decision (see module header for exact rules).
 * @returns {{ run: boolean, reason: string, upstreamCommit: string, upstreamRef: string, upstreamVersion: string, upstreamReleaseTag: string }}
 */
export function decideReleaseBuild(input) {
  const {
    eventName = 'schedule',
    eventHeadSha = '',
    currentMainSha = '',
    configuredPinCommit = '',
    pinUpstreamVersion = '',
    latestUpstreamRelease = null,
    upstreamMasterSha = '',
    upstreamMasterVersion = '',
    manualRef = null,
    lastBuild = null,
    builtRecords = [],
  } = input;

  const deny = (reason) => ({
    run: false, reason, upstreamCommit: '', upstreamRef: '', upstreamVersion: '', upstreamReleaseTag: '',
  });
  const allow = (reason, c) => ({
    run: true,
    reason,
    upstreamCommit: c.commit,
    upstreamRef: c.ref || c.commit,
    upstreamVersion: c.version || pinUpstreamVersion,
    upstreamReleaseTag: c.upstreamReleaseTag || '',
  });

  // Failure suppression applies per upstream state: the upstream commit whose build just failed is not
  // retried while our main has no new commits, but a different (new) upstream commit is still attempted.
  // When the failed run predates the decide-log marker (failedCommit unknown), stay conservative.
  const FAILED_REASON = 'previous-build-failed-main-has-no-new-commits';
  let suppressed = false;
  const isSuppressed = (candidate) => {
    if (!lastBuild || !FAILED_CONCLUSIONS.has(lastBuild.conclusion) || Number(lastBuild.aheadByOnMain) !== 0) return false;
    const failedCommit = String(lastBuild.upstreamCommit || '');
    if (!failedCommit) return true;
    return String(candidate.commit) === failedCommit;
  };

  // Rule B: push to our own main branch -> build that commit's pinned upstream once.
  if (eventName === 'push') {
    if (eventHeadSha && currentMainSha && eventHeadSha !== currentMainSha) {
      return deny('superseded-by-newer-main-push');
    }
    const candidate = { commit: configuredPinCommit, ref: configuredPinCommit, version: pinUpstreamVersion, upstreamReleaseTag: '' };
    if (builtRecords.some((r) => String(r.ourSha) === String(currentMainSha) && String(r.upstreamCommit) === String(candidate.commit))) {
      return deny('this-main-commit-already-built');
    }
    if (isSuppressed(candidate)) return deny(FAILED_REASON);
    return allow('our-main-new-commit', candidate);
  }

  // Rule C: manual workflow_dispatch with an explicit upstream ref (tag / branch / sha).
  if (manualRef && manualRef.commit) {
    if (builtRecords.some((r) => String(r.upstreamCommit) === String(manualRef.commit))) {
      return deny('upstream-commit-already-built');
    }
    const candidate = {
      commit: manualRef.commit,
      ref: manualRef.ref || manualRef.commit,
      version: manualRef.version || pinUpstreamVersion,
      upstreamReleaseTag: manualRef.upstreamReleaseTag || '',
    };
    if (isSuppressed(candidate)) return deny(FAILED_REASON);
    return allow('manual-upstream-ref', candidate);
  }

  // Rule D: upstream poll (schedule / workflow_dispatch without ref / repository_dispatch).
  // An upstream GitHub release builds once per upstream release tag/commit (and never an older-version side
  // tag below our pin version). A release whose tag commit was already built (e.g. by a main push) is not rebuilt.
  if (latestUpstreamRelease && latestUpstreamRelease.commit && latestUpstreamRelease.tag) {
    const tagAlreadyBuilt = builtRecords.some((r) => r.upstreamReleaseTag && String(r.upstreamReleaseTag) === String(latestUpstreamRelease.tag));
    const commitAlreadyBuilt = builtRecords.some((r) => String(r.upstreamCommit) === String(latestUpstreamRelease.commit));
    const notOlderThanPin = !pinUpstreamVersion || compareTags(latestUpstreamRelease.version, pinUpstreamVersion) >= 0;
    if (!tagAlreadyBuilt && !commitAlreadyBuilt && notOlderThanPin) {
      const candidate = {
        commit: latestUpstreamRelease.commit,
        ref: latestUpstreamRelease.tag,
        version: latestUpstreamRelease.version,
        upstreamReleaseTag: latestUpstreamRelease.tag,
      };
      if (!isSuppressed(candidate)) return allow('upstream-new-release', candidate);
      suppressed = true;
    }
  }

  if (upstreamMasterSha && String(upstreamMasterSha) !== String(configuredPinCommit)) {
    if (!builtRecords.some((r) => String(r.upstreamCommit) === String(upstreamMasterSha))) {
      const candidate = {
        commit: upstreamMasterSha,
        ref: upstreamMasterSha,
        version: upstreamMasterVersion || pinUpstreamVersion,
        upstreamReleaseTag: '',
      };
      if (!isSuppressed(candidate)) return allow('upstream-main-branch-commit', candidate);
      suppressed = true;
    }
  }

  if (suppressed) return deny(FAILED_REASON);
  return deny('no-new-upstream-release-or-branch-commit');
}

async function ghJobLog(token, repo, jobId) {
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/jobs/${jobId}/logs`, {
    signal: AbortSignal.timeout(60000),
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'deepseek-harness-win7-release-gate',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!r.ok) return '';
  return r.text();
}

async function ghApi(token, apiPath, raw = false) {
  const r = await fetch(`https://api.github.com${apiPath}`, {
    signal: AbortSignal.timeout(60000),
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'User-Agent': 'deepseek-harness-win7-release-gate',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!r.ok) {
    const err = new Error(`GitHub API ${apiPath} -> HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    err.status = r.status;
    throw err;
  }
  return raw ? r.text() : r.json();
}

function lsRemote(repository, args) {
  const r = spawnSync('git', ['ls-remote', repository, ...args], { encoding: 'utf8', timeout: 120000 });
  if (r.status !== 0) throw new Error(`git ls-remote failed: ${r.stderr || r.stdout}`);
  return r.stdout;
}

function resolveTagCommit(repository, tag) {
  const out = lsRemote(repository, [`refs/tags/${tag}`, `refs/tags/${tag}^{}`]);
  const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let plain = '';
  for (const line of lines) {
    const [sha, ref] = line.split(/\s+/);
    if (ref === `refs/tags/${tag}^{}`) return sha;
    if (ref === `refs/tags/${tag}`) plain = sha;
  }
  if (plain) return plain;
  throw new Error(`upstream tag ${tag} not found in ls-remote output`);
}

function resolveBranchSha(repository, branch) {
  const out = lsRemote(repository, [`refs/heads/${branch}`]);
  const line = out.split(/\r?\n/).map((l) => l.trim()).find((l) => l.endsWith(`refs/heads/${branch}`));
  if (!line) throw new Error(`upstream branch refs/heads/${branch} not found`);
  return line.split(/\s+/)[0];
}

export async function run(argv = {}) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN or GH_TOKEN is required for release gate');
  const repo = process.env.GITHUB_REPOSITORY || argv['--repo'];
  if (!repo) throw new Error('GITHUB_REPOSITORY or --repo is required');

  const upstreamDoc = await readUpstream();
  const rootPkg = await readJson(resolveRepo('package.json'));
  const patchVersion = String(argv['--patch-version'] ?? rootPkg.version);
  const configuredPinCommit = String(upstreamDoc.tracking.commit);
  const upstreamSlugMatch = /github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/i.exec(String(upstreamDoc.repository));
  const upstreamSlug = upstreamSlugMatch ? upstreamSlugMatch[1] : 'deepseek-ai/deepseek-harness';

  const versionCache = new Map();
  const packageVersionAt = async (commit) => {
    if (!commit) return '';
    if (versionCache.has(commit)) return versionCache.get(commit);
    let ver = '';
    try {
      const text = await ghApi(token, `/repos/${upstreamSlug}/contents/package.json?ref=${encodeURIComponent(commit)}`, true);
      ver = String(JSON.parse(text).version || '');
    } catch {
      ver = '';
    }
    versionCache.set(commit, ver);
    return ver;
  };

  const refJson = await ghApi(token, `/repos/${repo}/git/ref/heads/main`);
  const currentMainSha = String(refJson?.object?.sha || process.env.GITHUB_SHA || '');
  const eventName = String(process.env.EVENT_NAME || argv['--event-name'] || 'schedule');
  const eventHeadSha = String(process.env.EVENT_HEAD_SHA || process.env.GITHUB_SHA || currentMainSha);

  // Last actual build job conclusion (skip gate-skipped and cancelled build jobs).
  let lastBuild = null;
  const runsBody = await ghApi(token, `/repos/${repo}/actions/workflows/release.yml/runs?per_page=20&branch=main`);
  const runs = (runsBody.workflow_runs ?? []).filter((r) => r.status === 'completed');
  for (const r of runs) {
    const jobsBody = await ghApi(token, `/repos/${repo}/actions/runs/${r.id}/jobs?per_page=30`);
    const buildJob = (jobsBody.jobs ?? []).find((j) => j.name === 'build-and-release');
    if (!buildJob) continue;
    const c = String(buildJob.conclusion || '');
    if (c === 'success' || FAILED_CONCLUSIONS.has(c)) {
      let aheadByOnMain = 0;
      if (String(r.head_sha) !== currentMainSha) {
        try {
          const cmp = await ghApi(token, `/repos/${repo}/compare/${r.head_sha}...${currentMainSha}`);
          aheadByOnMain = Number(cmp.ahead_by ?? 0);
        } catch {
          aheadByOnMain = 1;
        }
      }
      // For a failed build, read the decide job log to learn which upstream commit failed, so the gate
      // suppresses only retries of that same upstream state and still attempts new upstream states once.
      let failedUpstreamCommit = '';
      if (FAILED_CONCLUSIONS.has(c)) {
        const decideJob = (jobsBody.jobs ?? []).find((j) => j.name === 'decide');
        if (decideJob && decideJob.id) {
          try {
            const logText = await ghJobLog(token, repo, decideJob.id);
            const m = /release-gate: run=\S+ reason=\S+ upstreamCommit=([0-9a-f]{7,40})\b/.exec(logText);
            if (m) failedUpstreamCommit = m[1];
          } catch {
            failedUpstreamCommit = '';
          }
        }
      }
      lastBuild = { conclusion: c, headSha: String(r.head_sha), aheadByOnMain, upstreamCommit: failedUpstreamCommit };
      break;
    }
  }

  // Successful published release markers for dedup.
  const rels = await ghApi(token, `/repos/${repo}/releases?per_page=100`);
  const builtRecords = [];
  for (const rel of Array.isArray(rels) ? rels : []) {
    if (rel.draft) continue;
    const m = parseBuildMetaMarker(rel.body);
    if (m && m.upstreamCommit) {
      builtRecords.push({
        tag: rel.tag_name,
        ourSha: m.ourSha || '',
        upstreamCommit: m.upstreamCommit,
        upstreamVersion: m.upstreamVersion || '',
        upstreamReleaseTag: m.upstreamReleaseTag || '',
      });
    }
  }

  const pinUpstreamVersion = (await packageVersionAt(configuredPinCommit)) || versionFromReleaseTag(String(upstreamDoc.tracking.pin));

  let manualRef = null;
  const inputRef = String(process.env.INPUT_REF || '').trim();
  if (eventName === 'workflow_dispatch' && inputRef) {
    const commitObj = await ghApi(token, `/repos/${upstreamSlug}/commits/${encodeURIComponent(inputRef)}`);
    const commit = String(commitObj.sha);
    const isTag = /^dsh-v|^v\d/i.test(inputRef);
    manualRef = {
      commit,
      ref: inputRef,
      version: isTag ? (versionFromReleaseTag(inputRef) || await packageVersionAt(commit) || pinUpstreamVersion) : (await packageVersionAt(commit) || pinUpstreamVersion),
      upstreamReleaseTag: isTag ? inputRef : '',
    };
  }

  let latestUpstreamRelease = null;
  let upstreamMasterSha = '';
  let upstreamMasterVersion = '';
  if (eventName !== 'push' && !manualRef) {
    const uReleases = await ghApi(token, `/repos/${upstreamSlug}/releases?per_page=10`);
    const nonDraft = (Array.isArray(uReleases) ? uReleases : []).filter((r) => !r.draft);
    nonDraft.sort((a, b) => String(b.published_at || b.created_at).localeCompare(String(a.published_at || a.created_at)));
    if (nonDraft.length > 0) {
      const r = nonDraft[0];
      latestUpstreamRelease = {
        tag: String(r.tag_name),
        version: versionFromReleaseTag(r.tag_name),
        publishedAt: String(r.published_at || r.created_at || ''),
        commit: resolveTagCommit(String(upstreamDoc.repository), String(r.tag_name)),
      };
    }
    const branch = String(upstreamDoc.tracking.channel || 'master');
    upstreamMasterSha = resolveBranchSha(String(upstreamDoc.repository), branch);
    upstreamMasterVersion = await packageVersionAt(upstreamMasterSha);
  }

  const decision = decideReleaseBuild({
    eventName,
    eventHeadSha,
    currentMainSha,
    configuredPinCommit,
    pinUpstreamVersion,
    latestUpstreamRelease,
    upstreamMasterSha,
    upstreamMasterVersion,
    manualRef,
    lastBuild,
    builtRecords,
  });

  const outputs = {
    run: decision.run ? 'true' : 'false',
    reason: decision.reason,
    our_main_sha: currentMainSha,
    patch_version: patchVersion,
    upstream_commit: decision.upstreamCommit || '',
    upstream_ref: decision.upstreamRef || '',
    upstream_version: decision.upstreamVersion || '',
    upstream_release_tag: decision.upstreamReleaseTag || '',
  };

  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(outputs).map(([k, v]) => `${k}=${String(v).replace(/\r?\n/g, '')}`).join('\n') + '\n', 'utf8');
  }
  console.log(`release-gate: run=${outputs.run} reason=${outputs.reason} upstreamCommit=${outputs.upstream_commit || '-'} upstreamVersion=${outputs.upstream_version || '-'} ourMain=${currentMainSha.slice(0, 12)}`);
  return { ok: true, decision, outputs };
}

async function main() {
  try {
    await run(process.argv.slice(2).reduce((acc, a, i, arr) => {
      if (a.startsWith('--')) acc[a] = arr[i + 1];
      return acc;
    }, {}));
  } catch (err) {
    console.error(`release-gate error: ${err && err.stack ? err.stack : String(err)}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.basename(process.argv[1]).startsWith('release-gate')) {
  await main();
}
