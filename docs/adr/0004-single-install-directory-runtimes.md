# ADR 0004: All runtimes bundled once inside the installation directory — never two PowerShell copies

Status: Accepted (2026-12-23) — explicit user requirement (superseding an earlier interim MSI fallback idea)

## Context

Early design discussions considered handling PowerShell via an NSIS-bundled Microsoft MSI (`PowerShell 7.2.24` installed machine-wide into `C:\Program Files\PowerShell\7`) with bundled portable `pwsh` only as a fallback when the machine has no `pwsh`.

The user explicitly rejected that strategy:

> "不是，不要这么搞，要么就把所有运行环境内置到安装目录吧，你这样整两套会占很多空间"
> (以及: "注意，要设计的在没有安装任何环境的裸Windows7 SP1 x64上也能安装并运行，而不是依赖于测试机环境")

A PowerShell 7 install is several hundred megabytes; keeping two copies wastes disk, adds an administrative MSI elevation/UAC prompt during install, modifies machine-wide PATH/registry state on bare Win7, and creates ambiguity about which `pwsh.exe` an agent invocation actually executes.

## Decision

Every runtime ships **exactly once** inside the single application installation directory (`<install>`), with **no system installation side effects** and **no reliance on preinstalled tools**:

- **PowerShell 7**: one copy at `resources/runtime/pwsh/pwsh.exe` (official portable `PowerShell-7.2.24-win-x64.zip`, sha256 pinned, files byte-identical to upstream Microsoft zip). Not installed by MSI. Never written into `C:\Program Files\PowerShell`.
  - `pwsh-local` `candidatePwshPaths` puts `bundledPwshPath(env)` first (resolved from `DSH_WIN7_PWSH_EXE` or `DSH_WIN7_RESOURCES` / Electron `resourcesPath`).
  - `bootstrapWin7ProcessEnv` sets `DSH_WIN7_PWSH_EXE` to that path when it exists and prepends `<resources>/runtime/pwsh` to `PATH`.
  - `bundledPwshExecutable()` in native file-application helper and `command-manager-entry.ts` prefer the bundled path and fall back to `powershell.exe` only when no bundle exists (e.g. unit test environment).
  - Uninstaller (`uninstall.nsh`) prefers `$INSTDIR\resources\runtime\pwsh\pwsh.exe` (with `IfFileExists` fallback to system `powershell.exe` for cases where partial files were already deleted), with balanced NSIS stack pushes/pops.
- **POSIX shell & Git**: one bundled MinGit 2.56.1.2 tree at `resources/runtime/posix/` (`usr/bin/bash.exe` + `sh.exe`, `bin/bash.exe`, `cmd/git.exe`). Prepended to `PATH` in both process-level `bootstrapWin7ProcessEnv` and child `applyWin7BundledEnv` (so tools spawned by bash with a scrubbed environment still inherit bundled paths via `childEnv`).
- **Node & Python**: upstream `primary-runtime` at `resources/runtime/primary-runtime/` (`dependencies/node/bin/node.exe`, `dependencies/python/python.exe`, `dependencies/pnpm`). `dependencies/python` and `dependencies/node/bin` are included in `PATH` candidates (only when the directories exist on disk) so subprocesses and Python venvs find `python312.dll`, `python.exe` and `node.exe` without system installations.
- **Compatibility kit and C runtimes**:
  - `win7fixups.dll` + generated `api-ms-*.dll` forwarders + sha256-pinned UCRT (`10.0.19041.0`) and VC redist (`14.44.35112`) collected in `resources/win7-kit/` (`beforePack` bundle, `extraResources` into `resources/win7-kit`, `extraFiles` into main exe directory);
  - `win7 apply --stage exes` also places kit forwarders and (non-clobbering) UCRT/VC DLLs directly next to native executables (`node.exe`, `python.exe`, `bash.exe`, `git.exe`, `dsoffice.exe`, helper exes, and `win-unpacked` root) so native Windows loader search finds them without even needing `PATH`;
  - `d3dcompiler_47.dll` (Electron's Win7-clean patched copy) is also placed in `win7-kit` so external helpers outside the main exe directory (like `app-cast`) that import `D3DCOMPILER_47.dll` find it on bundled `PATH`.
- **Main CLI launcher**: top-level `<install>/dsh.cmd` forwards to `resources/runtime/cli/bin/dsh.cmd`, which runs Electron-as-Node (`ELECTRON_RUN_AS_NODE=1` with `<install>/DeepSeek Harness Win7.exe` derived via `%~dp0` relative path and `--expose-internals` against `app.asar`) — works with `PATH` containing only `System32;C:\Windows`.

## Consequences

- **Disk footprint is minimal**: exactly one pwsh, one MinGit, one primary Node/Python tree; the compat kit and forwarder DLLs are tiny (pure `.def` forwarder DLLs are a few KB each; `win7fixups.dll` is ~100 KB scale) and app-local UCRT/VC DLLs are only staged where executables actually live (and never overwrite an existing local copy).
- **No admin required** to install or run; safe to install per-user into a user-owned directory (and `installcheck`/`hostprobe` test `/S /D=<path>` non-elevated).
- Portable `pwsh` files are pristine and Microsoft-signed (excluded from PE rewriting via `config/win7-exclusions.json` `resources/runtime/pwsh/`), which avoids invalidating Authenticode signatures on .NET host binaries and leverages its own bundled UCRT.
