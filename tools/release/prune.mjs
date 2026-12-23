// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Release retention: keep only the latest N published (non-draft) GitHub releases (default 2) to
// save repository storage. Older releases are deleted together with their git tags so assets and
// tag refs do not accumulate. Draft releases are never touched. Cleanup failures are reported as
// warnings and never throw, so a retention hiccup can never turn an already-published release into
// a failed `build-and-release` job (which would wrongly trip release failure suppression).

import { spawnSync } from 'node:child_process';
import { log } from '../lib/fsx.mjs';

/**
 * Pure selection of which non-draft releases to keep and which to delete.
 * Newest = greatest (published_at || created_at) ISO timestamp, tie-broken by numeric `id` desc.
 * `protectTag` (when present among non-draft releases) is guaranteed a slot inside `keep` by
 * replacing the last keep slot, so total kept never exceeds `keep` and the new tag is never deleted.
 */
export function selectReleasesToPrune(releases, { keep = 2, protectTag = '' } = {}) {
  const k = Number(keep);
  if (!Number.isInteger(k) || k < 1) throw new Error(`keep must be an integer >= 1, got ${keep}`);
  const nonDraft = (Array.isArray(releases) ? releases : []).filter((r) => r && !r.draft && r.tag_name);
  const sorted = [...nonDraft].sort((a, b) => {
    const ta = String(a.published_at || a.created_at || '');
    const tb = String(b.published_at || b.created_at || '');
    if (ta !== tb) return tb.localeCompare(ta);
    return Number(b.id || 0) - Number(a.id || 0);
  });
  const keepList = sorted.slice(0, k);
  if (protectTag) {
    const protectedItem = sorted.find((r) => String(r.tag_name) === String(protectTag));
    if (protectedItem && !keepList.some((r) => r.id === protectedItem.id)) {
      if (keepList.length >= k) keepList[keepList.length - 1] = protectedItem;
      else keepList.push(protectedItem);
    }
  }
  const keptIds = new Set(keepList.map((r) => r.id));
  return {
    keep: keepList,
    prune: sorted.filter((r) => !keptIds.has(r.id)),
    nonDraftCount: sorted.length,
  };
}

function repoFromRemote() {
  const r = spawnSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout.trim()) throw new Error('no origin remote configured — pass --repo owner/repo');
  const m = /github\.com[:/]([^/]+\/[^/\s]+?)(?:\.git)?\s*$/i.exec(r.stdout.trim());
  if (!m) throw new Error(`origin is not a GitHub remote: ${r.stdout.trim()}`);
  return m[1];
}

function ghToken() {
  const fromEnv = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  const r = spawnSync('gh', ['auth', 'token'], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0 || !r.stdout.trim()) throw new Error('no GitHub token available');
  return r.stdout.trim();
}

async function api(token, url, method = 'GET') {
  return fetch(url, {
    method,
    signal: AbortSignal.timeout(60000),
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  });
}

export async function run(argv = {}, io = {}) {
  const keep = Number(argv['--keep'] ?? 2);
  const protectTag = argv['--protect-tag'] !== undefined && argv['--protect-tag'] !== true ? String(argv['--protect-tag']) : '';
  const repo = argv['--repo'] ? String(argv['--repo']) : (process.env.GITHUB_REPOSITORY || repoFromRemote());
  const token = io.token || ghToken();
  const base = `https://api.github.com/repos/${repo}`;

  try {
    const releases = [];
    for (let page = 1; page <= 10; page += 1) {
      const r = await api(token, `${base}/releases?per_page=100&page=${page}`);
      if (!r.ok) throw new Error(`list releases HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
      const batch = await r.json();
      if (!Array.isArray(batch)) break;
      releases.push(...batch);
      if (batch.length < 100) break;
    }

    const plan = selectReleasesToPrune(releases, { keep, protectTag });
    log(`release retention check on ${repo}: ${plan.nonDraftCount} non-draft release(s), keeping ${plan.keep.length} (limit ${keep}), pruning ${plan.prune.length}`);
    const warnings = [];
    const pruned = [];
    for (const rel of plan.prune) {
      const tag = String(rel.tag_name);
      try {
        const dr = await api(token, `${base}/releases/${rel.id}`, 'DELETE');
        if (!dr.ok && dr.status !== 404) throw new Error(`delete release ${tag} (id=${rel.id}) HTTP ${dr.status}: ${(await dr.text()).slice(0, 200)}`);
        const refPath = tag.split('/').map(encodeURIComponent).join('/');
        const tr = await api(token, `${base}/git/refs/tags/${refPath}`, 'DELETE');
        if (!tr.ok && tr.status !== 404 && tr.status !== 422) warnings.push(`deleted release ${tag} but tag ref cleanup returned HTTP ${tr.status}`);
        pruned.push(tag);
        log(`pruned old release: ${tag} (deleted release${tr.ok || tr.status === 404 ? ' and git tag' : ''})`);
      } catch (err) {
        warnings.push(`${tag}: ${err.message}`);
        log(`warning: failed to prune ${tag}: ${err.message}`);
      }
    }
    for (const w of warnings) log(`retention warning: ${w}`);
    return {
      ok: true,
      kept: plan.keep.map((r) => String(r.tag_name)),
      pruned,
      nonDraftCount: plan.nonDraftCount,
      warnings,
    };
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    log(`warning: release retention check failed (already-published release is unaffected): ${message}`);
    return { ok: true, kept: [], pruned: [], nonDraftCount: 0, warnings: [message] };
  }
}
