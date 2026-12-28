/**
 * Pipe-backed terminal handle for Windows versions without ConPTY (Windows 6.x / Windows 7).
 * Spawns the requested shell with piped stdin/stdout/stderr (stdout and stderr merged in delivery
 * order like a terminal), exposes the SubprocessTerminalHandle seam and owns tree termination
 * through the same taskkill primitive as the node-pty terminal handle. Activity and foreground
 * observations combine Toolhelp32 process-tree membership with the controlled shell prompt
 * marker; facts the pipe transport cannot prove stay 'unknown' rather than fabricated.
 * @module dsh-subprocess-local/win7/pipe-terminal
 */

import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { PassThrough, type Readable, type Writable } from 'node:stream'
import { createLazyRequire } from '@deepseek-ai/dsh-lazy-require'
import type {
  SubprocessOutcome,
  SubprocessTerminalActivity,
  SubprocessTerminalForeground,
  SubprocessTerminalHandle,
  SubprocessTerminalSignal,
  SubprocessTerminalSpawnSpec,
} from '@deepseek-ai/dsh-subprocess'
import { createProcessInspector, type ProcessIdentity, type ProcessInspector } from '../process-inspector.ts'
import { taskkillProcessTree } from '../spawn.ts'

type PipedChild = ChildProcess & { stdin: Writable; stdout: Readable; stderr: Readable }

/** OSC 133;D prompt marker emitted by terminal-bash's controlled shell prompt setup. */
const PROMPT_MARKER_PREFIX = '\x1b]133;D;'
/** Printable prompt that immediately follows the controlled prompt marker. */
const PROMPT_MARKER_SUFFIX = '\x07dsh> '
/** Rolling scan window large enough for a split marker plus its printable tail. */
const PROMPT_SCAN_LIMIT = 512

type Koffi = typeof import('koffi')['default']
type Ptr = ReturnType<Koffi['pointer']>
const requireKoffi = createLazyRequire<Koffi>('koffi', import.meta.url)

interface ProcessNameBindings {
  createToolhelp32Snapshot(flags: number, processId: number): bigint | null
  process32FirstW(snapshot: bigint, entry: bigint): number
  process32NextW(snapshot: bigint, entry: bigint): number
  closeHandle(handle: bigint): number
}

let cachedNameBindings: ProcessNameBindings | undefined
let cachedEntryType: { size: number; type: ReturnType<Koffi['struct']> } | undefined

function processNameBindings(): ProcessNameBindings {
  if (cachedNameBindings !== undefined) return cachedNameBindings
  const koffi = requireKoffi()
  const PVOID = koffi.pointer('void')
  const PROCESSENTRY32W = koffi.struct('DSH_WIN7_PIPE_PROCESSENTRY32W', {
    dwSize: 'uint32',
    cntUsage: 'uint32',
    th32ProcessID: 'uint32',
    th32DefaultHeapID: PVOID,
    th32ModuleID: 'uint32',
    cCntThreads: 'uint32',
    th32ParentProcessID: 'uint32',
    pcPriClassBase: 'int32',
    dwFlags: 'uint32',
    szExeFile: koffi.array('char16', 260),
  })
  cachedEntryType = { size: PROCESSENTRY32W.size, type: PROCESSENTRY32W }
  const kernel32 = koffi.load('kernel32.dll')
  const bind = (name: string, result: Ptr | string, args: Array<Ptr | string>): unknown =>
    kernel32.func('__stdcall', name, result, args)
  cachedNameBindings = {
    createToolhelp32Snapshot: bind('CreateToolhelp32Snapshot', PVOID, ['uint32', 'uint32']),
    process32FirstW: bind('Process32FirstW', 'int', [PVOID, koffi.pointer(PROCESSENTRY32W)]),
    process32NextW: bind('Process32NextW', 'int', [PVOID, koffi.pointer(PROCESSENTRY32W)]),
    closeHandle: bind('CloseHandle', 'int', [PVOID]),
  } as ProcessNameBindings
  return cachedNameBindings
}

