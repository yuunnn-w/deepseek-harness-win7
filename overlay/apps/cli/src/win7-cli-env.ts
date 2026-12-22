/**
 * Process-level environment bootstrap for bundled Windows 7 CLI launches.
 * @module dsh-win7-cli-env
 */

import { bootstrapWin7ProcessEnv } from './win7-process-env.ts'

/**
 * Initialize bundled runtime environment for dsh CLI when running inside the Win7 install layout.
 * @returns nothing; mutates process.env defaults only when bundled layout exists.
 */
export function initWin7CliEnv(): void {
  bootstrapWin7ProcessEnv()
}
