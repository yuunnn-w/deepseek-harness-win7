// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Derived from kimi-code-win7 (Copyright (c) 2026 kimi-code-win7 contributors, MITNC-1.0).
// Re-attributes an import descriptor's Name field (static IMAGE_IMPORT_DESCRIPTOR +12, or
// ImgDelayDescr szName +4) to win7fixups.dll when Windows 7 cannot satisfy that descriptor itself.
// IAT/INT addresses, thunk arrays and every slot's position are left completely untouched:
// the code keeps calling the exact same __imp_X addresses, now answered by our kit.
//
// The kit answers every slot of a re-attributed descriptor:
//   - names implemented by the kit in C -> kit's __declspec(dllexport) implementation;
//   - other names -> forwarder exports (name=<real Win7 host>.name, verified against 6.1 exports);
//   - delay ordinals -> kit export at the same ordinal (strategy row with delayOrdinal).
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fail, log, resolveRepo, writeFileReplace } from '../lib/fsx.mjs';
import { PeFile } from '../lib/pe.mjs';
import { loadWin7Table, normDll, isApiSetName, isHostProvidedModule, redistRuntimeDllNames } from '../lib/win7table.mjs';
import { relinkHandles } from './relink.mjs';
import { loadExports, availableVersions } from './symbols.mjs';

const alignUp = (value, a) => (value + a - 1) & ~(a - 1);

function headerOffsets(buf) {
  const sig = buf.readUInt32LE(0x3c);
  const fileHeader = sig + 4;
  const optional = fileHeader + 20;
  const magic = buf.readUInt16LE(optional);
  const six4 = magic === 0x20b;
  return {
    six4,
    nsec: buf.readUInt16LE(fileHeader + 2),
    sectionTable: optional + buf.readUInt16LE(fileHeader + 16),
    sizeOfImage: optional + 56,
    dataDirectory: optional + (six4 ? 112 : 96),
  };
}

function sections(buf, ho) {
  const out = [];
  for (let i = 0; i < ho.nsec; i += 1) {
    const o = ho.sectionTable + i * 40;
    out.push({
      headerOffset: o,
      name: buf.subarray(o, o + 8).toString('latin1').replace(/\0+$/, ''),
      virtualSize: buf.readUInt32LE(o + 8),
      va: buf.readUInt32LE(o + 12),
      rawSize: buf.readUInt32LE(o + 16),
      raw: buf.readUInt32LE(o + 20),
    });
  }
  return out;
}

function findSafeSlot(buf, ho, secs, size) {
  const byVa = [...secs].sort((a, b) => a.va - b.va);
  for (let i = 0; i < byVa.length; i += 1) {
    const s = byVa[i];
    if (!s.raw || !s.rawSize) continue;
    const cap = i + 1 < byVa.length ? byVa[i + 1].va - s.va : buf.readUInt32LE(ho.sizeOfImage) - s.va;
    const reach = Math.min(s.rawSize, Math.max(cap, 0));
    const free = reach - s.virtualSize;
    if (free < size) continue;
    const at = s.raw + s.virtualSize;
    if (at + size > buf.length) continue;
    if (buf.subarray(at, at + size).some((byte) => byte !== 0)) continue;
    return { at, section: s, virtualSize: s.virtualSize + size };
  }
  return null;
}

function readThunks(pe, buf, ho, startRva, stepBytes) {
  const tsize = ho.six4 ? 8 : 4;
  const ordBit = ho.six4 ? 0x8000000000000000n : 0x80000000n;
  const thunks = [];
  for (let t = pe.rvaToOffset(startRva), k = 0; k < 8192; t += tsize, k += 1) {
    if (t < 0 || t + tsize > buf.length) break;
    const value = ho.six4 ? buf.readBigUInt64LE(t) : BigInt(buf.readUInt32LE(t));
    if (value === 0n) break;
    if (value & BigInt(ordBit)) {
      thunks.push({ ordinal: Number(value & (ho.six4 ? 0xffffffffffffn : 0xffffn)) });
      continue;
    }
    const at = pe.rvaToOffset(Number(value & 0xffffffffn));
    thunks.push({ name: pe.cstring(at + 2) });
  }
  void stepBytes;
  return thunks;
}

