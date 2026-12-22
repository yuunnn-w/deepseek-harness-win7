// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make win7-subsystem [scan|set]` — the image header's operating-system floor.
//
// Found on real hardware, not in a log: Electron 45's binaries carry
// MajorSubsystemVersion = 10. The Windows loader compares that against the running OS, so on
// Windows 7 the image is refused with ERROR_BAD_EXE_FORMAT (193) **before any import is resolved**
// — no api-set forwarder or import rewrite can help, because the process never starts.
//
// Lowering the recorded floor to 6.1 lets the image load; what happens next is then decided by the
// imports and by runtime behaviour, which is exactly what compat/, win7-relink and the capability
// plan are for. This is a deliberate, reviewable header edit — not a fake compatibility claim: the
// API gaps stay visible to `win7 imports` and to the real-host test.
import { readdir, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fail, log } from '../lib/fsx.mjs';
import { PeFile } from '../lib/pe.mjs';

/** [offset-in-optional-header] for the version fields, identical in PE32 and PE32+. */
const FIELDS = {
  MajorOperatingSystemVersion: 40,
  MinorOperatingSystemVersion: 42,
  MajorImageVersion: 44,
  MinorImageVersion: 46,
  MajorSubsystemVersion: 48,
  MinorSubsystemVersion: 50,
};

export function readHeader(buf) {
  const sig = buf.readUInt32LE(0x3c);
  if (buf.toString('latin1', sig, sig + 2) !== 'PE') return null;
  const opt = sig + 4 + 20;
  const magic = buf.readUInt16LE(opt);
  if (magic !== 0x20b && magic !== 0x10b) return null;
  const values = {};
  for (const [name, off] of Object.entries(FIELDS)) values[name] = buf.readUInt16LE(opt + off);
  values.subsystem = buf.readUInt16LE(opt + 68);
  values.dllCharacteristics = buf.readUInt16LE(opt + 70);
  values.machine = buf.readUInt16LE(sig + 4);
  return values;
}

async function images(dir, depth = 0, out = []) {
  if (depth > 8) return out;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await images(full, depth + 1, out);
    else if (/\.(exe|dll|node)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

/** @returns {{major:number, minor:number}} the floor we ask every image to claim */
function parseFloor(value) {
  const m = /^(\d+)\.(\d+)$/.exec(String(value ?? '6.1'));
  if (!m) fail('floor must look like 6.1');
  return { major: Number(m[1]), minor: Number(m[2]) };
}

export async function run(argv) {
  const mode = argv._?.[0] ?? 'scan';
  const dir = argv['--dir'];
  if (!dir) fail('usage: node tools/cli.mjs win7 subsystem scan|set --dir <directory> [--floor 6.1]');
  if (!(await stat(dir).catch(() => null))) fail(`no such directory: ${dir}`);
  const floor = parseFloor(argv['--floor'] ?? '6.1');
  const files = await images(path.resolve(dir));
  let above = 0;
  let changed = 0;

  for (const file of files) {
    const buf = await readFile(file);
    const header = readHeader(buf);
    if (!header) continue;
    const tooHigh = header.MajorSubsystemVersion > floor.major
      || (header.MajorSubsystemVersion === floor.major && header.MinorSubsystemVersion > floor.minor);
    if (!tooHigh) continue;
    above += 1;
    const rel = path.relative(process.cwd(), file).replace(/\\/g, '/');
    if (mode !== 'set') {
      log(`  floor ${header.MajorSubsystemVersion}.${header.MinorSubsystemVersion} > ${floor.major}.${floor.minor}: ${rel}`);
      continue;
    }
    const sig = buf.readUInt32LE(0x3c);
    const opt = sig + 4 + 20;
    for (const [name, off] of Object.entries(FIELDS)) {
      const current = buf.readUInt16LE(opt + off);
      const major = name.startsWith('Major');
      const want = major ? floor.major : floor.minor;
      if (current > want) buf.writeUInt16LE(want, opt + off);
    }
    await writeFile(file, buf);
    const after = readHeader(await readFile(file));
    if (after.MajorSubsystemVersion !== floor.major) fail(`${rel}: header did not take the new floor`);
    changed += 1;
    log(`  lowered to ${floor.major}.${floor.minor}: ${rel}`);
  }

  log(`subsystem: ${files.length} image(s) scanned, ${above} above the ${floor.major}.${floor.minor} floor, ${changed} adjusted`);
  return { ok: true, mode, scanned: files.length, above, changed };
}

export { PeFile };
