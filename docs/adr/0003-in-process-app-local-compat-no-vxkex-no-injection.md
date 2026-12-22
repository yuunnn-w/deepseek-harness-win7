# ADR 0003: In-process, app-local compatibility layer — no VxKex, no IFEO, no global hooks

Status: Accepted (2026-12-23)

## Context

The user supplied VxKex-NEXT 1.2.4.2487 as reference material and asked us to solve Win7 compatibility, but also specified bare Windows 7 SP1 x64 must install and run standalone without depending on test-machine software.

VxKex (and original VxKex / VxKex-NEXT) is an **external compatibility product** with its own architecture:

- It installs files into `C:\Program Files` or its own system directory, registers IFEO (`Image File Execution Options`) keys with `UseFilter` / `FilterFullPath` (requiring administrative privileges and modifying machine-wide registry state), and injects `kexdll` / `verifier` modules into target processes.
- It contains NT loader inline hooks (`LdrLoadDll` hooks via `KexDll`) and API forwarding stubs in its own extended DLLs (`KxBase`, `KxNt`, `KxCom`), heavily tailored to Windows-version spoofing (lying to processes about running Windows 10 build numbers) and AppX/package APIs.
- VxKex-NEXT repository has **no bundled OSS license file** in its tree (licensing ambiguity for verbatim code reuse), and relies on VxKex-specific loader machinery to resolve its DLLs.

## Decision

Do **not** bundle, invoke, require or depend on VxKex (or any external compatibility shim provider) at build time on the target machine or at runtime. Instead:

- Ship a **self-contained in-process compatibility DLL** (`win7fixups.dll`) plus **complete local api-set forwarder DLLs** (`api-ms-win-*.dll`, `ext-ms-*` where needed) inside the **installation directory**.
- Put them where the **Windows loader's native search order** finds them without hooks:
  - statically imported DLLs are placed **next to the importing executable** (and for `.pyd`/`.node` native modules, next to host exe and on bundled `PATH` via `resources/win7-kit`), and
  - `win7-kit` and bundled runtime directories are prepended to child `PATH` and `process.env.PATH` by `bootstrapWin7ProcessEnv` / `applyWin7BundledEnv` so bare `LoadLibrary`/`LoadLibraryEx` searches find kit, UCRT and VC redist DLLs.
- Rewrite PE import descriptors **on disk at packaging time** (`win7 apply`, atomic file replacement verified in memory before write) rather than patching process memory after launch:
  - descriptors that Win7 cannot satisfy are re-attributed to `win7fixups.dll` (leaving IAT/INT addresses and positions untouched; non-kit slots answered by `win7fixups-forward.def` forwards back to their real Win7 host DLL);
  - missing `api-ms-*` sets are answered by local forwarder DLLs next to executables (and in `win7-kit`), so we do not depend on Win7's `apisetschema.dll` knowing Win8+/Win10 contracts;
  - specific dynamic `GetProcAddress` sites in Chromium (`ProcessPrng`, `GetHostNameW`) are retargeted by reviewed binary byte-pattern patches with in-memory verification and build-record sha256 refresh.
- Version and OS probing inside our own code uses **`RtlGetVersion` (or `Release()` in Node)** only to branch on pre-Win10 kernel facts, never by lying to Electron/Chromium about Windows build numbers (lying to Chromium about being Windows 10 would send it down code paths calling `condrv`/`user32` Win10-only APIs and crash it).

Borrowing from VxKex (without copying code): we adopted only architectural **knowledge** — e.g., understanding loader search path limits (`dllpath.c` insight that PE/loader path is established per `LoadLibrary` call) and checking that Win7 `ntdll` already exports `RtlGetEnabledExtendedFeatures`/`RtlInitializeExtendedContext`/`RtlLocateExtendedFeature`/`RtlSetExtendedFeaturesMask` (so XState wrappers are exact native-backed adapters, not hand-rolled XSAVE memory layouts). All C code is written cleanly for this repo and verified against Windows export dumps and disassembly.

## Consequences

- **Zero admin/UAC requirement** for install or runtime (per-user NSIS installation into a user-chosen directory).
- **Zero pollution of system state**: no IFEO keys, no `System32` files, no AppInit, no VxKex registry entries, and uninstall removes our files and `dsh-win7` protocol registration cleanly.
- **Proof of non-reliance is measurable on real Win7**: `hostprobe` checks `IFEO` `Debugger`/`UseFilter` absence for our executable names, asserts `win7fixups.dll` and `ucrtbase.dll` module paths are inside the install directory (never `System32\ucrtbase.dll`), asserts zero `kexdll`/`verifier`/`kxcryp` modules in test processes, and runs all tests with `PATH` stripped to `C:\Windows\System32;C:\Windows`.
- Trade-off: app-local DLLs must be staged in every directory that loads native modules or spawns bare-name DLLs (`apply --stage exes` + `win7-kit` on `PATH` + `package check`/`graph`/`runcheck` gates catch any missed directory). That extra packaging discipline is the cost of having zero global hooks — a trade we accept.