function readDescriptors(pe, buf, ho, rva) {
  const out = [];
  for (let off = pe.rvaToOffset(rva), guard = 0; guard < 512; off += 20, guard += 1) {
    if (off < 0 || off + 20 > buf.length) break;
    const ilt = buf.readUInt32LE(off);
    const nameRva = buf.readUInt32LE(off + 12);
    const iat = buf.readUInt32LE(off + 16);
    if (!nameRva || (!ilt && !iat)) break;
    out.push({
      dll: pe.cstring(pe.rvaToOffset(nameRva)), nameRva, iltRva: ilt, iatRva: iat, intBaseRva: ilt || iat, descAt: off,
      thunks: readThunks(pe, buf, ho, ilt || iat), delay: false,
    });
  }
  return out;
}

function readDelayDescriptors(pe, buf, ho, delayRva) {
  const out = [];
  for (let off = pe.rvaToOffset(delayRva), guard = 0; guard < 512; off += 32, guard += 1) {
    if (off < 0 || off + 32 > buf.length) break;
    const grAttrs = buf.readUInt32LE(off);
    const nameRva = buf.readUInt32LE(off + 4);
    const iatRva = buf.readUInt32LE(off + 12);
    const intRva = buf.readUInt32LE(off + 16) || iatRva;
    if (!nameRva || (!intRva && !iatRva)) break;
    out.push({
      dll: pe.cstring(pe.rvaToOffset(nameRva)), nameRva, iltRva: intRva, iatRva, descAt: off,
      thunks: readThunks(pe, buf, ho, intRva), delay: true, grAttrs,
    });
  }
  return out;
}

