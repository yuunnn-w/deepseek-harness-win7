# ADR 0002: Never downgrade runtimes or shells to fit Windows 7 — use compatibility layers

Status: Accepted (2026-12-23) — explicit user requirement

## Context

On bare Windows 7 SP1 x64, modern runtimes fail at several different levels:

- **OS import resolution**: Windows loader refuses to load a binary whose static import descriptor names an API-set contract unknown to Win7's `apisetschema.dll` or a function missing from a Win7 DLL (`0xC0000135` / `0xC0000139`).
- **Loader flags**: CPython 3.12 calls `LoadLibraryExW` with `0x1000` / `0x1100` (`LOAD_LIBRARY_SEARCH_DEFAULT_DIRS` / `DLL_LOAD_DIR`) which bare Win7 without KB2533623 rejects with `ERROR_INVALID_PARAMETER`.
- **Behavioral Win8+ semantics**: Win8+ APIs that exist in name or close cousins on Win7 can differ in return type (`CopyFile2` returns `HRESULT` vs `CopyFileExW`'s `BOOL`; `Pss*` return `DWORD` Win32 codes with a **2-argument** `PssFreeSnapshot`), struct layout (`PSS_PROCESS_INFORMATION` size `0x2c0`, `ParentProcessId` at `+0x20`), or missing CPU context support (XState functions used by `git-credential-manager.exe`).
- **Chromium internals**: Chromium's checked `GetProcAddress("ProcessPrng")` sequence and `Sec-CH-UA-Platform-Version` `NOTREACHED()` branch on pre-WIN10 kernels crash before any window appears.

The easiest shortcut historically used by Win7 ports is downgrading components — for example, using an old MinGit (2.46 or older, bash 5.2, coreutils 8.32) or an old Python. The user explicitly rejected that: older bash/coreutils lack modern flags, builtins and features that agents rely on during autonomous coding work, degrading Agent efficiency and causing tool invocations to fail in ways unrelated to Win7.

## Decision

Keep the **latest modern upstream-pinned versions** and build compatibility layers to make them run:

- **Electron 44.11.5** (upstream pinned; embedded Node **24.22.3**) — PE-patched via `win7 apply` (`relink`, `shimimports` whole-descriptor re-attribution, complete `api-ms-*` forwarder DLLs, `ProcessPrng` and `GetHostNameW` dynamic lookup retargets, UA pre-WIN10 contract hint fix, `NtQueryInformationProcess` class-58 emulation via `NtQuerySystemInformation(16)`).
- **Bundled Node 24.22.3** (upstream `primary-runtime` lock sha256 `e612af99...`, identical version to Electron's embedded Node — required because native N-API and Node ABI alignment matters) — PE-patched, bundled UCRT/VC redist staged app-locally.
- **CPython 3.12.14** (upstream `python-build-standalone` pin, numpy `2.3.5`, pandas `3.0.1`, Pillow `12.3.0`, lxml `6.1.3` and all 14 wheels unchanged) — `python312.dll`'s Win8 imports (`PathCchCombineEx`, `PathCchSkipRoot`, `CopyFile2`, `PssCaptureSnapshot`/`Query`/`Free`, `AddDllDirectory`/`RemoveDllDirectory`) and `LoadLibraryExW` flags handled in `win7fixups.dll`, plus app-local UCRT so KB2999226 is not needed. Measured OS-level unhandled symbols across all four native wheels: **0**.
- **Git for Windows MinGit 2.56.1.2** (bash `5.3.20`, coreutils `9.0`, sed `4.10`, grep `3.12`, awk `5.4.2`, git `2.56.1.windows.2`) — MinGit PE imports adapted by `win7 apply`; XState functions (`InitializeContext`, `GetEnabledXStateFeatures`, `GetXStateFeaturesMask`, `LocateXStateFeature`, `SetXStateFeaturesMask`) implemented in `win7fixups.dll` via Win7 `ntdll`'s native `Rtl*Extended*` exports so even `git-credential-manager.exe` passes static import closure (0 refusals across all 144 x64 MinGit PEs). `msys-2.0.dll` adapted via PE pass; host bash/git smoke passes.

### Narrow, documented upstream/physical boundaries (NOT downgrades)

Three boundaries cannot be crossed by choosing compatibility layers in user mode:

1. **PowerShell 7.2.24 LTS** is the highest PowerShell line that can run on Win7: PowerShell 7.3+ ships .NET 7+, and Microsoft removed Windows 7 support from .NET 7. We use 7.2.24 LTS (newest patch of the 7.2 line) and do NOT install older Windows PowerShell 5.1 for agent shell work (we only make our helper one-liners PS2-safe for rare system-context helpers).
2. **Computer Use Windows (`dsh-cua-windows`)** is disabled on Win7 because upstream's own compiled C# helper explicitly checks OS build and exits `UNSUPPORTED` below Windows 10 build 19041. Bypassing that check would produce broken screen-capture/injection calls and undefined behavior; disabling the plugin group cleanly keeps the rest of the agent harness fully functional.
3. **ConPTY is unavailable on Win7 kernels** (`condrv.sys` pseudo-console driver exists only on Windows 10 1809+). Interactive terminals use pipe-backed `PipeTerminalHandle` (full stdin/stdout/stderr streaming and tree termination), while Windows 10+ kernels keep upstream ConPTY untouched.

## Consequences

- Users get modern `bash` 5.3, `coreutils` 9.0, Python 3.12.14 and modern numpy/pandas on Windows 7 — workflows behave like modern Linux/Win11 environments.
- Every PE binary rewrite must be **idempotent** (second `apply` produces zero byte changes on patched files — verified on CPython + wheels, Electron, MinGit and Node) and **hash-record-consistent** (sibling `.json` sha256 records refreshed so upstream runtime manifests and ASAR unpack checks pass).
- Capability degradations are explicit in config (`DSH_WIN7_COMPAT === '1'`), documented in `docs/win7-compat.md` and reported in release notes — never silently stubbed while claiming the feature works.
