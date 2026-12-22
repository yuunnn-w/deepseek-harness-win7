// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make overlay-check` — the two overlay invariants, enforced without building anything:
//  1. additive only: no overlay path may already exist at the pinned upstream commit
//     (if it does, the change has to become a patch);
//  2. namespace: everything we add lives under companion/, unless it is declared in
//     overlay/ALLOWED_PATHS.json (an upstream-owned directory we deliberately populate).
// It also fails the build-plugin contract: an alias rule may not point at a file that the
// overlay does not provide, because that breaks at bundle time with a confusing error.
import { exists, fail, log, readJson, resolveRepo } from '../lib/fsx.mjs';
import { COMPANION_ROOTS, OVERLAY_DIR } from '../lib/paths.mjs';
import { overlayFiles } from '../lib/overlay.mjs';
import { git } from '../lib/git.mjs';
import { readUpstream } from '../lib/upstream.mjs';
import { UPSTREAM_CACHE } from '../lib/paths.mjs';

const ALLOWED = resolveRepo('overlay', 'ALLOWED_PATHS.json');

export async function run() {
  const files = (await overlayFiles()).map((f) => f.replace(/\\/g, '/'));
  const allowed = (await exists(ALLOWED)) ? (await readJson(ALLOWED)).prefixes ?? [] : [];
  const findings = [];

  for (const f of files) {
    if (!COMPANION_ROOTS.some((c) => f.startsWith(c)) && !allowed.some((p) => f.startsWith(p))) {
      findings.push({ file: f, message: 'outside companion/ — declare it in overlay/ALLOWED_PATHS.json if intentional' });
    }
  }

  const doc = await readUpstream();
  if (await exists(UPSTREAM_CACHE)) {
    for (const rel of files) {
      const r = git(['cat-file', '-e', `${doc.tracking.commit}:${rel}`], { cwd: UPSTREAM_CACHE, allowFail: true });
      if (r.status === 0) findings.push({ file: rel, message: 'exists at the pinned upstream commit — convert it into a patch' });
    }
    log(`checked ${files.length} overlay files against ${doc.tracking.commit.slice(0, 7)}`);
  } else {
    log('(no upstream cache — run `make sync` to also test the additivity rule)');
  }

  // Alias contract: every "to" target of the edition plugin must be an overlay file.
  const pluginConfigPath = resolveRepo(OVERLAY_DIR, 'companion', 'build', 'aliases.json');
  if (await exists(pluginConfigPath)) {
    const rules = await readJson(pluginConfigPath);
    const have = new Set(files);
    for (const rule of rules.replacements ?? []) {
      const target = `companion/${rule.target}`;
      if (!have.has(target)) {
        findings.push({ file: 'companion/build/aliases.json', message: `alias ${rule.from} → ${target} but that overlay file does not exist` });
      }
    }
    log(`checked ${rules.replacements?.length ?? 0} alias rules`);
  }

  for (const f of findings) log(`ERROR ${f.file}: ${f.message}`);
  log(`overlay-check: ${files.length} files, ${findings.length} errors`);
  return { ok: findings.length === 0, files: files.length, errors: findings.length };
}
