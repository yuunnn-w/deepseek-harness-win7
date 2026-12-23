/**
 * Electron main-process bootstrap for the Windows 7 build.
 * Side-effect safe in Electron main only (imports electron app). Applies bundled runtime PATH/home
 * defaults, isolated Electron userData and AppUserModelID, and software compositing fallback switches
 * on pre-Win10 kernels before app ready and before main.ts reads userData.
 * @module desktop-win7-process-env
 */

import { app } from 'electron'
import { homedir, release } from 'node:os'
import { join } from 'node:path'
import { bootstrapWin7ProcessEnv } from './win7-process-env-shared.ts'

/**
 * Apply Win7 environment defaults, isolated desktop identity and GPU compositing fallbacks before Electron ready.
 * userData root comes from process.env.APPDATA (never PathService known-folder appData lookup here:
 * lookup can fail with "Failed to get 'appData' path" before app ready in redirected-profile environments).
 * @returns nothing.
 */
export function initDesktopWin7Env(): void {
  bootstrapWin7ProcessEnv()
  if (process.platform === 'win32' && process.env.DSH_WIN7_COMPAT === '1') {
    const appData = process.env.APPDATA && process.env.APPDATA.trim() !== '' ? process.env.APPDATA : join(homedir(), 'AppData', 'Roaming')
    app.setName('DeepSeek Harness Win7')
    app.setPath('userData', join(appData, 'DeepSeek Harness Win7'))
    app.setAppUserModelId('dev.deepseek-harness-win7.app')
  }
  if (process.platform === 'win32' && Number(release().split('.')[0]) < 10) {
    app.commandLine.appendSwitch('disable-gpu-compositing')
    app.commandLine.appendSwitch('disable-direct-composition')
    app.commandLine.appendSwitch('disable-smooth-scrolling')
  }
}
