// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make vendor` — fetch the third-party build artifacts the Win7 path depends on, verify their
// sha256, and unpack them into assets/ (committed, small, MIT) or vendor/ (downloaded, larger).
// Network: honours http(s)_proxy, which is how this repo is built behind a proxy.
import { spawnSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { renameSync } from 'node:fs';
import path from 'node:path';
import { readdir } from 'node:fs/promises';
import { exists, fail, log, readJson, sha256File } from '../lib/fsx.mjs';
import { zipExtract } from '../lib/zip.mjs';
import { CONFIG, VENDOR_DIR } from '../lib/paths.mjs';

function curlDownload(url, target, proxy) {
  const args = ["-fsSL", "--retry", "3", "--connect-timeout", "30", "-o", target];
  if (proxy) args.push("--proxy", proxy);
  args.push(url);
  return spawnSync("curl", args, { stdio: "inherit" }).status === 0;
}

async function download(url, target) {
  await mkdir(path.dirname(target), { recursive: true });
  const tmp = target + ".part";
  const proxy = process.env.https_proxy || process.env.HTTPS_PROXY || process.env.http_proxy || process.env.HTTP_PROXY || null;
  if (proxy) {
    if (curlDownload(url, tmp, proxy)) {
      renameSync(tmp, target);
      return;
    }
    log(`curl via proxy failed, retrying with Node fetch for ${url}`);
  }
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(900_000) });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      const { Readable } = await import("node:stream");
      const { pipeline } = await import("node:stream/promises");
      const { createWriteStream } = await import("node:fs");
      await pipeline(Readable.fromWeb(response.body), createWriteStream(tmp));
      renameSync(tmp, target);
      return;
    } catch (error) {
      log(`download attempt ${attempt}/3 failed for ${url}: ${error.message}`);
      if (attempt === 3) {
        if (curlDownload(url, tmp, proxy)) { renameSync(tmp, target); return; }
        fail(`download failed after 3 attempts: ${url}: ${error.message}`);
      }
    }
  }
}

function unpackSevenZip(archive, into, targets) {
  const selections = targets?.length ? targets : [];
  const candidates = [
    '7z',
    '7za',
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', '7-Zip', '7z.exe'),
  ];
  for (const cmd of candidates) {
    const r = spawnSync(cmd, ['x', '-y', `-o${into}`, archive, ...selections], { stdio: 'inherit', shell: false });
    if (!r.error && r.status === 0) return true;
  }
  return false;
}

export async function run(argv) {
  const manifest = await readJson(CONFIG.vendorManifest);
  const only = argv['--only'];
  const records = {};
  let changed = false;

  for (const artifact of manifest.artifacts) {
    if (only && artifact.name !== only) continue;
    if (artifact.status === 'unresolved') {
      log(`skip ${artifact.name}: ${artifact.notes ?? 'no verified upstream URL yet'}`);
      continue;
    }
    const archive = path.join(VENDOR_DIR, 'downloads', path.basename(artifact.url));
    const targetDir = path.join(VENDOR_DIR, '..', artifact.into);
    const wanted = artifact.extract?.targets ?? [];
    // A target is either a path inside the archive or a bare file name to search for.
    const findTarget = async (wanted) => {
      if (wanted.includes('/') || wanted.includes(path.sep)) {
        const direct = path.join(targetDir, wanted);
        return (await exists(direct)) ? direct : null;
      }
      const stack = [targetDir];
      while (stack.length) {
        const dir = stack.pop();
        for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) stack.push(full);
          else if (entry.name === wanted) return full;
        }
      }
      return null;
    };
    const targetFile = artifact.extract ? await findTarget(wanted[0]) : path.join(targetDir, path.basename(artifact.url));
    if (targetFile && wanted.length && (await Promise.all(wanted.map(findTarget))).every(Boolean)) {
      log(`ok ${artifact.name}: already at ${path.relative(path.resolve('.'), targetFile)}`);
      records[artifact.name] = { sha256: artifact.sha256 ?? null, cached: true };
      continue;
    }
    if (!(await exists(archive))) {
      log(`fetch ${artifact.name}: ${artifact.url}`);
      await download(artifact.url, archive);
    }
    const sha = await sha256File(archive);
    if (artifact.sha256 && artifact.sha256 !== sha) {
      fail(`${artifact.name}: sha256 mismatch\n  expected ${artifact.sha256}\n  got      ${sha}\nPin the version deliberately — a silently changed binary is how a release breaks on Win7.`);
    }
    if (!artifact.sha256) {
      artifact.sha256 = sha;
      changed = true;
      log(`recorded sha256 for ${artifact.name}: ${sha}`);
    }
    if (artifact.extract) {
      await mkdir(targetDir, { recursive: true });
      const missing = [];
      if (/\.zip$/i.test(archive)) {
        // Our own reader: it extracts exactly the pinned paths and can list what the package does
        // contain, which is the difference between "the layout changed" and a silent no-op.
        const result = zipExtract(archive, targetDir, wanted);
        missing.push(...result.missing);
        if (missing.length) {
          const needle = path.basename(missing[0]).toLowerCase();
          const near = result.names.filter((n) => n.toLowerCase().includes(needle)).slice(0, 12);
          log(`${artifact.name}: the archive has ${result.names.length} entries and none matches ${missing.join(', ')}`);
          log(`entries that look close: ${near.length ? near.join(', ') : '(none)'}`);
          fail(`${artifact.name}: pinned paths are stale — update extract.targets in ${path.relative(process.cwd(), CONFIG.vendorManifest)} or pin the version deliberately.`);
        }
        for (const name of wanted) log(`found ${name}`);
      } else if (!unpackSevenZip(archive, targetDir, wanted)) {
        fail(`could not unpack ${path.basename(archive)} — no 7-Zip on this machine, and the pinned entries (${wanted.join(', ')}) are not in ${targetDir}.`);
      } else {
        for (const name of wanted) if (!(await findTarget(name))) missing.push(name);
        if (missing.length) fail(`${artifact.name}: the archive was unpacked but ${missing.join(', ')} is not there — the package layout changed.`);
        for (const name of wanted) log(`found ${name}`);
      }
      if (argv['--no-clean'] === true || argv['--clean'] === 'false') {
        log(`kept ${path.basename(archive)} in vendor/downloads/ — the next run re-verifies it offline`);
      } else {
        await rm(archive, { force: true });
      }
    }
    records[artifact.name] = { sha256: sha, fetched: artifact.url };
    log(`ok ${artifact.name}`);
  }

  if (changed) {
    await writeFile(CONFIG.vendorManifest, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    log('vendor/manifest.json updated with the hashes just verified');
  }
  return { ok: true, records };
}
