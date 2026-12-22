// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Stage Microsoft app-local UCRT + Visual C++ runtime DLLs into vendor/win7-redist/, verifying every
// file's sha256 against committed config/redist-manifest.json. Nothing is installed into System32;
// these DLLs are copied next to exes inside the install directory only.
import { readdir, mkdir, copyFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { exists, fail, log, readJson, resolveRepo, sha256File } from '../lib/fsx.mjs';
import { VENDOR_DIR } from '../lib/paths.mjs';

const REDIST_OUT = path.join(VENDOR_DIR, 'win7-redist');

async function listDirs(globsRoot, patternPrefix) {
  // patternPrefix is a relative path template with '*' segments; expand one '*' segment at a time.
  const parts = patternPrefix.split('/').filter(Boolean);
  let current = [globsRoot];
  for (const part of parts) {
    const next = [];
    for (const base of current) {
      if (!part.includes('*')) {
        next.push(path.join(base, part));
        continue;
      }
      for (const entry of await readdir(base, { withFileTypes: true }).catch(() => [])) {
        if (entry.isDirectory() && new RegExp(`^${part.split('*').map(escapeRe).join('.*')}$`, 'i').test(entry.name)) {
          next.push(path.join(base, entry.name));
        }
      }
    }
    current = next;
  }
  return current;
}
function escapeRe(s) { return s.replace(/[.+^${}()|[\]\\]/g, '\\$&'); }

async function findMatchingDir(candidates, fileMap) {
  const names = Object.keys(fileMap);
  for (const dir of candidates.filter(Boolean)) {
    if (!(await exists(dir))) continue;
    let ok = true;
    for (const name of names) {
      const file = path.join(dir, name);
      if (!(await exists(file))) { ok = false; break; }
      if ((await sha256File(file)) !== fileMap[name].sha256) { ok = false; break; }
    }
    if (ok) return dir;
  }
  return null;
}

export async function run(argv) {
  const manifest = await readJson(resolveRepo('config', 'redist-manifest.json'));
  const pf86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const pf = process.env.ProgramFiles ?? 'C:\\Program Files';

  const ucrtCandidates = [
    process.env.DSH_WIN7_UCRT_DIR,
    argv['--ucrt-dir'],
    path.join(pf86, 'Windows Kits', '10', 'Redist', manifest.ucrt.version, 'ucrt', 'DLLs', 'x64'),
    ...(await listDirs(path.join(pf86, 'Windows Kits', '10', 'Redist'), '*/ucrt/DLLs/x64')).reverse(),
  ].filter(Boolean);
  const ucrtDir = await findMatchingDir(ucrtCandidates, manifest.ucrt.files);
  if (!ucrtDir) fail(`no UCRT redist directory matched pinned sha256 for version ${manifest.ucrt.version}; set DSH_WIN7_UCRT_DIR to a Windows SDK Redist ucrt/DLLs/x64 dir`);

  const vsPatterns = [
    '*/*/VC/Redist/MSVC/*/x64/Microsoft.VC143.CRT',
    'BuildTools/VC/Redist/MSVC/*/x64/Microsoft.VC143.CRT',
  ];
  const vcCandidates = [];
  if (process.env.DSH_WIN7_VC_REDIST_DIR) vcCandidates.push(process.env.DSH_WIN7_VC_REDIST_DIR);
  if (argv['--vc-dir']) vcCandidates.push(String(argv['--vc-dir']));
  vcCandidates.push(path.join(pf, 'Microsoft Visual Studio', '2022', 'Community', 'VC', 'Redist', 'MSVC', manifest.vc.version, 'x64', 'Microsoft.VC143.CRT'));
  for (const root of [pf, pf86]) {
    for (const pat of vsPatterns) vcCandidates.push(...(await listDirs(root, `Microsoft Visual Studio/${pat}`)));
    for (const pat of vsPatterns) vcCandidates.push(...(await listDirs(root, `Microsoft Visual Studio/18/${pat}`)));
  }
  // Also walk C:\Program Files\Microsoft Visual Studio\<ver>\<edition>\VC\... explicitly.
  for (const vsRoot of [path.join(pf, 'Microsoft Visual Studio'), path.join(pf86, 'Microsoft Visual Studio')]) {
    for (const v of await readdir(vsRoot, { withFileTypes: true }).catch(() => [])) {
      if (!v.isDirectory()) continue;
      for (const ed of await readdir(path.join(vsRoot, v.name), { withFileTypes: true }).catch(() => [])) {
        if (!ed.isDirectory()) continue;
        const msvc = path.join(vsRoot, v.name, ed.name, 'VC', 'Redist', 'MSVC');
        for (const mv of await readdir(msvc, { withFileTypes: true }).catch(() => [])) {
          if (mv.isDirectory()) vcCandidates.push(path.join(msvc, mv.name, 'x64', 'Microsoft.VC143.CRT'));
        }
      }
    }
  }
  const vcDir = await findMatchingDir(vcCandidates, manifest.vc.files);
  if (!vcDir) fail(`no VC redist directory matched pinned sha256 for version ${manifest.vc.version}; set DSH_WIN7_VC_REDIST_DIR`);

  await rm(REDIST_OUT, { recursive: true, force: true });
  await mkdir(REDIST_OUT, { recursive: true });
  const staged = [];
  for (const [name, info] of [...Object.entries(manifest.ucrt.files), ...Object.entries(manifest.vc.files)]) {
    const src = path.join(info.__fromUcrt ? ucrtDir : (manifest.vc.files[name] ? vcDir : ucrtDir), name);
    await copyFile(src, path.join(REDIST_OUT, name));
    const got = await sha256File(path.join(REDIST_OUT, name));
    if (got !== info.sha256) fail(`staged sha256 mismatch for ${name}`);
    staged.push(name);
  }
  await writeFile(path.join(REDIST_OUT, 'redist-manifest.json'), JSON.stringify({
    ucrtVersion: manifest.ucrt.version, vcVersion: manifest.vc.version, files: staged.sort(),
  }, null, 2) + '\n', 'utf8');
  log(`redist: staged ${staged.length} UCRT/VC DLLs (sha256 verified) into vendor/win7-redist/`);
  return { ok: true, dir: REDIST_OUT, files: staged };
}