export async function shimImage(file, shims, options = {}) {
  const buf = await readFile(file);
  if (buf.length < 0x40 || buf[0] !== 0x4d || buf[1] !== 0x5a) return { file, changed: 0, reason: 'not a PE' };
  const pe = new PeFile(buf, file);
  if (!pe.isPe) return { file, changed: 0, reason: 'no NT header' };
  const ho = headerOffsets(buf);
  const importRva = ho.six4 ? buf.readUInt32LE(ho.dataDirectory + 8) : buf.readUInt32LE(ho.dataDirectory + 8);
  const delayRva = buf.readUInt32LE(ho.dataDirectory + 13 * 8);
  if (!importRva && !delayRva) return { file, changed: 0, reason: 'no imports' };

  const descriptors = {
    imports: importRva ? readDescriptors(pe, buf, ho, importRva) : [],
    delay: delayRva ? readDelayDescriptors(pe, buf, ho, delayRva) : [],
  };

  let ctxCache = null;
  const getCtx = async () => {
    if (ctxCache) return ctxCache;
    const win7 = options.win7 ?? (availableVersions().includes('6.1') ? await loadExports('6.1') : new Map());
    const table = options.table ?? (await loadWin7Table());
    const policy = options.policyRows ?? table.functions;
    const shipped = new Set([...(options.shipped ?? []), ...redistRuntimeDllNames()]);
    const { readKitCExports, makeWin7Resolvers } = await import('../lib/win7table.mjs');
    const cExports = options.cExports ?? readKitCExports();
    const resolvers = makeWin7Resolvers({ table, win7Exports: win7.size ? win7 : null, cExports });
    const policyImpl = new Set(policy.filter((r) => r.kit === 'win7fixups' && r.strategy !== 'present').map((r) => r.name));
    for (const n of (table.semanticRedirects ?? []).map((r) => r.name)) policyImpl.add(n);
    for (const n of cExports) policyImpl.add(n);
    const ordByDll = new Map();
    for (const r of policy) {
      if (!r.delayOrdinal) continue;
      const host = normDll(r.host);
      if (!ordByDll.has(host)) ordByDll.set(host, new Map());
      ordByDll.get(host).set(Number(r.delayOrdinal), r);
    }
    // For an ordinal row associated with a different delay host in the dump, index by ordinal name too.
    const ordByName = new Map();
    for (const r of policy) if (r.delayOrdinal) ordByName.set(Number(r.delayOrdinal), r);
    const hostFor = (name, preferredDll) => {
      void preferredDll;
      if (!name) return null;
      return resolvers.concreteHostStem(name, null);
    };
    const staticOrdMap = new Map();
    for (const r of table.staticOrdinals ?? []) staticOrdMap.set(`${normDll(r.dll)}#${r.ordinal}`, { ...r, targetModule: normDll(r.targetModule) });
    ctxCache = { win7, shipped, policyImpl, ordByDll, ordByName, staticOrdMap, hostFor, resolvers };
    return ctxCache;
  };

  const plans = shims.map((s) => ({ ...s, dll: normDll(s.dll), wanted: new Set(s.names), target: String(s.target).toLowerCase() }));
  const kitName = 'win7fixups.dll';
  const targets = [];
  const hits = [];
  const skipped = [];
  const delayOrdinals = [];
  const delayNotes = [];
  let ctxPromise = null;
  const ctx = () => (ctxPromise ??= getCtx());

  const ordHits = [];
  const ordHandled = new Map();

  // 0. Static descriptors containing ordinal imports from modules/api-sets Win7 cannot satisfy:
  // convert ordinals with reviewed staticOrdinals mappings to IMAGE_IMPORT_BY_NAME entries placed in
  // claimable section tail space, rewrite the INT (OriginalFirstThunk) slot values to their RVAs and
  // point the descriptor's Name at a real Win7 module that exports them. IAT addresses never move.
  {
    const c0 = await ctx();
    for (const d of descriptors.imports) {
      if (!d.thunks.some((t) => t.ordinal !== undefined)) continue;
      const dllLower = normDll(d.dll);
      if (dllLower === kitName || isHostProvidedModule(dllLower) || c0.shipped.has(dllLower)) continue;
      const win7set = c0.win7.get(dllLower);
      const ordRows = [];
      let allMapped = true;
      for (const t of d.thunks) {
        if (t.ordinal !== undefined) {
          const row = c0.staticOrdMap.get(`${dllLower}#${t.ordinal}`);
          if (!row || (win7set && win7set.has('#' + t.ordinal) && !isApiSetName(dllLower))) { allMapped = false; break; }
          ordRows.push(row);
        } else ordRows.push(null);
      }
      if (!allMapped) {
        skipped.push({ dll: d.dll, because: 'static descriptor has ordinal imports without a staticOrdinals policy mapping (or system module already supplies them)' });
        continue;
      }
      // All providers must agree on one target module for the whole descriptor (keeps IAT table one module).
      const expectedThunks = [];
      const providers = new Set();
      let provBad = false;
      for (const t of d.thunks) {
        let prov, expectName;
        if (t.ordinal !== undefined) {
          const so = c0.staticOrdMap.get(`${dllLower}#${t.ordinal}`);
          prov = so.targetModule; expectName = so.name;
        } else {
          expectName = t.name;
          if (win7set?.has(t.name)) prov = dllLower;
          else if (c0.policyImpl.has(t.name)) prov = kitName;
          else {
            const host = c0.hostFor(t.name, null);
            if (!host) { provBad = true; break; }
            prov = normDll(host + '.dll');
          }
        }
        providers.add(prov);
        expectedThunks.push({ name: expectName });
      }
      if (provBad || providers.size !== 1) {
        skipped.push({ dll: d.dll, because: `ordinal descriptor slots resolve to ${providers.size} provider modules (${[...providers].join(', ')})` });
        continue;
      }
      const targetDll = [...providers][0];
      ordHits.push({ d, targetDll, expectedThunks, count: d.thunks.length });
      ordHandled.set(d.descAt, ordHits[ordHits.length - 1]);
      targets.push(`ordinal:${d.dll} -> ${targetDll} (${d.thunks.filter((t) => t.ordinal !== undefined).length} ordinal slot(s) -> name)`);
    }
  }

  // 1. Static named-only descriptors — driven by what Win7 actually exports for THIS descriptor's module name.
  {
    const c0 = await ctx();
    for (const d of descriptors.imports) {
      if (ordHandled.has(d.descAt)) continue;
      const dllLower = normDll(d.dll);
      if (dllLower === kitName || isHostProvidedModule(dllLower)) continue;
      if (c0.shipped.has(dllLower)) continue; // shipped local PE module: win7 graph checks its own export table
      if (isApiSetName(dllLower) && !c0.win7.has(dllLower)) continue; // complete local api-set forwarder ships every name
      const win7set = c0.win7.get(dllLower);
      const forced = new Set();
      for (const p of plans) if (p.dll === dllLower) for (const n of p.wanted) forced.add(n);

      const needsMove = d.thunks.some((t) => {
        if (!t.name) return false;
        if (forced.has(t.name)) return true;
        if (!win7set || !win7set.has(t.name)) return true;
        return false;
      });
      if (!needsMove) continue;

      const forwardEntries = [];
      const kitNames = [];
      const missingForward = [];
      for (const t of d.thunks) {
        if (!t.name) continue;
        if (c0.policyImpl.has(t.name)) kitNames.push(t.name);
        else {
          const host = c0.hostFor(t.name, null);
          if (host) forwardEntries.push({ name: t.name, host, kit: 'win7fixups' });
          else missingForward.push(t.name);
        }
      }
      if (missingForward.length) {
        return {
          file, changed: 0, skipped, delayNotes, forwards: [], ordinals: [],
          fatalRefusal: true,
          reason: `static ${d.dll} descriptor has slots with neither kit implementation nor Win7 host: ${missingForward.join(', ')}`,
        };
      }
      const allNames = [...new Set(d.thunks.map((t) => t.name).filter(Boolean))];
      hits.push({
        dll: d.dll, moved: allNames, forwards: [], forwardEntries, plan: { target: 'win7fixups' },
        descAt: d.descAt, nameFieldAt: d.descAt + 12, delay: false, count: allNames.length,
      });
      targets.push(`${d.dll} -> ${kitName} (${kitNames.length} kit impl, ${forwardEntries.length} forward)`);
    }
  }

  // 2. Delay-load descriptors Win7 cannot satisfy on its own.
  if (descriptors.delay.length) {
    const c = await ctx();
    for (const d of descriptors.delay) {
      const dllLower = normDll(d.dll);
      if (dllLower === kitName || isHostProvidedModule(dllLower)) continue;
      if (c.shipped.has(dllLower)) continue;
      if (!(d.grAttrs & 1)) { delayNotes.push({ dll: d.dll, because: 'delay descriptor is not RVA-based' }); continue; }

      const moduleSet = c.win7.get(dllLower);
      const directlyOk = moduleSet && d.thunks.every((t) => (t.name !== undefined ? moduleSet.has(t.name) : moduleSet.has('#' + t.ordinal)));
      if (directlyOk) continue;

      const kitNames = [];
      const forwardEntries = [];
      const ordItems = [];
      const missing = [];
      let ordBad = false;
      for (const t of d.thunks) {
        if (t.name !== undefined) {
          if (c.policyImpl.has(t.name)) kitNames.push(t.name);
          else {
            const host = c.hostFor(t.name, dllLower);
            if (host) forwardEntries.push({ name: t.name, host, kit: 'win7fixups' });
            else missing.push(t.name);
          }
        } else if (t.ordinal !== undefined) {
          const hostOrd = c.ordByDll.get(dllLower)?.get(t.ordinal) ?? c.ordByName.get(t.ordinal);
          if (!hostOrd || !c.policyImpl.has(hostOrd.name)) { ordBad = true; break; }
          ordItems.push({ name: hostOrd.name, ordinal: t.ordinal });
          if (!kitNames.includes(hostOrd.name)) kitNames.push(hostOrd.name);
        }
      }
      if (missing.length || ordBad) {
        delayNotes.push({ dll: d.dll, names: missing, because: missing.length ? 'delay symbol has neither kit implementation nor Win7 host' : 'delay ordinal not covered by policy row' });
        continue;
      }
      const count = Math.max(1, d.thunks.length);
      hits.push({
        dll: d.dll, moved: kitNames, forwards: [], forwardEntries,
        plan: { target: 'win7fixups' }, descAt: d.descAt, nameFieldAt: d.descAt + 4, delay: true, count,
      });
      for (const o of ordItems) delayOrdinals.push(o);
      targets.push(`delay:${d.dll} -> ${kitName}`);
    }
  }

  // Fill forwardEntries for planned static hits so non-moved slots always forward to a real Win7 host.
  const cForStatic = await ctx();
  for (const h of hits) {
    if (h.delay || h.forwardEntries) continue;
    const desc = descriptors.imports.find((d) => d.descAt === h.descAt);
    const fe = [];
    for (const name of desc.thunks.map((t) => t.name).filter(Boolean)) {
      if (h.moved.includes(name)) continue;
      const host = cForStatic.hostFor(name, h.dll);
      if (!host) h.missingForward = name;
      else fe.push({ name, host, kit: 'win7fixups' });
    }
    h.forwardEntries = fe;
  }
  const forwardUnresolvable = hits.filter((h) => h.missingForward);
  if (forwardUnresolvable.length) {
    return {
      file, changed: 0, skipped, delayNotes, forwards: [], ordinals: [],
      reason: `cannot forward non-kit slot(s) on Win7: ${forwardUnresolvable.map((h) => `${h.dll}:${h.missingForward}`).join(', ')}`,
      fatalRefusal: true,
    };
  }

  // Pre-existing descriptors already pointing at kit still contribute their required kit exports.
  const extraForwards = [];
  const extraOrdinals = [];
  {
    const c = await ctx();
    const noteOrd = (ordinal) => {
      for (const m of c.ordByDll.values()) {
        if (m.get(ordinal)) { extraOrdinals.push({ name: m.get(ordinal).name, ordinal }); return; }
      }
      const row = c.ordByName.get(ordinal);
      if (row) extraOrdinals.push({ name: row.name, ordinal });
    };
    for (const d of [...descriptors.imports, ...descriptors.delay]) {
      if (normDll(d.dll) !== kitName) continue;
      for (const tk of d.thunks) {
        if (tk.name) {
          if (c.policyImpl.has(tk.name)) continue;
          const host = c.hostFor(tk.name, null);
          if (host) extraForwards.push({ name: tk.name, host, kit: 'win7fixups' });
        } else if (tk.ordinal !== undefined) noteOrd(tk.ordinal);
      }
    }
  }

  const allForwards = [...forwardsOf(hits), ...extraForwards];
  const allOrdinals = [...delayOrdinals, ...extraOrdinals];

  if (!hits.length && !ordHits.length) {
    return {
      file, changed: 0, forwards: allForwards, ordinals: allOrdinals, skipped, delayNotes,
      reason: skipped.length ? 'some descriptors not moved (see skipped)' : 'nothing to move',
    };
  }

  const secs = sections(buf, ho);
  const touchedSections = new Map();
  const reserveTail = (bytes, align = 8) => {
    const pad = (align - (0)) & (align - 1);
    void pad;
    const slot = findSafeSlot(buf, ho, secs, bytes);
    if (!slot) return null;
    touchedSections.set(slot.section.headerOffset, slot.section);
    const at = slot.at;
    const rva = slot.section.va + (at - slot.section.raw);
    // Bump in-memory VirtualSize so subsequent reservations never reuse the same tail bytes.
    slot.section.virtualSize = alignUp(slot.virtualSize, 8);
    return { at, rva };
  };

  const tsize = ho.six4 ? 8 : 4;
  const ordWrites = [];
  for (const oh of ordHits) {
    const modR = reserveTail(Buffer.byteLength(`${oh.targetDll}\0`, 'latin1'));
    if (!modR) return { file, changed: 0, skipped, delayNotes, forwards: allForwards, ordinals: allOrdinals, reason: `no claimable section tail for ${oh.targetDll}` };
    ordWrites.push({ oh, kind: 'module', ...modR });
    for (let k = 0; k < oh.d.thunks.length; k += 1) {
      const t = oh.d.thunks[k];
      if (t.ordinal === undefined) continue;
      const name = oh.expectedThunks[k].name;
      const nameBuf = Buffer.from(`${name}\0`, 'latin1');
      const blobLen = alignUp(2 + nameBuf.length, 2);
      const blobR = reserveTail(blobLen, 2);
      if (!blobR) return { file, changed: 0, skipped, delayNotes, forwards: allForwards, ordinals: allOrdinals, reason: `no claimable section tail for IMAGE_IMPORT_BY_NAME ${name}` };
      const intSlotAt = pe.rvaToOffset(oh.d.intBaseRva) + k * tsize;
      ordWrites.push({ oh, kind: 'import-by-name', nameBuf, intSlotAt, ...blobR });
    }
  }
  const kitSlot = hits.length ? reserveTail(Buffer.byteLength(`${kitName}\0`, 'latin1') + 1) : null;
  if (hits.length && !kitSlot) return { file, changed: 0, skipped, delayNotes, forwards: allForwards, ordinals: allOrdinals, reason: `no claimable section tail for ${kitName}` };

  if (options.dryRun) return { file, changed: 0, dryRun: true, targets, skipped, ordinals: allOrdinals, delayNotes, forwards: allForwards, reason: 'dry run' };

  for (const s of touchedSections.values()) buf.writeUInt32LE(alignUp(s.virtualSize, 8), s.headerOffset + 8);
  for (const w of ordWrites) {
    if (w.kind === 'module') {
      Buffer.from(`${w.oh.targetDll}\0`, 'latin1').copy(buf, w.at);
      buf.writeUInt32LE(w.rva, w.oh.d.descAt + 12);
    } else {
      buf.writeUInt16LE(0, w.at);
      w.nameBuf.copy(buf, w.at + 2);
      if (ho.six4) buf.writeBigUInt64LE(BigInt(w.rva), w.intSlotAt);
      else buf.writeUInt32LE(w.rva, w.intSlotAt);
    }
  }
  if (kitSlot) {
    Buffer.from(`${kitName}\0`, 'latin1').copy(buf, kitSlot.at);
    for (const h of hits) buf.writeUInt32LE(kitSlot.rva, h.nameFieldAt);
  }

  // Verify on in-memory buffer BEFORE replacing the file on disk.
  const after = new PeFile(buf, file);
  const problems = [];
  if (descriptors.imports.length) {
    const afterByIat = new Map(after.imports().map((d) => [d.iatRva, d]));
    for (const d of descriptors.imports) {
      const h = hits.find((x) => !x.delay && x.descAt === d.descAt);
      const oh = ordHandled.get(d.descAt);
      const wantDll = oh ? oh.targetDll : (h ? kitName : d.dll);
      const got = afterByIat.get(d.iatRva);
      if (!got) { problems.push(`descriptor at IAT 0x${d.iatRva.toString(16)} missing after rewrite`); continue; }
      if (normDll(got.dll) !== normDll(wantDll)) { problems.push(`descriptor IAT 0x${d.iatRva.toString(16)} module reads ${got.dll}, expected ${wantDll}`); continue; }
      if (got.iltRva !== d.iltRva) problems.push(`descriptor IAT 0x${d.iatRva.toString(16)} iltRva moved`);
      const expected = oh ? oh.expectedThunks.map((x) => x.name) : d.thunks.filter((t) => t.name).map((t) => t.name);
      const gotNames = got.functions.filter((f) => f.name).map((f) => f.name);
      if (expected.length !== gotNames.length) { problems.push(`descriptor IAT 0x${d.iatRva.toString(16)} named import count changed ${expected.length} -> ${gotNames.length}`); continue; }
      for (let k = 0; k < expected.length; k += 1) {
        if (gotNames[k] !== expected[k]) problems.push(`descriptor IAT 0x${d.iatRva.toString(16)} slot ${k} name ${gotNames[k]} != expected ${expected[k]}`);
      }
    }
  }
  if (problems.length) {
    return { file, changed: 0, problems, reason: `in-memory verification failed before write: ${problems.slice(0, 5).join('; ')}` };
  }

  await writeFileReplace(file, buf);
  if (descriptors.delay.length) {
    const afterDelay = after.delayImports();
    if (afterDelay.length !== descriptors.delay.length) {
      problems.push(`delay descriptor count changed: ${descriptors.delay.length} -> ${afterDelay.length}`);
    } else {
      descriptors.delay.forEach((d, i) => {
        const got = afterDelay[i];
        const h = hits.find((x) => x.delay && x.descAt === d.descAt);
        const wantDll = h ? kitName : d.dll;
        if (normDll(got.dll) !== normDll(wantDll)) problems.push(`delay descriptor ${i} module reads ${got.dll}, expected ${wantDll}`);
        if (got.iatRva !== d.iatRva || got.iltRva !== d.iltRva) problems.push(`delay descriptor ${i} thunk table RVA moved`);
        if (got.functions.length !== d.thunks.length) problems.push(`delay descriptor ${i} thunk count changed`);
        d.thunks.forEach((t, k) => {
          const g = got.functions[k];
          if (!g) return;
          if (t.name !== undefined && g.name !== t.name) problems.push(`delay descriptor ${i} slot ${k} name changed`);
          if (t.ordinal !== undefined && g.ordinal !== t.ordinal) problems.push(`delay descriptor ${i} slot ${k} ordinal changed`);
        });
      });
    }
  }
  return {
    file,
    changed: hits.reduce((n, h) => n + (h.count ?? h.moved.length ?? 1), 0) + ordHits.reduce((n, oh) => n + oh.count, 0),
    targets,
    ordinals: allOrdinals,
    delayNotes,
    skipped,
    forwards: allForwards,
    problems,
  };
}

