# Security policy

## Supported versions

`deepseek-harness-win7` is a community Windows 7 patch project for DeepSeek Harness, pinned to specific upstream commits (`upstream.json` `tracking.commit`). Security fixes are applied to the **latest tagged release of this patch project** and the upstream commit it tracks. Upstream's own security fixes reach Windows 7 users through reviewed pin bumps and new releases of this patch project.

Because official auto-update is intentionally disabled on the Windows 7 build (to prevent upstream's updater from overwriting Windows-7-patched binaries with stock Windows-10-only builds), **upgrading to patched releases is manual**: install a newer signed/hashed release of `deepseek-harness-win7` from this project's releases page.

## Compatibility layer and loader safety

What this project does:
- Places `win7fixups.dll`, `api-ms-*.dll` forwarders and app-local UCRT/VC redist DLLs **only inside the installation directory** (and in `PATH` entries pointing inside that installation directory).
- Rewrites import metadata of binaries **inside the package before distribution** (idempotent, verified in memory before atomic file replacement, never modifies `System32` or Windows directories).

What this project deliberately does **not** do:
- no global DLL injection, no IFEO registry shims, no AppInit_DLLs, no global Windows API hooking, no VxKex installation;
- no spoofing of Windows version to Chromium/OS runtime (`RtlGetVersion`/`os.release()` facts are preserved so Chromium and libraries take real OS-appropriate branches where applicable);
- no weakening of upstream runtime integrity verification: PE patching runs **before** upstream computes runtime manifests/descriptors (`prepareRuntimeManifests`, `writeDesktopRuntime`) and `.json` build-record hashes are refreshed whenever a native binary is rewritten, so post-build tampering after installation is still detected by upstream's own `verifyDesktopRuntime` checks.

### Security implications of compatibility choices (documented trade-offs)

- **`LoadLibraryExW` wrapper fallback**: on Windows 7 without KB2533623, Win8 `LOAD_LIBRARY_SEARCH_DEFAULT_DIRS` (`0x1000`) flags are not understood by the OS loader. Our wrapper first tries the real `LoadLibraryExW` unchanged; only on flag-failure or missing-module fallback does it strip search bits and resolve dependencies from an explicit list (`target DLL's directory`, `AddDllDirectory` user dirs in LIFO order, application directory, kit directory, System32) using full paths and `LOAD_WITH_ALTERED_SEARCH_PATH` — it does **not** blindly append current working directory or arbitrary network paths ahead of System32, and never holds its user-dir registry spinlock across external `LoadLibrary` calls. Still, `LOAD_LIBRARY_SEARCH_DEFAULT_DIRS` excludes `PATH` by design on Win10, whereas our fallback searches only the listed safe directories (not CWD/PATH), which keeps the intent of excluding CWD.
- **`SetDefaultDllDirectories` emulation**: on Windows 7 where the API is absent, `SetDefaultDllDirectories` returns `TRUE` without changing OS search order (documented in `docs/win7-compat.md`) — Win7's default search order already prioritizes the application directory before CWD/PATH when using standard `LoadLibrary` without unsafe flags, but callers relying on strict `LOAD_LIBRARY_SEARCH_SYSTEM32`-only hardening have weaker OS guarantees on Win7 than on Windows 10+ (`SetDefaultDllDirectories` limitation is an inherent Win7 security-boundary difference, disclosed honestly).
- **`SetProcessMitigationPolicy` / `GetProcessMitigationPolicy`**: Windows 7 lacks modern process mitigations (CFG, strict handle checks, child process restriction policies, etc.). Kit reports all-zero active mitigation flags on query (`GetProcessMitigationPolicy` returns TRUE with zeroed mask) and acknowledges best-effort `SetProcessMitigationPolicy` with TRUE so Chromium sandbox lockdown proceeds without `CHECK` trap — **the Windows 7 process therefore runs with weaker kernel process-mitigation protection than Windows 10/11**, and Chromium's sandbox on Windows 7 provides a weaker security boundary than on Windows 10+. Only run untrusted workloads on Windows 7 if you accept Windows 7's end-of-support OS security posture.
- **Pipe-backed terminals (`PipeTerminalHandle`)**: spawned with `windowsHide: true` and pipes, no pseudo-console kernel object. Not a privilege boundary — same user token as parent.

## License security note (MITNC-1.0)

This repository uses **MITNC-1.0 (MIT + NO CLAUDE)** which includes Section 2 usage exclusion for Anthropic. This is a licensing condition, not a security control, and does not affect vulnerability reporting here.

## Reporting a vulnerability

Do **not** open public GitHub issues for exploitable security vulnerabilities before maintainers have a chance to prepare a fix.

- Report via GitHub Security Advisories ("Report a vulnerability") on the `deepseek-harness-win7` repository (preferred), including:
  - affected `deepseek-harness-win7` version and upstream commit (`upstream.json` `tracking.commit`);
  - installer sha256 and Windows version (`ver` output, e.g. `6.1.7601`);
  - reproduction steps and whether VxKex or third-party shims were present (our supported configuration assumes none);
  - whether the issue reproduces with official upstream on Windows 10/11 (helps distinguish upstream DSH/Electron vulnerabilities from Windows-7 patch layer bugs).
- For vulnerabilities in upstream DeepSeek Harness, Electron/Chromium, Node.js, CPython or LibreOffice themselves, also report upstream to the respective vendor/project security contact so fixes land upstream and can be pulled into the next pin bump.