function snapshotProcessNames(): Map<number, string> {
  const names = new Map<number, string>()
  try {
    const koffi = requireKoffi()
    const api = processNameBindings()
    const entryType = cachedEntryType
    if (entryType === undefined) return names
    const snapshot = api.createToolhelp32Snapshot(0x2, 0)
    if (snapshot === null || snapshot === 0n || snapshot === -1n) return names
    try {
      const entry = koffi.alloc(entryType.type, 1) as bigint
      koffi.encode(entry, 'uint32', entryType.size)
      let ok = api.process32FirstW(snapshot, entry)
      while (ok !== 0) {
        const record = koffi.decode(entry, entryType.type) as { th32ProcessID: number; szExeFile: string }
        names.set(record.th32ProcessID, record.szExeFile)
        ok = api.process32NextW(snapshot, entry)
      }
    } finally {
      api.closeHandle(snapshot)
    }
  } catch {
    // Name lookup is best-effort; unfiltered descendants remain the conservative fallback.
  }
  return names
}

function isConsoleHost(name: string | undefined): boolean {
  if (name === undefined) return false
  const lower = name.toLowerCase()
  return lower === 'conhost.exe' || lower === 'openconsole.exe'
}

function compareStarted(left: string, right: string): number {
  try {
    const [leftHigh = '0', leftLow = '0'] = left.split(':')
    const [rightHigh = '0', rightLow = '0'] = right.split(':')
    const leftValue = (BigInt(leftHigh) << 32n) | BigInt(leftLow)
    const rightValue = (BigInt(rightHigh) << 32n) | BigInt(rightLow)
    return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0
  } catch {
    return left < right ? -1 : left > right ? 1 : 0
  }
}

/** Live pipe-backed terminal handle matching the public terminal handle contract plus host-exit cleanup. */
export interface PipeTerminalHandle extends SubprocessTerminalHandle {
  /** Whether the top-level process has not exited yet. */
  readonly running: boolean
  /** Synchronous tree kill used during Node's synchronous exit phase. */
  terminateForHostExit(): void
}

/**
 * Spawn a pipe-backed terminal session from a fully specified terminal spawn request.
 * @param spec - terminal spawn specification (argv, cwd, size, grace and signal).
 * @param env - validated target environment from targetEnvironment().
 * @returns live pipe terminal handle once the OS process has been spawned.
 */
export async function spawnPipeTerminal(
  spec: SubprocessTerminalSpawnSpec,
  env: Record<string, string>,
): Promise<PipeTerminalHandle> {
  const file = spec.argv[0]
  if (file === undefined || file.length === 0) throw new Error('pipe terminal argv must contain a program')
  spec.signal?.throwIfAborted()
  const options: SpawnOptions = {
    cwd: spec.cwd,
    env: { ...env, TERM: spec.terminalType },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  }
  const child = spawn(file, [...spec.argv.slice(1)], options) as PipedChild

  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      child.off('error', onError)
      child.off('spawn', onSpawn)
      spec.signal?.removeEventListener('abort', onAbort)
      if (error) reject(error)
      else resolve()
    }
    const onError = (error: Error): void => { finish(error) }
    const onSpawn = (): void => { finish() }
    const onAbort = (): void => {
      try { child.kill() } catch { /* allocation already aborted */ }
      finish(spec.signal?.reason instanceof Error ? spec.signal.reason : new Error('terminal allocation aborted'))
    }
    child.on('error', onError)
    child.once('spawn', onSpawn)
    spec.signal?.addEventListener('abort', onAbort, { once: true })
  })

  return new PipeTerminalSession(child, spec.graceMs)
}

class PipeTerminalSession implements PipeTerminalHandle {
  readonly pid: number
  readonly output = new PassThrough()
  readonly done: Promise<SubprocessOutcome>

