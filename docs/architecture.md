# Architecture — how deepseek-harness-win7 turns stock upstream into a bare-Win7 product

## 1. Overview

DeepSeek Harness upstream officially targets Windows 10/11 (Electron 44 / Chromium 142+ with modern Win32/WinRT imports, Node 24, CPython 3.12, ConPTY terminals, Win10 CUA helpers, and a custom NSIS desktop installer). This project produces a **separately identified and fully isolated** Windows 7 SP1 x64 build (`DeepSeek Harness Win7`, `appId`/`AUMID` `dev.deepseek-harness-win7.app`, NSIS guid `e0f68cf3-0f6d-54ca-ae26-44167b38c760`, protocol `dsh-win7`, Electron userData `%APPDATA%\DeepSeek Harness Win7`, default Harness home `~/.dsh-win7` via `DSH_WIN7_HOME`, agents home `~/.agents-win7` via `DSH_WIN7_AGENTS_HOME`, default install dir `%LOCALAPPDATA%\Programs\DeepSeek-Harness-win7`) from a pinned upstream commit **without forking upstream into git** and **without downgrading upstream runtimes** (other than PowerShell where .NET 7+ itself dropped Win7), with in-place and relocation installer upgrades and full coexistence with official installations (see `docs/win7-compat.md` §11).

High-level pipeline:

```text
                    upstream.json (tracking.commit)
                            │
                            ▼
  .cache/upstream.git  ──►  work/ = pin checkout + overlay/ commit + git am patches/series
                            │
        ┌───────────────────┼───────────────────────────────────────────┐
        ▼                   ▼                                           ▼
  config/build.json   compat/src/win7fixups.c                  config/win7-missing.json
  recipes (install,   tools/kit/build.mjs                      tools/win7/{apply,relink,shimimports}.mjs
  prepare-pe, app,    → compat/out/*.dll                       tools/runtime/{prepare-electron,stage-posix}.mjs
  dist, kit)          (win7fixups + complete api-set            tools/kit/ucrt.mjs
                      forwarders + forward.def)                 → vendor/win7-redist/*.dll (UCRT + VC, sha256)
                            │                                           │
                            └───────────────┬───────────────────────────┘
                                            ▼
                          Upstream package-target pipeline (patched hooks):
                            build --profile local (11 gates)
                            native helpers (VS 2022 MSVC, dotnet cua, app-cast)
                            prepare:runtime (Electron copy → primary-runtime apply+smoke → posix/pwsh staging)
                            prepare:dsh (materialize prod node_modules → win7:pe-compat apply → manifests →
                                         descriptor write → verify → smokePreparedRuntime)
                            electron-builder (beforePack kit bundle, --dir or NSIS → afterPack verify + dsh.cmd)
                            upstream smoke-packaged-runtime
                                            │
                                            ▼
                    win-unpacked/  +  NSIS installer (.exe)
                                            │
            ┌───────────────────────────────┼──────────────────────────────────┐
            ▼                               ▼                                  ▼
   package check                    win7 graph / imports                 win7 runcheck
   (config/package-assertions.json   (transitive static + delay           (non-GUI probes from neutral cwd)
   + strictImportAudit + graph)      + ordinal + forward closure)
            │
            ▼
   package install-check (/S /D=<scratch>, re-assert installed tree, /S uninstall)
            │
            ▼
   win7 hostprobe (SSH to real Win7 SP1 x64, clean PATH + module origin + GUI Session 1 proof)
```

## 2. Five-layer precedence model (how changes are chosen)

Fixed precedence (see `AGENTS.md`):

1. **Feature / capability gate** — prefer upstream's own config/plugin `disabled`/`inject` seams (`cua.patch.yml`, `update-coordinator.enabled()`).
2. **Overlay + staging scripts** — additive files (`overlay/`) and orchestration in `tools/` (`apply`, `stage-posix`, `stage-pwsh`, `prepare-electron`). Overlay files are kept small and package-local so upstream tsconfig composite projects include them cleanly; `overlay/ALLOWED_PATHS.json` enumerates every non-`companion/` prefix.
3. **Line-level patches (`patches/`)** — minimal edits to existing upstream files (entry-point bootstraps, `win7 apply` hooks before hash sealing, electron-builder config fields, NSIS frame/uninstall scripts).
4. **Binary / PE compatibility layer (`compat/` + `tools/win7/` + `config/win7-missing.json`)** — handles prebuilt binaries we cannot recompile from source (Electron, Python `python312.dll`, MinGit msys/Git, LibreOffice `dsoffice.exe`, prebuilt `.node`).

