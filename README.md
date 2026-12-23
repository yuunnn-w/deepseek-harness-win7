# deepseek-harness-win7

> **English** | [简体中文](./README.zh-CN.md)

A **patch project** that makes [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness) run on **bare Windows 7 SP1 x64**, modelled on [`kimi-code-win7`](https://github.com/yuunnn-w/kimi-code-win7) and distributed under the **same license: MITNC-1.0** (`MIT + NO CLAUDE`, `LicenseRef-MITNC-1.0` — see [`LICENSE`](./LICENSE), [`NOTICE`](./NOTICE) and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)).

This is **not a fork of upstream source committed to git**. At build time it reconstructs the patched source tree deterministically from an exact pinned upstream commit + additive `overlay/` files + an ordered `patches/` `git am` series, applies an in-package PE import/loader compatibility pass, and packages an unsigned per-user Windows installer with all runtimes built in.

Upstream pin (`upstream.json`): branch `master` at commit **`9e7a0955611d0ce6ad198b8b750cbb90ee1d120b`** (upstream package version `0.3.0-rc.4`), Electron **`44.11.5`** (embedded Node **`24.22.3`**).

---

## Why a Windows 7 build — and what is different from official DeepSeek Harness

Official DeepSeek Harness for Windows targets Windows 10/11: Electron 44 / Chromium imports Windows 8+/10 Win32 and WinRT contracts, the desktop shell assumes ConPTY pseudo-consoles and Windows 10 CUA (computer-use) helpers, CPython 3.12 uses Win8 `LoadLibraryExW` flags and `Pss*`/`CopyFile2`/`PathCch*` APIs, and MinGit/msys and native addons rely on modern UCRT/loader behavior. On a bare Windows 7 SP1 machine those fail at process load (`STATUS_DLL_NOT_FOUND` / `STATUS_ENTRYPOINT_NOT_FOUND`), loader flags (`ERROR_INVALID_PARAMETER`) or Chromium startup `CHECK`/`NOTREACHED` traps.

`deepseek-harness-win7` solves that with a built-in compatibility layer rather than turning Windows 7 into an old-software time capsule:

| Area | Official DeepSeek Harness (Windows) | `deepseek-harness-win7` (Windows 7 SP1 x64) |
| --- | --- | --- |
| Target OS prerequisites | Windows 10/11; assumes UCRT, modern loader flags, VC++ runtime, ConPTY | **Bare Windows 7 SP1 x64** (`6.1.7601`). No KB2999226 UCRT, no KB2533623, no .NET 4.8, no system Node/Python/Git/pwsh, no VxKex required |
| PowerShell | Resolves system `pwsh` from Program Files / PATH | **One** portable PowerShell **7.2.24 LTS** inside `resources/runtime/pwsh/` (pristine Microsoft-signed files with its own UCRT). **Never installs an MSI system pwsh** — no second copy on disk, no admin required. 7.2 LTS is upstream's highest PowerShell line supporting Win7 (.NET 7+ dropped Win7) |
| Bash, coreutils & Git | System Git Bash / environment | **Latest Git for Windows MinGit 2.56.1.2** bundled inside `resources/runtime/posix/` — GNU **bash 5.3.20**, coreutils **9.0**, sed **4.10**, grep **3.12**, awk **5.4.2**, git **2.56.1.windows.2**. **Not downgraded** to old bash/coreutils |
| Node & Python runtimes | Downloads/locks modern runtimes | Upstream-locked **Node 24.22.3** and **CPython 3.12.14** + pinned wheels (numpy 2.3.5, pandas 3.0.1, Pillow 12.3.0, lxml 6.1.3, python-docx/pptx, openpyxl, XlsxWriter, pypdf etc.) inside `resources/runtime/primary-runtime/`, PE-patched and given app-local UCRT/VC |
| Compatibility layer | None (uses OS Win10/11 APIs directly) | Built-in `win7fixups.dll` (zero-CRT `-nostdlib` implementation + semantic wrappers) + complete `api-ms-*.dll` forwarder DLLs + PE import rewrites (`relink` / `shimimports` / `staticOrdinals`) + reviewed Chromium binary site patches, all **app-local inside the install folder** |
| System changes & hooks | Standard installer (per-user default) | **Per-user install by default, no UAC elevation required, nothing written to `System32`/`SysWOW64`, no IFEO keys, no AppInit, no DLL injection, no VxKex dependency.** Clean uninstaller |
| Interactive terminals | ConPTY via `node-pty` | **Pipe-backed interactive terminals (`PipeTerminalHandle`)** on pre-Win10 kernels (ConPTY needs Win10 kernel `condrv.sys`). Interactive bash/cmd IO and process-tree termination work; screen-buffer resize/idle-probe facts are reported honestly rather than faked |
| Computer Use (CUA Windows) | Enabled on supported Win10 19041+ machines | **Disabled cleanly on Win7** via upstream `cua.patch.yml` `disabled` + `DSH_WIN7_COMPAT=1`: upstream's own `dsh-cua-windows` binary hard-codes `Windows 10 build 19041 or later` and exits on Win7 (measured on real Win7). All non-CUA agent tools remain available |
| Auto-update & user data | Official update feed, default `~/.dsh` home, protocol `dsh://` | **Official auto-update disabled** (prevents upstream overwriting Win7-patched binaries with Win10-only binaries). Independent product identity: exe `DeepSeek Harness Win7.exe`, appId `dev.deepseek-harness-win7.app`, protocol `dsh-win7`, default `DSH_HOME` **`~/.dsh-win7`** (an explicitly set `DSH_HOME` is always respected) |

### Non-negotiable design principles

1. **Zero preinstalled environment on target Win7 SP1 x64.** Everything needed at runtime ships inside `<install>` once — never assumes test-machine tools and never installs a second system copy of a runtime.
2. **Never downgrade runtimes for compatibility.** Keep modern bash 5.3, coreutils 9.0, Python 3.12, Node 24 and Electron 44 — absorb OS API/loader gaps in `win7fixups.dll` and PE staging so agents keep modern shell features and flags. (Only PowerShell is bounded by upstream .NET 7 dropping Win7 at 7.2 LTS, which is an upstream platform ceiling, not an arbitrary downgrade.)
3. **Do not fake capabilities.** Unsupported OS primitives fail cleanly with documented codes (`E_NOTIMPL`, `ERROR_NOT_SUPPORTED`, `FALSE`, etc.) or use upstream capability gates so callers take real fallback paths. Semantic losses (resolution of wall clock after `relink`, pipe terminal activity reporting, Win7 process mitigations not enforced by kernel, loader default-dirs strictness) are documented explicitly in [`docs/win7-compat.md`](./docs/win7-compat.md) and [`SECURITY.md`](./SECURITY.md).
4. **No VxKex at runtime and no code copied from VxKex.** VxKex-NEXT was studied for architectural/ABI insight only; our layer is self-written C and PE metadata transforms loaded by the standard Windows loader from the install directory.

---

## End-user guide: installing and running

### What you install

- Deliverable installer (unsigned local build):
  `D:/dsh-win7-out/deepseek-harness-win7-<version>-win-x64-unsigned.exe`
- Inside `win-unpacked` / installed `<install>` directory you get:
  - `DeepSeek Harness Win7.exe` (main GUI, Electron 44 patched for Win7);
  - `dsh.cmd` (top-level command launcher forwarding to `resources\runtime\cli\bin\dsh.cmd`);
  - `win7fixups.dll` + `api-ms-*.dll` forwarders + `ucrtbase.dll`/`api-ms-win-crt-*` + VC redist in the root and `resources\win7-kit\`;
  - `resources\runtime\pwsh\` (single portable PowerShell 7.2.24), `resources\runtime\posix\` (MinGit bash/git/coreutils), `resources\runtime\primary-runtime\` (Node 24.22.3 + CPython 3.12.14 + pnpm);
  - `LICENSE.electron.txt`, `LICENSES.chromium.html`, `UPSTREAM-THIRD_PARTY_NOTICES.txt` (upstream aggregated third-party notices, also under `resources/win7-kit/`), PowerShell/CPython/MinGit license texts (`LICENSE.txt`, `usr/share/licenses`, etc.) and LibreOffice `licenses/` + `sources/`.

### GUI install (recommended)

1. Double-click the `deepseek-harness-win7-...exe` installer.
2. It installs **per-user by default** (`asInvoker` manifest — no administrator rights needed). Choose a path you have write access to (keeping the install path reasonably short and without spaces makes NSIS silent `/D=` and command-line use simplest).
3. Launch **DeepSeek Harness Win7** from Start Menu or `<install>\DeepSeek Harness Win7.exe`.
   - Default data home is `%USERPROFILE%\.dsh-win7` (keeps Win7 build state separate from any official `~/.dsh` install). Set `DSH_HOME` environment variable before launching if you want a custom harness home.
   - Configure your DeepSeek model credentials/settings inside the app the same way as upstream DeepSeek Harness.

### Silent install / uninstall (scriptable)

Upstream's NSIS installer has strict rules (verified in upstream `tests/windows-installer-smoke.ps1`):

```bat
REM Silent per-user install to an empty directory whose path has NO spaces (/D= must be last and unquoted):
deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe /S /D=D:\Tools\dsh-win7
```

- Exit code **0**: success.
- Exit code **2** (by upstream installer design): `/allusers` requested (rejected — per-user only), destination is a **foreign non-empty directory**, or the application is **already running**. Close running instances first (`taskkill` only your own running app).
- Uninstall silently:
  ```bat
  "D:\Tools\dsh-win7\Uninstall DeepSeek Harness Win7.exe" /S
  ```
  Uninstaller cleans installed files and uninstall registry entry and uses bundled `pwsh` for cleanup (falling back to system `powershell.exe` if pwsh was already removed). User data in `~/.dsh-win7` is left alone for you to keep or delete manually.

### Command-line (`dsh`) and Web UI on Windows 7

Use `<install>\dsh.cmd` (or `resources\runtime\cli\bin\dsh.cmd` directly). It invokes `<install>\DeepSeek Harness Win7.exe` in Electron-as-Node mode (`ELECTRON_RUN_AS_NODE=1`) against packaged `app.asar`, so **it does not need any `node.exe` on your system `PATH`**.

```bat
set "INSTALL=D:\Tools\dsh-win7"
"%INSTALL%\dsh.cmd" --version
"%INSTALL%\dsh.cmd" web --help

REM Start the browser Web UI bound to local loopback (prints a tokenized URL; does not auto-open browser with --no-open):
"%INSTALL%\dsh.cmd" web --no-open --host 127.0.0.1 --port 8080

REM Run a headless task (model API key from environment or profile config — see upstream docs):
set DEEPSEEK_API_KEY=sk-...
"%INSTALL%\dsh.cmd" --profile headless "Summarize README.md in the current directory"
```

For Web UI: startup prints `dsh web:` entry lines with tokenized root URLs (`http://127.0.0.1:8080/?...token...` — the token is required by upstream's browser-trust fence on first load, after which it sets a signed cookie). Open that printed URL in a modern browser that runs on Windows 7 (or access it from another machine with `--public-url` / proper bind settings documented in `dsh web --help`).

---

## Developer guide: building from source

### Build host prerequisites (Windows x64 — build on Win10/11, target Win7)

| Tool | Requirement | Why |
| --- | --- | --- |
| Git for Windows + `curl.exe` | on `PATH` | Clone/fetch mirror, `scp`/`ssh` for real-host probe, archive downloads |
| Visual Studio 2022 (17.x) C++ tools | x86 & x64 MSVC workload (`vswhere -version [17.0,18.0)` finds it) | Electron native helpers, `shared-texture` / `app-cast` `.node` builds, x86 NSIS `window-frame.dll` — pinned to VS 2022 so VS 18 isn't accidentally chosen |
| .NET SDK | `dotnet` on `PATH` (SDK 9 or 11 tested) | Upstream packaging runs `dotnet publish` for its `net48` `cua-windows` helper (built for package completeness even though CUA is disabled on Win7) |
| MinGW-w64 GCC | `x86_64-w64-mingw32-gcc` on `PATH` (e.g. [w64devkit](https://github.com/skeeto/w64devkit)) or `DSH_WIN7_KIT_CC` pointing to a MinGW-w64 `gcc.exe` | Builds `-nostdlib` `win7fixups.dll`, `api-ms-*` forwarder DLLs and `kit-smoke.exe` |
| Windows 10 SDK UCRT `10.0.19041.0` Redist & VS 2022 Redist `14.44.35112` | Present in standard VS 2022 install | Source files for app-local UCRT/VC DLLs, sha256-verified against `config/redist-manifest.json` |
| Network / proxy | Proxy to reach GitHub release assets if needed (this workstation uses `http://127.0.0.1:7890`) | GitHub release zips (MinGit, PowerShell, Electron, YY-Thunks); npm registry and nodejs.org also accessed. On GitHub Actions CI defaults to direct unless `DSH_WIN7_PROXY` repo variable is set |

Everything else — **Node 24.22.3**, **pnpm 11.28.5**, **PowerShell 7.2.24** for the *build host* — is downloaded by `make toolchain` into `.cache/toolchain/` with pinned sha256s. The build never depends on or overwrites your system Node/pnpm version.

### Quick start

```sh
# On a machine needing proxy for GitHub, pass PROXY (make exports http(s)_proxy) or set DSH_WIN7_PROXY:
export PROXY=http://127.0.0.1:7890

make toolchain vendor sync work check
make kit kit-smoke test
```

Build unpacked application directory (`win-unpacked`) or full NSIS installer:

```sh
# Unpacked directory + all PE hooks + runtime preparation + upstream smoke-packaged-runtime:
make build-app
# Output directory:
#   D:/dsh-win7-out/win-unpacked

# Full NSIS unsigned installer + package check + graph gate + silent install/uninstall check:
make build-dist
# Installer output directory:
#   D:/dsh-win7-out/
```

Equivalently without `make`, invoke the zero-dependency Node CLI directly (recipes live in `config/build.json`):

```sh
node tools/cli.mjs toolchain prepare
node tools/cli.mjs vendor fetch --no-clean
node tools/cli.mjs build app          # recipe 'app' (install + prepare-pe + package-target --dir --unsigned)
node tools/cli.mjs build dist         # recipe 'dist' (installer + package check + graph + install-check)
```

**Important rules for local builds:**
- **Never run two builds concurrently on `work/`.** Upstream `package-target.ts` reuses fixed `.desktop-build` directories and deletes/rebuilds `dsh/` on failure. Always let a build finish or kill its entire process tree and verify no leftover project `node.exe`/`dotnet.exe` processes before restarting.
- Never edit `patches/*.patch` by hand or commit hand edits to `work/` without re-rolling. Read [`AGENTS.md`](./AGENTS.md) and [`docs/patch-policy.md`](./docs/patch-policy.md) for the exact `work/` → commit/`--fixup` → `rebase --autosquash` → `patch reroll` → `patch lint` flow.

### Post-build and static gates

```sh
U=D:/dsh-win7-out/win-unpacked

# Packed ASAR + content/identity assertions + Chromium patch sites + package-wide kit consistency +
# strict PE import audit + transitive Win7 graph from core entries:
node tools/cli.mjs package check --dir "$U"

# Non-GUI probes of patched binaries from a neutral temp cwd (runs on build host):
node tools/cli.mjs win7 runcheck --dir "$U"

# Transitive load chain closure from explicit entry images:
node tools/cli.mjs win7 graph --root "$U" \
  --entry "DeepSeek Harness Win7.exe" \
  --entry "resources/runtime/primary-runtime/dependencies/node/bin/node.exe" \
  --entry "resources/runtime/primary-runtime/dependencies/python/python.exe" \
  --entry "resources/runtime/posix/usr/bin/bash.exe" \
  --entry "resources/runtime/posix/cmd/git.exe"

# After `make build-dist` (NSIS installer built):
node tools/cli.mjs package install-check

# Assemble release notes & metadata into dist/release-notes.md and dist/release-meta.json:
node tools/cli.mjs release prepare
```

What each gate proves (and why they are all needed) is explained in [`docs/architecture.md` section 7](./docs/architecture.md#7-verification-layers-and-why-each-exists). Upstream's own `package-target.ts` also runs `smoke-packaged-runtime.ts` at the end of `app`/`dist` builds (verifies runtime descriptor sha256s, loads native modules from packaged ASAR with packaged Electron Node, boots Host and runs an Office conversion smoke).

### Running targeted upstream unit tests

`work/` uses upstream pnpm workspaces. Use the isolated Node 24.22.3 + pnpm 11.28.5 from `.cache/toolchain` (never system Node if it's outside upstream's `engines` range):

```sh
N=.cache/toolchain/node-v24.22.3/node.exe
PNPM=.cache/toolchain/pnpm-11.28.5/bin/pnpm.cjs
(cd work && "$OLDPWD/$N" "$OLDPWD/$PNPM" exec vitest run \
  packages/shell/pwsh-local/tests \
  packages/shell/bash-local/tests \
  packages/subprocess/subprocess-local/tests \
  packages/telemetry/host-environment/tests)
```

(Note: on Windows, upstream `vitest.config.ts` deliberately excludes `bash-local` and some `subprocess-local` suites such as `spawn.spec.ts`/`terminal.spec.ts` via `windowsUnsupportedTests` — they are POSIX lane tests. Our Windows-specific `bash-local` bundled-path selection and `childEnv` injection are additionally verified directly via `tsx` on source modules, and the pipe terminal handle is tested via `tests/smoke/win7/terminal_probe.mjs` with `DSH_WIN7_FORCE_PIPE_TERMINAL=1` on the host and by `hostprobe` `terminal` step on Win7. `file-applications-windows.spec.ts` can be run both with default `powershell.exe` and with `DSH_WIN7_PWSH_EXE` pointing at bundled `pwsh.exe`.)

---

## Real Windows 7 verification (`win7 hostprobe`)

Real-machine verification is a **repeatable CLI command**, not a manual checklist. It SSHes to a Windows 7 machine (OpenSSH), uploads the installer, kit DLLs/`kit-smoke.exe` and test scripts, and runs 13 steps.

**Current status**: the final `build dist` installer (`502,444,493` bytes, sha256 `340ec249bff927274d4ce115e1bc254be13dda9f95da3fefa4ba49f61cd4abf7`) passed **13/13 steps on real Windows 7 SP1 x64 (`6.1.7601`) twice consecutively** (clean install → all runtime/CLI/web/GUI checks → complete uninstall, then clean reinstall → 13/13 PASS → complete uninstall again on the same host and installer) — reports `reports/manual/win7-hostprobe-2026-12-23T03-11-00Z.md`/`.json` and `win7-hostprobe-2026-12-23T03-21-23Z.md`/`.json`, visually verified GUI screenshots in `win7-hostprobe-2026-12-23T03-11-00Z-shots/` and `win7-hostprobe-2026-12-23T03-21-23Z-shots/`, and consolidated report `reports/manual/win7-verdict.md`.

Defaults (override via env vars):
- `WIN7_HOST` = `192.168.0.107`, `WIN7_USER` = `azusa` (or `WIN7_HOST=azusa@192.168.0.107`), `WIN7_PORT` = `22`;
- `WIN7_DEST` = `D:\Code\deepseek-harness-win7-test` (must be under `D:\Code\` and contain **no spaces** — enforced in `tools/win7/hostprobe.mjs`).

```sh
# Full flow (reachability -> upload installer & kit & scripts -> all 13 steps -> incremental reports):
node tools/cli.mjs win7 hostprobe --installer D:/dsh-win7-out/<installer>.exe

# Re-run specific steps without re-uploading installer (scripts/kit already on target, or add --with-push to re-upload scripts only):
node tools/cli.mjs win7 hostprobe --steps node,python,pwsh,web
node tools/cli.mjs win7 hostprobe --step python --with-push

# Reachability check only:
node tools/cli.mjs win7 hostprobe reachability
```

**How `hostprobe` proves bare-machine behavior without uninstalling tools from the test PC:**
- Every test child process is started with `PATH=C:\Windows\System32;C:\Windows` only (never containing test-machine `Git`, `Python`, `PowerShell\7`, `node` directories) and isolated `APPDATA`/`LOCALAPPDATA`/`USERPROFILE`/`TEMP`/`HOME`/`DSH_HOME` inside `<WIN7_DEST>`, so it cannot borrow preinstalled software or pollute your personal profile.
- `preconditions` verifies OS version `6.1.7601` SP1, no VxKex `IFEO` interception applicable to our executable paths (honoring `UseFilter=1` and subkey `FilterFullPath` scope — keys filtered to other software directories are recorded informatively in `filteredIfeoOutsideInstall`), and zero `kexdll`/`verifier`/`vfbasics` modules loaded in the harness PowerShell process.
- Processes report their **own loaded DLL paths** (`process.report.getReport().sharedObjects` for Node/Electron; `Process.Modules` inspection from PowerShell for Python; direct module enumeration inside pwsh and GUI): asserting `win7fixups.dll` loads from **inside the install directory**, and that **zero `ucrtbase.dll` modules load from `System32` or outside the install directory** (for dynamically linked UCRT consumers like `python.exe` and `pwsh.exe`, `ucrtbase.dll` must also be present from inside `<install>`; `node.exe` and Electron are built `/MT` static CRT and legitimately load 0 dynamic `ucrtbase.dll` modules).
- GUI runs in **interactive Session 1** through a one-shot Scheduled Task (`/IT` + `schtasks /Run`) because SSH sessions run in non-interactive Session 0. It checks visible windows (`EnumWindows`), process `.Responding`, process/renderer survival over 40 seconds, module origins, and saves two desktop screenshots downloaded to `reports/manual/win7-hostprobe-<stamp>-shots/`.
- Steps include: real install (`/S /D=...`), kit smoke in **both** modes on real Win7 (where api-set forwarder DLLs are genuinely loaded from disk rather than OS apisetschema!), Node & Electron-as-Node (`node:sqlite`, koffi FFI, UCRT origin), Python full probe (`os.getppid`, `CopyFile2`, LIFO `AddDllDirectory`/`ctypes` loading, numpy/pandas/docx/openpyxl/pptx), bundled pwsh & UCRT check, bash 5.3/coreutils/git pipelines & commit, LibreOffice `docx→pdf` via upstream `libreoffice-kit` CLI, pipe terminal session through real `LocalSubprocessRuntime`, `dsh.cmd --version` and `web --help`, `dsh web` HTTP 200 HTML response on loopback, GUI proof + screenshots, and silent uninstall verification.
- Reports are written to `reports/manual/win7-hostprobe-<stamp>.md` and `.json` **after every step** so if the test machine powers off mid-run, everything already proven is preserved.

### Local OpenAI-compatible model verification (`win7 llmprobe`)

To test real LLM agent runs on the Windows 7 target against a LAN OpenAI-compatible model server (default `http://192.168.0.112:8080/v1`, model `qwen3.8-flash-next-iq3_s`):

```sh
node tools/cli.mjs win7 llmprobe --base-url http://192.168.0.112:8080/v1 --model qwen3.8-flash-next-iq3_s --installer D:/dsh-win7-out/<installer>.exe
```

A ready-to-edit `--patch` file for interactive/manual runs is included at `examples/local-openai.patch.yml` (after installing on Win7: `set LOCAL_QWEN_API_KEY=local-dummy` then `dsh.cmd --profile headless --patch examples/local-openai.patch.yml --approval-policy never "your task"`).

It declares an upstream `llm-pi-ai` `openai-completions` route via `--patch` (no product change) and runs on Win7 with clean `PATH=C:\Windows\System32;C:\Windows` and isolated `DSH_HOME`: silent install → Win7 direct `/v1/models` HTTP 200 → headless exact-token chat (`DSH_WIN7_LLM_OK`) → model file-tool read of a random canary file (canary never in prompt; stdout must equal the random canary) → silent uninstall cleanup. Boolean flags `--skip-install` and `--keep-installed` skip install or leave the install in place for debugging.

**Measured status**: passed **two consecutive full runs** on real Win7 SP1 x64 against `http://192.168.0.112:8080/v1` (`qwen3.8-flash-next-iq3_s`) — reports `reports/manual/win7-llmprobe-2026-12-23T03-35-15Z.md` and `win7-llmprobe-2026-12-23T03-37-52Z.md` (chat ~3.6–4.0 s, tool canary loop ~3.7–3.9 s, zero mismatches, clean uninstall each round).

If the Windows 7 host is **offline/unreachable**, `hostprobe` touches nothing on that machine: it writes exact TCP + SSH failure evidence (timestamps, commands, exit codes, error codes like `ETIMEDOUT`/`ECONNREFUSED`) to `reports/manual/win7-unreachable-evidence.txt` and appends `win7-reachability-history.log`, exiting non-zero (`ok: false, unreachable: true`). Power on the Win7 machine and re-run `node tools/cli.mjs win7 hostprobe` to execute the matrix.

---

## Repository map & documentation

- `upstream.json`, `patches/series`, `patches/`, `overlay/` — declarative patch input (`10-win7` runtime patches ×7, `20-build` build/installer patches ×3, 7 overlay helper files declared in `overlay/ALLOWED_PATHS.json`).
- `compat/` — `src/win7fixups.c` (compatibility DLL) and `tests/kit-smoke.c` (2-mode semantic smoke).
- `tools/` — maintainer CLI (`node tools/cli.mjs --help` lists every command). Zero npm runtime dependencies for tools; upstream builds run under isolated Node 24.22.3/pnpm 11.28.5.
- `config/` — API contract (`win7-missing.json`), exclusions, surface inventory (`win7-surface.json` + `reports/baseline/win7-surface.json`), run probes, package assertions, redist sha256 manifest, toolchain pins, build recipes.
- `tests/` — `tools.test.mjs` (`node:test` unit tests incl. synthetic PE32+ rewriting tests) and `smoke/win7/` (real Win7 payload scripts + manual `checklist.md`).
- Docs:
  - [`AGENTS.md`](./AGENTS.md) — binding engineering and compatibility rules (read first before contributing or running agents here);
  - [`docs/architecture.md`](./docs/architecture.md) — pipeline, PE rewriting internals, runtime layout and gate rationale;
  - [`docs/win7-compat.md`](./docs/win7-compat.md) — symbol-by-symbol ABI contracts, semantic limits, PowerShell 2.0 pitfalls, MinGit source reproduction;
  - [`docs/patch-policy.md`](./docs/patch-policy.md) — patch series lifecycle and safe fixup/reroll procedures;
  - [`docs/upstream-sync-runbook.md`](./docs/upstream-sync-runbook.md) — moving the upstream pin (manual and automated `upstream-sync.yml` PRs);
  - [`docs/adr/0001`..`0005`](./docs/adr/) — architecture decision records;
  - [`CONTRIBUTING.md`](./CONTRIBUTING.md), [`SECURITY.md`](./SECURITY.md).

CI workflows in `.github/workflows/`:
- `ci.yml` — per-push/PR fast gates (`check`, kit build/smoke, unit tests, PowerShell AST syntax checks, kit import closure) plus opt-in `app` full build (`[build-app]` in commit message, `bump/*` branches or manual dispatch);
- `upstream-sync.yml` — scheduled/manual upstream branch/tag gate opening reviewed `bump/*` PRs (never auto-merges to `main`);
- `release.yml` — manual (`workflow_dispatch`) or tag (`v*`) build producing the NSIS installer, `package check`, `runcheck`, manifest, release notes, artifacts and GitHub release assets. Optional proxy via repository Actions variable `DSH_WIN7_PROXY` (leave unset for direct GitHub-hosted runner networking).

## License

**MITNC-1.0 (`MIT + NO CLAUDE`, SPDX `LicenseRef-MITNC-1.0`)** — same license as `kimi-code-win7`. `LICENSE` contains both `kimi-code-win7 contributors` and `deepseek-harness-win7 contributors` copyright notices and Section 2's NO CLAUDE exclusion without modification (excluding use by Anthropic, PBC, its affiliates, personnel, crawlers, and training/evaluation pipelines from this Work and substantial portions derived from it).

Upstream DeepSeek Harness code remains **MIT** (`LICENSES/UPSTREAM-MIT.txt`, `Copyright (c) 2026 DeepSeek`). Bundled third-party runtimes keep their own licenses (Electron MIT, PowerShell/.NET MIT, Node MIT, CPython PSF-2.0, Python wheels BSD/MIT/MIT-CMU/Apache-2.0/PSF-2.0 as itemized in `THIRD_PARTY_NOTICES.md`, MinGit GPL-2.0/GPL-3.0/LGPL/MIT mix with Corresponding Source documented in `THIRD_PARTY_NOTICES.md` section 6, LibreOffice MPL-2.0 with bundled `licenses/` and `sources/`, Microsoft UCRT/VC redist under Microsoft's redistributable terms, YY-Thunks MIT, `libgcc` stack probe under GCC Runtime Library Exception). See [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) for full details, exact versions/sha256s and source URLs.
