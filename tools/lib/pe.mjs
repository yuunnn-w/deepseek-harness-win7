// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Minimal PE reader: enough to answer "what does this binary ask the OS for?".
// No dependencies, because this runs in CI on the build host and against installed binaries.
// Handles PE32/PE32+ import directories; delay imports and exports are left to the analyzer.
import { readFile } from 'node:fs/promises';

const IMAGE_FILE_MACHINE = {
  0x8664: 'x64',
  0x14c: 'x86',
  0xaa64: 'arm64',
};

export class PeFile {
  constructor(buf, path) {
    this.buf = buf;
    this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    this.path = path;
  }

  static async open(path) {
    return new PeFile(await readFile(path), path);
  }

  get isPe() {
    return this.buf.length > 0x40 && this.buf[0] === 0x4d && this.buf[1] === 0x5a && this.dv.getUint32(0x3c, true) + 4 < this.buf.length;
  }

  get ntHeader() {
    const signatureOffset = this.dv.getUint32(0x3c, true);
    if (this.buf[signatureOffset] !== 0x50 || this.buf[signatureOffset + 1] !== 0x45) {
      throw new Error(`${this.path}: not a PE file (missing NT signature)`);
    }
    const fileHeader = signatureOffset + 4;
    const machine = this.dv.getUint16(fileHeader, true);
    const sections = this.dv.getUint16(fileHeader + 2, true);
    const sizeOfOptionalHeader = this.dv.getUint16(fileHeader + 16, true);
    const optional = fileHeader + 20;
    const magic = this.dv.getUint16(optional, true);
    const dataDirectoryOffset = optional + (magic === 0x20b ? 112 : 96);
    return {
      machine: IMAGE_FILE_MACHINE[machine] ?? `0x${machine.toString(16)}`,
      magic: magic === 0x20b ? 'PE32+' : 'PE32',
      sections,
      sectionTable: optional + sizeOfOptionalHeader,
      importRva: this.dv.getUint32(dataDirectoryOffset + 8, true),
      importSize: this.dv.getUint32(dataDirectoryOffset + 12, true),
      delayImportRva: this.dv.getUint32(dataDirectoryOffset + 13 * 8, true),
      delayImportSize: this.dv.getUint32(dataDirectoryOffset + 13 * 8 + 4, true),
    };
  }

  rvaToOffset(rva) {
    const h = this.ntHeader;
    for (let i = 0; i < h.sections; i += 1) {
      const entry = h.sectionTable + i * 40;
      if (entry + 40 > this.buf.length) break;
      const virtualAddress = this.dv.getUint32(entry + 12, true);
      const virtualSize = this.dv.getUint32(entry + 8, true);
      const rawPointer = this.dv.getUint32(entry + 20, true);
      const rawSize = this.dv.getUint32(entry + 16, true);
      const delta = rva - virtualAddress;
      if (delta >= 0 && delta < Math.max(virtualSize, rawSize) && delta < rawSize) return rawPointer + delta;
    }
    return rva; // headers are mapped 1:1 for small RVAs
  }

  cstring(offset) {
    if (!Number.isFinite(offset) || offset < 0 || offset >= this.buf.length) return '';
    let end = offset;
    while (end < this.buf.length && this.buf[end] !== 0) end += 1;
    return this.buf.subarray(offset, end).toString('latin1');
  }

