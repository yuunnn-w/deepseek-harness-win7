/**
 * Bundled Windows 7 runtime paths for child process environments.
 * Every directory comes from the installation directory itself and is only used when it exists on disk.
 * @module dsh-subprocess-local/win7/runtime-env
 */

import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { homedir, release } from 'node:os'

function resourcesRootFrom(env: NodeJS.ProcessEnv): string | undefined {
  const explicit = env.DSH_WIN7_RESOURCES ?? process.env.DSH_WIN7_RESOURCES
  if (explicit !== undefined && isAbsolute(explicit)) return explicit
  const electronRes = (process as NodeJS.Process & { resourcesPath?: unknown }).resourcesPath
  if (typeof electronRes === 'string' && isAbsolute(electronRes)) return electronRes
  return undefined
}

/**
 * Locate the packaged resources directory when this is the Windows 7 build layout.
 * @param env - base environment to inspect.
 * @returns absolute resources path only when bundled runtime directories exist there.
 */
export function win7ResourcesDir(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (process.platform !== 'win32') return undefined
  const root = resourcesRootFrom(env)
  if (root === undefined) return undefined
  if (existsSync(join(root, 'win7-kit')) || existsSync(join(root, 'runtime', 'posix'))) return root
  return undefined
}

function pathValueOf(env: NodeJS.ProcessEnv): string {
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === 'PATH' && typeof value === 'string') return value
  }
  return ''
}

/**
 * Prepend the bundled compat-kit, POSIX (bash/git/coreutils) and PowerShell 7 directories to an environment.
 * Case-insensitive PATH keys are collapsed into one PATH key so Windows never receives duplicate entries.
 * Also restores isolated DSH_HOME/DSH_AGENTS_HOME (and DSH_WIN7_* overrides) after childEnv's DSH_* scrub.
 * When no bundled runtime directories exist (upstream tests or non-Win7 builds), the input is returned unchanged.
 * @param env - environment object to augment.
 * @returns augmented environment (or the original object when no bundled layout is present).
 */
export function applyWin7BundledEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const root = win7ResourcesDir(env)
  if (root === undefined) return env
  const candidates = [
    join(root, 'win7-kit'),
    join(root, 'runtime', 'posix', 'usr', 'bin'),
    join(root, 'runtime', 'posix', 'bin'),
    join(root, 'runtime', 'posix', 'ucrt64', 'bin'),
    join(root, 'runtime', 'posix', 'mingw64', 'bin'),
    join(root, 'runtime', 'posix', 'cmd'),
    join(root, 'runtime', 'primary-runtime', 'dependencies', 'python'),
    join(root, 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin'),
    join(root, 'runtime', 'pwsh'),
  ].filter((dir) => existsSync(dir))

  const sep = ';'
  const seen = new Set<string>()
  const merged: string[] = []
  const push = (entry: string): void => {
    const key = entry.toLowerCase().replace(/[\\/]+$/, '')
    if (!entry || seen.has(key)) return
    seen.add(key)
    merged.push(entry)
  }
  for (const dir of candidates) push(dir)
  for (const part of pathValueOf(env).split(sep)) push(part)

  const out: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === 'PATH') continue
    out[key] = value
  }
  out.PATH = merged.join(sep)
  const nonBlank = (value: string | undefined): string | undefined =>
    (value !== undefined && value.trim() !== '' ? value : undefined)
  const home = nonBlank(env.DSH_WIN7_HOME) ?? nonBlank(env.DSH_HOME)
    ?? nonBlank(process.env.DSH_WIN7_HOME) ?? join(homedir(), '.dsh-win7')
  const agentsHome = nonBlank(env.DSH_WIN7_AGENTS_HOME) ?? nonBlank(env.DSH_AGENTS_HOME)
    ?? nonBlank(process.env.DSH_WIN7_AGENTS_HOME) ?? join(homedir(), '.agents-win7')
  out.DSH_WIN7_COMPAT = '1'
  out.DSH_WIN7_RESOURCES = root
  out.DSH_WIN7_HOME = home
  out.DSH_HOME = home
  out.DSH_WIN7_AGENTS_HOME = agentsHome
  out.DSH_AGENTS_HOME = agentsHome
  out.NODE_SKIP_PLATFORM_CHECK = '1'
  return out
}

/**
 * Whether interactive terminals on this platform should use pipe-backed terminals instead of ConPTY.
 * Windows 6.x (Vista/7/8/8.1) has no ConPTY kernel driver; Windows 10+ keeps upstream ConPTY behavior.
 * DSH_WIN7_FORCE_PIPE_TERMINAL=1 forces the pipe backend for host integration tests.
 * @param platform - target subprocess platform.
 * @returns true when the pipe-backed terminal backend should be used.
 */
export function shouldUsePipeTerminal(platform: NodeJS.Platform): boolean {
  if (platform !== 'win32') return false
  if (process.env.DSH_WIN7_FORCE_PIPE_TERMINAL === '1') return true
  if (process.platform !== 'win32') return false
  return Number(release().split('.')[0]) < 10
}