function forwardsOf(hits) {
  const out = [];
  for (const h of hits) {
    if (h.forwardEntries) {
      out.push(...h.forwardEntries);
      continue;
    }
    const host = normDll(h.dll).replace(/\.dll$/, '');
    for (const name of h.forwards ?? []) if (name && !(h.moved ?? []).includes(name)) out.push({ name, host, kit: 'win7fixups' });
  }
  return out;
}

export async function shimPlan() {
  const table = await loadWin7Table();
  const byTarget = new Map();
  for (const row of [...table.functions, ...(table.semanticRedirects ?? [])]) {
    if (row.kit !== 'win7fixups' || row.strategy === 'present') continue;
    if (relinkHandles(row)) continue;
    const dll = normDll(row.host);
    if (isApiSetName(dll)) continue;
    if (!byTarget.has(dll)) byTarget.set(dll, { dll, names: [], target: 'win7fixups' });
    byTarget.get(dll).names.push(row.name);
  }
  return [...byTarget.values()].filter((p) => p.names.length);
}

/** Merge shim results into a persistent cumulative report keyed by file, keeping all forwards and ordinals. */
export function mergeShimReport(existing, entries, results) {
  const images = new Map(((existing?.images ?? [])).map((i) => [i.file, i]));
  const forwards = new Map(((existing?.forwards ?? [])).map((f) => [f.name, f]));
  const ordinals = new Map(((existing?.ordinals ?? [])).map((o) => [`${o.name}@${o.ordinal}`, o]));
  const refusedMap = new Map(((existing?.refused ?? [])).map((r) => [r.file, r]));
  for (let i = 0; i < results.length; i += 1) {
    const res = results[i];
    const key = entries[i].key;
    images.set(key, { file: key, changed: res.changed, targets: res.targets ?? [] });
    for (const f of res.forwards ?? []) {
      const seen = forwards.get(f.name);
      if (seen && seen.host !== f.host) fail(`${key}: ${f.name} would be forwarded both to ${seen.host}.dll and to ${f.host}.dll`);
      forwards.set(f.name, f);
    }
    for (const o of res.ordinals ?? []) ordinals.set(`${o.name}@${o.ordinal}`, o);
    if (res.reason && !['nothing to move'].includes(res.reason)) refusedMap.set(key, { file: key, reason: res.reason });
    else refusedMap.delete(key);
  }
  return {
    generatedBy: 'tools/win7/shimimports.mjs',
    target: 'win7fixups',
    images: [...images.values()].sort((a, b) => a.file.localeCompare(b.file)),
    forwards: [...forwards.values()].sort((a, b) => a.name.localeCompare(b.name)),
    ordinals: [...ordinals.values()].sort((a, b) => a.name.localeCompare(b.name)),
    apiSetForwardPlan: existing?.apiSetForwardPlan ?? [],
    roots: existing?.roots ?? [],
    refused: [...refusedMap.values()].sort((a, b) => a.file.localeCompare(b.file)),
  };
}

