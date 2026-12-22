// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// `make win7-inspect FILE…` — what a PE actually asks of the operating system.
//
// A load failure on an older Windows is not always a missing function. ERROR_BAD_EXE_FORMAT comes
// from the image header itself (the recorded subsystem floor), and nothing else about the file
// matters until the loader accepts it. This prints those fields so a failure on real hardware can be
// read instead of guessed at; `win7 subsystem` acts on the same numbers.
import { readFile } from 'node:fs/promises';
import { fail, log } from '../lib/fsx.mjs';
import { PeFile } from '../lib/pe.mjs';
import { readHeader } from './subsystem.mjs';

const SUBSYSTEMS = { 1: 'native', 2: 'windows GUI', 3: 'windows console', 9: 'EFI app', 11: 'EFI boot' };
const DLL_CHARS = {
  0x0001: 'HIGH_ENTROPY_VA', 0x0020: 'DYNAMIC_BASE (ASLR)', 0x0040: 'FORCE_INTEGRITY',
  0x0080: 'NX_COMPAT', 0x0100: 'NO_ISOLATION', 0x0200: 'NO_SEH', 0x0400: 'GUARD_CF (Win8.1+ enforcement)',
  0x1000: 'TERMINAL_SERVER_AWARE',
};

export async function run(argv) {
  const files = (argv._?.length ? argv._ : [argv['--file']]).filter(Boolean);
  if (!files.length) fail('usage: node tools/cli.mjs win7 inspect <file.exe|file.dll> …');
  for (const file of files) {
    const buf = await readFile(file).catch(() => null);
    if (!buf) {
      log(`${file}: cannot read`);
      continue;
    }
    const pe = new PeFile(buf, file);
    if (!pe.isPe) {
      log(`${file}: not a PE`);
      continue;
    }
    const h = readHeader(buf);
    if (!h) {
      log(`${file}: cannot parse the optional header`);
      continue;
    }
    const flags = Object.entries(DLL_CHARS)
      .filter(([bit]) => (h.dllCharacteristics & Number(bit)) !== 0)
      .map(([, name]) => name);
    log(`\n${file}`);
    log(`  machine=${pe.ntHeader.machine}  format=${pe.ntHeader.magic}`);
    log(`  subsystem=${SUBSYSTEMS[h.subsystem] ?? h.subsystem}`);
    log(`  OS floor      = ${h.MajorOperatingSystemVersion}.${h.MinorOperatingSystemVersion}`);
    log(`  subsystem floor = ${h.MajorSubsystemVersion}.${h.MinorSubsystemVersion}   (image ${h.MajorImageVersion}.${h.MinorImageVersion})`);
    log(`  DllCharacteristics = 0x${(h.dllCharacteristics ?? 0).toString(16)}${flags.length ? ` (${flags.join(', ')})` : ''}`);
    log(`  imports=${pe.imports().length}  exports=${pe.exports().length}  sections=${pe.ntHeader.sections}`);
  }
  return { ok: true, files: files.length };
}
