/**
 * Process-level environment bootstrap for the bundled Windows 7 build.
 * Pure Node builtins only (safe in Electron Node mode, plain Node and CLI mode). Sets compat flag,
 * isolated default Harness home (unless DSH_HOME explicitly set), resources path and bundled PATH
 * precedence so bare-name spawns (bash, git, pwsh, rg) resolve inside the installation directory.
 * @module dsh-win7-process-env
 */

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'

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
  if (!process.env.DSH_HOME) process.env.DSH_HOME = join(homedir(), '.dsh-win7')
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
