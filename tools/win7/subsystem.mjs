// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make win7-subsystem [scan|set]` — the image header's operating-system floor.
//
// Found on real hardware, not in a log: Electron's main executable carries MajorSubsystemVersion = 10.
// The Windows loader compares that against the running OS, so on Windows 7 CreateProcess refuses the
// image with ERROR_BAD_EXE_FORMAT (193) **before any import is resolved** — no api-set forwarder or
// import rewrite can help, because the process never starts.
//
// Lowering the recorded OS/subsystem floor to at most 6.1 lets the image load; what happens next is then
// decided by the imports and by runtime behaviour, which is exactly what compat/, win7-relink and the
// capability plan are for. Only version floor fields (Major/MinorOperatingSystemVersion and
// Major/MinorSubsystemVersion) are lowered — Major/MinorImageVersion (product version) and lower floors
// such as 4.x/5.x/6.0 are left untouched. Every write uses writeFileReplace (atomic rename, never
// writing through pnpm hard links), and `win7 apply` calls lowerSubsystemBuffer in-memory before hash
// record refresh and runtime sealing so every descriptor hash matches the shipped bytes.
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fail, log, writeFileReplace } from '../lib/fsx.mjs';

/** [offset-in-optional-header] for the version fields, identical in PE32 and PE32+. */
const FIELDS = {
  MajorOperatingSystemVersion: 40,
  MinorOperatingSystemVersion: 42,
  MajorImageVersion: 44,
  MinorImageVersion: 46,
  MajorSubsystemVersion: 48,
  MinorSubsystemVersion: 50,
};

const FLOOR_FIELDS = {
  MajorOperatingSystemVersion: 40,
  MinorOperatingSystemVersion: 42,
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

/**
 * Lower OS and subsystem version floors above `floor` (default 6.1) in place in `buf`.
 * Never raises a lower existing floor and never touches ImageVersion.
 * @returns {{changed: number, header: object|null}} field count changed and resulting header.
 */
export function lowerSubsystemBuffer(buf, floor = { major: 6, minor: 1 }) {
  const header = readHeader(buf);
  if (!header) return { changed: 0, header: null };
  const sig = buf.readUInt32LE(0x3c);
  const opt = sig + 4 + 20;
  let changed = 0;
  for (const [name, off] of Object.entries(FLOOR_FIELDS)) {
    const want = name.startsWith('Major') ? floor.major : floor.minor;
    const current = buf.readUInt16LE(opt + off);
    if (current > want) {
      buf.writeUInt16LE(want, opt + off);
      changed += 1;
    }
  }
  return { changed, header: readHeader(buf) };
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
    const r = lowerSubsystemBuffer(buf, floor);
    if (r.changed > 0) {
      await writeFileReplace(file, buf);
      changed += 1;
      log(`  lowered to <= ${floor.major}.${floor.minor}: ${rel}`);
    }
  }

  log(`subsystem: ${files.length} image(s) scanned, ${above} above the ${floor.major}.${floor.minor} floor, ${changed} adjusted`);
  return { ok: true, mode, scanned: files.length, above, changed };
}
