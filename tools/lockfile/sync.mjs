// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make lockfile-save | lockfile-use` — carry the resolved dependency graph of the patched tree.
//
// A patch project changes the dependency set (it adds workspace packages and, in our case, an
// onlyBuiltDependencies policy), so upstream's committed lockfile is not the graph we ship.
// Saving the resolved one under vendor/lockfile/ makes CI and other machines build exactly what
// was verified, without pretending the lockfile is a patch.
import { copyFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fail, log, resolveRepo } from '../lib/fsx.mjs';
import { WORK_DIR } from '../lib/paths.mjs';

const SOURCE = path.join(WORK_DIR, 'pnpm-lock.yaml');
const STORE = resolveRepo('vendor', 'lockfile', 'win7-pnpm-lock.yaml');

export async function run(argv) {
  const mode = argv['--save'] ? 'save' : argv['--use'] ? 'use' : argv._?.[0];
  if (mode === 'save') {
    if (!(await exists(SOURCE))) fail('no work/pnpm-lock.yaml — run `pnpm install` in work/ first');
    await mkdir(path.dirname(STORE), { recursive: true });
    await copyFile(SOURCE, STORE);
    const size = (await stat(STORE)).size;
    log(`saved the resolved lockfile → vendor/lockfile/win7-pnpm-lock.yaml (${Math.round(size / 1024)} KiB)`);
    log('commit it, and CI will install with --frozen-lockfile');
    return { ok: true, mode, store: STORE };
  }
  if (mode === 'use') {
    if (!(await exists(STORE))) fail('no vendor/lockfile/win7-pnpm-lock.yaml — run `make lockfile-save` once first');
    await mkdir(WORK_DIR, { recursive: true });
    if (!(await exists(path.join(WORK_DIR, '.git')))) fail('no work tree — run `make work` first');
    await copyFile(STORE, SOURCE);
    log('restored the saved lockfile into work/ — install with `pnpm install --frozen-lockfile`');
    return { ok: true, mode };
  }
  fail('usage: node tools/cli.mjs lockfile save | use');
}

async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}