## 3. Repository layout

```text
deepseek-harness-win7/
├── AGENTS.md                      # binding engineering rules (agents & maintainers)
├── LICENSE                        # MITNC-1.0 (identical to kimi-code-win7 apart from copyright line)
├── NOTICE                         # attribution & flow-down summary
├── THIRD_PARTY_NOTICES.md         # full third-party licenses & Corresponding Source details
├── LICENSES/
│   └── UPSTREAM-MIT.txt           # verbatim upstream DeepSeek MIT license
├── Makefile                       # stable `make <verb>` entry points -> node tools/cli.mjs
├── package.json                   # zero runtime npm deps for tools; scripts delegate to tools/cli.mjs
├── upstream.json                  # upstream URL, pin branch, exact pinned commit sha
├── .nvmrc                         # 24.22.3 for CI setup-node (maintainer tools run on Node >=22.13)
├── config/
│   ├── toolchain.json             # Node 24.22.3, pnpm 11.28.5, pwsh 7.2.24 URLs + sha256 (build host only)
│   ├── build.json                 # declarative recipes: install, kit, prepare-pe, build-only, app, dist
│   ├── redist-manifest.json       # pinned Microsoft UCRT 10.0.19041.0 and VC 14.44.35112 DLL sha256s
│   ├── win7-missing.json          # API contract: functions, semanticRedirects, staticOrdinals, apiSets, dlls
│   ├── win7-exclusions.json       # excluded file names (OpenConsole.exe) & path substrings (portable pwsh)
│   ├── win7-surface.json          # risk-surface signals + status claims + mechanism backing
│   ├── win7-known-open.json       # explicitly known open load-chain items (empty for release)
│   ├── win7-run-probes.json       # non-GUI exec probes for `win7 runcheck`
│   └── package-assertions.json    # expected paths, ASAR strings, kit symbols, graph entries, strict audit
├── compat/
│   ├── src/win7fixups.c           # in-process compatibility DLL (~115 kit symbols, -nostdlib)
│   ├── tests/kit-smoke.c          # 2-mode semantic smoke (emulation + delegation)
│   └── out/                       # gitignored built DLLs, .def files and manifest.json
├── overlay/                       # additive files -> work tree (ALLOWED_PATHS.json + README.md filtered)
│   └── ALLOWED_PATHS.json
├── patches/
│   ├── series                     # ordered list of active patch paths
│   ├── README.md
│   ├── 10-win7/*.patch            # runtime & feature compatibility patches
│   └── 20-build/*.patch           # build, runtime hooks, packaging & NSIS patches
├── tools/                         # maintainer CLI (zero npm dependencies; Node built-ins only)
│   ├── cli.mjs                    # subcommand router with lazy imports
│   ├── build/run.mjs              # recipe runner with isolated Node24/pnpm toolchain & proxy rules
│   ├── toolchain/prepare.mjs      # isolated toolchain installer under .cache/toolchain
│   ├── upstream/{sync,bump}.mjs   # commit-pinned mirror sync & verified sequential pin bump
│   ├── work/prepare.mjs           # work = pin + overlay + series
│   ├── patch/{lint,reroll,verify}.mjs
│   ├── overlay/check.mjs
│   ├── audit/surface.mjs          # risk surface scan + baseline diff + implemented-claim backing check
│   ├── kit/{build,smoke,ucrt,install}.mjs
│   ├── lib/                       # pe.mjs, zip.mjs, asar.mjs, fsx.mjs, paths.mjs, win7table.mjs, ...
│   ├── runtime/                   # prepare-electron, cache-primary, stage-posix, stage-pwsh
│   ├── win7/                      # imports, symbols, relink, shimimports, procprng, lookup, useragent,
│   │                              # graph, apply, runcheck, subsystem, inspect, depends, hostprobe
│   ├── package/                   # check, installcheck, manifest
│   ├── release/prepare.mjs
│   └── ci/upstream-gate.mjs
├── tests/
│   ├── tools.test.mjs             # node:test unit tests + synthetic PE32+ import rewrite fixtures
│   └── smoke/win7/                # payload scripts uploaded to real Win7 by hostprobe
├── docs/
│   ├── architecture.md            # this file
│   ├── patch-policy.md
│   ├── win7-compat.md             # deep symbol & behavior reference + measured evidence
│   ├── upstream-sync-runbook.md
│   ├── schema/upstream.schema.json
│   └── adr/0001..0005-*.md
└── .github/workflows/             # ci.yml, upstream-sync.yml, release.yml
```

