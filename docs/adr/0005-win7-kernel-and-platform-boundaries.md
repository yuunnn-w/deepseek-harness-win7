# ADR 0005: Windows 7 kernel and upstream platform boundaries — honest capability gating over fakery

Status: Accepted (2026-12-23)

## Context

"Make DeepSeek Harness run on Windows 7" cannot honestly mean pretending every Windows 10 subsystem exists on a 6.1 kernel. Three specific boundaries surfaced during empirical testing on a real Windows 7 SP1 x64 machine and static/disassembly analysis:

1. **ConPTY (`CreatePseudoConsole` / `ClosePseudoConsole` / `ResizePseudoConsole`)**
   - ConPTY is not a pure `kernel32` function: it requires the Windows 10 kernel driver `condrv.sys` and `OpenConsole.exe` console host with Win10 ConPTY protocol support. Windows 7 has neither `condrv.sys` nor ConPTY-compatible `OpenConsole.exe`.
   - Upstream `subprocess-local` calls `node-pty.spawn(..., { useConptyDll: true })` on Windows and relies on `conpty.node` native addon. Forcing ConPTY on Win7 either fails `node-pty` loading or hangs/crashes console host allocation.
2. **Windows Computer Use (`dsh-cua-windows`)**
   - Upstream C# native helper (`net48` with `Microsoft.Windows.SDK.Contracts`) was run on real Win7 and printed:
     `UNSUPPORTED: Windows CUA requires Windows 10 build 19041 or later` and exited with code `-1`.
   - This check is explicit in upstream's helper binary, not a missing import that `win7fixups.dll` could satisfy. Moreover upstream's CUA feature also depends on Win10+ Graphics Capture / WinRT activation and DPI APIs.
3. **PowerShell line ceiling and official auto-update**
   - PowerShell 7.3+ ships .NET 7+ which dropped Win7 support upstream; 7.2 LTS (`7.2.24`) is the newest runnable line.
   - Official auto-update would replace our PE-patched Electron/Node/Python binaries with stock Win10-only builds from upstream's update server, breaking the user's installation silently.

## Decision

Degrade **only** what is physically or upstream-blocked, using upstream's own configuration and service seams, and keep everything else at full modern capability:

1. **Pipe-backed interactive terminals on pre-Win10 kernels**
   - `shouldUsePipeTerminal(platform)` (`overlay/.../runtime-env.ts`) returns true when `platform === 'win32'` and kernel major version (`os.release().split('.')[0]`) `< 10` (or test override `DSH_WIN7_FORCE_PIPE_TERMINAL=1`).
   - `LocalSubprocessRuntime.spawnTerminal` branches before loading `node-pty` and spawns `PipeTerminalHandle` (`pipe-terminal.ts`):
     - pipes stdin, stdout and stderr (`windowsHide: true`), merges stdout/stderr chunks into a single `PassThrough` output stream (arrival-order delivery like a terminal stream);
     - `write()` writes UTF-8 to stdin; `resize()` validates positive integer dimensions and records no-op (advisory dimensions — pipes have no console screen buffer);
     - `done` resolves `{ exitCode, signal }` on child `'close'` after stdio closes; `terminate()` is idempotent (`taskkillProcessTree` first, bounded grace wait, then kill fallback) and `terminateForHostExit()` synchronously kills the tree on Node exit.
   - Honest inspection reporting: `inspectForeground()` uses the shell pid as the pseudo process group while the controlled prompt owns the terminal (or when no child is live), and reports the most recently created live descendant as the pseudo foreground while a command runs without prompt evidence; `inputWaiting` stays `false` because pipes cannot prove input-wait state. `inspectActivity()` reports `'busy'` while any live descendant exists (Toolhelp32 process-tree snapshot, filtering out `conhost.exe`/`OpenConsole.exe` console hosts), `'idle'` after exit with no live descendants or when the controlled shell's OSC `133;D;` + `dsh> ` prompt marker was observed after the last input with no live descendants, and `'unknown'` otherwise; revision advances on input, prompt evidence, exit and state changes.
   - `SIGINT` best-effort writes `\x03` to stdin; `SIGKILL` uses taskkill tree (targeting the foreground child when one is observed); Windows-inapplicable `SIGTSTP`/`SIGHUP` throw an explicit error.
   - `OpenConsole.exe` (shipped by `node-pty` ConPTY bundle) is listed in `config/win7-exclusions.json` `excludedFileNames` — never executed on Win7 and excluded from PE rewriting and static import scanning, with runtime non-reachability separately verified.
