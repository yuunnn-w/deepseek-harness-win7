/**
 * Pipe-backed terminal handle for Windows versions without ConPTY (Windows 6.x / Windows 7).
 * Spawns the requested shell with piped stdin/stdout/stderr (stdout and stderr merged in delivery
 * order like a terminal), exposes the SubprocessTerminalHandle seam and owns tree termination
 * through the same taskkill primitive as the node-pty terminal handle. Dimensions are advisory;
 * inspection and activity report honest 'unknown'/non-provable facts rather than fabricating PTY state.
 * @module dsh-subprocess-local/win7/pipe-terminal
 */

import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { PassThrough, type Readable, type Writable } from 'node:stream'
import type {
  SubprocessOutcome,
  SubprocessTerminalActivity,
  SubprocessTerminalForeground,
  SubprocessTerminalHandle,
  SubprocessTerminalSignal,
  SubprocessTerminalSpawnSpec,
} from '@deepseek-ai/dsh-subprocess'
import { taskkillProcessTree } from '../spawn.ts'

type PipedChild = ChildProcess & { stdin: Writable; stdout: Readable; stderr: Readable }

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
  private exited = false
  private cleanup: Promise<void> | undefined
  private activityRevision = 0

  constructor(private readonly child: PipedChild, private readonly graceMs: number) {
    this.pid = child.pid ?? 0
    this.done = this.outcome.promise
    const onData = (chunk: Buffer): void => {
      this.output.write(chunk)
      this.activityRevision += 1
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', (error: Error) => {
      if (this.exited) return
      this.exited = true
      this.output.end()
      this.outcome.reject(error)
    })
    child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      if (this.exited) return
      this.exited = true
      this.output.end()
      this.activityRevision += 1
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
    this.activityRevision += 1
    await new Promise<void>((resolve, reject) => {
      this.child.stdin.write(data, 'utf8', (error) => {
        if (error) reject(error)
        else resolve()
      })
    })
  }

  /** Record dimensions (pipe transport has no console screen buffer to resize). */
  async resize(cols: number, rows: number): Promise<void> {
    if (this.exited) throw new Error('terminal process has exited')
    if (!Number.isInteger(cols) || cols <= 0 || !Number.isInteger(rows) || rows <= 0) {
      throw new RangeError(`invalid terminal dimensions: ${cols}x${rows}`)
    }
    void cols
    void rows
  }

  /** Foreground facts: pipes cannot prove console foreground groups, so report root pid and inputWaiting=false. */
  async inspectForeground(): Promise<SubprocessTerminalForeground | undefined> {
    if (this.exited) return undefined
    return { processGroupId: this.pid, inputWaiting: false }
  }

  /** Activity observation: report honest unknown while running and idle once exited and quiescent. */
  async inspectActivity(): Promise<SubprocessTerminalActivity> {
    return { state: this.exited ? 'idle' : 'unknown', revision: this.activityRevision }
  }

  /** Deliver a signal to the session (SIGINT writes Ctrl-C text best-effort; kill signals terminate the tree). */
  async signalForeground(signal: SubprocessTerminalSignal): Promise<number> {
    if (this.exited) throw new Error('terminal process has exited')
    if (signal === 'SIGINT') {
      await this.write('\x03')
      return this.pid
    }
    if (signal === 'SIGTSTP' || signal === 'SIGHUP') {
      throw new Error(`signal ${signal} is unsupported on Windows; only SIGINT, SIGTERM, and SIGKILL are available`)
    }
    if (signal === 'SIGKILL' && this.pid > 0) {
      taskkillProcessTree(this.pid)
      return this.pid
    }
    this.child.kill()
    return this.pid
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
          new Promise<void>((resolve) => setTimeout(resolve, Math.max(500, this.graceMs))),
        ])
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
}
