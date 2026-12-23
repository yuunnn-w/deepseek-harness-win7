/**
 * Process-level environment bootstrap for the bundled Windows 7 build.
 * Pure Node builtins only (safe in Electron Node mode, plain Node and CLI mode). Sets compat flag,
 * isolated Harness home (DSH_WIN7_HOME first, explicit per-process DSH_HOME honored, ambient persistent
 * registry DSH_HOME ignored), isolated agents home, resources path and bundled PATH precedence.
 * @module dsh-win7-process-env
 */

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'

const persistentEnvCache = new Map<string, string[]>()

function normalizeHomeKey(value: string): string {
  let v = value.trim()
  if (v === '~') v = homedir()
  else if (v.startsWith('~/') || v.startsWith('~\\')) v = join(homedir(), v.slice(2))
  v = v.replace(/%([^%]+)%/g, (whole, name: string) => process.env[name] ?? whole)
  return v.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

function readPersistentEnvValues(name: string): string[] {
  const cached = persistentEnvCache.get(name)
  if (cached !== undefined) return cached
  const values: string[] = []
  if (process.platform === 'win32') {
    const regExe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')
    const keys = ['HKCU\\Environment', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment']
    for (const key of keys) {
      try {
        const out = execFileSync(regExe, ['query', key, '/v', name], { encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
        const re = new RegExp('^\\s*' + name + '\\s+REG_\\w+\\s*(.*)$', 'i')
        for (const line of out.split(/\r?\n/)) {
          const m = re.exec(line)
          if (m && m[1] !== undefined && m[1].trim() !== '') values.push(m[1].trim())
        }
      } catch { continue }
    }
  }
  persistentEnvCache.set(name, values)
  return values
}

/**
 * Choose a Win7 home value: dedicated Win7 env first, then explicit per-process official env (differing from
 * persistent registry user/system env), otherwise the isolated default when official env is ambient from registry.
 * @param dedicated - DSH_WIN7_HOME / DSH_WIN7_AGENTS_HOME value.
 * @param officialVar - DSH_HOME / DSH_AGENTS_HOME value in process env.
 * @param persistentOfficial - persistent HKCU/HKLM registry environment values of the official variable.
 * @param fallback - isolated default directory (absolute path).
 * @returns selected home path string.
 */
export function chooseWin7Home(
  dedicated: string | undefined,
  officialVar: string | undefined,
  persistentOfficial: readonly string[],
  fallback: string,
): string {
  if (dedicated !== undefined && dedicated.trim() !== '') return dedicated
  if (officialVar !== undefined && officialVar.trim() !== '') {
    const key = normalizeHomeKey(officialVar)
    if (!persistentOfficial.some((p) => normalizeHomeKey(p) === key)) return officialVar
  }
  return fallback
}

function resolveIsolatedHome(dedicatedName: string, officialName: string, dirName: string): string {
  return chooseWin7Home(process.env[dedicatedName], process.env[officialName], readPersistentEnvValues(officialName), join(homedir(), dirName))
}

function findResources(): string | undefined {
  const explicit = process.env.DSH_WIN7_RESOURCES
  if (explicit !== undefined && isAbsolute(explicit) && existsSync(join(explicit, 'win7-kit'))) return explicit
  const electronRes = (process as NodeJS.Process & { resourcesPath?: unknown }).resourcesPath
  const candidates = [
    ...(typeof electronRes === 'string' ? [electronRes] : []),
    join(dirname(process.execPath), 'resources'),
    ...(typeof process.env.DSH_DESKTOP_NODE_EXECUTABLE === 'string'
      ? [join(dirname(process.env.DSH_DESKTOP_NODE_EXECUTABLE), 'resources')] : []),
  ]
  for (let dir = dirname(process.execPath), i = 0; i < 8; i += 1, dir = dirname(dir)) {
    candidates.push(join(dir, 'resources'))
  }
  for (const dir of candidates) {
    if (isAbsolute(dir) && existsSync(join(dir, 'win7-kit')) && existsSync(join(dir, 'runtime'))) return dir
  }
  return undefined
}

/**
 * Apply Windows 7 bundled environment defaults to process.env (idempotent). No-op outside Win7 layout.
 * @returns the resources directory used, or undefined when bundled layout is absent.
 */
export function bootstrapWin7ProcessEnv(): string | undefined {
  if (process.platform !== 'win32') return undefined
  const resources = findResources()
  if (resources === undefined) return undefined
  process.env.DSH_WIN7_COMPAT = '1'
  process.env.DSH_WIN7_RESOURCES = resources
  process.env.NODE_SKIP_PLATFORM_CHECK = '1'
  const win7Home = resolveIsolatedHome('DSH_WIN7_HOME', 'DSH_HOME', '.dsh-win7')
  process.env.DSH_WIN7_HOME = win7Home
  process.env.DSH_HOME = win7Home
  const win7AgentsHome = resolveIsolatedHome('DSH_WIN7_AGENTS_HOME', 'DSH_AGENTS_HOME', '.agents-win7')
  process.env.DSH_WIN7_AGENTS_HOME = win7AgentsHome
  process.env.DSH_AGENTS_HOME = win7AgentsHome
  if (process.platform === 'win32') {
    const dirs = [
      join(resources, 'win7-kit'),
      join(resources, 'runtime', 'posix', 'usr', 'bin'),
      join(resources, 'runtime', 'posix', 'bin'),
      join(resources, 'runtime', 'posix', 'ucrt64', 'bin'),
      join(resources, 'runtime', 'posix', 'mingw64', 'bin'),
      join(resources, 'runtime', 'posix', 'cmd'),
      join(resources, 'runtime', 'primary-runtime', 'dependencies', 'python'),
      join(resources, 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin'),
      join(resources, 'runtime', 'pwsh'),
    ].filter((d) => existsSync(d))
    const seen = new Set<string>()
    const parts: string[] = []
    for (const entry of [...dirs, ...(process.env.PATH ?? '').split(delimiter)]) {
      const key = entry.trim().toLowerCase().replace(/[\\/]+$/, '')
      if (!key || seen.has(key)) continue
      seen.add(key)
      parts.push(entry)
    }
    process.env.PATH = parts.join(delimiter)
    const pwsh = join(resources, 'runtime', 'pwsh', 'pwsh.exe')
    if (existsSync(pwsh)) process.env.DSH_WIN7_PWSH_EXE = pwsh
  }
  return resources
}
