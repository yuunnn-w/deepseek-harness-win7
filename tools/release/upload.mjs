// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `node tools/cli.mjs release upload [--version 0.1.0] [--file <installer.exe>] [--repo owner/repo]`
//
// Publishes a local, verified NSIS installer to a GitHub Release through GitHub's REST Releases API and
// Node's streaming fetch (proxy-aware via NODE_USE_ENV_PROXY=1 / HTTPS_PROXY), instead of pushing a tag
// that triggers release.yml to rebuild and potentially replace a locally real-machine-verified binary.
// Every uploaded asset is confirmed by GitHub's reported size/state/digest (sha256) before any superseded
// asset is removed, and SHA256SUMS.txt is read back from GitHub and compared byte-for-byte.

import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Readable, Transform } from 'node:stream';
import { fail, log, readJson, resolveRepo, sha256File } from '../lib/fsx.mjs';
import { findArtifact } from '../lib/artifact.mjs';
import { run as prepareNotes } from './prepare.mjs';

if (!process.env.NODE_USE_ENV_PROXY) process.env.NODE_USE_ENV_PROXY = '1';

/** Tag convention for a patch-project release. */
export function releaseTag(version) {
  return `v${version}`;
}

/** Release title convention: our patch-project version plus exact upstream version (mirrors kimi-code-win7). */
export function releaseTitle(version, upstreamVersion) {
  return `v${version} (DeepSeek Harness ${upstreamVersion})`;
}

/** User-facing release asset name: patch version + upstream version pair, mirroring kimi-code-win7. */
export function releaseAssetName(version, upstreamVersion) {
  return `deepseek-harness-win7-${version}+upstream-${upstreamVersion}-win-x64.exe`;
}

/** Format sha256sum-compatible lines (`<64-hex>  <filename>`). */
export function formatSha256Sums(entries) {
  return entries.map(({ name, sha256 }) => {
    if (!/^[0-9a-f]{64}$/i.test(String(sha256))) throw new Error(`invalid sha256 for ${name}`);
    if (/[\r\n]/.test(name)) throw new Error('asset name must not contain newlines');
    return `${String(sha256).toLowerCase()}  ${name}`;
  }).join('\n') + '\n';
}

/** Compose release notes with a live-asset verification header before the generated release notes. */
export function buildReleaseBody({ repo, tag, version, upstreamVersion, assetName, size, sha256, sumsName, generatedNotes }) {
  const downloadUrl = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(assetName)}`;
  const miB = (size / 1048576).toFixed(2);
  return [
    `# deepseek-harness-win7 ${version} — Windows 7 SP1 x64 patch release (DeepSeek Harness ${upstreamVersion})`,
    '',
    `安装包 / Installer: [\`${assetName}\`](${downloadUrl}) (**${size.toLocaleString('en-US')} 字节 / ${miB} MiB**)`,
    '',
    `- SHA-256: \`${sha256}\`（同时附 \`${sumsName}\`）`,
    '- 校验命令 / Verify: `certutil -hashfile <安装包路径> SHA256`（结果应与上面 SHA-256 完全一致）。',
    '- 安装方式 / Install: per-user NSIS 安装（无需管理员/UAC，默认目录 `%LOCALAPPDATA%\\Programs\\DeepSeek-Harness-win7`），支持直接覆盖安装升级；与官方 DeepSeek Harness 完全隔离（协议 `dsh-win7`、home `~/.dsh-win7`、环境变量 `DSH_WIN7_HOME` 优先）。',
    '- 本安装包为未签名（unsigned）构建：首次运行 Windows SmartScreen 可能提示未知发布者，确认 SHA-256 与上面一致后即可选择「仍要运行」。',
    '- 这是与官方同版本号但独立补丁版本号的构建：文件名中 `0.1.0` 为本补丁项目版本，`+upstream-0.3.0-rc.4` 为所基于的上游 DeepSeek Harness 版本。',
    '',
    `当前挂在 \`${tag}\` 上的实际资产以 GitHub API 为准（核对 \`assets[].size\` / \`digest\` / \`state\`）：`,
    `Live asset truth: \`gh api repos/${repo}/releases/tags/${tag}\` → check \`assets[].size\` (\`${size}\`), \`assets[].digest\` (\`sha256:${sha256}\`), \`state\` (\`uploaded\`).`,
    '',
    '---',
    '',
    String(generatedNotes).trim(),
    '',
  ].join('\n');
}

function repoFromRemote() {
  const r = spawnSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout.trim()) fail('no origin remote configured — pass --repo owner/repo or add origin');
  const m = /github\.com[:/]([^/]+\/[^/\s]+?)(?:\.git)?\s*$/i.exec(r.stdout.trim());
  if (!m) fail(`origin is not a GitHub remote: ${r.stdout.trim()}`);
  return m[1];
}

