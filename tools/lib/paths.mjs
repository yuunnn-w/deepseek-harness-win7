// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Derived from kimi-code-win7 (Copyright (c) 2026 kimi-code-win7 contributors, MITNC-1.0).
// Repo layout contract. If a path convention changes, it changes here and in docs/architecture.md.
import path from 'node:path';
import { resolveRepo } from './fsx.mjs';

export const CACHE_DIR = resolveRepo('.cache');
export const TOOLCHAIN_DIR = path.join(CACHE_DIR, 'toolchain');
export const UPSTREAM_CACHE = path.join(CACHE_DIR, 'upstream.git');
export const WORK_DIR = resolveRepo('work');
export const PATCHES_DIR = resolveRepo('patches');
export const OVERLAY_DIR = resolveRepo('overlay');
export const ASSETS_DIR = resolveRepo('assets');
export const VENDOR_DIR = resolveRepo('vendor');
export const DIST_DIR = resolveRepo('dist');
export const REPORTS_DIR = resolveRepo('reports');
export const COMPAT_DIR = resolveRepo('compat');

/**
 * Namespaces this project owns inside the work tree. Anything under these paths comes from
 * overlay/ and must never be created by a patch.
 */
export const COMPANION_ROOTS = ['companion/'];

export const CONFIG = {
  upstream: resolveRepo('upstream.json'),
  toolchain: resolveRepo('config', 'toolchain.json'),
  win7Missing: resolveRepo('config', 'win7-missing.json'),
  auditWin7Surface: resolveRepo('config', 'win7-surface.json'),
  win7RunProbes: resolveRepo('config', 'win7-run-probes.json'),
  vendorManifest: resolveRepo('vendor', 'manifest.json'),
  packageAssertions: resolveRepo('config', 'package-assertions.json'),
  reports: {
    sync: path.join(REPORTS_DIR, 'sync.json'),
    patchDrift: path.join(REPORTS_DIR, 'patch-drift.json'),
    win7Surface: path.join(REPORTS_DIR, 'win7-surface.json'),
    win7Symbols: path.join(REPORTS_DIR, 'win7-symbols.json'),
    win7ShimReport: path.join(REPORTS_DIR, 'win7-shimimports.json'),
    baselineWin7Surface: path.join(REPORTS_DIR, 'baseline', 'win7-surface.json'),
  },
};
