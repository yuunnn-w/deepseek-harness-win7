// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Prepare the pristine-then-Win7-patched Electron distribution used by Desktop packaging
// (DSH_WIN7_ELECTRON_SOURCE). Starts from the sha256-verified official Electron zip, resets the
// cumulative PE compat reports for a clean package pass, patches imports + Chromium dynamic lookups,
// runs host node-mode smoke and static Win7 load-chain gates, and asserts Chromium patch fingerprints.
import { rm, mkdir, cp, writeFile, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { exists, fail, log, readJson, resolveRepo, sha256File } from '../lib/fsx.mjs';
import { VENDOR_DIR, WORK_DIR } from '../lib/paths.mjs';
import { extractZipAll } from '../lib/zip.mjs';
import { downloadFile } from '../toolchain/prepare.mjs';
import { run as applyWin7 } from '../win7/apply.mjs';
import { run as graphRun } from '../win7/graph.mjs';
import { run as kitBuild } from '../kit/build.mjs';
import { PeFile } from '../lib/pe.mjs';
import { retargetProcessPrng } from '../win7/procprng.mjs';
import { lookupImage } from '../win7/lookup.mjs';
import { patchUserAgentPlatformHint } from '../win7/useragent.mjs';

export async function run(argv) {
  const manifest = await readJson(resolveRepo('vendor', 'manifest.json'));
  const art = manifest.artifacts.find((a) => a.name.startsWith('electron-'));
  if (!art) fail('vendor/manifest.json missing electron artifact');
  const archive = path.join(VENDOR_DIR, 'downloads', path.basename(art.url));
  await downloadFile(art.url, archive, { sha256: art.sha256 });

  const version = (await readJson(path.join(WORK_DIR, 'apps', 'desktop', 'node_modules', 'electron', 'package.json')).catch(() => null))?.version
    ?? (await readJson(resolveRepo('work', 'apps', 'desktop', 'package.json'))).devDependencies?.electron?.replace(/^[^0-9]*/, '');

  const target = path.resolve(argv['--into'] ?? resolveRepo('.cache', 'electron-patched'));
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  const extracted = extractZipAll(archive, target);
  log(`electron: extracted ${extracted.extracted} files to ${target}`);
  const onDiskVersion = (await readFile(path.join(target, 'version'), 'utf8')).trim().replace(/^v/, '');
  if (version && onDiskVersion !== String(version).replace(/^v/, '')) {
    fail(`electronDist version file ${onDiskVersion} does not match electron/package.json version ${version}`);
  }

  // Upstream 0.4.1+ applies a pinned Electron focus patch to the stock distribution inside
  // prepare-runtime.ts. Our Win7 flow copies this pre-patched source instead, so apply the same
  // upstream patch here to the pristine electron.exe before the Win7 PE pass rewrites it.
  const focusModule = path.join(WORK_DIR, 'apps', 'desktop', 'packaging', 'electron-focus-patch', 'patch.ts');
  if (!(await exists(focusModule))) fail(`upstream Electron focus patch module not found: ${focusModule}`);
  const focus = await import(pathToFileURL(focusModule).href);
  const focusPatch = { applied: false, electronVersion: focus.PATCHED_ELECTRON_VERSION ?? null };
  if (focus.isFocusPatchSupported('win32', 'x64')) {
    focus.patchElectronDistribution(target, 'win32', 'x64');
    focusPatch.applied = true;
    log(`electron: applied upstream focus patch (pinned Electron ${focus.PATCHED_ELECTRON_VERSION})`);
  } else {
    log('electron: upstream focus patch does not support win32/x64 at this pin; keeping stock focus routing');
  }

  // Start a fresh cumulative shim report for this clean package pass.
  const shimReport = resolveRepo('reports', 'win7-shimimports.json');
  await writeFile(shimReport, JSON.stringify({ generatedBy: 'tools/runtime/prepare-electron.mjs', target: 'win7fixups', forwards: [], ordinals: [], apiSetForwardPlan: [], roots: [] }, null, 2) + '\n', 'utf8');

  await applyWin7({ '--dir': target, '--shim-report': shimReport, '--stage': 'exes' });

  const exe = path.join(target, 'electron.exe');
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  const r = spawnSync(exe, ['-p', 'process.versions.node'], { cwd: os.tmpdir(), env, encoding: 'utf8', timeout: 60_000 });
  if (r.status !== 0) fail(`patched Electron-as-Node failed on build host: ${r.stderr}`);
  const nodeVersion = r.stdout.trim();
  log(`electron: patched Electron-as-Node works on build host (embedded node ${nodeVersion})`);

  await graphRun({ '--root': target, '--entry': 'electron.exe' });
  const graphDlls = ['ffmpeg.dll', 'd3dcompiler_47.dll', 'vk_swiftshader.dll'];
  for (const g of graphDlls) {
    if (await exists(path.join(target, g))) await graphRun({ '--root': target, '--entry': g });
  }

  const buf = await readFile(exe);
  const kitExports = new PeFile(await readFile(path.join(resolveRepo('compat', 'out'), 'win7fixups.dll'))).exports();
  const vPrng = retargetProcessPrng(Buffer.from(buf), { moduleName: 'win7fixups.dll', kitExports });
  const vHost = lookupImage(Buffer.from(buf), { moduleName: 'win7fixups.dll', sourceModule: 'ws2_32.dll', procName: 'GetHostNameW', verify: true });
  const vUa = patchUserAgentPlatformHint(Buffer.from(buf), { verify: true });
  if (!vPrng.ok || vPrng.sites < 1 || !vHost.ok || !vUa.ok) {
    fail(`Electron Chromium patches incomplete: prng=${JSON.stringify(vPrng)} host=${JSON.stringify(vHost)} ua=${JSON.stringify(vUa)}`);
  }
  log(`electron: Chromium binary sites verified: ProcessPrng=${vPrng.sites}, GetHostNameW=${vHost.sites}, UserAgentHint=${vUa.sites}`);

  await writeFile(path.join(target, '.win7-electron.json'), JSON.stringify({
    version: onDiskVersion,
    nodeVersion,
    zipSha256: art.sha256,
    extractedFiles: extracted.extracted,
    focusPatch,
    chromiumSites: { processPrng: vPrng.sites, getHostNameW: vHost.sites, userAgentHint: vUa.sites },
    sha256: await sha256File(exe),
  }, null, 2) + '\n', 'utf8');
  void kitBuild; void cp;
  log(`electron: Win7-patched Electron source ready at ${target}`);
  return { ok: true, dir: target, version: onDiskVersion, nodeVersion };
}
