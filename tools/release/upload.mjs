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
import {
  buildReleaseBody,
  chooseReleaseTag,
  formatSha256Sums,
  releaseAssetName,
  releaseTag,
  releaseTitle,
} from './meta.mjs';

export { buildReleaseBody, formatSha256Sums, releaseAssetName, releaseTag, releaseTitle };

if (!process.env.NODE_USE_ENV_PROXY) process.env.NODE_USE_ENV_PROXY = '1';
if (!process.env.https_proxy && process.env.HTTPS_PROXY) process.env.https_proxy = process.env.HTTPS_PROXY;
if (!process.env.http_proxy && process.env.HTTP_PROXY) process.env.http_proxy = process.env.HTTP_PROXY;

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

async function ensurePublishedRelease(token, repo, tag, title, body, targetCommitish) {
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
        body: JSON.stringify({ tag_name: tag, target_commitish: targetCommitish || 'main', name: title, body, draft: false, prerelease: false }),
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

/** Honest CI-generated release notes: never reuse historical real-Win7 verdict text measured on a different upstream pin. */
export function renderCiNotes({ version, upstreamVersion, upstreamCommit, ourSha, prep }) {
  const patches = Array.isArray(prep?.patches) ? prep.patches : [];
  const byTopic = Object.entries(prep?.byTopic ?? {}).map(([k, v]) => `${k} × ${v}`).join(', ') || '无';
  return [
    '## 本次 CI 构建信息 / CI build provenance',
    '',
    `- 补丁项目版本 / patch version: \`${version}\`（源码提交 our commit \`${ourSha}\`）`,
    `- 上游 DeepSeek Harness: \`${upstreamVersion}\` @ \`${upstreamCommit}\`（仓库 \`${prep?.upstream?.repository ?? 'https://github.com/deepseek-ai/deepseek-harness.git'}\`）`,
    `- 补丁集 / patch series: ${patches.length} 条（${byTopic}）+ overlay 与安装目录内兼容层`,
    '',
    '## 本次构建已通过的自动门禁 / Automated gates passed by this build',
    '',
    '- `check`：patch lint、overlay 规则、全序列顺序 `git am --3way` 应用到目标上游提交、Win7 风险面审计与 Win7 API 导出表核对。',
    '- `build dist`：上游完整构建与 `run-gates`、`smoke-packaged-runtime`；`package check` 打包内容断言；多入口 `win7 graph` 传递加载链 0 unresolved；宿主静默 per-user 安装/校验/卸载（`package install-check`）。',
    '- 发布前追加执行：`win7 runcheck` 非 GUI 运行时探针与 `package manifest write` 安装树指纹记录。',
    '',
    '> **真机验证范围说明 / Real-Windows-7 verification scope:** 本次安装包由 GitHub Actions `windows-2022` 构建机自动构建并通过上述自动门禁；本 CI 任务未在真机 Windows 7 SP1 实机上重跑人工/SSH 验证矩阵。仓库中记录的连续多轮真机 Win7 矩阵（`hostprobe` / `llmprobe` / `upgradeprobe` / `coexistprobe`）结论对应首次发布验证的上游 pin 安装包，详见仓库 `reports/manual/` 与首个 `0.1.0+upstream-0.3.0-rc.4` Release 说明。',
    '',
  ].join('\n');
}

export async function run(argv) {
  const rootPkg = await readJson(resolveRepo('package.json'));
  const version = String(argv['--version'] ?? argv._?.[0] ?? rootPkg.version);
  const repo = argv['--repo'] ? String(argv['--repo']) : (process.env.GITHUB_REPOSITORY || repoFromRemote());
  const force = argv['--force'] === true;
  const retries = Number(argv['--retries'] ?? 3);
  const timeoutMs = Number(argv['--timeout'] ?? 60 * 60_000);

  const prep = await prepareNotes({ '--version': version });
  const upstreamVersion = String(prep.data.upstream.version);
  const localInstaller = argv['--file'] ? path.resolve(String(argv['--file'])) : findArtifact();
  if (!localInstaller || !statFile(localInstaller)) fail(`installer not found (${localInstaller ?? 'auto-discovery empty'}) — pass --file <installer.exe>`);

  const token = ghToken();
  const existingReleases = await (await api(token, `https://api.github.com/repos/${repo}/releases?per_page=100`)).json();
  let ourSha = argv['--our-sha'] ? String(argv['--our-sha']) : '';
  if (!ourSha) {
    const r = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
    ourSha = r.status === 0 ? r.stdout.trim() : '';
  }
  const upstreamCommit = argv['--upstream-commit'] ? String(argv['--upstream-commit']) : String(prep.data.upstream.commit);
  const rawUpTag = argv['--upstream-release-tag'];
  const upstreamReleaseTag = rawUpTag === undefined || rawUpTag === true ? '' : String(rawUpTag);
  const tag = argv['--tag']
    ? String(argv['--tag'])
    : chooseReleaseTag({ version, upstreamVersion, ourSha, upstreamCommit, releases: Array.isArray(existingReleases) ? existingReleases : [] });
  const target = argv['--target'] ? String(argv['--target']) : (argv['--our-sha'] ? ourSha : 'main');
  const buildMeta = { patchVersion: version, ourSha, upstreamCommit, upstreamVersion, upstreamReleaseTag };

  const localSize = statSync(localInstaller).size;
  const localSha = await sha256File(localInstaller);
  const assetName = releaseAssetName(version, upstreamVersion);
  const sumsName = 'SHA256SUMS.txt';
  const title = releaseTitle(version, upstreamVersion);
  const ciBuild = argv['--ci-build'] === true || process.env.DSH_WIN7_CI_BUILD === '1';
  const generatedNotes = ciBuild
    ? renderCiNotes({ version, upstreamVersion, upstreamCommit, ourSha, prep: prep.data })
    : (prep.notesFile && existsSync(prep.notesFile) ? await readFile(prep.notesFile, 'utf8') : '');
  const notesBody = buildReleaseBody({ repo, tag, version, upstreamVersion, assetName, size: localSize, sha256: localSha, sumsName, generatedNotes, buildMeta });

  log(`publishing ${tag} to ${repo} (target ${target}): installer=${localInstaller} (${localSize} bytes, sha256=${localSha}) -> asset ${assetName}`);
  let release = await ensurePublishedRelease(token, repo, tag, title, notesBody, target);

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

  const { run: pruneReleases } = await import('./prune.mjs');
  const retention = await pruneReleases(
    { '--keep': argv['--keep-releases'] ?? 2, '--protect-tag': tag, '--repo': repo },
    { token },
  );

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
    retention,
  };
}