2. **Clean CUA disablement via `cua.patch.yml` and provider skip**
   - Patch `10-win7/0004` adds `process.env.DSH_WIN7_COMPAT === '1'` to `disabled` of `ui-cua`, `cua-runtime` group and `cua-windows` in `packages/bundle/web-app/cua.patch.yml`.
   - Upstream `runtime-group.ts` automatically excludes rows with `inject: ['cuaEnabled']` when `cuaEnabled` service is not provided (and `ui-cua` group row itself is disabled), so client UI never advertises native CUA capabilities that don't exist. `native-provider.ts` was **not** patched in the final version because it queries Host `inventory.list()` and correctly sees `entry.enabled === false` (patching client `process.env` there violated upstream's `DSH_CLIENT_*` client-env typing and was unnecessary — caught by upstream's `client compiler` gate and fixed cleanly).
   - `cua-windows/src/index.ts` `apply` additionally returns early when `process.env.DSH_WIN7_COMPAT === '1'` (belt-and-suspenders for profiles that include the module directly without `cua.patch.yml`).
   - Native `dsh-cua-windows.exe` and `dsh-cua-animator.exe` are still built by upstream packaging scripts on the build host (so upstream tarball contents and `verifyWindowsCuaHelper` preconditions remain satisfied), but never launched at runtime on Win7.
3. **PowerShell 7.2.24 LTS only, PowerShell 2.0-safe system helpers**
   - Bundled agent shell pwsh is 7.2.24 everywhere (via `candidatePwshPaths` and `DSH_WIN7_PWSH_EXE`).
   - Helpers that may run under a bare Win7's built-in Windows PowerShell 2.0 (`telemetry/host-environment` OS query, default-directory encoding) use only PS2-compatible syntax: `[System.Text.Encoding]::GetEncoding(65001)`, `[Environment]::OSVersion.Version`, `WbemScripting.SWbemLocator` COM WMI query with `$c.Properties_(...).Value` (PS 2.0 parser rejects `$x.Properties('name').Value` direct indexer/method chains on some late-bound COM collections — `$c.Properties_(...).Value` verified working on PS2/PS5/PS7), and manual JSON string construction (no `ConvertTo-Json` dependency needed for simple two-field result).
   - Helpers that specifically require PowerShell 7 (`file-applications-windows.ts` `Add-Type` C# snippet) invoke bundled `pwsh.exe` and declare complete `-ReferencedAssemblies` set verified to compile under 7.2.24.
4. **Disable official auto-update source**
   - `update-coordinator.ts` `enabled()` adds `process.env.DSH_WIN7_COMPAT !== '1'`. The app cannot auto-replace itself with a Win10-only binary. Updates ship as new `deepseek-harness-win7` releases (same installer identity `DeepSeek Harness Win7`, isolated `appId dev.deepseek-harness-win7.app` and protocol `dsh-win7`).

## Consequences and transparent trade-offs

- Full agent capabilities work on Win7: LLM chat/loop, tools, file ops, shell execution (bash 5.3, pwsh 7.2.24), interactive pipe terminals, MCP, Office conversion via LibreOffice, skills, workspace deps, Web UI and Electron GUI.
- Features that genuinely do not work on Win7 are **visibly absent/disabled in UI and config** (native CUA), or have **explicitly documented semantics differences** (pipe terminal lacks console screen-buffer/resize semantics and keeps `inputWaiting: false`; UCRT `AddDllDirectory` LIFO emulation; `GetSystemTimePreciseAsFileTime` lower resolution where relinked).
- Because each boundary cites concrete upstream code or measured real-Win7 behavior, a future reviewer can distinguish "physically impossible in user mode on 6.1" from "just needed a shim" — and no gratuitous version downgrade hides in the rationale.
