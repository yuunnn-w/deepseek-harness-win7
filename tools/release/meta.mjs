// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Pure release naming, build-metadata markers and tag selection shared by release/upload.mjs and
// ci/release-gate.mjs. Every release tag, title and installer asset name carries BOTH the patch-project
// version and the upstream DeepSeek Harness version.

/** GitHub tag name carrying both patch-project version and upstream version. */
export function releaseTag(version, upstreamVersion) {
  return `v${version}+upstream-${upstreamVersion}`;
}

/** Human-readable release title carrying both patch-project version and upstream version. */
export function releaseTitle(version, upstreamVersion) {
  return `v${version} (DeepSeek Harness ${upstreamVersion})`;
}

/** User-facing installer asset name mirroring kimi-code-win7's `<project>-<ver>+upstream-<upVer>` shape. */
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

/** Serialize build provenance into an invisible HTML comment for release bodies. */
export function formatBuildMetaMarker(meta) {
  return `<!-- dsh-win7-build-meta:${JSON.stringify(meta)} -->`;
}

/** Parse the build provenance marker from a release body; returns null when absent or malformed. */
export function parseBuildMetaMarker(body) {
  const m = /<!--\s*dsh-win7-build-meta:(\{.*?\})\s*-->/.exec(String(body ?? ''));
  if (!m) return null;
  try {
    const v = JSON.parse(m[1]);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

/**
 * Choose a deterministic tag that never overwrites an unrelated release:
 * base tag is reused iff it is free or already belongs to this exact (ourSha, upstreamCommit) build.
 * Otherwise suffix with upstream short sha, then our short sha, then a numeric index.
 */
export function chooseReleaseTag({ version, upstreamVersion, ourSha, upstreamCommit, releases = [] }) {
  const base = releaseTag(version, upstreamVersion);
  const byTag = new Map();
  for (const r of releases) {
    if (r && typeof r.tag_name === 'string' && !byTag.has(r.tag_name)) byTag.set(r.tag_name, r);
  }
  const us = String(upstreamCommit || '').slice(0, 7);
  const os = String(ourSha || '').slice(0, 7);
  const candidates = [base, `${base}-g${us}`, `${base}-g${us}-w${os}`];
  for (let n = 2; candidates.length < 10000; n += 1) candidates.push(`${base}-g${us}-w${os}-${n}`);
  for (const tag of candidates) {
    const existing = byTag.get(tag);
    if (!existing) return tag;
    const m = parseBuildMetaMarker(existing.body);
    if (m && String(m.ourSha) === String(ourSha) && String(m.upstreamCommit) === String(upstreamCommit)) return tag;
  }
  return `${base}-g${us}-w${os}-final`;
}

/** Compose release notes with a machine-readable build marker and live-asset verification header. */
export function buildReleaseBody({ repo, tag, version, upstreamVersion, assetName, size, sha256, sumsName, generatedNotes, buildMeta = null }) {
  const downloadUrl = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(assetName)}`;
  const miB = (size / 1048576).toFixed(2);
  const meta = buildMeta ?? { patchVersion: version, ourSha: '', upstreamCommit: '', upstreamVersion, upstreamReleaseTag: '' };
  return [
    formatBuildMetaMarker(meta),
    `# deepseek-harness-win7 ${version} — Windows 7 SP1 x64 patch release (DeepSeek Harness ${upstreamVersion})`,
    '',
    `安装包 / Installer: [\`${assetName}\`](${downloadUrl}) (**${size.toLocaleString('en-US')} 字节 / ${miB} MiB**)`,
    '',
    `- SHA-256: \`${sha256}\`（同时附 \`${sumsName}\`）`,
    '- 校验命令 / Verify: `certutil -hashfile <安装包路径> SHA256`（结果应与上面 SHA-256 完全一致）。',
    '- 安装方式 / Install: per-user NSIS 安装（无需管理员/UAC，默认目录 `%LOCALAPPDATA%\\Programs\\DeepSeek-Harness-win7`），支持直接覆盖安装升级；与官方 DeepSeek Harness 完全隔离（协议 `dsh-win7`、home `~/.dsh-win7`、环境变量 `DSH_WIN7_HOME` 优先）。',
    '- 本安装包为未签名（unsigned）构建：首次运行 Windows SmartScreen 可能提示未知发布者，确认 SHA-256 与上面一致后即可选择「仍要运行」。',
    `- 版本对应关系 / Version pair: 补丁项目 \`${version}\` + 上游 DeepSeek Harness \`${upstreamVersion}\`。`,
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
