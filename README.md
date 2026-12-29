# deepseek-harness-win7

> **English** | [简体中文](./README.zh-CN.md)

A **patch project** that makes [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness) run on **bare Windows 7 SP1 x64**, modelled on [`kimi-code-win7`](https://github.com/yuunnn-w/kimi-code-win7) and distributed under the **same license: MITNC-1.0** (`MIT + NO CLAUDE`, `LicenseRef-MITNC-1.0` — see [`LICENSE`](./LICENSE), [`NOTICE`](./NOTICE) and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)).

This is **not a fork of upstream source committed to git**. At build time it reconstructs the patched source tree deterministically from an exact pinned upstream commit + additive `overlay/` files + an ordered `patches/` `git am` series, applies an in-package PE import/loader compatibility pass, and packages an unsigned per-user Windows installer with all runtimes built in.

Upstream pin (`upstream.json`): branch `master` at commit **`a27af8b2726eccfcbdbffc1c79b5100248bb81bc`** (upstream package version `0.4.0-rc.1`, tagged `dsh-v0.4.0-rc.1`), Electron **`44.11.5`** (embedded Node **`24.22.3`**).

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](./LICENSE)
[![Release](https://img.shields.io/github/v/release/yuunnn-w/deepseek-harness-win7?color=blue)](https://github.com/yuunnn-w/deepseek-harness-win7/releases)

Repository: **https://github.com/yuunnn-w/deepseek-harness-win7** · Latest release: **[Latest Release (`releases/latest`)](https://github.com/yuunnn-w/deepseek-harness-win7/releases/latest)** (patch project `0.1.4` line, currently built against upstream DeepSeek Harness `0.4.1-alpha.1`; first published pair was `0.1.0 + upstream 0.3.0-rc.4`). Only the newest 2 releases are kept on GitHub, so older release tags are pruned automatically.

License: **MITNC-1.0 (MIT + NO CLAUDE)** — deliberately a source-available license, not an OSI-approved open-source license (it excludes Anthropic, PBC and its pipelines from use; see [`LICENSE`](./LICENSE)). Like `kimi-code-win7`, it covers only what lives in this repository (`patches/`, `overlay/`, `compat/`, `tools/`, docs); upstream DeepSeek Harness keeps its own MIT license and is never committed here.

## Download (built and published by GitHub Actions CI)

**Permanent latest-release link (always points to the newest published release among the newest 2):** [https://github.com/yuunnn-w/deepseek-harness-win7/releases/latest](https://github.com/yuunnn-w/deepseek-harness-win7/releases/latest)

- **Current upstream build**: Release tag **`v0.1.4+upstream-0.4.1-alpha.1`** ([release page](https://github.com/yuunnn-w/deepseek-harness-win7/releases/tag/v0.1.4%2Bupstream-0.4.1-alpha.1)), installer asset `deepseek-harness-win7-0.1.4+upstream-0.4.1-alpha.1-win-x64.exe` — built and published end-to-end by `release.yml` on GitHub's `windows-2022` runner from `upstream.json` + `overlay/` + `patches/series` (no local machine binary upload).
- **SHA-256 verification**: each Release page states its exact SHA-256 and byte size and ships `SHA256SUMS.txt`. Before publishing, the upload tool verifies GitHub's server-reported asset `size`, `state` and `digest` (`sha256`) and reads back `SHA256SUMS.txt`. After downloading, run `certutil -hashfile deepseek-harness-win7-0.1.4+upstream-0.4.1-alpha.1-win-x64.exe SHA256` and confirm it matches the value on that release page / `SHA256SUMS.txt`.
- **Real Windows 7 verification**: the first `0.1.0` build against upstream `0.3.0-rc.4` (`b41466ba…`) passed 2 consecutive rounds each of `hostprobe` (13/13), `llmprobe` (LAN OpenAI model), `upgradeprobe` (15/15) and `coexistprobe` (9/9); the `0.4.0-alpha.1` pin (`c6539eb`) passed 2 consecutive rounds of `hostprobe` (13/13) and `llmprobe`. For the current pin `a27af8b` (`0.4.0-rc.1`), real Win7 verification passed again: `hostprobe` **13/13**, `llmprobe` (local OpenAI model `http://192.168.0.110:8080/v1`, `qwen3.8-flash-next-iq3_xxs`), a 20-check Session-1 capability probe **20/20 twice** (Python 14 packages/pip/venv, pnpm offline install, sharp, node-pty, koffi, file associations, telemetry, protocol registration, CLI shims, PS2 queries, pwsh sandbox), and a headless agent `pwsh`-tool probe **2× PASS**. Full details and known Win7 platform limits are recorded in `reports/manual/win7-verdict.md`, `win7-capability-probe-2026-12-27.md`, `win7-pwshprobe-2026-12-27.md`, `win7-cua-assessment.md` and `win7-sandbox-session0-evidence.md` (CI release notes also state clearly that CI builds run the automated build/packaging gates). The 0.1.2 changes (pipe-terminal activity/foreground detection, Win7 Session 0 private sandbox desktop, matching coreutils `base64`/`sha256sum`) passed the full **14/14 real-Win7 `hostprobe`** (`reports/manual/win7-hostprobe-2026-12-28T09-34-20Z`), including the new Session-0 `sandbox0` step and enhanced `posix`/`terminal` assertions. The 0.1.3 upgrade data-preservation fix (non-payload user files/subdirs/junctions inside `<install>` kept across upgrades; old directory removed without following reparse points) passed a full **15/15 real-Win7 `upgradeprobe`** (`reports/manual/win7-upgradeprobe-2026-12-29T12-26-27Z`, old installer = real 0.1.2) and **14/14 `hostprobe`** (`reports/manual/win7-hostprobe-2026-12-29T12-36-26Z`). 0.1.4 adapts to upstream `0.4.1-alpha.1` (356 commits: `bash-local`/`pwsh-local` refactor onto `LocalShellExecutor`, upstream Electron focus patch, cua config cleanup): 3 patches re-adapted, the upstream focus patch is applied in `runtime electron` before the Win7 PE pass (packaged main exe carries the focus stub); real-Win7 `hostprobe` **14/14 PASS** (`reports/manual/win7-hostprobe-2026-12-29T16-33-31Z`) and `upgradeprobe` passed its first 13 steps (including `repeat-upgrade` user-file/junction preservation and real 0.1.3 custom/default in-place upgrades); the test host's SSH service dropped connections without a banner during the final `final-uninstall-audit` step (host-side issue, not product), to be re-run once the host recovers.
- **Unsigned per-user installer**: Windows SmartScreen may show "unknown publisher" on first run — confirm the SHA-256 above and choose **Run anyway**. Installs per-user (no UAC) to `%LOCALAPPDATA%\Programs\DeepSeek-Harness-win7` by default; everything runs from that single folder with zero prerequisites on a bare Windows 7 SP1 x64 machine.
- **Upgrades & official coexistence**: running a newer installer upgrades in place (and supports `/D=` relocation and upgrades from the first Win7 build's directory). Fully isolated from official DeepSeek Harness (`appId`, protocol `dsh-win7`, `userData`, home `~/.dsh-win7`, `DSH_WIN7_HOME` precedence, `PATH` owner key, updater cache) — see [Upgrading and coexisting](#upgrading-and-coexisting-with-official-deepseek-harness) and `reports/manual/win7-verdict.md` for the two-round real-Win7 verification matrix.
- **Release version & tag convention**: every release tag is `v<patchVersion>+upstream-<upstreamVersion>` (patch version first, exact upstream DeepSeek Harness version after `+upstream-`), title `v<patchVersion> (DeepSeek Harness <upstreamVersion>)`, and installer asset `deepseek-harness-win7-<patchVersion>+upstream-<upstreamVersion>-win-x64.exe`.
- **Release CI policy (`release.yml`)**:
  - **Build once per qualifying state**: builds once when upstream publishes a new GitHub Release (including prereleases), when upstream `master` advances to a new commit not yet built, or when our own `main` receives a new commit. Polled every 30 minutes (`cron: '7,37 * * * *'`) plus `push` to `main` and manual `workflow_dispatch` (optional upstream `ref`). Already-built upstream release tags, upstream commits and `(mainSha, upstreamCommit)` pairs are deduplicated via build-metadata markers embedded in published release bodies, so polling never rebuilds the same state repeatedly. CI never pushes commits back to `main`.
  - **Failure suppression per upstream state**: if the most recent actual `build-and-release` job failed (`failure` / `timed_out`) and our `main` branch has **no new commits** since that failed run, CI will not retry the **same failed upstream commit** (read from that run's `decide` log); a **new** upstream release tag/commit or upstream `master` commit is still attempted once (each upstream state builds once), and any new commit on our `main` re-arms normal spec builds. A release whose tag commit was already built (e.g. by a main push) is deduplicated by commit and never rebuilt. Gate-skipped and cancelled runs do **not** count as build failures.
  - **Only the latest 2 releases are kept**: after every successful CI release publish (and at the end of `release upload`), `tools/release/prune.mjs` checks the release list and deletes every older non-draft release **together with its git tag** — keeping strictly the **latest 2 published releases** (`published_at` newest first) to save GitHub storage. Drafts are never touched. Use **[Latest Release (`releases/latest`)](https://github.com/yuunnn-w/deepseek-harness-win7/releases/latest)** as the permanent download entry: older tag URLs (including `v0.1.0+upstream-0.3.0-rc.4`) naturally 404 once two newer releases have superseded them.
  - Releases are published through GitHub's REST Releases API (`tools/release/upload.mjs`) with streaming upload and server-side `size`/`state`/`digest` (`sha256`) verification before replacing superseded assets — never by pushing a git tag (so publishing never re-triggers a tag build).
- Maintainer release publishing: `node tools/cli.mjs release prepare --version 0.1.4` then `PROXY=http://127.0.0.1:7890 make release-upload VERSION=0.1.4` (or `NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:7890 node tools/cli.mjs release upload --version 0.1.2 --file <installer.exe>`) — creates tag `v0.1.2+upstream-<upstreamVer>` and verifies GitHub's reported asset `size`/`digest` sha256 before removing any superseded asset.

---

## Why a Windows 7 build — and what is different from official DeepSeek Harness

Official DeepSeek Harness for Windows targets Windows 10/11: Electron 44 / Chromium imports Windows 8+/10 Win32 and WinRT contracts, the desktop shell assumes ConPTY pseudo-consoles and Windows 10 CUA (computer-use) helpers, CPython 3.12 uses Win8 `LoadLibraryExW` flags and `Pss*`/`CopyFile2`/`PathCch*` APIs, and MinGit/msys and native addons rely on modern UCRT/loader behavior. On a bare Windows 7 SP1 machine those fail at process load (`STATUS_DLL_NOT_FOUND` / `STATUS_ENTRYPOINT_NOT_FOUND`), loader flags (`ERROR_INVALID_PARAMETER`) or Chromium startup `CHECK`/`NOTREACHED` traps.

`deepseek-harness-win7` solves that with a built-in compatibility layer rather than turning Windows 7 into an old-software time capsule:

| Area | Official DeepSeek Harness (Windows) | `deepseek-harness-win7` (Windows 7 SP1 x64) |
| --- | --- | --- |
| Target OS prerequisites | Windows 10/11; assumes UCRT, modern loader flags, VC++ runtime, ConPTY | **Bare Windows 7 SP1 x64** (`6.1.7601`). No KB2999226 UCRT, no KB2533623, no .NET 4.8, no system Node/Python/Git/pwsh, no VxKex required |
| PowerShell | Resolves system `pwsh` from Program Files / PATH | **One** portable PowerShell **7.2.24 LTS** inside `resources/runtime/pwsh/` (pristine Microsoft-signed files with its own UCRT). **Never installs an MSI system pwsh** — no second copy on disk, no admin required. 7.2 LTS is upstream's highest PowerShell line supporting Win7 (.NET 7+ dropped Win7) |
| Bash, coreutils & Git | System Git Bash / environment | **Latest Git for Windows MinGit 2.56.1.2** bundled inside `resources/runtime/posix/` — GNU **bash 5.3.20**, coreutils **9.0**, sed **4.10**, grep **3.12**, awk **5.4.2**, git **2.56.1.windows.2**. MinGit omits `base64.exe`/`sha256sum.exe`, so the matching GNU coreutils 9.0 copies are staged from the same Git for Windows release's sha256-pinned PortableGit archive. **Not downgraded** to old bash/coreutils |
| Node & Python runtimes | Downloads/locks modern runtimes | Upstream-locked **Node 24.22.3** and **CPython 3.12.14** + pinned wheels (numpy 2.3.5, pandas 3.0.1, Pillow 12.3.0, lxml 6.1.3, python-docx/pptx, openpyxl, XlsxWriter, pypdf etc.) inside `resources/runtime/primary-runtime/`, PE-patched and given app-local UCRT/VC |
| Compatibility layer | None (uses OS Win10/11 APIs directly) | Built-in `win7fixups.dll` (zero-CRT `-nostdlib` implementation + semantic wrappers) + complete `api-ms-*.dll` forwarder DLLs + PE import rewrites (`relink` / `shimimports` / `staticOrdinals`) + reviewed Chromium binary site patches, all **app-local inside the install folder** |
| System changes & hooks | Standard installer (per-user default) | **Per-user install by default, no UAC elevation required, nothing written to `System32`/`SysWOW64`, no IFEO keys, no AppInit, no DLL injection, no VxKex dependency.** Clean uninstaller |
| Interactive terminals | ConPTY via `node-pty` | **Pipe-backed interactive terminals (`PipeTerminalHandle`)** on pre-Win10 kernels (ConPTY needs Win10 kernel `condrv.sys`). Interactive bash/cmd IO and process-tree termination work; activity/foreground observation combines Toolhelp32 descendant processes (excluding `conhost.exe`/`OpenConsole.exe`) with the controlled shell OSC `133;D;` prompt marker — busy while child processes run, idle on positive prompt evidence with no live descendants, honest `unknown` otherwise; console screen-buffer resize facts are not faked |
| Computer Use (CUA Windows) | Enabled on supported Win10 19041+ machines | **Disabled cleanly on Win7** via upstream `cua.patch.yml` `disabled` + `DSH_WIN7_COMPAT=1` (detailed assessment in `reports/manual/win7-cua-assessment.md`): upstream `dsh-cua-windows` is framework-dependent `net48` (bare Win7 has no .NET 4.8), hard-codes `Windows 10 build 19041 or later`, and requires WinRT `Windows.Graphics.Capture` (`combase.dll`), `GetDpiForWindow`/`SetThreadDpiAwarenessContext`, `shcore.dll`, `GetApplicationUserModelId` and `shell:AppsFolder` — all absent on Win7; `app-cast` exits 3 and the animator needs D3D12/DirectComposition. All non-CUA agent tools remain available |
| Auto-update & isolation / user data | Official update feed, default `~/.dsh` home, `%APPDATA%` userData, protocol `dsh://` | **Official auto-update disabled** (prevents upstream overwriting Win7-patched binaries with Win10-only binaries). Fully isolated product identity: exe `DeepSeek Harness Win7.exe`, appId `dev.deepseek-harness-win7.app`, NSIS GUID `e0f68cf3-0f6d-54ca-ae26-44167b38c760`, AUMID `dev.deepseek-harness-win7.app`, protocol **`dsh-win7`** (never re-registers `dsh`), Electron userData `%APPDATA%\DeepSeek Harness Win7`, default Harness home **`~/.dsh-win7`** (custom override via **`DSH_WIN7_HOME`**; persistent registry official `DSH_HOME` ignored, explicit per-process `DSH_HOME` still honored), shared agents root **`~/.agents-win7`** (`DSH_WIN7_AGENTS_HOME`), default install dir **`%LOCALAPPDATA%\Programs\DeepSeek-Harness-win7`**, isolated PATH ownership key `Software\DeepSeekHarnessWin7\Command`. **Upgrades supported** (same-path in-place and relocation, plus older Win7 builds → newer). Coexists with official install |

**Windows 7 capability notes (updated 2026-12-28):** the default Windows agent shell tool is **pwsh** (`tool-pwsh` + Windows ACL sandbox) and works in the interactive desktop session (workspace-write/read-only boundaries verified); upstream disables `tool-bash` on Windows, and MSYS/Git Bash cannot initialize under the write-restricted token (`couldn't create signal pipe, Win32 error 5` — upstream `dsh-win-gitbash#10`), while bundled bash/git work normally outside the sandbox. In non-interactive **Session 0** (SSH/service), Win7 previously rejected restricted-token sandboxed children with `0xC0000142`; patch `10-win7/0011` now creates a private window station + `Default` desktop (Everyone DACL + Low mandatory label) and passes it via `STARTUPINFO.lpDesktop` for NT 6.1 Session 0 children. The private-desktop path passed build-host verification in Session 1, in a Session 0 SYSTEM task, through the packaged `sandbox_probe.mjs`, and in the real-Win7 14/14 `hostprobe` run (`win7-hostprobe-2026-12-28T09-34-20Z`), including the new `sandbox0` step and enhanced `posix`/`terminal` checks (see `reports/manual/win7-verdict.md`).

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
  - `dsh.cmd` (top-level CLI launcher forwarding to `resources\runtime\cli\bin\dsh.cmd`) and **`dsh-win7.cmd`** (non-colliding CLI launcher forwarding to `dsh-win7.cmd` in the same `bin` directory, so an official `dsh` on `PATH` never shadows it);
  - `win7fixups.dll` + `api-ms-*.dll` forwarders + `ucrtbase.dll`/`api-ms-win-crt-*` + VC redist in the root and `resources\win7-kit\`;
  - `resources\runtime\pwsh\` (single portable PowerShell 7.2.24), `resources\runtime\posix\` (MinGit bash/git/coreutils), `resources\runtime\primary-runtime\` (Node 24.22.3 + CPython 3.12.14 + pnpm);
  - `LICENSE.electron.txt`, `LICENSES.chromium.html`, `UPSTREAM-THIRD_PARTY_NOTICES.txt` (upstream aggregated third-party notices, also under `resources/win7-kit/`), PowerShell/CPython/MinGit license texts (`LICENSE.txt`, `usr/share/licenses`, etc.) and LibreOffice `licenses/` + `sources/`.

### GUI install (recommended)

1. Double-click the `deepseek-harness-win7-...exe` installer.
2. It installs **per-user by default** (`asInvoker` manifest — no administrator rights needed). On a **fresh** install (no previous Win7 installation registered and no `/D=`), the default install directory is **`%LOCALAPPDATA%\Programs\DeepSeek-Harness-win7`** (ends in `-win7`, no spaces). You can edit the path on the welcome page. When upgrading an already-registered Win7 installation, the installer reuses the registered `InstallLocation` automatically.
3. Launch **DeepSeek Harness Win7** from Start Menu or `<install>\DeepSeek Harness Win7.exe`.
   - Default Harness data home is `%USERPROFILE%\.dsh-win7` (keeps Win7 state separate from official `~/.dsh`). Default shared agents root is `%USERPROFILE%\.agents-win7` (separate from `~/.agents`).
   - **Dedicated Win7 override environment variables are `DSH_WIN7_HOME`** (and `DSH_WIN7_AGENTS_HOME` for the shared agents root). Precedence for a Win7 process: `DSH_WIN7_HOME` → an **explicit per-process** `DSH_HOME` (value set for this launch, different from persistent Windows user/system registry `DSH_HOME` or not in registry) → isolated default `~/.dsh-win7`. An **ambient official global `DSH_HOME`** inherited by Explorer from persistent `HKCU\Environment` / `HKLM` environment (where process `DSH_HOME` equals the registry value) is **ignored** in favor of `~/.dsh-win7` — so official system/user environment variables never hijack Win7 home, while intentional per-process `DSH_HOME=...` runs (and upstream smoke/tests) keep working. Bootstrap syncs `process.env.DSH_HOME` to the resolved home so upstream code reading `DSH_HOME` directly also gets the isolated value.
   - Electron `userData` (cookies, cache, window settings, locale cache) lives at `%APPDATA%\DeepSeek Harness Win7` — never in official's Electron userData.
   - Configure your DeepSeek model credentials/settings inside the app the same way as upstream DeepSeek Harness. (Nothing is implicitly imported from an official `~/.dsh`; if you want official settings, copy the config files you need into `~/.dsh-win7` yourself — same philosophy as `kimi-code-win7`.)

### Silent install / uninstall (scriptable)

Upstream's NSIS installer has strict rules (verified in upstream `tests/windows-installer-smoke.ps1`):

```bat
REM Fresh silent per-user install to default path (%LOCALAPPDATA%\Programs\DeepSeek-Harness-win7):
deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe /S

REM Or silent install / same-path upgrade into an explicit directory (/D= must be LAST and unquoted):
deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe /S /D=D:\Tools\dsh-win7
```

- Exit code **0**: success.
- Exit code **2** (by upstream installer design): `/allusers` requested (rejected — per-user only), destination is a **foreign non-empty directory**, or the application is **already running**. Close running Win7 app instances first.
- Silent uninstall:
  ```bat
  "D:\Tools\dsh-win7\Uninstall DeepSeek Harness Win7.exe" /S
  ```
  Uninstall uses bundled `pwsh` for registration cleanup and removes: installed payload, our uninstall registry entry (`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\e0f68cf3-0f6d-54ca-ae26-44167b38c760`), our `HKCU\Software\e0f68cf3-0f6d-54ca-ae26-44167b38c760` key, our `dsh-win7` protocol key (when its command points to our exe), our owned PATH command entry, our desktop/start-menu shortcuts, our isolated Electron `userData` (`%APPDATA%\DeepSeek Harness Win7`) and our updater cache directory (`%LOCALAPPDATA%\DeepSeek-Harness-win7-updater`). It **never touches** your Harness home (`~/.dsh-win7` or `DSH_WIN7_HOME` — sessions/credentials/configs are yours to keep or delete manually), and it **never touches** official `~/.dsh`, `dsh://` registration, official Electron userData (`%APPDATA%\@deepseek-ai\dsh-desktop`), official updater cache, official `OwnerKey` or official shortcuts.

### Upgrading and coexisting with official DeepSeek Harness

**Q1: If a machine already has our Win7 package installed, does running a newer Win7 installer upgrade it properly? Yes.**

Supported upgrade paths (all per-user, no UAC, official auto-update stays disabled so upgrades come from newer `deepseek-harness-win7` installers):

| Starting state | Run | Behavior |
| --- | --- | --- |
| Our Win7 build already installed at path `X` | `new-installer.exe /S` (no `/D=`) | Uses registered `HKCU\Software\e0f68cf3-...\InstallLocation` = `X` and upgrades **in place at `X`** (atomic directory staging/rollback via `dshStageApplication`/`dshPromoteDirectories`: new payload extracted to `X.new-<guid>`, old renamed to `X.old-<guid>`, new promoted to `X`, non-payload user files/subdirs/junctions from the old directory moved into `X`, then `.old-*` removed). Exactly **one** uninstall entry afterwards. |
| Same, explicit path | `new-installer.exe /S /D=X` (`/D=` last, unquoted) | Same in-place upgrade at `X`. |
| Relocate to a different directory `Y` | `new-installer.exe /S /D=Y` | New payload installed at `Y`; old uninstaller runs `/S /KEEP_APP_DATA` (no `--updated`) so **user data (`userData` and Harness home) is kept**, old payload and old path registrations/PATH entry are cleaned, `InstallLocation` and the single uninstall entry point to `Y`. (An empty old directory shell may remain until manually deleted; no payload left inside it.) |
| **Oldest Win7 build** installed to its old default `...\Programs\DeepSeek Harness Win7` | `new-installer.exe /S` | Sees registered `InstallLocation` and upgrades **in place at the registered old default path** — it does **not** create a second parallel install at `...\DeepSeek-Harness-win7`. |
| **First Win7 build** had enabled command PATH registration under the then-shared `HKCU\Software\DeepSeekHarness\Command` `Directory` | Any upgrade installing the new build at that directory | If legacy `Directory` points to `...\resources\runtime\cli\bin` whose install root contains `DeepSeek Harness Win7.exe` (unmistakably a Win7 build, never an official one) and equals current `bin`, `Directory`/`PathWasAbsent`/`RetainedEntries` are migrated into `HKCU\Software\DeepSeekHarnessWin7\Command` and removed from legacy `OwnerKey`; user `Path` entry itself stays intact. |

What upgrades **preserve**:
- Harness home (`~/.dsh-win7` or `DSH_WIN7_HOME`): sessions, credentials, profiles, user instructions — outside `<install>`, never touched by upgrade or uninstall.
- Electron `userData` (`%APPDATA%\DeepSeek Harness Win7`) on upgrades (both in-place and relocation `/KEEP_APP_DATA` upgrades).
- PATH command entry on in-place upgrades (same `bin` path; ownership moved to the isolated Win7 `OwnerKey` if needed).
- Non-payload files, subdirectories and junctions/symlinks you placed inside `<install>` (since 0.1.3): every install writes `.dsh-win7-install-manifest` listing the payload entries it owns; on upgrade, entries the previous installation did not own are moved from the backup directory into the promoted directory (same-name conflicts keep the new payload; legacy installs without a manifest fall back to "absent from the new payload"), and the old directory is removed through a reparse-safe remover that unlinks junctions without traversing their targets. If preservation or cleanup fails, the installer defers deletion and keeps the `.old-*` directory.

What upgrades **replace**: the payload portion of `<install>` (old payload files, including payload entries the new version no longer ships, are removed). If an upgrade's silent preflight finds the app still running, it exits `2` without modifying the installation.

**Q2: Can our Win7 build coexist with an official DeepSeek Harness installed on the same machine? Yes — fully separated product identities.**

| Surface | Official DeepSeek Harness | This Win7 build |
| --- | --- | --- |
| `appId` | `com.deepseek.harness` | `dev.deepseek-harness-win7.app` |
| NSIS `guid` / uninstall key (`HKCU\...\Uninstall\...`) | UUID v5 of official appId | `e0f68cf3-0f6d-54ca-ae26-44167b38c760` (explicitly pinned) |
| Install registry (`InstallLocation`) | `HKCU\Software\<official guid>` | `HKCU\Software\e0f68cf3-0f6d-54ca-ae26-44167b38c760` |
| Main exe / shortcuts / uninstall display name | `DeepSeek Harness.exe` / `DeepSeek Harness` | `DeepSeek Harness Win7.exe` / `DeepSeek Harness Win7` (`DeepSeek Harness Win7.lnk`) |
| Default install dir (fresh install) | `<Programs>\DeepSeek Harness` | `%LOCALAPPDATA%\Programs\DeepSeek-Harness-win7` |
| URL protocol & runtime `setAsDefaultProtocolClient` | `dsh://` (`HKCU\Software\Classes\dsh`) | `dsh-win7://` (`HKCU\Software\Classes\dsh-win7`) — **never** calls `setAsDefaultProtocolClient('dsh')` |
| App User Model ID / single-instance lock | Official AUMID / official `userData` | `dev.deepseek-harness-win7.app` / isolated `userData` (`app.setName` + `app.setPath('userData', ...)` before `main.ts` first reads `userData`) |
| Electron `userData` | Electron default package-name dir (`%APPDATA%\@deepseek-ai\dsh-desktop`) | `%APPDATA%\DeepSeek Harness Win7` (`extraMetadata.productName` also set; `un.CleanData` on Win7 skips `APP_PACKAGE_NAME` removal so official userData is never deleted) |
| Harness home & env override | `~/.dsh`, `$DSH_HOME` | `~/.dsh-win7`, `$DSH_WIN7_HOME` (highest); explicit per-process `$DSH_HOME` honored when different from persistent registry `$DSH_HOME`; ambient registry `$DSH_HOME` ignored |
| Shared agents home & env override | `~/.agents`, `$DSH_AGENTS_HOME` | `~/.agents-win7`, `$DSH_WIN7_AGENTS_HOME` (highest); explicit per-process `$DSH_AGENTS_HOME` differing from persistent registry honored; ambient registry `$DSH_AGENTS_HOME` ignored |
| Child process `DSH_*` env (`childEnv`) | Ambient `DSH_*` scrubbed | `scrubbedParentEnv` scrubs ambient `DSH_*`, then `applyWin7BundledEnv` re-exports isolated `DSH_HOME`/`DSH_AGENTS_HOME` (+ `DSH_WIN7_*`) and bundled PATH; explicit caller `env` entries still honored |
| PATH command `OwnerKey` & mutex | `Software\DeepSeekHarness\Command`, `Global\DeepSeekHarness.Command.<sid>` | `Software\DeepSeekHarnessWin7\Command`, `Global\DeepSeekHarnessWin7.Command.<sid>` |
| Updater cache / installer log dir | `...\@deepseek-aidsh-desktop-updater` | `%LOCALAPPDATA%\DeepSeek-Harness-win7-updater` |

Deliberate, documented boundaries of isolation:
- **Terminal command name `dsh`:** we keep `dsh.cmd` for upstream script compatibility and additionally ship **`dsh-win7.cmd`** at `<install>\dsh-win7.cmd` and beside `dsh.cmd` in `resources\runtime\cli\bin\dsh-win7.cmd` (so enabling the command in our app also puts `dsh-win7` on PATH). If both products' command directories are on `PATH`, bare `dsh` resolves by `PATH` order — use **`dsh-win7`** (or `<install>\dsh-win7.cmd`) to unambiguously run the Win7 build.
- **Project-local files** (`<project>/AGENTS.md`, `<project>/.agents/skills`) follow upstream's per-project cross-tool conventions inside a workspace; only the *global user* instruction/skill roots are isolated (`~/.dsh-win7`, `~/.agents-win7`).
- **No implicit config migration:** installing the Win7 build never imports or overwrites official `~/.dsh`. Copy files yourself if desired.

### Command-line (`dsh` / `dsh-win7`) and Web UI on Windows 7

Use `<install>\dsh-win7.cmd` or `<install>\dsh.cmd` (or `resources\runtime\cli\bin\dsh-win7.cmd` / `dsh.cmd`). They invoke `<install>\DeepSeek Harness Win7.exe` in Electron-as-Node mode (`ELECTRON_RUN_AS_NODE=1`) against packaged `app.asar`, so **they do not need any `node.exe` on your system `PATH`**. Prefer `dsh-win7.cmd` when official `dsh` is also installed on `PATH`.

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

(Note: on Windows, upstream `vitest.config.ts` deliberately excludes `bash-local` and some `subprocess-local` suites such as `spawn.spec.ts`/`terminal.spec.ts` via `windowsUnsupportedTests` — they are POSIX lane tests. Our Windows-specific `bash-local` bundled-path selection and `childEnv` injection are additionally verified directly via `tsx` on source modules, and the pipe terminal handle is tested via `tests/smoke/win7/terminal_probe.mjs` with `DSH_WIN7_FORCE_PIPE_TERMINAL=1` on the host and by `hostprobe` `terminal` step on Win7. `file-applications-windows.spec.ts` can be run both with default `powershell.exe` and with `DSH_WIN7_PWSH_EXE` pointing at bundled `pwsh.exe`. For the Win7 outer-Job containment patch `10-win7/0008`, run `packages/subprocess/win32-process/tests` (all 7 files) plus `packages/subprocess/subprocess-local/tests/windows-job.spec.ts` explicitly with `--project thread-safe --exclude "**/__nonexistent_exclude__/**"` — all **81 tests across 7 files pass** on host, `tsc -b` (including `sandbox-windows-acl`) is clean and `oxlint` reports 0 warnings/0 errors; `probeCurrentTokenJobSupport(api, releaseVersion = os.release())` takes an explicit release string so tests exercise `'6.1.7601'` outer-Job rejection, non-Job acceptance, `IsProcessInJob` failure and `'10.0.22631'` nested-Job behavior without spying on read-only Node ESM builtin namespaces. Upstream `local.spec.ts` is explicitly in upstream's Windows exclusion list; bypassing that exclusion on host yields 31/32 with one pre-existing upstream disposal race failure unrelated to this probe.)

---

## Real Windows 7 verification (`win7 hostprobe`)

Real-machine verification is a **repeatable CLI command**, not a manual checklist. It SSHes to a Windows 7 machine (OpenSSH), uploads the installer, kit DLLs/`kit-smoke.exe` and test scripts, and runs 14 steps (`preconditions`, `install`, `kit-smoke`, `node`, `python`, `pwsh`, `posix`, `office`, `terminal`, `sandbox0`, `cli`, `web`, `gui`, `uninstall`).

**Current status**: the 0.1.4 `build dist` installer (`out/build/deepseek-harness-win7-0.4.1-alpha.1-win-x64-unsigned.exe`, `502,255,300` bytes, sha256 `132348702a42fef0f3ebe3ccc9ae93f57607d57889fc5e5194b18fbcfded8672`, upstream `0.4.1-alpha.1` @ `c66d0951`) passed all local build/packaging gates (`package check` 89 assertions ×2, `win7 graph` 6 chains 0 unresolved, 1362 PEs/13867 imports 0 unhandled, `runcheck` 6/6, `install-check` clean) and the full **14/14 real-Win7 `hostprobe`** (`reports/manual/win7-hostprobe-2026-12-29T16-33-31Z`); the 0.1.3 `build dist` installer (`502,120,722` bytes, sha256 `c53a4003ac3798e852afb22dd62fa849d6e3321f017ad071727a2c84480275a5`) passed all local build/packaging gates (`package check` 89 assertions ×2, `win7 graph` 6 chains 0 unresolved, 1362 PEs/13867 imports 0 unhandled, `runcheck` 6/6, `install-check` clean incl. the `.dsh-win7-install-manifest` assertion) and the full **14/14 real-Win7 `hostprobe`** on Windows 7 SP1 x64 (`reports/manual/win7-hostprobe-2026-12-29T12-36-26Z`); the 0.1.2 `build dist` installer (`502,107,675` bytes, sha256 `fc13faa3f73d0776a2a18c08b6bca3bfa2e287400c476e82b2325d2ffffb9952`) passed all local build/packaging gates (`package check` 89 assertions ×2, `win7 graph` 6 chains 0 unresolved, 1362 PEs/13867 imports 0 unhandled, `runcheck` 6/6, `install-check` clean) and the full **14/14 real-Win7 `hostprobe`** on Windows 7 SP1 x64 (`reports/manual/win7-hostprobe-2026-12-28T09-34-20Z`, including new `sandbox0` and enhanced `posix`/`terminal`); the previous 13-step `hostprobe` matrix also passed twice with installer `b41466baf4d2cef97fa7d313098e8b89e12229268121c4820a748816a56c26f8` (`reports/manual/win7-hostprobe-2026-12-23T07-38-19Z.md`/`.json` and `07-41-41Z`, both `summary: {"ok":true,"passed":13,"total":13}`, `APP_GONE` verified between rounds, visually verified GUI screenshots), and the 0.4.0-rc.1 13-step matrix passed on 2026-12-27 (`win7-hostprobe-2026-12-27T16-01-38Z`); consolidated report `reports/manual/win7-verdict.md`.

Defaults (override via env vars):
- `WIN7_HOST` = `192.168.0.107`, `WIN7_USER` = `azusa` (or `WIN7_HOST=azusa@192.168.0.107`), `WIN7_PORT` = `22`;
- `WIN7_DEST` = `D:\Code\deepseek-harness-win7-test` (must be under `D:\Code\` and contain **no spaces** — enforced in `tools/win7/hostprobe.mjs`).

```sh
# Full flow (reachability -> upload installer & kit & scripts -> all 14 steps -> incremental reports):
node tools/cli.mjs win7 hostprobe --installer D:/dsh-win7-out/<installer>.exe

# Re-run specific steps without re-uploading installer (scripts/kit already on target, or add --with-push to re-upload scripts only):
node tools/cli.mjs win7 hostprobe --steps node,python,pwsh,web
node tools/cli.mjs win7 hostprobe --step python --with-push

# Reachability check only:
node tools/cli.mjs win7 hostprobe reachability
```

**How `hostprobe` proves bare-machine behavior without uninstalling tools from the test PC:**
- Every test child process is started with `PATH=C:\Windows\System32;C:\Windows` only (never containing test-machine `Git`, `Python`, `PowerShell\7`, `node` directories) and isolated `APPDATA`/`LOCALAPPDATA`/`USERPROFILE`/`TEMP`/`HOME`/`DSH_WIN7_HOME` inside `<WIN7_DEST>`, so it cannot borrow preinstalled software or pollute your personal profile.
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

It declares an upstream `llm-pi-ai` `openai-completions` route via `--patch` (no product change) and runs on Win7 with clean `PATH=C:\Windows\System32;C:\Windows` and isolated home via `DSH_WIN7_HOME` (with `DSH_HOME`/`DSH_AGENTS_HOME` deliberately pointing at official-home sentinel directories that must remain uncreated/untouched): silent install → Win7 direct `/v1/models` HTTP 200 → headless exact-token chat (`DSH_WIN7_LLM_OK`) → model file-tool read of a random canary file (canary never in prompt; stdout must equal the random canary) → home isolation assertions (`win7HomeEntries > 0`, official sentinels untouched) → silent uninstall cleanup. Boolean flags `--skip-install` and `--keep-installed` skip install or leave the install in place for debugging.

**Measured status**: passed **two consecutive full runs** on the final installer (`502,388,581` bytes, sha256 `b41466baf4d2cef97fa7d313098e8b89e12229268121c4820a748816a56c26f8`) on real Win7 SP1 x64 against `http://192.168.0.112:8080/v1` (`qwen3.8-flash-next-iq3_s`) — reports `reports/manual/win7-llmprobe-2026-12-23T07-44-40Z.md` and `win7-llmprobe-2026-12-23T07-46-02Z.md`, both `summary.ok=true` with `modelsOk=true chatOk=true toolOk=true homeIsoOk=true` (chat 3,516 ms / 3,603 ms exact `DSH_WIN7_LLM_OK`; random canary tool loop 5,127 ms / 3,544 ms; `win7HomeExists=true` with official `DSH_HOME`/`DSH_AGENTS_HOME` sentinels untouched; clean uninstall `UNINSTALL_APP_LEFT=False` each round). Also verified on the same final installer: `win7 upgradeprobe` **15/15 twice consecutively** (`win7-upgradeprobe-2026-12-23T07-26-42Z` and `win7-upgradeprobe-2026-12-23T07-32-23Z`) and native `windows-job` vs outer-Job `'fallback'` behavior directly on Win7.

### Installer upgrade & official-isolation verification (`win7 upgradeprobe`)

Dedicated real-Windows-7 verification for upgradeability and coexistence with an official installation:

```sh
# Full 15-step matrix + always-run cleanup-sentinels (needs previous Win7 installer for real old->new upgrade tests;
# defaults to .cache/old-installer-340ec249.exe when present, otherwise pass --old-installer <exe>):
node tools/cli.mjs win7 upgradeprobe \
  --installer D:/dsh-win7-out/deepseek-harness-win7-<version>-win-x64-unsigned.exe \
  --old-installer <previous-win7-installer>.exe \
  --base-url http://192.168.0.112:8080/v1 --model qwen3.8-flash-next-iq3_s

# Useful flags: --skip-old (coexistence/isolation/new-build upgrades only), --steps a,b (canonical order subset),
# --no-stop-on-failure (keep running remaining steps after a failure; cleanup-sentinels always runs), --dest D:\Code\...
```

What it verifies on the real Win7 machine over SSH (writing incremental `reports/manual/win7-upgradeprobe-<stamp>.md`/`.json`):
1. **Official traces protected & simulated**: snapshots SHA-256 tree digests and recursive registry values of `~/.dsh`, `HKCU`/`HKLM` `Software\Classes\dsh`, official uninstall key/guid key, official Electron userData (`%APPDATA%\@deepseek-ai\dsh-desktop`), official updater cache, legacy `OwnerKey`, `HKCU\Environment` `Path` (raw value + `REG_SZ`/`REG_EXPAND_SZ` kind via .NET Registry API, never `Set-ItemProperty` which downgrades to `REG_SZ`) and all existing `.lnk` shortcut hashes. Any official item absent on the test machine is created as a clearly marked synthetic sentinel (only after verifying absence), recorded in `owned.json`, and removed at cleanup **only if we created it and its sentinel marker is still intact** — pre-existing items are never written to.
2. **Fresh default install** (no `/D=`) lands at `...\Programs\DeepSeek-Harness-win7`, registers only `dsh-win7`, keeps official traces and `Path` untouched.
3. **Environment/home isolation**: runs a driver inside the installed main exe (`ELECTRON_RUN_AS_NODE=1`) importing the shipped `dsh-home-paths/lib` from ASAR (testing `defaultDshHome`/`defaultAgentsHome`/`resolveDshHome`/`resolveAgentsHome` against poisoned ambient `DSH_HOME`/`DSH_AGENTS_HOME` and `DSH_WIN7_*` overrides) and spawning real `bash.exe` through a real Cordis `LocalSubprocessRuntime` (`childEnv`) to check `$DSH_HOME`/`$DSH_AGENTS_HOME`/`$DSH_WIN7_COMPAT` and explicit env overrides. Then runs **real headless model sessions** (`llm-pi-ai` `--patch` against local OpenAI endpoint) with poisoned ambient `DSH_HOME`/`DSH_AGENTS_HOME` sentinels, asserting exact-token stdout, sessions written under the Win7 home, `~/.dsh` not created and official sentinels hash-unchanged. Also includes `ambient-registry-env`, which temporarily writes persistent user `DSH_HOME`/`DSH_AGENTS_HOME` values into the `HKCU Environment` key (restored to original value and kind in `finally`) and runs real model sessions proving persistent registry `DSH_HOME` is ignored (lands in `~/.dsh-win7` with sentinels untouched) while an explicit per-process `DSH_HOME` differing from registry is honored.
4. **PATH `OwnerKey` & `dsh-win7` command**: drives `command-path.ps1` via bundled `pwsh.exe` with `DSH_WIN7_COMPAT=1` through `inspect → install → remove → install`, checking Win7 `OwnerKey` ownership, exact `Path` restoration on `remove`, and legacy `OwnerKey` non-interference; leaves the entry installed so uninstall later proves uninstall itself removes it.
5. **GUI isolation**: runs `gui_launch.ps1` in Session 1 via Scheduled Task and asserts GUI healthy, isolated `userData` populated, `dsh-win7` protocol still points to our exe, official `dsh` protocol and official userData hashes unchanged (screenshots downloaded locally).
6. **Upgrade matrix**: same-path repeat silent upgrade (user marker kept, manually dropped obsolete file removed, zero `.old-*`/`.new-*` leftovers, one uninstall key); relocation upgrade (`/D=` to a new dir); real previous Win7 installer → new installer upgrade (custom path and legacy `OwnerKey` migration + uninstall restoring `Path` while leaving official `OwnerKey` untouched); previous build's old default directory → new default installer (`/S` without `/D=`) in-place at registered path without duplicating a second install.
7. **Final uninstall & cleanup audit**: verifies payload gone, Win7 uninstall/registry/protocol keys gone, `userData` cleaned, `Path` restored by uninstaller itself, shortcuts **byte-identical to baseline**, all official snapshots unchanged — then removes sentinels we created, deletes `<dest>\upgrade-probe` and verifies it is gone. Always runs `cleanup-sentinels` even if a step fails, and refuses to touch pre-existing default Win7 directories it does not own.

**Measured status (0.1.4)**: the 0.1.4 installer (`502,255,300` bytes, sha256 `132348702a42fef0f3ebe3ccc9ae93f57607d57889fc5e5194b18fbcfded8672`) with the 0.1.3 release installer (`7c5469fc…`) as `--old-installer` passed its first 13 steps on real Win7 SP1 x64 (`preconditions`, `default-install`, `env-isolation`, `ambient-registry-env`, `model-home`, `path-owner`, `gui-isolation`, `repeat-upgrade` `obsoletePayloadGone=True userInsideKept=True junctionTargetKept=True manifest=True stale=0`, `relocate-upgrade`, `uninstall-relocated`, `old-custom-install`, `old-to-new-custom-upgrade` `asarChanged=True newShims=True legacyMigrated=True legacyRestored=True pathKept=True`, `uninstall-upgraded-custom`, `old-default-to-new-default-upgrade` `oldGeneration=modern newInPlaceAtRegisteredPath=True noDuplicateOtherDefault=True`); during `final-uninstall-audit` the test host's SSH service began closing connections before the banner (host-side failure), so the final audit/cleanup will be re-run once the host is back.

**Measured status (0.1.3)**: the 0.1.3 installer (`502,120,722` bytes, sha256 `c53a4003ac3798e852afb22dd62fa849d6e3321f017ad071727a2c84480275a5`) with the real 0.1.2 installer (`fc13faa3…`) as `--old-installer` passed **15/15** on real Win7 SP1 x64 with `cleanupOk=true` and `stagingRemoved=true` — report `reports/manual/win7-upgradeprobe-2026-12-29T12-26-27Z.{md,json}` (model `http://192.168.0.112:8080/v1` `deepseek-v4.1-flash-1214`): `repeat-upgrade` `obsoletePayloadGone=True userInsideKept=True junctionTargetKept=True manifest=True markerKept=True ownerKept=True pathKept=True stale=0`; real legacy 0.1.2 (no manifest) custom-path upgrade `asarChanged=True newShims=True keepOk=True legacyMigrated=True legacyRestored=True pathKept=True`; modern old-default in-place upgrade into the `-win7` default dir with no duplicate dir; `official-audit.json` `officialBaselineMismatches=[]`, `shortcutsIdenticalToBaseline=true`, `pathRestoredByUninstaller=true`, `win7UserDataClean=true`, `payloadLeft=[]`. Separately, upgrading a live real 0.1.2 install (21-file `.dsh-win7`, 86-file `userData`, user file/nested dir/junction inside `<install>`) with the 0.1.3 `/S` installer exited 0 in 14.8 s with `userFileKept=True userNestedKept=True junctionIsReparse=True junctionTargetKept=True manifestPresent=True manifestEntries=11507 homeDigestSame=True userDataDigestSame=True locSame=True unSame=True protoSame=True pathSame=True`. The old-phase is generation-aware (legacy 0.1.0 without shims + old space-containing default dir vs modern 0.1.1+ with shims + `-win7` default dir), so every future release can pass its actual previous installer.

Earlier 0.1.0 installer `b41466baf4d2cef97fa7d313098e8b89e12229268121c4820a748816a56c26f8` (`502,388,581` bytes) with real previous installer `.cache/old-installer-340ec249.exe` (`340ec249…`) passed **15/15 twice consecutively** on real Win7 SP1 x64 with `cleanupOk=true` and `stagingRemoved=true` — run 1 `reports/manual/win7-upgradeprobe-2026-12-23T07-26-42Z.{md,json}` (wall 325.5 s) and strict-mode run 2 `win7-upgradeprobe-2026-12-23T07-32-23Z.{md,json}` (wall 341.7 s), both `official-audit.json` with `officialBaselineMismatches=[]`, `shortcutsIdenticalToBaseline=true`, `pathRestoredByUninstaller=true`, `userDataClean=true`, `payloadLeft=[]`. GUI screenshots visually verified (`maxRenderers=2`, isolated `userData` populated, `dsh-win7` protocol ours, official `dsh` untouched).

If the Windows 7 host is **offline/unreachable**, `hostprobe` touches nothing on that machine: it writes exact TCP + SSH failure evidence (timestamps, commands, exit codes, error codes like `ETIMEDOUT`/`ECONNREFUSED`) to `reports/manual/win7-unreachable-evidence.txt` and appends `win7-reachability-history.log`, exiting non-zero (`ok: false, unreachable: true`). Power on the Win7 machine and re-run `node tools/cli.mjs win7 hostprobe` to execute the matrix.

---

### Side-by-side official (VxKex) vs Win7 (self-contained) coexistence (`win7 coexistprobe`)

On a Windows 7 host that has **VxKex-NEXT installed** (our reference host `azusa@192.168.0.107` has it at `C:\Program Files\VxKex` with `C:\Windows\System32\kexdll.dll`), this probe verifies **real-world side-by-side coexistence** between:
- **Official DeepSeek Harness** — downloaded from the official production URL `https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe` (Authenticode signature verified locally on the build host before upload: signer `Hangzhou DeepSeek Artificial Intelligence Co., Ltd.`, version `0.3.0-rc.4`, sha256 `3fecf421897df50603e2a559ca900212b5274d629ab2621dba8c64478a5d2e0f`). It is installed with VxKex IFEO adaptation on the installer and adapted on Win7 using **VxKex's own native mechanisms without modifying any byte in official's installed files or PE headers**: (a) target-exe VxKex IFEO `UseFilter=1` and a `VxKex_<16hex>` subkey (matching the structure of VxKex-configured apps on the host and VxKex `KxCfgHlp/kxcfgp.c`/`setcfg.c`) with `FilterFullPath` = official exe path, `VerifierDlls = kexdll.dll`, `GlobalFlag = 0x100`, `VerifierFlags = 0x80000000`, `KEX_WinVerSpoof = 4` (Win10), `KEX_StrongVersionSpoof = 0`, `KEX_DisableForChild = 0`; (b) **official desktop shortcut adaptation** — `DeepSeek Harness.lnk` targets the official exe with working dir/icon and `Arguments` = `--disable-direct-composition --disable-gpu-compositing` (Chromium's DirectComposition path leaves an unpainted transparent client area on Win7); (c) official is launched by passing that desktop shortcut to **VxKex's own launcher `VxKexLdr.exe`** — the exact launcher VxKex registers for its right-click VxKex menu (`"VxKexLdr.exe" "%1"` in `KxCfgHlp/ctxmenu.c`), which calls `KexPatchCpiwSubsystemVersionCheck()` (`VxKexLdr/main.c`, `creaproc.c`) so `CreateProcess` accepts official Electron 44's PE `MajorSubsystemVersion = 10.0` (unpatched Win7 `CreateProcess` rejects it with Win32 `193` before IFEO injection can even happen).
- **Our Win7 build** — self-contained inside its own default `...\Programs\DeepSeek-Harness-win7` folder, **without VxKex**, without any IFEO entries for our exes, and without loading `kexdll.dll` or any `\VxKex\` DLL.

```sh
node tools/cli.mjs win7 coexistprobe \
  --installer D:/dsh-win7-out/deepseek-harness-win7-<version>-win-x64-unsigned.exe \
  --official-installer .cache/official/dsh-latest-windows-x64.exe \
  --old-installer .cache/old-installer-340ec249.exe \
  --base-url http://192.168.0.112:8080/v1 --model qwen3.8-flash-next-iq3_s

# Reuse official install already present on Win7 (still re-adapts and re-verifies official shortcut/VxKex launch):
node tools/cli.mjs win7 coexistprobe --skip-official-install
# Optional speed-up on slow links: --reuse-installers caches installers in <dest>\coexist-installer-cache and reuses
# only after remote certutil SHA-256 exact match (default always uploads fresh and verifies byte size).
```

What it checks (9 functional steps + always-run `cleanup-coexist-staging`; reports `reports/manual/win7-coexistprobe-<stamp>.{md,json}`, downloads screenshots to `win7-coexistprobe-<stamp>-files/`):
1. Official installed via VxKex-adapted official installer (tries installer `WinVerSpoof`/`StrongVersionSpoof` candidates and records which succeeded; reuses already-installed official when present); official `DeepSeek Harness.exe` VxKex IFEO applied; desktop shortcut `DeepSeek Harness.lnk` adapted to official exe with `Arguments` `--disable-direct-composition --disable-gpu-compositing`; official launched **via that desktop shortcut through VxKex's `VxKexLdr.exe`** in Session 1 (`schtasks /IT`) trying `(WinVerSpoof, StrongVersionSpoof)` candidates until official runs with **VxKex modules loaded (12 measured from `C:\Program Files\VxKex\Kex64\`), visible window(s), renderers and painted content (`maxDiffRatio > 0.3` vs pre-launch desktop)**; verifies `HKCU\Software\Classes\dsh` `dsh://` command points to official exe. Official install payload and PE bytes are never modified.
2. `official-active-baseline` snapshots official `~/.dsh` home, official `userData` (`%APPDATA%\@deepseek-ai\dsh-desktop` and `%APPDATA%\DeepSeek Harness`), official exe/`app.asar` sha256, official uninstall/install registry keys, official VxKex IFEO recursive values, official desktop shortcut sha256, user `Path` raw value & kind, `HKCU\Environment` `DSH_HOME`/`DSH_AGENTS_HOME` originals and official `dsh` protocol key (after confirming all official processes are closed so hashes cannot race with official writes).
3. Installs our Win7 build to default `/S` (no `/D=`) → lands in `...\DeepSeek-Harness-win7`, our shims present, official full hashes/registry/Path **unchanged**, and **no VxKex IFEO filter exists for our exe**.
4. **Persistent official `DSH_HOME` environment variable test**: temporarily writes `HKCU\Environment` `DSH_HOME` pointing to **official's real `~/.dsh` home** (restored in `finally` and verified exact kind/value) and runs our real local-model headless sessions: ambient official `DSH_HOME` is ignored (home lands in `~/.dsh-win7`) and `DSH_WIN7_HOME` override wins; official real `~/.dsh` tree hashes **unchanged**, exact model tokens returned.
5. **Side-by-side GUI proof**: first runs **our GUI alone via direct `Start-Process` on its `.lnk` (no launcher, no VxKex)** and asserts official home/userData hashes unchanged; then launches **both official (via `VxKexLdr.exe` + its VxKex desktop shortcut) and ours (directly via ours) simultaneously** in Session 1, tiles their windows left/right without overlap, captures two full-screen screenshots, and asserts: official main process has **VxKex modules** loaded (`maxDiffRatio > 0.3` painted window) **and** our GUI main processes have **`win7fixups.dll` from our install, zero VxKex modules and `maxDiffRatio > 0.3`**; `dsh://` still official and `dsh-win7://` ours. Both are closed afterwards and quiescent baseline refreshed.
6. Real Win7 old→new in-place upgrade while official installed → payload replaced, user marker kept, one Win7 uninstall key, official full hashes unchanged.
7. Full silent uninstall of our Win7 build → our dirs, Win7 uninstall/install/protocol keys, our `userData` and our `DeepSeek-Harness-win7-updater` cache all cleaned, `Path` restored by uninstaller itself, official full hashes unchanged; then **re-launches official via its adapted desktop shortcut (through `VxKexLdr.exe`)** and verifies official still starts with VxKex loaded and a painted window. At the end **official remains installed with its VxKex-adapted desktop shortcut (`Arguments` switches kept) and VxKex IFEO**, while probe-created installer IFEO entries and temporary test env values are removed.

**Measured status**: passed **9/9 twice consecutively** in default strict mode on the final installer `b41466ba…` — reports `reports/manual/win7-coexistprobe-2026-12-23T08-34-59Z.{md,json}` (wall 432.8 s) and `win7-coexistprobe-2026-12-23T08-43-40Z.{md,json}` (wall 430.3 s), both with `summary.ok=true`, `cleanupOk=true`, `stagingRemoved=true`, all downloads `ok=true`, and official adaptation succeeding on the **first** candidate `(WinVerSpoof=4, StrongVersionSpoof=0)` on attempt 1 each time. Simultaneous side-by-side GUI metrics (identical in both runs): official GUI main = `1` GUI main, `2` renderers, `1` visible window, **13 VxKex modules loaded**, client pixel-diff `maxDiffRatio=0.9953`; our Win7 GUI main = `1` GUI main, `2` renderers, `1` visible window, **0 VxKex modules**, `win7fixups.dll` from our own install, `maxDiffRatio=0.9972`. Side-by-side screenshots (`win7-coexistprobe-2026-12-23T08-34-59Z-files/coexist-side-by-side-shot-1.png` and round-2 `-shot-2.png` — two windows side by side, two taskbar icons, both painted) and post-uninstall official screenshots were visually verified, and an independent SSH audit confirmed official remains installed with its adapted shortcut and IFEO (`WinVerSpoof=4, StrongVersionSpoof=0`), `dsh://` pointing to official exe, and **zero** remaining Win7 test installs/keys/home/userData/updater/env changes.

## Repository map & documentation

- `upstream.json`, `patches/series`, `patches/`, `overlay/` — declarative patch input (`10-win7` runtime patches ×11, `20-build` build/installer patches ×4 = **15 patches** total, 9 overlay helper files declared in `overlay/ALLOWED_PATHS.json`).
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
- `release.yml` — build-once release pipeline gated by `tools/ci/release-gate.mjs` (upstream new GitHub release / upstream `master` new commit / our `main` new commit; suppresses all builds after a failed build until `main` advances; 30-min schedule poll + push + manual `workflow_dispatch`, never tag push). Runs on `ubuntu-latest` (`decide`) and `windows-2022` (`build-and-release`: NSIS `dist` build, `check`, `package check`, `runcheck`, manifest, REST release creation with tag `v<patch>+upstream-<upstreamVer>`, then post-publish retention pruning to the latest 2 non-draft releases). Optional proxy via repository Actions variable `DSH_WIN7_PROXY` (leave unset for direct GitHub-hosted runner networking).

## License

**MITNC-1.0 (`MIT + NO CLAUDE`, SPDX `LicenseRef-MITNC-1.0`)** — same license as `kimi-code-win7`. `LICENSE` contains both `kimi-code-win7 contributors` and `deepseek-harness-win7 contributors` copyright notices and Section 2's NO CLAUDE exclusion without modification (excluding use by Anthropic, PBC, its affiliates, personnel, crawlers, and training/evaluation pipelines from this Work and substantial portions derived from it).

Upstream DeepSeek Harness code remains **MIT** (`LICENSES/UPSTREAM-MIT.txt`, `Copyright (c) 2026 DeepSeek`). Bundled third-party runtimes keep their own licenses (Electron MIT, PowerShell/.NET MIT, Node MIT, CPython PSF-2.0, Python wheels BSD/MIT/MIT-CMU/Apache-2.0/PSF-2.0 as itemized in `THIRD_PARTY_NOTICES.md`, MinGit GPL-2.0/GPL-3.0/LGPL/MIT mix with Corresponding Source documented in `THIRD_PARTY_NOTICES.md` section 6, LibreOffice MPL-2.0 with bundled `licenses/` and `sources/`, Microsoft UCRT/VC redist under Microsoft's redistributable terms, YY-Thunks MIT, `libgcc` stack probe under GCC Runtime Library Exception). See [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) for full details, exact versions/sha256s and source URLs.