  /**
   * The export table with forwarders resolved to what they point at. A forwarded export is a name this
   * module answers by pointing elsewhere - `kernel32.Sleep` - so "the module exports it" is not the
   * end of the check: the target has to exist on the machine too.
   * @returns {Array<{name: string, forward: {dll: string, symbol: string} | null}>}
   */
  exportTable() {
    const h = this.ntHeader;
    const nt = this.dv.getUint32(0x3c, true);
    const dirEntry = nt + 4 + 20 + (h.magic === 'PE32+' ? 112 : 96);
    if (dirEntry + 8 > this.buf.length) return [];
    const dirRva = this.dv.getUint32(dirEntry, true);
    if (!dirRva) return [];
    const size = this.dv.getUint32(dirEntry + 4, true);
    const dir = this.rvaToOffset(dirRva);
    if (dir < 0 || dir + 40 > this.buf.length) return [];
    const baseOrdinal = this.dv.getUint32(dir + 16, true);
    const nFunctions = this.dv.getUint32(dir + 20, true);
    const nNames = this.dv.getUint32(dir + 24, true);
    const funcs = this.rvaToOffset(this.dv.getUint32(dir + 28, true));
    const names = this.rvaToOffset(this.dv.getUint32(dir + 32, true));
    const nameOrdinals = this.rvaToOffset(this.dv.getUint32(dir + 36, true));
    if (nFunctions > 0 && (funcs < 0 || funcs + nFunctions * 4 > this.buf.length)) return [];
    if (nNames > 0 && (names < 0 || names + nNames * 4 > this.buf.length || nameOrdinals < 0 || nameOrdinals + nNames * 2 > this.buf.length)) return [];
    const read = (at, width) => {
      if (at + width > this.buf.length || at < 0) return null;
      return width === 4 ? this.dv.getUint32(at, true) : this.dv.getUint16(at, true);
    };
    const out = [];
    for (let i = 0; i < nNames; i += 1) {
      const nameRva = read(names + i * 4, 4);
      if (nameRva === null) break;
      const name = this.cstring(this.rvaToOffset(nameRva));
      if (!name) continue;
      const slot = read(nameOrdinals + i * 2, 2) ?? i;
      const rva = slot < nFunctions ? read(funcs + slot * 4, 4) ?? 0 : 0;
      // Per the format: an export RVA inside the export directory's own range is a forwarder string.
      let forward = null;
      if (rva >= dirRva && rva < dirRva + size) {
        const text = this.cstring(this.rvaToOffset(rva));
        const dot = text.lastIndexOf('.');
        if (dot > 0) forward = { dll: text.slice(0, dot).toLowerCase().replace(/\.dll$/, ''), symbol: text.slice(dot + 1) };
        else if (text.startsWith('#')) forward = { dll: '', symbol: text };
      }
      out.push({ name, ordinal: baseOrdinal + slot, forward });
    }
    const namedSlots = new Set();
    for (let i = 0; i < nNames; i += 1) {
      const ord = read(nameOrdinals + i * 2, 2);
      if (ord !== null) namedSlots.add(ord);
    }
    for (let slot = 0; slot < nFunctions; slot += 1) {
      const rawRva = read(funcs + slot * 4, 4);
      if (rawRva === null) break;
      if (namedSlots.has(slot)) continue;
      const rva = rawRva;
      if (!rva) continue;
      let forward = null;
      if (rva >= dirRva && rva < dirRva + size) {
        const text = this.cstring(this.rvaToOffset(rva));
        const dot = text.lastIndexOf('.');
        if (dot > 0) forward = { dll: text.slice(0, dot).toLowerCase().replace(/\.dll$/, ''), symbol: text.slice(dot + 1) };
      }
      out.push({ name: null, ordinal: baseOrdinal + slot, forward });
    }
    return out;
  }

  /** Names this PE exports (used to prove that every forwarder target actually exists). */
  exports() {
    return this.exportTable().map((e) => e.name).filter(Boolean);
  }

