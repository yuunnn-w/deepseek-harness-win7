/**
 * Windows 7 Session 0 sandbox desktop support.
 *
 * In Session 0 the service window station/desktop DACL and integrity label do not admit a
 * Low-integrity WRITE_RESTRICTED token, so a restricted-token child dies in DLL initialization
 * with 0xC0000142. Create a private window station + desktop whose DACL grants Everyone and
 * whose mandatory label is Low, then pass its name through STARTUPINFO.lpDesktop. Enabled only on
 * NT 6.1 Session 0 (or with the explicit test override DSH_WIN7_FORCE_SESSION0_DESKTOP=1).
 * @module @deepseek-ai/dsh-sandbox-windows-acl/win7/session0-desktop
 */

import { randomUUID } from 'node:crypto'
import * as os from 'node:os'
import { createLazyRequire } from '@deepseek-ai/dsh-lazy-require'
import { Win32Error } from '@deepseek-ai/dsh-win32-process'

type Koffi = typeof import('koffi')['default']
type Ptr = ReturnType<Koffi['pointer']>
const requireKoffi = createLazyRequire<Koffi>('koffi', import.meta.url)

const WINSTA_ALL_ACCESS = 0x0000037F
const DESKTOP_ALL_ACCESS = 0x000001FF
const STANDARD_RIGHTS_REQUIRED = 0x000F0000
const LABEL_SECURITY_INFORMATION = 0x00000010
const SDDL_REVISION_1 = 1
const SECURITY_ATTRIBUTES_SIZE = 24

/** A private window station/desktop pair kept alive for the sandbox lifetime. */
export interface Session0Desktop {
  /** `STARTUPINFO.lpDesktop` value (`<window station>\\Default`). */
  readonly name: string
  /** Close the desktop and window station handles. */
  close(): void
}

interface DesktopBindings {
  getLastError(): number
  getCurrentProcessId(): number
  processIdToSessionId(processId: number, sessionId: Buffer): number
  createWindowStationW(name: string, flags: number, desiredAccess: number, attributes: Buffer): bigint | null
  createDesktopW(
    name: string,
    device: string | null,
    devmode: null,
    flags: number,
    desiredAccess: number,
    attributes: Buffer,
  ): bigint | null
  setProcessWindowStation(windowStation: bigint): number
  getProcessWindowStation(): bigint | null
  closeWindowStation(windowStation: bigint): number
  closeDesktop(desktop: bigint): number
  setUserObjectSecurity(handle: bigint, info: Buffer, descriptor: bigint): number
  convertStringSecurityDescriptorToSecurityDescriptorW(
    sddl: string,
    revision: number,
    descriptor: bigint | null,
    size: bigint | null,
  ): number
  localFree(memory: bigint): bigint | null
}

let cachedBindings: DesktopBindings | undefined

function bindings(): DesktopBindings {
  if (cachedBindings !== undefined) return cachedBindings
  const koffi = requireKoffi()
  const PVOID = koffi.pointer('void')
  const PPVOID = koffi.pointer(PVOID)
  const kernel32 = koffi.load('kernel32.dll')
  const user32 = koffi.load('user32.dll')
  const advapi32 = koffi.load('advapi32.dll')
  const bind = (
    library: ReturnType<Koffi['load']>,
    name: string,
    result: Ptr | string,
    args: Array<Ptr | string>,
  ): unknown => library.func('__stdcall', name, result, args)
  cachedBindings = {
    getLastError: bind(kernel32, 'GetLastError', 'uint32', []),
    getCurrentProcessId: bind(kernel32, 'GetCurrentProcessId', 'uint32', []),
    processIdToSessionId: bind(kernel32, 'ProcessIdToSessionId', 'int', ['uint32', PVOID]),
    createWindowStationW: bind(user32, 'CreateWindowStationW', PVOID, ['str16', 'uint32', 'uint32', PVOID]),
    createDesktopW: bind(user32, 'CreateDesktopW', PVOID, [
      'str16', 'str16', PVOID, 'uint32', 'uint32', PVOID,
    ]),
    setProcessWindowStation: bind(user32, 'SetProcessWindowStation', 'int', [PVOID]),
    getProcessWindowStation: bind(user32, 'GetProcessWindowStation', PVOID, []),
    closeWindowStation: bind(user32, 'CloseWindowStation', 'int', [PVOID]),
    closeDesktop: bind(user32, 'CloseDesktop', 'int', [PVOID]),
    setUserObjectSecurity: bind(user32, 'SetUserObjectSecurity', 'int', [PVOID, PVOID, PVOID]),
    convertStringSecurityDescriptorToSecurityDescriptorW: bind(
      advapi32,
      'ConvertStringSecurityDescriptorToSecurityDescriptorW',
      'int',
      ['str16', 'uint32', PPVOID, PVOID],
    ),
    localFree: bind(kernel32, 'LocalFree', PVOID, [PVOID]),
  } as DesktopBindings
  return cachedBindings
}

function isNullHandle(value: bigint | null | undefined): boolean {
  return value === null || value === undefined || value === 0n || value === -1n
}

function lastError(api: DesktopBindings, name: string, detail: string): Win32Error {
  return new Win32Error(name, api.getLastError(), detail)
}

function currentSessionId(api: DesktopBindings): number | undefined {
  const slot = Buffer.alloc(4)
  if (api.processIdToSessionId(api.getCurrentProcessId(), slot) === 0) return undefined
  return slot.readUInt32LE(0)
}