Generated directories (all gitignored): `.cache/` (mirror, toolchain, Electron patched source, pnpm store, scratch checks), `work/`, `vendor/downloads/`, `vendor/yy-thunks/`, `vendor/win7-redist/`, `compat/out/`, `dist/`, and non-baseline/non-manual `reports/*.json`.

## 4. Compatibility kit and PE rewriting internals

### 4.1 `win7fixups.dll` export strategy

`tools/kit/build.mjs` links `compat/src/win7fixups.c` into `win7fixups.dll` together with the generated `win7fixups-forward.def`:

- `win7fixups.c` supplies real C functions for every symbol in `table.functions` where `kit === 'win7fixups'` (114+ symbols as of current tree) and every `table.semanticRedirects` symbol, plus `DshCompatVersion` / `DshCompatGetVersion`.
- `win7fixups-forward.def` provides **named forwarder exports** `SymbolName=<win7-host-stem>.SymbolName` for every non-kit slot that got pulled into a re-attributed descriptor on `win7fixups.dll` (plus optional ordinal exports for mapped ordinal rows). `makeWin7Resolvers.concreteHostStem(name, null)` chooses a **deterministic global host stem** (ignoring per-descriptor preferred DLL) from a fixed priority list (`kernel32.dll`, `ntdll.dll`, `advapi32.dll`, `user32.dll`, `ole32.dll`, `shlwapi.dll`, ...) falling back to a scan of `win7Exports` so two re-attributed descriptors importing the same symbol never produce conflicting forward definitions for the same export name (`win7fixups.dll` export names must be unique — forward conflict detection in `apply.mjs` also fails loudly if two sources disagree on host).
- Separately, for every **api-set contract** Win7 lacks that is imported by any scanned tree, `emitCompleteApiSetDefs` emits a standalone `api-ms-*.dll` forwarder whose `.def` exports **every imported name from that set** (not just kit symbols — names that Win7 already has in `kernel32`/`ntdll`/`shlwapi` are forwarded directly to `<host>.<name>`). Because it includes all imported names for that set, descriptors that `shimImage` deliberately leaves pointing at a missing `api-ms-*` name (`isApiSetName(dllLower) && !c0.win7.has(dllLower)`) still find 100% of their slots in our local on-disk forwarder DLL.
- `kit build` verifies after compiling:
  - every `win7fixups.dll` non-forward export satisfies expectations and every forward target in `win7fixups.dll` exists in `win7fixups.dll` C exports or the named Win7 host's 6.1 export set;
  - every api-set forwarder's exports equal the required name set and every forward target is valid on Win7;
  - every DLL built by kit has **Win7-satisfiable imports itself** (or imports only other kit/redist DLLs in the same staging set — kit build checks its import closure against 6.1 + kit/redist names);
  - builds write to an atomic staging directory (`compat/out.staging-*` pattern via build flow) and replace `compat/out` only after success — a failed build never leaves half-written DLLs in `compat/out` used by other steps.

### 4.2 Why whole-descriptor `Name` rewriting works without moving IAT

For a PE32+ static import descriptor `IMAGE_IMPORT_DESCRIPTOR { OriginalFirstThunk, TimeDateStamp, ForwarderChain, Name, FirstThunk }`:

- The loader reads `Name` (`+12`) to choose which module handle to load, then walks the **INT** (`OriginalFirstThunk`) and writes resolved function addresses into the **IAT** (`FirstThunk`) slots. Code calls `call qword ptr [IAT slot]`.
- `shimimports` rewrites **only `Name`** (pointing it to the string `"win7fixups.dll"` stored in unused zero tail space of a section, updating section header `VirtualSize` so `rvaToOffset` and loader views include the appended bytes — **without changing raw section sizes, `SizeOfImage` or file length**) or for `staticOrdinals` rewrites `INT` slot values from ordinal flags (`0x8000000000000000 | ord`) to RVAs of `IMAGE_IMPORT_BY_NAME` blobs placed in section tail space (and repoints `Name` to `targetDll`, e.g. `shlwapi.dll`).
- Therefore `iatRva`, `iltRva` and all call-site addresses stay **byte-for-byte at identical RVAs**; code never breaks, and the in-memory verification pass re-parses `buf` with `new PeFile(buf).imports()` comparing `iatRva`, `iltRva`, function count and exact ordered names against pre-rewrite expectations before touching disk via `writeFileReplace` (temp file + atomic rename — never follows and corrupts pnpm store hard links).

### 4.3 PE subsystem / header floor

Upstream Electron/Node target Windows 10 (PE subsystem version may be 6.0 or 10.0 — Win7 loader requires subsystem major ≤ 6). `tools/win7/subsystem.mjs` is available to scan/lower PE subsystem floor if a binary sets `MajorSubsystemVersion > 6` (e.g. some SDK 10-built helpers set 6.0 which Win7 accepts). `graph`/`apply` and `inspect` report subsystem requirements; `hostprobe` proves actual Win7 loader acceptance by executing every runtime binary on 6.1.7601.

## 5. Runtime layout inside `<install>` (what NSIS installs)

The deliverable from `win-x64 --unsigned` (or NSIS silent install `/S /D=<dir>`) has this logical structure:

```text
<install>/
├── DeepSeek Harness Win7.exe          # Electron 44.11.5 main exe, PE-patched + fuses (from electron-builder)
├── dsh.cmd                            # afterPack shim -> resources\runtime\cli\bin\dsh.cmd
├── win7fixups.dll + api-ms-*.dll      # kit + forwarders via extraFiles / electron staging
├── ucrtbase.dll + api-ms-win-crt-*.dll # app-local UCRT (so Win7 without KB2999226 loads C runtime locally)
├── msvcp140*.dll, vcruntime140*.dll, concrt140.dll
├── LICENSE, LICENSES.chromium.html    # Electron/Chromium license texts from Electron dist
├── UPSTREAM-THIRD_PARTY_NOTICES.txt   # upstream's root THIRD_PARTY_NOTICES.md (bundled in win7-kit / root)
├── d3dcompiler_47.dll, ffmpeg.dll, libEGL.dll, libGLESv2.dll, resources.pak, locales/, ...
├── resources/
│   ├── app.asar                       # Electron main / desktop bundles & packed packages (fuses applied)
│   ├── app.asar.unpacked/             # unpacked native / dsh runtime tree (`dsh/` with node_modules etc.)
│   ├── win7-kit/                      # complete kit bundle (win7fixups + all api-set forwarders + UCRT + VC + d3dcompiler_47)
│   └── runtime/
│       ├── versions.json              # node / pnpm version manifest from upstream prepare-runtime
│       ├── cli/                       # prepared CLI package (bin/dsh.cmd -> main exe + app.asar dsh-desktop-host lib/cli.js)
│       ├── posix/                     # MinGit 2.56.1.2 (bash 5.3.20, git 2.56.1, coreutils 9.0, msys-2.0.dll)
│       │   ├── LICENSE.txt            # GPL-2.0 full text
│       │   ├── usr/share/licenses/    # package license texts (unmodified)
│       │   ├── usr/bin/ (bash.exe, sh.exe, win7fixups.dll, api-ms-*.dll, UCRT/VC DLLs, msys-2.0.dll)
│       │   ├── bin/ (bash.exe, sh.exe + staged kit/redist DLLs)
│       │   └── cmd/git.exe (+ staged kit/redist DLLs)
│       ├── pwsh/                      # portable PowerShell 7.2.24 (Microsoft-signed original bytes + own UCRT)
│       │   ├── pwsh.exe, LICENSE.txt, ThirdPartyNotices.txt, ucrtbase.dll, api-ms-win-crt-*.dll
│       └── primary-runtime/           # upstream lock (Node 24.22.3, CPython 3.12.14 + wheels, pnpm)
│           └── dependencies/
│               ├── node/bin/node.exe   (+ adjacent win7fixups.dll & UCRT/VC DLLs, LICENSE)
│               ├── python/            (python.exe, python312.dll, UCRT/VC DLLs, win7fixups.dll, api-ms-*.dll,
│               │                     LICENSE.txt, Lib/, DLLs/ — Lib/venv/scripts left clean of staged DLLs)
│               └── pnpm/
```