export async function run(argv) {
  const dir = argv['--dir'];
  if (!dir) fail('usage: node tools/cli.mjs win7 shimimports --dir <directory> [--plan file.json] [--dry-run] [--report file.json]');
  const plan = argv['--plan'] ? JSON.parse(await readFile(path.resolve(argv['--plan']), 'utf8')) : await shimPlan();
  const table = await loadWin7Table();
  const win7Map = availableVersions().includes('6.1') ? await loadExports('6.1') : new Map();
  const options = { dryRun: argv['--dry-run'] === true, win7: win7Map, policyRows: table.functions, table };
  const files = (await walkAll(path.resolve(dir))).filter((f) => !isKitFile(f));
  options.shipped = new Set(files.map((f) => path.basename(f).toLowerCase()));
  const results = [];
  const entries = [];
  for (const file of files) {
    const result = await shimImage(file, plan, options);
    results.push(result);
    const rel = path.relative(resolveRepo('.'), file).split(path.sep).join('/');
    entries.push({ key: rel });
    for (const p of result.problems ?? []) fail(`${file}: after rewrite, ${p}`);
    if (result.fatalRefusal) fail(`${file}: ${result.reason}`);
    if (result.changed || result.dryRun) log(`  ${rel}: ${result.changed} import(s) re-attributed`);
  }
  const reportFile = path.resolve(argv['--report'] ?? resolveRepo('reports', 'win7-shimimports.json'));
  let existing = null;
  if (argv['--fresh'] !== true) {
    try { existing = JSON.parse(await readFile(reportFile, 'utf8')); } catch {}
  }
  const merged = mergeShimReport(existing, entries, results);
  await mkdir(path.dirname(reportFile), { recursive: true });
  await writeFile(reportFile, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
  log(`shimimports: ${results.reduce((n, r) => n + (r.changed || 0), 0)} import(s) re-attributed; kit forwarder pool: ${merged.forwards.length} name(s), ${merged.ordinals.length} ordinal export(s)`);
  return { ok: true, changed: results.reduce((n, r) => n + (r.changed || 0), 0), report: merged };
}

function isKitFile(file) {
  const b = path.basename(file).toLowerCase();
  return b === 'win7fixups.dll' || /^api-ms-|^ext-ms-/.test(b) || b === 'kit-smoke.exe';
}

async function walkAll(dir, depth = 0, out = []) {
  if (depth > 12) return out;
  const { excludedPeFileNames, excludedPathSubstrings } = await import('../lib/win7table.mjs');
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, e.name);
    const absCheck = `/${full.replace(/\\/g, '/')}/`;
    if (excludedPathSubstrings().some((sub) => absCheck.includes(sub))) continue;
    if (e.isDirectory()) await walkAll(full, depth + 1, out);
    else if (/\.(exe|dll|node|pyd)$/i.test(e.name) && !excludedPeFileNames().has(e.name.toLowerCase())) out.push(full);
  }
  return out;
}
