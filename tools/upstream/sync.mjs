// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Derived from kimi-code-win7 (Copyright (c) 2026 kimi-code-win7 contributors, MITNC-1.0).
// `make sync` — fetch the pinned commit into .cache/upstream.git and record provenance.
// Pin is immutable by commit: if tracking.commit is already in the local mirror, no network is needed.
import { log, readJson, writeJson } from '../lib/fsx.mjs';
import { CONFIG } from '../lib/paths.mjs';
import { fetchRef, ensureCache, hasCommit, readUpstream, resolveCommit, writeSyncReport, pinRef } from '../lib/upstream.mjs';
import { git } from '../lib/git.mjs';

export async function run(argv) {
  const doc = await readUpstream();
  const explicitRef = argv['--ref'] !== undefined;
  const ref = argv['--ref'] ?? doc.tracking.pin;
  const pinnedCommit = argv['--commit'] ?? (ref === doc.tracking.pin ? doc.tracking.commit : null);
  const cache = await ensureCache(doc.repository);

  let commit;
  if (pinnedCommit && !argv['--write']) {
    if (!hasCommit(cache, pinnedCommit)) {
      log(`fetching pinned commit ${pinnedCommit} from ${doc.repository}`);
      await fetchRef(cache, ref, { sha: pinnedCommit });
    } else {
      log(`pinned commit ${pinnedCommit} already in local mirror (offline-verified)`);
      git(['update-ref', pinRef(ref), pinnedCommit], { cwd: cache });
    }
    const actual = resolveCommit(cache, `${pinnedCommit}^{commit}`);
    if (actual !== pinnedCommit) throw new Error(`pinned commit mismatch: expected ${pinnedCommit}, got ${actual}`);
    commit = pinnedCommit;
  } else {
    log(`fetching ${ref} from ${doc.repository}`);
    commit = await fetchRef(cache, ref, { depth: Number(argv['--depth'] ?? 0) || 0 });
  }

  const tagSha = resolveCommit(cache, pinRef(ref));
  if (argv['--write']) {
    const fresh = await readJson(CONFIG.upstream);
    fresh.tracking.pin = ref;
    fresh.tracking.commit = commit;
    await writeJson(CONFIG.upstream, fresh);
    log(`upstream.json pinned to ${commit.slice(0, 7)}`);
  }
  const subject = git(['log', '-1', '--format=%s', commit], { cwd: cache }).stdout.trim();
  const date = git(['log', '-1', '--format=%cI', commit], { cwd: cache }).stdout.trim();
  await writeSyncReport({
    repository: doc.repository,
    ref,
    commit,
    tagSha,
    subject,
    upstreamDate: date,
    cache: '.cache/upstream.git',
  });
  log(`resolved ${ref} -> ${commit.slice(0, 7)} "${subject}"`);
  return { ok: true, ref, commit };
}
