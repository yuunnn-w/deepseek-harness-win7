// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make release-notes` / `node tools/cli.mjs release prepare [--version X.Y.Z]` — assemble release
// notes and machine-readable metadata from data this repo already keeps. A release of a patch
// project is identified by a pair: our version and the upstream version/commit it patches.
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { exists, fail, log, readJson, readText, resolveRepo } from '../lib/fsx.mjs';
import { shortSha } from '../lib/git.mjs';
import { COMPAT_DIR, DIST_DIR, REPORTS_DIR } from '../lib/paths.mjs';
import { ARTIFACTS_ROOT, UNSIGNED_ROOT, WIN7_UNSIGNED_ROOT } from '../lib/artifact.mjs';
import { readActiveSeries, parsePatch } from '../lib/patchset.mjs';
import { readUpstream } from '../lib/upstream.mjs';

export function upstreamVersionOf(upstreamDoc) {
  const pin = upstreamDoc?.tracking?.pin ?? '';
  const m = /dsh-v(\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)[.-]\d+)?)/.exec(pin);
  if (m) return m[1];
  // Branch pin (e.g. master): read upstream version recorded by sync report or leave commit-derived label.
  return upstreamDoc?.tracking?.version ?? pin;
}

export async function gather(version) {
  const doc = await readUpstream();
  const rootPkg = await readJson(resolveRepo('package.json'));
  const series = await readActiveSeries();
  const patches = [];
  for (const rel of series) {
    const parsed = await parsePatch(rel);
    patches.push({
      rel,
      subject: parsed.subject,
      upstream: parsed.trailers.Upstream ?? 'not-required',
      verified: parsed.trailers.Verified ?? null,
      files: parsed.files,
    });
  }
  const byTopic = {};
  for (const p of patches) byTopic[p.rel.split('/')[0]] = (byTopic[p.rel.split('/')[0]] ?? 0) + 1;

  const drift = (await exists(path.join(REPORTS_DIR, 'patch-drift.json'))) ? await readJson(path.join(REPORTS_DIR, 'patch-drift.json')) : null;
  const kit = (await exists(path.join(COMPAT_DIR, 'out', 'manifest.json'))) ? await readJson(path.join(COMPAT_DIR, 'out', 'manifest.json')) : null;
  const surfaceCfg = (await exists(resolveRepo('config', 'win7-surface.json')))
    ? (await readJson(resolveRepo('config', 'win7-surface.json'))).signals : [];
  const surfaceReport = (await exists(path.join(REPORTS_DIR, 'win7-surface.json')))
    ? await readJson(path.join(REPORTS_DIR, 'win7-surface.json')) : null;
  const gates = {
    imports: (await exists(path.join(REPORTS_DIR, 'win7-imports.json'))) ? await readJson(path.join(REPORTS_DIR, 'win7-imports.json')) : null,
    graph: (await exists(path.join(REPORTS_DIR, 'win7-graph.json'))) ? await readJson(path.join(REPORTS_DIR, 'win7-graph.json')) : null,
    symbols: (await exists(path.join(REPORTS_DIR, 'win7-symbols.json'))) ? await readJson(path.join(REPORTS_DIR, 'win7-symbols.json')) : null,
  };

  const manualDir = path.join(REPORTS_DIR, 'manual');
  const manualReports = (await readdir(manualDir).catch(() => [])).filter((n) => /\.(md|json|txt)$/i.test(n)).sort();
  const verdictPath = path.join(manualDir, 'win7-verdict.md');
  const verdict = (await exists(verdictPath)) ? await readText(verdictPath) : null;

  const artifacts = [];
  const artifactHashes = [];
  const seen = new Set();
  for (const base of [DIST_DIR, WIN7_UNSIGNED_ROOT, UNSIGNED_ROOT, ARTIFACTS_ROOT]) {
    for (const name of await readdir(base).catch(() => [])) {
      if (/\.(exe|zip|msi)$/i.test(name) && !seen.has(name)) {
        seen.add(name);
        const full = path.join(base, name);
        const relInRepo = path.relative(resolveRepo('.'), full);
        const rel = (relInRepo.startsWith('..') || path.isAbsolute(relInRepo) ? full : relInRepo).replace(/\\/g, '/');
        artifacts.push(rel);
        if (/\.exe$/i.test(name)) {
          const { createHash } = await import('node:crypto');
          const { readFileSync, statSync } = await import('node:fs');
          artifactHashes.push({ path: rel, bytes: statSync(full).size, sha256: createHash('sha256').update(readFileSync(full)).digest('hex') });
        }
      }
    }
  }

  let upstreamPkgVersion = null;
  try {
    const { spawnSync } = await import('node:child_process');
    const { UPSTREAM_CACHE } = await import('../lib/paths.mjs');
    const r = spawnSync('git', ['show', `${doc.tracking.commit}:package.json`], { cwd: UPSTREAM_CACHE, encoding: 'utf8' });
    if (r.status === 0) upstreamPkgVersion = JSON.parse(r.stdout).version ?? null;
  } catch { /* optional */ }

  return {
    version: version ?? rootPkg.version,
    upstream: {
      repository: doc.repository,
      ref: doc.tracking.pin,
      commit: doc.tracking.commit,
      version: upstreamPkgVersion ?? upstreamVersionOf(doc),
    },
    verdict,
    artifactHashes,
    manualReports,
    surfaceSignals: surfaceCfg,
    surfaceStatusFindings: surfaceReport?.statusFindings ?? [],
    gates,
    patches,
    byTopic,
    drift,
    kit,
    artifacts,
    generatedAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  };
}