  private readonly outcome = Promise.withResolvers<SubprocessOutcome>()
  private readonly inspector: ProcessInspector | undefined
  private readonly rootIdentity: ProcessIdentity | undefined
  private trackedDescendants: ProcessIdentity[] = []
  private exited = false
  private cleanup: Promise<void> | undefined
  private activityRevision = 0
  private activityState: SubprocessTerminalActivity['state'] = 'unknown'
  private promptReady = false
  private promptScan = ''

  constructor(private readonly child: PipedChild, private readonly graceMs: number) {
    this.pid = child.pid ?? 0
    this.done = this.outcome.promise
    try { this.inspector = createProcessInspector() }
    catch (_processInspectorUnavailable) { this.inspector = undefined }
    this.rootIdentity = this.readRootIdentity()
    const onData = (chunk: Buffer): void => {
      this.output.write(chunk)
      this.observeOutput(chunk.toString('utf8'))
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', (error: Error) => {
      if (this.exited) return
      this.exited = true
      this.promptReady = false
      this.activityRevision += 1
      this.output.end()
      this.outcome.reject(error)
    })
    child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      if (this.exited) return
      this.exited = true
      this.captureDescendants()
      this.promptReady = false
      this.promptScan = ''
      this.activityRevision += 1
      this.output.end()
      this.outcome.resolve({ exitCode: code ?? (signal ? 1 : 0), signal })
    })
  }

  /** Whether the shell process has not exited. */
  get running(): boolean {
    return !this.exited
  }

  /** Write UTF-8 input to the process stdin. */
  async write(data: string): Promise<void> {
    if (this.exited || this.child.stdin.destroyed) throw new Error('terminal process has exited')
    this.promptReady = false
    this.promptScan = ''
    this.activityRevision += 1
    await new Promise<void>((resolve, reject) => {
      this.child.stdin.write(data, 'utf8', (error) => {
        if (error) reject(error)
        else resolve()
      })
    })
  }

  /** Record dimensions (pipe transport has no console screen buffer to resize). */
  // oxlint-disable-next-line typescript/require-await -- Preserve promise rejection semantics at the async provider contract.
  async resize(cols: number, rows: number): Promise<void> {
    if (this.exited) throw new Error('terminal process has exited')
    if (!Number.isInteger(cols) || cols <= 0 || !Number.isInteger(rows) || rows <= 0) {
      throw new RangeError(`invalid terminal dimensions: ${cols}x${rows}`)
    }
    void cols
    void rows
  }

  /**
   * Foreground observation: pipes have no console foreground process group, so the shell itself is
   * the pseudo-group while it owns the prompt; while a command runs without prompt evidence, the
   * most recently created live descendant stands in as the foreground process. Input waiting is
   * not provable from pipes and stays false.
   */
  // oxlint-disable-next-line typescript/require-await -- Preserve promise rejection semantics at the async provider contract.
  async inspectForeground(): Promise<SubprocessTerminalForeground | undefined> {
    if (this.exited) return undefined
    if (this.promptReady) return { processGroupId: this.pid, inputWaiting: false }
    const live = this.liveDescendants()
    if (live.length === 0) return { processGroupId: this.pid, inputWaiting: false }
    const foreground = live.reduce((latest, member) =>
      compareStarted(member.started, latest.started) > 0 ? member : latest)
    return { processGroupId: foreground.pid, inputWaiting: false }
  }

  /**
   * Activity observation: busy while any tracked descendant is alive, idle only with positive
   * prompt evidence and no live descendants (or after exit with no live descendants), otherwise
   * honest unknown.
   */
  // oxlint-disable-next-line typescript/require-await -- Preserve promise rejection semantics at the async provider contract.
  async inspectActivity(): Promise<SubprocessTerminalActivity> {
    const live = this.liveDescendants()
    let state: SubprocessTerminalActivity['state']
    if (live.length > 0) state = 'busy'
    else if (this.exited) state = 'idle'
    else if (this.promptReady) state = 'idle'
    else state = 'unknown'
    if (state !== this.activityState) {
      this.activityState = state
      this.activityRevision += 1
    }
    return { state, revision: this.activityRevision }
  }

  /** Deliver a signal to the session (SIGINT writes Ctrl-C text best-effort; kill signals terminate the tree). */
  async signalForeground(signal: SubprocessTerminalSignal): Promise<number> {
    if (this.exited) throw new Error('terminal process has exited')
    this.promptReady = false
    this.promptScan = ''
    this.activityRevision += 1
    const foreground = await this.inspectForeground()
    const target = foreground?.processGroupId ?? this.pid
    if (signal === 'SIGINT') {
      await this.write('\x03')
      return target
    }
    if (signal === 'SIGTSTP' || signal === 'SIGHUP') {
      throw new Error(`signal ${signal} is unsupported on Windows; only SIGINT, SIGTERM, and SIGKILL are available`)
    }
    if (signal === 'SIGKILL' && target > 0) {
      taskkillProcessTree(target)
      return target
    }
    this.child.kill()
    return target
  }

  /** Idempotently terminate the owned process tree and await handle settlement. */
  terminate(): Promise<void> {
    if (this.cleanup !== undefined) return this.cleanup
    this.cleanup = (async () => {
      if (!this.exited && this.pid > 0) taskkillProcessTree(this.pid)
      if (!this.exited) {
        try { this.child.stdin.end() } catch { /* stream already closing */ }
        await Promise.race([
          this.done.then(() => undefined, () => undefined),
          new Promise<void>(resolve => setTimeout(resolve, Math.max(500, this.graceMs))),
        ])
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- exited flips asynchronously during the grace wait.
        if (!this.exited) {
          try { this.child.kill('SIGKILL') } catch { /* already exited */ }
          taskkillProcessTree(this.pid)
        }
      }
      await this.done.then(() => undefined, () => undefined)
      this.output.end()
    })()
    void this.cleanup.catch(() => { this.cleanup = undefined })
    return this.cleanup
  }

  /** Synchronous tree termination during Node's exit event. */
  terminateForHostExit(): void {
    if (!this.exited) taskkillProcessTree(this.pid)
  }

  private readRootIdentity(): ProcessIdentity | undefined {
    if (this.inspector === undefined || this.pid <= 0) return undefined
    try {
      return this.inspector.snapshot().tree(this.pid).find(member => member.pid === this.pid)
    } catch {
      return undefined
    }
  }

  private captureDescendants(): void {
    if (this.inspector === undefined || this.pid <= 0) return
    try {
      const tree = this.inspector.snapshot().tree(this.pid)
      const root = tree.find(member => member.pid === this.pid)
      if (root === undefined) return
      if (this.rootIdentity !== undefined && root.started !== this.rootIdentity.started) return
      this.trackedDescendants = tree.filter(member => member.pid !== this.pid)
    } catch {
      // Process table unavailable: retain the last observation rather than claiming no descendants.
    }
  }

  private liveDescendants(): ProcessIdentity[] {
    const inspector = this.inspector
    if (inspector === undefined) return []
    this.captureDescendants()
    try {
      const names = snapshotProcessNames()
      return this.trackedDescendants.filter(member =>
        inspector.isAlive(member) && !isConsoleHost(names.get(member.pid)))
    } catch {
      return []
    }
  }

  private observeOutput(text: string): void {
    if (text.length === 0) return
    this.promptScan += text
    if (this.promptScan.length > PROMPT_SCAN_LIMIT) {
      this.promptScan = this.promptScan.slice(-PROMPT_SCAN_LIMIT)
    }
    const marker = this.promptScan.lastIndexOf(PROMPT_MARKER_PREFIX)
    if (marker < 0) return
    const afterPrefix = this.promptScan.slice(marker + PROMPT_MARKER_PREFIX.length)
    const suffix = afterPrefix.indexOf(PROMPT_MARKER_SUFFIX)
    if (suffix <= 0) return
    if (!/^-?\d+$/u.test(afterPrefix.slice(0, suffix))) return
    if (this.promptReady) return
    this.promptReady = true
    this.promptScan = ''
    this.activityRevision += 1
  }
}