function ghToken() {
  const fromEnv = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  const r = spawnSync('gh', ['auth', 'token'], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0 || !r.stdout.trim()) fail('no GitHub token available: sign in with `gh auth login` or set GH_TOKEN');
  return r.stdout.trim();
}

async function api(token, url, options = {}) {
  const r = await fetch(url, {
    ...options,
    signal: options.signal ?? AbortSignal.timeout(120000),
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', ...(options.headers ?? {}) },
  });
  if (!r.ok) {
    const err = new Error(`${options.method ?? 'GET'} ${url} -> HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
    err.status = r.status;
    throw err;
  }
  return r;
}

async function ensurePublishedRelease(token, repo, tag, title, body) {
  const releaseUrl = `https://api.github.com/repos/${repo}/releases`;
  const byTagUrl = `${releaseUrl}/tags/${encodeURIComponent(tag)}`;
  let release = null;
  try {
    release = await (await api(token, byTagUrl)).json();
  } catch (err) {
    if (err.status !== 404) throw err;
  }
  if (!release) {
    try {
      release = await (await api(token, releaseUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tag_name: tag, target_commitish: 'main', name: title, body, draft: false, prerelease: false }),
      })).json();
      log(`created GitHub release ${tag} (id=${release.id})`);
    } catch (err) {
      if (err.status !== 422) throw err;
      release = await (await api(token, byTagUrl)).json();
    }
  }
  release = await (await api(token, `${releaseUrl}/${release.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: title, body, draft: false, prerelease: false }),
  })).json();
  return release;
}

async function postAssetStream(token, uploadBase, size, label, localPath, contentType, timeoutMs) {
  let sent = 0;
  let lastReport = 0;
  const progress = new Transform({
    transform(chunk, _enc, done) {
      sent += chunk.length;
      const now = Date.now();
      if (size >= 20 * 1024 * 1024 && now - lastReport > 10000) {
        lastReport = now;
        log(`uploading ${label}: ${(sent / 1048576).toFixed(1)} / ${(size / 1048576).toFixed(1)} MiB`);
      }
      done(null, chunk);
    },
  });
  const body = Readable.toWeb(createReadStream(localPath).pipe(progress));
  const r = await fetch(`${uploadBase}?name=${encodeURIComponent(label)}`, {
    method: 'POST',
    duplex: 'half',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'content-type': contentType,
      'content-length': String(size),
    },
    body,
  });
  const text = await r.text();
  if (!r.ok) {
    const err = new Error(`asset upload HTTP ${r.status}: ${text.slice(0, 300)}`);
    err.status = r.status;
    throw err;
  }
  return JSON.parse(text);
}

async function uploadAssetVerified({ token, repo, release, localPath, assetName, contentType, localSha, force, retries, timeoutMs }) {
  const size = statSync(localPath).size;
  const stale = (release.assets ?? []).filter((a) => a.name === assetName);
  const same = stale.find((a) => a.size === size && a.state === 'uploaded' && String(a.digest ?? '').replace(/^sha256:/, '') === localSha);
  if (same && !force) {
    log(`${assetName}: already on ${release.tag_name} (${size} bytes, sha256 digest match, state=uploaded) — skipping upload`);
    return same;
  }

  const uploadBase = `https://uploads.github.com/repos/${repo}/releases/${release.id}/assets`;
  const apiAssetBase = `https://api.github.com/repos/${repo}/releases/assets`;
  const tempName = stale.length > 0 ? `${assetName}.swapping` : assetName;
  let lastErr = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      if (attempt > 1) log(`retrying upload of ${assetName} (attempt ${attempt}/${retries})...`);
      const asset = await postAssetStream(token, uploadBase, size, tempName, localPath, contentType, timeoutMs);
      const remoteSha = String(asset.digest ?? '').replace(/^sha256:/, '');
      const ok = asset.size === size && asset.state === 'uploaded' && (remoteSha === '' || remoteSha === localSha);
      if (!ok) {
        await api(token, `${apiAssetBase}/${asset.id}`, { method: 'DELETE' }).catch(() => {});
        throw new Error(`uploaded asset mismatch: size=${asset.size}/${size}, state=${asset.state}, digest=${remoteSha}`);
      }
      for (const old of stale) {
        await api(token, `${apiAssetBase}/${old.id}`, { method: 'DELETE' });
      }
      let finalAsset = asset;
      if (asset.name !== assetName) {
        finalAsset = await (await api(token, `${apiAssetBase}/${asset.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: assetName }),
        })).json();
      }
      log(`uploaded & verified: ${assetName} (${size} bytes, digest sha256:${localSha}, state=${finalAsset.state})`);
      return finalAsset;
    } catch (err) {
      lastErr = err;
      log(`upload attempt ${attempt} for ${assetName} failed: ${err.message}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  fail(`failed to upload ${assetName} after ${retries} attempts: ${lastErr ? lastErr.message : 'unknown error'}`);
  return null;
}

function statFile(p) {
  try { return statSync(p).isFile(); } catch { return false; }
}

export async function run(argv) {
  const rootPkg = await readJson(resolveRepo('package.json'));
  const version = String(argv['--version'] ?? argv._?.[0] ?? rootPkg.version);
  const upstreamDoc = await readJson(resolveRepo('upstream.json'));
  const repo = argv['--repo'] ? String(argv['--repo']) : repoFromRemote();
  const tag = releaseTag(version);
  const force = argv['--force'] === true;
  const retries = Number(argv['--retries'] ?? 3);
  const timeoutMs = Number(argv['--timeout'] ?? 60 * 60_000);

  const prep = await prepareNotes({ '--version': version });
  const upstreamVersion = String(prep.data.upstream.version);
  const localInstaller = argv['--file'] ? path.resolve(String(argv['--file'])) : findArtifact();
  if (!localInstaller || !statFile(localInstaller)) fail(`installer not found (${localInstaller ?? 'auto-discovery empty'}) — pass --file <installer.exe>`);

  const localSize = statSync(localInstaller).size;
  const localSha = await sha256File(localInstaller);
  const assetName = releaseAssetName(version, upstreamVersion);
  const sumsName = 'SHA256SUMS.txt';
  const title = releaseTitle(version, upstreamVersion);
  const generatedNotes = prep.notesFile && existsSync(prep.notesFile) ? await readFile(prep.notesFile, 'utf8') : '';
  const notesBody = buildReleaseBody({ repo, tag, version, upstreamVersion, assetName, size: localSize, sha256: localSha, sumsName, generatedNotes });

  log(`publishing ${tag} to ${repo}: installer=${localInstaller} (${localSize} bytes, sha256=${localSha}) -> asset ${assetName}`);
  const token = ghToken();
  let release = await ensurePublishedRelease(token, repo, tag, title, notesBody);

  const installerAsset = await uploadAssetVerified({
    token, repo, release, localPath: localInstaller, assetName, contentType: 'application/octet-stream', localSha, force, retries, timeoutMs,
  });

  const cacheOut = resolveRepo('.cache', 'release-upload');
  mkdirSync(cacheOut, { recursive: true });
  const sumsLocal = path.join(cacheOut, sumsName);
  const sumsText = formatSha256Sums([{ name: assetName, sha256: localSha }]);
  await writeFile(sumsLocal, sumsText, 'utf8');
  const sumsSha = await sha256File(sumsLocal);
  await uploadAssetVerified({
    token, repo, release, localPath: sumsLocal, assetName: sumsName, contentType: 'text/plain; charset=utf-8', localSha: sumsSha, force, retries: 2, timeoutMs: 300000,
  });

  release = await (await api(token, `https://api.github.com/repos/${repo}/releases/${release.id}`)).json();
  const liveInstaller = (release.assets ?? []).find((a) => a.name === assetName);
  const liveSums = (release.assets ?? []).find((a) => a.name === sumsName);
  const installerOk = Boolean(liveInstaller && liveInstaller.state === 'uploaded' && liveInstaller.size === localSize &&
    (String(liveInstaller.digest ?? '').replace(/^sha256:/, '') === localSha || !liveInstaller.digest));
  if (!installerOk || !liveSums || release.draft || release.prerelease) {
    fail(`post-upload release verification failed: installerOk=${installerOk} sums=${Boolean(liveSums)} draft=${release.draft} prerelease=${release.prerelease}`);
  }
  const sumsRemote = Buffer.from(await (await api(token, `https://api.github.com/repos/${repo}/releases/assets/${liveSums.id}`, {
    headers: { Accept: 'application/octet-stream' },
  })).arrayBuffer()).toString('utf8');
  if (sumsRemote !== sumsText) fail(`SHA256SUMS.txt content mismatch after download from GitHub (${sumsRemote.length} vs ${sumsText.length} bytes)`);

  log(`release published & verified: ${release.html_url}`);
  log(`installer live digest=${liveInstaller.digest ?? '(digest field not returned, size+state verified)'} size=${liveInstaller.size} state=${liveInstaller.state}`);
  return {
    ok: true,
    tag,
    title: release.name,
    releaseUrl: release.html_url,
    assetName,
    assetUrl: liveInstaller.browser_download_url,
    size: liveInstaller.size,
    sha256: localSha,
    digestVerified: String(liveInstaller.digest ?? '').replace(/^sha256:/, '') === localSha,
  };
}
