// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make kit-install` — put the built compat kit next to the app binary, which is the only place
// the Windows loader will search before system directories. No registry, no installer hooks: the
// kit travels inside the app directory and only affects processes launched from it.
import { copyFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { exists, fail, log } from '../lib/fsx.mjs';
import { COMPAT_DIR } from '../lib/paths.mjs';

export async function run(argv) {
  const outDir = argv['--into'] ?? 'dist/win-unpacked';
  const target = path.resolve(outDir);
  const src = path.join(COMPAT_DIR, 'out');
  if (!(await exists(src))) fail('no kit built — run `make kit` first');
  if (!(await exists(target))) fail(`target directory ${outDir} does not exist — build the app first`);
  const files = (await readdir(src)).filter((f) => /\.(dll|json)$/i.test(f));
  await mkdir(target, { recursive: true });
  for (const file of files) {
    await copyFile(path.join(src, file), path.join(target, file));
    log(`installed ${path.join(outDir, file)}`);
  }
  log(`kit: ${files.length} file(s) into ${outDir}`);
  return { ok: true, installed: files };
}