/** Extract only the current-conclusion section from reports/manual/win7-verdict.md, if present. */
export function currentVerdictSection(markdown) {
  const text = String(markdown ?? '').replace(/\r\n/g, '\n');
  const m = /^## 当前结论[^\n]*$/m.exec(text);
  if (!m) return text.trim().slice(0, 2000);
  const rest = text.slice(m.index);
  const nextH2 = rest.indexOf('\n## ', m[0].length);
  return (nextH2 >= 0 ? rest.slice(0, nextH2) : rest).replace(/^## 当前结论[^\n]*\n/, '').trim();
}

export function render(data) {
  const lines = [];
  lines.push(`# deepseek-harness-win7 ${data.version} — Windows 7 SP1 x64 patch build of DeepSeek Harness ${data.upstream.version} (commit ${shortSha(data.upstream.commit)})`);
  lines.push('');
  lines.push(`上游 / Upstream: \`${data.upstream.repository}\` @ \`${data.upstream.commit}\` (${data.upstream.ref}).`);
  lines.push('');
  lines.push('**单安装目录自足 / Single install directory, zero prerequisites:** 所有运行环境（内置 Electron 44 + Node 24.22.3、CPython 3.12.14、Git for Windows / Bash 5.3、便携 PowerShell 7.2.24）与 `win7fixups.dll` + UCRT/VC 运行库都只内置在安装目录的一份副本里。不需要系统 Node/Python/Git/pwsh、不需要 KB2999226 或 .NET 4.8、不需要 VxKex、不写 System32、不需要管理员权限（默认 per-user 安装）。');
  lines.push('**App-local everything:** every runtime is shipped once inside the installation directory. Nothing is installed into System32, no VxKex or global hooks are used, and upstream versions (Electron, Node, Python, Bash/Git) are NOT downgraded for compatibility — gaps are absorbed by `win7fixups.dll`, PE import rewriting and capability gating.');
  lines.push('');

  lines.push('## Windows 7 平台边界（如实声明） / Known upstream platform boundaries');
  lines.push('- **PowerShell 7.2.24 LTS**：PowerShell 7.3+ 自带的 .NET 7+ 已在上游移除 Win7 支持，7.2.24 LTS 是上游支持 Win7 的最高 PowerShell 版本。');
  lines.push('- **Computer Use Windows (CUA)**：上游 `dsh-cua-windows` 二进制自身硬性要求 Windows 10 build 19041 并在 Win7 主动退出；Win7 构建通过上游 `disabled` / `cuaEnabled` 机制干净禁用 CUA（其余工具不受影响）。');
  lines.push('- **交互式伪终端**：ConPTY 依赖 Win10 内核 `condrv.sys` 驱动；Win7 自动使用内置管道伪终端（`PipeTerminalHandle`），bash/cmd 交互会话仍可用，但不提供控制台屏幕缓冲 API。');
  lines.push('');

  lines.push(`## 补丁集 / Patch series (${data.patches.length})`);
  for (const p of data.patches) lines.push(`- \`${p.rel}\` — ${p.subject} (upstream: ${p.upstream})`);
  lines.push('');
  lines.push(`按主题 / by topic: ${Object.entries(data.byTopic).map(([k, v]) => `${k} × ${v}`).join(', ')}`);
  if (data.drift) lines.push(`漂移 / drift: ${data.drift.exact} exact, ${data.drift.drifted} 3-way, ${data.drift.conflicts?.length ?? 0} conflicts`);
  lines.push('');

  if (data.kit) {
    const files = data.kit.files ?? [];
    lines.push(`## Windows 7 兼容层 / compat kit (${files.length} DLLs)`);
    for (const f of files) lines.push(`- \`${f.file}\`${f.exports?.length ? ` (${f.exports.length} exports)` : ''}`);
    lines.push('');
  }

  if (data.gates.imports) {
    const g = data.gates.imports;
    lines.push(`静态门禁 / static gates: \`win7 imports\` 扫描 ${g.binaries} 个 PE、${g.importsSeen} 条导入 → 未覆盖 ${g.unhandled?.length ?? '?'}。`);
  }
  if (data.gates.graph) {
    lines.push(`\`win7 graph\`: ${data.gates.graph.problems} unresolved edge(s) across ${(data.gates.graph.entries ?? []).length} entry chain(s).`);
  }
  lines.push('');

  lines.push('## 产物 / Artifacts');
  if (data.artifacts.length) {
    for (const a of data.artifacts) {
      const h = (data.artifactHashes ?? []).find((x) => x.path === a);
      lines.push(h ? `- \`${a}\` (${(h.bytes / 1048576).toFixed(1)} MiB, sha256 \`${h.sha256}\`)` : `- \`${a}\``);
    }
  } else lines.push('- （本次记录未在 dist/、out/build/ 或 D:/dsh-win7-out/ 下发现安装包文件；以构建任务产物为准。）');
  lines.push('');

  if (data.verdict) {
    lines.push('## 真机结论 / Measured on real Windows 7 hardware');
    lines.push(currentVerdictSection(data.verdict));
    lines.push('');
  } else {
    const hostprobes = data.manualReports.filter((f) => f.startsWith('win7-hostprobe-'));
    lines.push('## 真机验证记录 / Real Windows 7 verification status');
    if (hostprobes.length) {
      lines.push(`仓库记录了 ${hostprobes.length} 次 ` + '`win7 hostprobe`' + ` 真机测试报告（见 reports/manual/ 下 ${hostprobes.slice(-3).join(', ')}），请阅读最新报告确认当次安装包结果。`);
    } else {
      lines.push('- 本仓库构建说明中未附新的 `win7 hostprobe` 记录；请运行 `node tools/cli.mjs win7 hostprobe` 在 Windows 7 SP1 x64 上执行验证。');
    }
    lines.push('');
  }

  lines.push('许可 / License: **MITNC-1.0 (MIT + NO CLAUDE)** — 本补丁项目自身的代码/补丁/兼容层/overlay 采用 MITNC-1.0（含 Section 2 NO CLAUDE 排除条款，见 `LICENSE`）；上游 DeepSeek Harness 代码仍按它自己的 MIT 许可；第三方运行时（Electron MIT、PowerShell MIT、CPython PSF、MinGit GPL/LGPL/MIT、LibreOffice MPL/LGPL、Microsoft UCRT/VC Redist 再分发条款）各按原许可 — 详见 `NOTICE` 与 `THIRD_PARTY_NOTICES.md`。');
  lines.push('');
  lines.push('Generated by `tools/release/prepare.mjs` from `upstream.json`, `patches/series`, `reports/` and `compat/out/manifest.json`.');
  return `${lines.join('\n')}\n`;
}

export async function run(argv) {
  const data = await gather(argv['--version']);
  if (data.patches.length === 0) fail('the series is empty — nothing to release');
  await mkdir(DIST_DIR, { recursive: true });
  const notes = render(data);
  const notesFile = path.join(DIST_DIR, 'release-notes.md');
  await writeFile(notesFile, notes, 'utf8');
  await writeFile(path.join(DIST_DIR, 'release-meta.json'), `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  log(`release notes: dist/release-notes.md (${data.patches.length} patches, upstream ${data.upstream.version} @ ${shortSha(data.upstream.commit)})`);
  return { ok: true, data, notesFile };
}