  /** @returns {Array<{dll: string, functions: Array<{name?: string, ordinal?: number}>}>} */
  imports() {
    const h = this.ntHeader;
    if (!h.importRva) return [];
    const six4 = h.magic === 'PE32+';
    const ordinalFlag = six4 ? 0x8000000000000000n : 0x80000000;
    const thunkSize = six4 ? 8 : 4;
    let desc = this.rvaToOffset(h.importRva);
    const out = [];
    for (let guard = 0; guard < 512; guard += 1) {
      if (desc < 0 || desc + 20 > this.buf.length) break;
      const originalFirstThunk = this.dv.getUint32(desc, true);
      const nameRva = this.dv.getUint32(desc + 12, true);
      const firstThunk = this.dv.getUint32(desc + 16, true);
      if (!nameRva || (!originalFirstThunk && !firstThunk)) break;
      const thunkRva = originalFirstThunk || firstThunk;
      const functions = [];
      for (let t = this.rvaToOffset(thunkRva), k = 0; k < 8192; t += thunkSize, k += 1) {
        if (t < 0 || t + thunkSize > this.buf.length) break;
        const value = six4 ? this.dv.getBigUint64(t, true) : BigInt(this.dv.getUint32(t, true));
        if (value === 0n) break;
        if (value & BigInt(ordinalFlag)) {
          functions.push({ ordinal: Number(value & ~BigInt(ordinalFlag)) });
          continue;
        }
        const by = this.rvaToOffset(Number(value & 0xffffffffn));
        functions.push({ name: this.cstring(by + 2) });
      }
      out.push({ dll: this.cstring(this.rvaToOffset(nameRva)), iltRva: originalFirstThunk, iatRva: firstThunk, functions });
      desc += 20;
    }
    return out;
  }

  /** Delay-loaded imports: same shape as imports(), from the Delay Import directory (ImgDelayDescr). */
  delayImports() {
    const h = this.ntHeader;
    if (!h.delayImportRva) return [];
    const six4 = h.magic === 'PE32+';
    let dir = this.rvaToOffset(h.delayImportRva);
    const out = [];
    const size = six4 ? 8 : 4;
    for (let guard = 0; guard < 256 && dir + 32 <= this.buf.length; guard += 1, dir += 32) {
      const grAttrs = this.dv.getUint32(dir, true);
      const nameRva = this.dv.getUint32(dir + 4, true);
      const iatRva = this.dv.getUint32(dir + 12, true);
      // ImgDelayDescr: +0 grAttrs (bit0: addresses are RVAs), +4 szName, +8 phmod, +12 pIAT, +16 pINT (INT).
      // `dir + 8` is phmod, not names - reading it as thunks silently produced garbage or nothing.
      const intRva = this.dv.getUint32(dir + 16, true) || iatRva;
      if (!nameRva || (!intRva && !iatRva)) break;
      const functions = [];
      for (let t = this.rvaToOffset(intRva), k = 0; k < 4096; t += size, k += 1) {
        if (t < 0 || t + size > this.buf.length) break;
        const value = six4 ? this.dv.getBigUint64(t, true) : BigInt(this.dv.getUint32(t, true));
        if (value === 0n) break;
        if (value & (six4 ? 0x8000000000000000n : 0x80000000n)) {
          functions.push({ ordinal: Number(value & (six4 ? 0xffffffffffffn : 0xffffn)) });
          continue;
        }
        // With RVA-based descriptors (grAttrs & 1), thunk entries are RVAs of IMAGE_IMPORT_BY_NAME.
        const nameOff = this.rvaToOffset(Number(value & (six4 ? 0xffffffffn : 0xffffffffn)));
        if (nameOff >= 0 && nameOff + 2 < this.buf.length) functions.push({ name: this.cstring(nameOff + 2), byNameAt: nameOff });
      }
      out.push({ dll: this.cstring(this.rvaToOffset(nameRva)), nameRva, iltRva: intRva, iatRva, functions, delay: true, grAttrs });
    }
    return out;
  }
}

export function flattenImports(imports) {
  const map = new Map();
  for (const entry of imports) {
    const key = entry.dll.toLowerCase();
    if (!map.has(key)) map.set(key, new Set());
    for (const fn of entry.functions) map.get(key).add(fn.name ?? `#${fn.ordinal}`);
  }
  return map;
}