(Exact paths verified by `config/package-assertions.json` against real `win-unpacked` output.)

## 6. Runtime execution flow on bare Windows 7

1. **Desktop GUI (`DeepSeek Harness Win7.exe`)**:
   - Windows loader resolves main exe's static imports: `win7fixups.dll`, `api-ms-*` forwarders and `ucrtbase.dll` load from `<install>` (exe directory). Chromium's `NtQueryInformationProcess` handle-table query class 58 is answered by kit via `NtQuerySystemInformation(16)`; `ProcessPrng` checked lookups and `GetHostNameW` dynamic lookups land in kit; `Sec-CH-UA-Platform-Version` pre-WIN10 `NOTREACHED` branch is patched to return `0.0.0` instead of trapping.
   - `main.ts` top-level call `initDesktopWin7Env()` runs before plugins/boot and **before `main.ts` line 96 `readDesktopLocaleCache(app.getPath('userData'))` and `app.setAppLogsPath()`**: `bootstrapWin7ProcessEnv()` is a strict no-op on non-Windows or when bundled `win7-kit` + `runtime` layout is absent (never sets `DSH_WIN7_COMPAT` outside Win7 layout); inside layout it sets `DSH_WIN7_COMPAT=1`, `DSH_WIN7_RESOURCES`, forces isolated `DSH_HOME`/`DSH_WIN7_HOME` (`DSH_WIN7_HOME` override first, then explicit per-process `DSH_HOME` differing from persistent registry `DSH_HOME`, else `~/.dsh-win7` when ambient `DSH_HOME` matches persistent registry value) and `DSH_AGENTS_HOME`/`DSH_WIN7_AGENTS_HOME` (`~/.agents-win7` default), prepends bundled kit/posix/python/node/pwsh dirs to `process.env.PATH` and sets `DSH_WIN7_PWSH_EXE`. Then under `DSH_WIN7_COMPAT === '1'`, `initDesktopWin7Env` calls `app.setName('DeepSeek Harness Win7')`, `app.setPath('userData', join(process.env.APPDATA (non-blank, else homedir()\AppData\Roaming), 'DeepSeek Harness Win7'))` — deliberately never `app.getPath('appData')` pre-ready, which on real Win7 SP1 with clean env threw `Error: Failed to get 'appData' path` inside `initDesktopWin7Env` and popped a modal `#32770` Error dialog before BrowserWindow creation and `app.setAppUserModelId('dev.deepseek-harness-win7.app')` (packaged `package.json` also carries `productName` via `extraMetadata`), and on pre-Win10 kernels appends `disable-gpu-compositing`, `disable-direct-composition`, `disable-smooth-scrolling` before `app` ready. All other `app.getPath('userData')` calls in desktop `src/` are inside functions after this bootstrap.
   - CUA plugin group rows disabled via `DSH_WIN7_COMPAT === '1'` in `cua.patch.yml` (`cuaEnabled` service not published -> dependent `inject:[cuaEnabled]` rows filtered by upstream `runtime-group`). Official auto-update disabled (`update-coordinator.enabled()`).
   - Desktop Host process (`desktop-host`) bootstraps `bootstrapWin7ProcessEnv()` (isolated `DSH_HOME`/`DSH_WIN7_HOME` and `DSH_AGENTS_HOME`/`DSH_WIN7_AGENTS_HOME`) and starts embedded Web profile / Host services. Bash commands resolve bundled `bash.exe`; PowerShell commands resolve bundled `pwsh.exe`; child `spawn` `env` gets `applyWin7BundledEnv` after `scrubbedParentEnv` so grandchildren inherit bundled `PATH` and **isolated** `DSH_HOME`/`DSH_AGENTS_HOME` (explicit per-call env overrides still honored).
