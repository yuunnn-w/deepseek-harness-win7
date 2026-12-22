// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make bump REF=dsh-v…` or `make bump-next` — try/move the upstream pin forward and re-roll the
// series against the new upstream so patches never silently accumulate stale context.
import path from 'node:path';
import { log, readJson, writeJson } from '../lib/fsx.mjs';
import { git } from '../lib/git.mjs';
import { CACHE_DIR, CONFIG, PATCHES_DIR, UPSTREAM_CACHE } from '../lib/paths.mjs';
import { createWorktree, ensureCache, fetchRef, readUpstream, removeWorktree } from '../lib/upstream.mjs';
import { readActiveSeries } from '../lib/patchset.mjs';
import { stageOverlay } from '../lib/series.mjs';
import { run as verify } from '../patch/verify.mjs';
import { run as prepare } from '../work/prepare.mjs';
import { run as reroll } from '../patch/reroll.mjs';

/**
 * Parse `dsh-v0.3.0-rc.4`, `dsh-v0.3.0` (or bare `0.3.0-rc.4` / `v0.3.0`) into a sortable key.
 * Prerelease rank: alpha/alpha-N < beta/beta-N < rc/rc-N < release.
 */
export function tagKey(tag) {
  const s = String(tag ?? '');
  const m = /(?:^|[/@v])(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)(?:[.-](\d+))?)?(?:[+-]|$)/.exec(s);
  if (!m) return [0, 0, 0, 0, 0];
  const rank = m[4] === 'alpha' ? 1 : m[4] === 'beta' ? 2 : m[4] === 'rc' ? 3 : 4;
  return [Number(m[1]), Number(m[2]), Number(m[3]), rank, Number(m[5] ?? 0)];
}

/** Whether a ref string names a numeric semver tag (e.g. dsh-v0.3.0-rc.4) rather than a branch like master. Major may be 0. */
export function hasSemverTag(ref) {
  return /(?:^|[/@v])\d+\.\d+\.\d+/.test(String(ref ?? ''));
}

export function compareTags(a, b) {
  const ka = tagKey(a);
  const kb = tagKey(b);
  for (let i = 0; i < ka.length; i += 1) if (ka[i] !== kb[i]) return ka[i] - kb[i];
  return String(a).localeCompare(String(b));
}

export async function listRemoteTags(repository, pattern) {
  await ensureCache(repository);
  const out = git(['ls-remote', '--tags', '--refs', 'origin', pattern], { cwd: UPSTREAM_CACHE });
  const tags = out.stdout
    .split('\n')
    .map((line) => line.trim().split('\t')[1])
    .filter(Boolean)
    .map((ref) => ref.replace('refs/tags/', ''));
  return tags.sort(compareTags);
}

/**
 * A patch stack is cumulative: later commits edit lines introduced by earlier commits. Gate pin moves
 * on the exact `git am --3way` sequence `work prepare` uses, in a throwaway standalone clone.
 */
export async function checkSeriesInOrder(cache, commit) {
  const dir = path.join(CACHE_DIR, 'bump-series-check');
  await createWorktree(cache, dir, commit, 'cm-bump-series-check');
  try {
    await stageOverlay(dir);
    const series = await readActiveSeries();
    const failed = [];
    for (const rel of series) {
      const r = git(['am', '--3way', '--quiet', path.join(PATCHES_DIR, rel)], { cwd: dir, allowFail: true });
      if (r.status !== 0) {
        failed.push(rel);
        git(['am', '--abort'], { cwd: dir, allowFail: true });
      }
    }
    return { seriesLength: series.length, applied: series.length - failed.length, failed };
  } finally {
    await removeWorktree(cache, dir);
  }
}

/** Whether tagCommit is already contained in pinCommit (so a branch pin is not moved backwards). */
export function isAncestorCommit(tagCommit, pinCommit, cwd = UPSTREAM_CACHE) {
  if (!tagCommit || !pinCommit) return false;
  return git(['merge-base', '--is-ancestor', tagCommit, pinCommit], { cwd, allowFail: true }).status === 0;
}

export async function run(argv) {
  const doc = await readUpstream();
  let ref = argv['--ref'];
  if (!ref && argv['--next']) {
    const tags = await listRemoteTags(doc.repository, doc.tracking.refPattern);
    const newer = [];
    for (const t of tags) {
      if (!hasSemverTag(t)) continue;
      if (compareTags(t, doc.tracking.pin) > 0 || !hasSemverTag(doc.tracking.pin)) {
        // Resolve tag object commit locally (fetch if needed) to compare ancestry with branch pins.
        const r = git(['fetch', '--quiet', '--no-tags', 'origin', `refs/tags/${t}:refs/tags/${t}`], { cwd: UPSTREAM_CACHE, allowFail: true });
        if (r.status !== 0) continue;
        const tagCommit = git(['rev-list', '-n', '1', `refs/tags/${t}`], { cwd: UPSTREAM_CACHE, allowFail: true }).stdout.trim();
        if (doc.tracking.commit && isAncestorCommit(tagCommit, doc.tracking.commit)) continue;
        newer.push(t);
      }
    }
    if (!newer.length) {
      log(`already at or ahead of the newest ${doc.tracking.refPattern} tag (current pin: ${doc.tracking.pin} @ ${String(doc.tracking.commit).slice(0, 12)})`);
      return { ok: true, upToDate: true, ref: doc.tracking.pin };
    }
    ref = newer[newer.length - 1];
    log(`candidate: ${ref} (${newer.length - 1} newer candidate tag(s) skipped ahead)`);
  }
  if (!ref) {
    log('usage: make bump REF=dsh-v…   or   make bump-next');
    return { ok: false };
  }

  const cache = await ensureCache(doc.repository);
  // Fetch the remote ref directly rather than `sync` (which would re-use tracking.commit when ref === pin,
  // a bug for branch pins like master). pinRef(ref) is updated, upstream.json stays untouched until --apply.
  const commit = await fetchRef(cache, ref);
  const seq = await checkSeriesInOrder(cache, commit);
  if (seq.failed.length) {
    log(`\n${seq.failed.length} patch(es) failed sequential git am --3way against ${ref} (${seq.failed.join(', ')}); the pin was NOT moved.`);
    log('apply the series with --keep-going in a worktree at ' + commit + ', resolve the failing hunks there, then re-run `make bump REF=' + ref + ' APPLY=1`.');
    return { ok: false, conflicts: seq.failed };
  }
  if (argv['--apply']) {
    const fresh = await readJson(CONFIG.upstream);
    fresh.tracking.pin = ref;
    fresh.tracking.commit = commit;
    await writeJson(CONFIG.upstream, fresh);
    await prepare({});
    await reroll({});
    await verify({ '--ref': ref, '--fetch': false, '--report-only': true });
    log(`pin moved to ${ref} and patches re-rolled. Review the diff, then commit.`);
  } else {
    log(`series applies cleanly against ${ref} (${seq.applied}/${seq.seriesLength} patches applied sequentially by git am --3way).`);
    log('re-run with --apply to move the pin and re-roll the patch files.');
  }
  return { ok: true, ref, commit };
}