/**
 * Whether the current process is a Windows 7 Session 0 process that needs a private sandbox desktop.
 * @param releaseVersion - OS release string (injectable for tests).
 * @returns true on NT 6.1 Session 0, or when the explicit test override is set.
 */
export function shouldUseSession0Desktop(releaseVersion: string = os.release()): boolean {
  if (process.env.DSH_WIN7_FORCE_SESSION0_DESKTOP === '1') return true
  if (!releaseVersion.startsWith('6.1')) return false
  try {
    return currentSessionId(bindings()) === 0
  } catch {
    return false
  }
}

function makeSecurityDescriptor(api: DesktopBindings, sddl: string): bigint {
  const koffi = requireKoffi()
  const PVOID = koffi.pointer('void')
  const slot = koffi.alloc(PVOID, 1) as bigint
  try {
    if (api.convertStringSecurityDescriptorToSecurityDescriptorW(sddl, SDDL_REVISION_1, slot, null) === 0) {
      throw lastError(api, 'ConvertStringSecurityDescriptorToSecurityDescriptorW', sddl)
    }
    const descriptor = koffi.decode(slot, PVOID) as bigint | null
    if (descriptor === null || descriptor === 0n || descriptor === -1n) {
      throw lastError(api, 'ConvertStringSecurityDescriptorToSecurityDescriptorW', `${sddl}: null descriptor`)
    }
    return descriptor
  } finally {
    koffi.free(slot)
  }
}

function securityAttributes(descriptor: bigint): Buffer {
  const attributes = Buffer.alloc(SECURITY_ATTRIBUTES_SIZE)
  attributes.writeUInt32LE(SECURITY_ATTRIBUTES_SIZE, 0)
  attributes.writeBigUInt64LE(descriptor, 8)
  attributes.writeUInt32LE(0, 16)
  return attributes
}

function applyLowLabel(api: DesktopBindings, handle: bigint, label: string): void {
  const descriptor = makeSecurityDescriptor(api, label)
  const info = Buffer.alloc(4)
  info.writeUInt32LE(LABEL_SECURITY_INFORMATION, 0)
  try {
    if (api.setUserObjectSecurity(handle, info, descriptor) === 0) {
      throw lastError(api, 'SetUserObjectSecurity', label)
    }
  } finally {
    api.localFree(descriptor)
  }
}

/**
 * Create a private window station and `Default` desktop usable by a Low-integrity restricted token.
 * @returns the desktop name and close handle; call close() after all confined children exit.
 */
export function createSession0Desktop(): Session0Desktop | undefined {
  if (!shouldUseSession0Desktop()) return undefined
  return createSandboxDesktop()
}

/**
 * Create a private window station and `Default` desktop unconditionally (host test hook and
 * Session 0 implementation).
 * @returns the desktop name and close handle.
 */
export function createSandboxDesktop(): Session0Desktop {
  const api = bindings()
  const name = `dsh-win7-${process.pid}-${randomUUID().slice(0, 8)}`
  const dacl = 'D:(A;;GA;;;WD)'
  const label = 'S:(ML;;NW;;;LW)'
  const access = WINSTA_ALL_ACCESS | STANDARD_RIGHTS_REQUIRED
  const desktopAccess = DESKTOP_ALL_ACCESS | STANDARD_RIGHTS_REQUIRED

  const winstaDescriptor = makeSecurityDescriptor(api, dacl)
  let windowStation: bigint | null
  try {
    windowStation = api.createWindowStationW(name, 0, access, securityAttributes(winstaDescriptor))
  } finally {
    api.localFree(winstaDescriptor)
  }
  if (isNullHandle(windowStation)) throw lastError(api, 'CreateWindowStationW', name)
  const winsta = windowStation as bigint

  let previousWindowStation: bigint | null = null
  let switched = false
  let desktopHandle: bigint | null = null
  try {
    previousWindowStation = api.getProcessWindowStation()
    if (api.setProcessWindowStation(winsta) === 0) throw lastError(api, 'SetProcessWindowStation', name)
    switched = true
    const desktopDescriptor = makeSecurityDescriptor(api, dacl)
    try {
      desktopHandle = api.createDesktopW('Default', null, null, 0, desktopAccess, securityAttributes(desktopDescriptor))
    } finally {
      api.localFree(desktopDescriptor)
    }
    if (isNullHandle(desktopHandle)) throw lastError(api, 'CreateDesktopW', `${name}\\Default`)
    if (api.setProcessWindowStation(previousWindowStation as bigint) === 0) {
      throw lastError(api, 'SetProcessWindowStation', 'restore')
    }
    switched = false
    applyLowLabel(api, winsta, label)
    applyLowLabel(api, desktopHandle as bigint, label)
  } catch (error) {
    if (switched && previousWindowStation !== null) api.setProcessWindowStation(previousWindowStation)
    if (!isNullHandle(desktopHandle)) api.closeDesktop(desktopHandle as bigint)
    api.closeWindowStation(winsta)
    throw error
  }

  const desktop = desktopHandle as bigint
  return {
    name: `${name}\\Default`,
    close(): void {
      if (api.closeDesktop(desktop) === 0) throw lastError(api, 'CloseDesktop', `${name}\\Default`)
      if (api.closeWindowStation(winsta) === 0) throw lastError(api, 'CloseWindowStation', name)
    },
  }
}