2. **CLI (`<install>\dsh-win7.cmd` or `<install>\dsh.cmd`)**:
   - Root `dsh-win7.cmd` forwards to `resources\runtime\cli\bin\dsh-win7.cmd` (copy of patched `dsh.cmd` made by `prepare-cli.ts` beside `dsh.cmd`, plus root `dsh-win7.cmd` written by `afterPack`), which invokes `DeepSeek Harness Win7.exe` with `ELECTRON_RUN_AS_NODE=1` and `--expose-internals` on `app.asar` `dsh-desktop-host/lib/cli.js`. `dsh-win7` gives a non-colliding command name beside official `dsh` on PATH.
   - `runDesktopCli` calls `bootstrapWin7ProcessEnv()` and `runCli` calls `initWin7CliEnv()` first thing (before `parseDshArgs` and `loadLayeredEnv`), setting `DSH_WIN7_COMPAT`, isolated `DSH_WIN7_HOME` + `DSH_HOME` (`DSH_WIN7_HOME` override first, then explicit per-process `DSH_HOME` differing from persistent registry `DSH_HOME`, else `~/.dsh-win7` when ambient `DSH_HOME` matches persistent registry value), isolated `DSH_WIN7_AGENTS_HOME` + `DSH_AGENTS_HOME` (`~/.agents-win7` default), `DSH_WIN7_RESOURCES`, `DSH_WIN7_PWSH_EXE` and bundled `PATH`. `loadLayeredEnv` then snapshots `process.env` (already containing isolated home and bundled paths).
   - `dsh web --no-open --host 127.0.0.1 --port <p>` boots the web profile under Electron-as-Node or spawned runtime (`bootstrapWin7ProcessEnv` in `desktop-host`/`cli` covers both) and serves the HTTP Web UI locally. Packaged desktop startup registers protocol `dsh-win7` (never `dsh`) via patched `main.ts` `setAsDefaultProtocolClient` and deep-link `open-url` check (`10-win7/0006`).
3. **Terminals and shells**:
   - `spawn` / `exec` use patched `spawn.ts` `childEnv` -> `applyWin7BundledEnv`; `bash-local` uses bundled `bash.exe` when staged.
   - `spawnTerminal` on Windows 6.x routes to `spawnPipeTerminal` (never loads `node-pty`/`conpty.dll`).
   - Ordinary `spawn` containment (`10-win7/0008`): on Windows 7 (`release()` prefix `6.1`), `win32-process` `probeCurrentTokenJobSupport` checks `IsProcessInJob(GetCurrentProcess(), null)` before the kill-on-close Job creation probe. Inside an outer Job (OpenSSH `sshd` session Job, Task Scheduler, CI) it throws `Win32Error` (`AssignProcessToJobObject`, Win32 5) because Win7 has no nested Jobs and child creation intentionally omits `CREATE_BREAKAWAY_FROM_JOB` (preserving outer session cleanup). `probeWindowsJob()` catches this and returns `false`, so `LocalSubprocessRuntime` selects its built-in `'fallback'` direct-spawn channel (same channel as macOS) and warns once; on desktop launches outside an outer Job native `windows-job` Job containment stays active. On NT 6.2+/10.x the `IsProcessInJob` check is skipped entirely (upstream behavior unchanged).
4. **Office documents**:
   - `libreoffice-kit` `createConverter` resolves `dsoffice.exe` inside `app.asar.unpacked` and spawns it with `nativeEnvironment` (which whitelists `PATH` from `process.env` — containing bundled kit/posix/pwsh — plus isolated `HOME`/`TEMP` profile dir).
   - `dsoffice.exe` (static single-engine binary) is PE-patched in `win7:pe-compat` before descriptor sealing, and `win7-kit` / adjacent staged UCRT and forwarder DLLs satisfy its C runtime and Win8+ API needs on bare Win7.

## 7. Verification layers and why each exists

No single check proves compatibility; each catches a distinct failure class:

