/**
 * Electron main-process bootstrap for the Windows 7 build.
 * Side-effect safe in Electron main only (imports electron app). Applies bundled runtime PATH/home
 * defaults and software compositing fallback switches on pre-Win10 kernels before app ready.
 * @module desktop-win7-process-env
 */

import { app } from 'electron'
import { release } from 'node:os'
import { bootstrapWin7ProcessEnv } from './win7-process-env-shared.ts'

/**
 * Apply Win7 environment defaults and GPU compositing fallbacks before Electron ready.
 * @returns nothing.
 */
export function initDesktopWin7Env(): void {
  bootstrapWin7ProcessEnv()
  if (process.platform === 'win32' && Number(release().split('.')[0]) < 10) {
    app.commandLine.appendSwitch('disable-gpu-compositing')
    app.commandLine.appendSwitch('disable-direct-composition')
    app.commandLine.appendSwitch('disable-smooth-scrolling')
  }
}
