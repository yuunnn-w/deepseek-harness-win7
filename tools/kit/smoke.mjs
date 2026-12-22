// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make kit-smoke` — compile and run compat/tests/kit-smoke.c against the built kit.
// It proves the mechanism, not just the link: the api-set forwarder must resolve through
// win7fixups.dll, and the implementations must give correct timeout/wakeup/clock behaviour.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { exists, fail, log } from '../lib/fsx.mjs';
import { COMPAT_DIR } from '../lib/paths.mjs';

const COMPILERS = [process.env.DSH_WIN7_KIT_CC, 'x86_64-w64-mingw32-gcc', 'gcc', 'clang'].filter(Boolean);

export async function run() {
  const outDir = path.join(COMPAT_DIR, 'out');
  if (!(await exists(path.join(outDir, 'win7fixups.dll')))) fail('kit not built — run `make kit` first');
  const exe = path.join(outDir, 'kit-smoke.exe');
  const compiler = COMPILERS.find((c) => spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0);
  if (!compiler) fail('no C compiler on PATH (set DSH_WIN7_KIT_CC)');
  const build = spawnSync(compiler, ['-O1', '-static', path.join(COMPAT_DIR, 'tests', 'kit-smoke.c'), '-o', exe], { stdio: 'inherit' });
  if (build.status !== 0) fail(`kit-smoke build failed (exit ${build.status})`);
  // Two runs, because the DLL now answers two different ways. Forced emulation measures our own code
  // (what Windows 7 will get); the default run measures the deferral to the system export, which must
  // not break on a host that has the real API. On Windows 7 both paths are the same path.
  const forced = spawnSync(exe, [outDir], { stdio: 'inherit', env: { ...process.env, DSH_WIN7_KIT_EMULATE_ONLY: '1' } });
  log(`kit-smoke (emulation) exit=${forced.status}`);
  const run_ = spawnSync(exe, [outDir], { stdio: 'inherit' });
  log(`kit-smoke (as shipped) exit=${run_.status}`);
  return { ok: forced.status === 0 && run_.status === 0 };
}