| Gate | Catches |
| --- | --- |
| `patch lint`, `overlay check`, `check` | Patch format/trailer bloat, overlay collision with upstream, non-sequential `git am` breakage, risk-surface drift vs baseline, `win7-missing.json` rows contradicting real Windows export dumps, unsupported `implemented` claims lacking code mechanism. |
| `kit build` self-verification | Forwarder targets that don't exist in kit or Win7 6.1 host DLLs; kit DLLs importing non-Win7 symbols themselves; missing C exports for table rows. |
| `kit smoke` (2 modes) | Semantic bugs in kit C code on a modern host via `DSH_WIN7_KIT_EMULATE_ONLY=1` (Pss layout/PID fields, PathCch pointers and return codes, CopyFile2 HRESULT/cancel semantics, LoadLibraryExW `.dll` suffix + LIFO user-dir remove/restore + `0x1000` flags, XState context init/locate/mask, `InitializeContext` two-call buffer sizing, address-wait wakeup/timeout, `ProcessPrng`, HSTRING roundtrip, handle-table class 58). |
| `tests/tools.test.mjs` | Synthetic PE32+ `shimImage`/`relinkFile` unit invariants: dry-run byte preservation, ILT/IAT RVA stability, ordinal-to-name INT conversion, idempotency, refusal never touching file bytes, zip-slip rejection, build recipe path existence, semver 0.x tag sorting (caught the `tagKey()[0]` bug). |
| Upstream `pnpm run build --profile local` | TypeScript strictness across host and client faces (`DSH_CLIENT_*` typing caught our client `process.env` mistake; missing imports caught `readFileSync` omission), bundle exports, Web build. |
| Upstream `smokePrimaryRuntime` / `smokePreparedRuntime` / `smoke-packaged-runtime` | Upstream's own runtime contract: descriptor sha256s match disk (our PE pass runs **before** manifests/descriptor!), native modules load in packaged Electron Node (`node:sqlite`, `.node` addons), Host starts and performs Office conversion. Win7 unsigned builds output to a short real physical directory `<drive>:\dsh-win7-out` (`shortWin7ArtifactsDir`) so child Python `.pyd` and LibreOffice `services.rdb` paths stay ~130–180 chars (well below Win32 MAX_PATH 260 on deep checkouts) while module URLs and `realpathSync` canonical paths stay identical (no `subst` drive-letter aliasing). |
| `win7 imports`, `win7 graph` | PE-level unresolved imports across static + delay + forwarded chains from real entry images, with shipped local modules and kit forwarders resolved. `graph` indexes by full path (never basename alone — prevents venv `python.exe` shadowing real `python.exe` and producing a vacuous 1-image chain) and resolves duplicate module names in Windows search priority (application directory first, then importing module's directory). `imports` treats delay-only imports from DLLs absent on Win7 (e.g. Skia's optional `d3d12.dll` GPU backend) as informational `delay-optional-absent-module` rather than load-time failures. `PeFile` computes DataDirectory offsets per PE32/PE32+ magic (96/112), maps only file-backed section bytes, and bounds all table loops so malformed/misread `nFunctions` cannot spin CPU. |
| `package check` | Packed ASAR integrity hashes (`spotCheckIntegrity`), required/excluded files present, Chromium patch sites still patched after electron-builder fuses/packing (`ProcessPrng`, `GetHostNameW`, UA hint), `mustContain` config flags in packed `lib/main.js` etc., transitive `win7 graph` from packaged entries and `strictImportAudit` (`collectImports` with kitExports verification). |
| `win7 runcheck` + `package install-check` | Actual execution of rewritten binaries on build host from neutral cwd (catches loader/IAT corruption that static tables miss), plus silent install/uninstall cycle and installed-tree assertions. |
| `win7 hostprobe` on real Win7 SP1 x64 | The ultimate proof: OS loader acceptance on 6.1.7601, app-local `ucrtbase.dll` origin (not `System32`), `win7fixups` origin, no VxKex/IFEO interference, Python `os.getppid()`/`CopyFile2`/ctypes user-dir loading/numpy/pandas, bash 5.3 & git workflows under clean PATH, bundled pwsh & `pwsh-local` resolution, pipe terminal session over real `LocalSubprocessRuntime`, Office `docx→pdf` via upstream `libreoffice-kit` CLI, `dsh.cmd` CLI and `dsh web` HTTP 200 HTML response, GUI in Session 1 with visible window, `win7fixups` loaded, screenshots, and clean silent uninstall. |
