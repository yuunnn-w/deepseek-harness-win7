# Third-party notices and license attribution

This file covers both the source components of this repository and the third-party components bundled inside the Windows installers/packages built by it. For the project's own license see `LICENSE` and `NOTICE`. All sha256 values below are the exact values pinned and verified by `vendor/manifest.json`, `config/toolchain.json`, `config/redist-manifest.json` and upstream `scripts/primary-runtime/lock.json`.

## 1. License scope and flow-down (MITNC-1.0)

This repository's own work — `patches/`, `overlay/`, `compat/`, `tools/`, `config/`, `tests/`, `docs/`, `Makefile` and CI/release metadata — is licensed under **MIT + NO CLAUDE License (`MITNC-1.0`, SPDX `LicenseRef-MITNC-1.0`)**, the same license as `kimi-code-win7`. The full text is in `LICENSE`. In particular:

- **Section 1 (NOTICE AND FLOW-DOWN)** and **Section 2 (NO CLAUDE EXCLUSION)** apply to this Work and to substantial portions derived from it or from `kimi-code-win7`: copyright notices of both copyright holders are retained in `LICENSE`, and Section 2 is included verbatim in every copy or substantial portion.
- The upstream DeepSeek Harness source remains under its own **MIT** license (`LICENSES/UPSTREAM-MIT.txt`, upstream root `LICENSE`). Upstream source is never committed into this repository; `patches/` and `overlay/` transform it at build time. Including upstream MIT code alongside MITNC-1.0 additions in a built installer does not relicense upstream MIT code under MITNC-1.0; conversely, recipients of a built artifact that incorporates MITNC-1.0 additions must respect MITNC-1.0 Section 2 with respect to those MITNC-covered portions of the Work.
- Third-party runtimes and libraries bundled inside the installer remain under their respective original licenses listed below. None of their permissive/copyleft terms is replaced by MITNC-1.0.

## 2. Derived from `kimi-code-win7` (MITNC-1.0)

Derived components and design come from:

- Project: **kimi-code-win7** — `https://github.com/yuunnn-w/kimi-code-win7`
- Copyright: `Copyright (c) 2026 kimi-code-win7 contributors`
- License: **MITNC-1.0** (`LICENSE` in this repository is that license text with `deepseek-harness-win7 contributors` added per Section 1).

Substantial portions derived from `kimi-code-win7` and adapted here:

- `compat/src/win7fixups.c` (base C shim set, `KIM_REAL` delegation pattern, naming originally `KIMI_KIT_EMULATE_ONLY` renamed to `DSH_WIN7_KIT_EMULATE_ONLY`, self-version exports renamed to `DshCompatVersion`/`DshCompatGetVersion`, plus new DSH-specific symbols such as `Pss*`, `CopyFile2`, `PathCchCombineEx`/`SkipRoot`, `LoadLibraryExW`/`A` wrapper, XState `Rtl*` wrappers and additional `PathCch*`/DPI/package stubs), `compat/tests/kit-smoke.c` and `compat/tests/win7-exitcode.c`.
- PE rewriting and inspection pipeline: `tools/lib/pe.mjs`, `tools/win7/relink.mjs`, `tools/win7/shimimports.mjs`, `tools/win7/procprng.mjs`, `tools/win7/lookup.mjs`, `tools/win7/useragent.mjs`, `tools/win7/imports.mjs`, `tools/win7/graph.mjs`, `tools/win7/symbols.mjs`, `tools/win7/runcheck.mjs`, `tools/win7/subsystem.mjs`, `tools/win7/inspect.mjs`.
- Kit build/smoke tooling: `tools/kit/build.mjs`, `tools/kit/smoke.mjs`, `tools/kit/install.mjs` structure; PE forwarder and `win7-missing.json` inventory approach.
- Repo/patch/overlay/audit/CI tooling and layout: `tools/lib/{fsx,patchset,series,overlay,upstream,scanner,asar,zip,git,paths}.mjs` (where retained), `tools/patch/{lint,reroll,verify}.mjs`, `tools/overlay/check.mjs`, `tools/audit/surface.mjs`, `tools/check.mjs`, `tools/build/run.mjs` recipe model, `tools/work/prepare.mjs`, `Makefile` verb structure and workflow/job decomposition.

Modifications by `deepseek-harness-win7 contributors`: rewritten for DeepSeek Harness packaging, primary-runtime/CPython/LibreOffice/MinGit integration, complete app-local api-set forwarders with Windows-7-host forwarding, `staticOrdinals` INT rewriting, `LoadLibraryExW` search-flag/user-dir loader, XState wrappers via Win7 `ntdll` `Rtl*`, `Pss*` snapshots for `os.getppid()`, `CopyFile2` HRESULT wrapper, `PathCchCombineEx`/`PathCchSkipRoot`, venv template exclusion, cross-directory `shipped-dll` handling, real Win7 probe matrix and bundled single-directory runtime architecture.

## 3. Upstream DeepSeek Harness (`dsh`)

- Source: `https://github.com/deepseek-ai/deepseek-harness`
- Pinned commit: `a27af8b2726eccfcbdbffc1c79b5100248bb81bc` (branch `master`, package version `0.4.0-rc.1`)
- License: **MIT** — `Copyright (c) 2026 DeepSeek` (full verbatim text in `LICENSES/UPSTREAM-MIT.txt`; upstream repository `LICENSE`).
- Upstream's own aggregated third-party notice file: upstream root `THIRD_PARTY_NOTICES.md`. Each workspace package's own `LICENSE` file is included in its npm tarball and packaged runtime (`apps/desktop` runs upstream `verify-dsh-package-licenses` and `verifyDesktopRuntime` integrity checks).

## 4. Electron 44.11.5 (includes Node.js 24.22.3 and Chromium)

- Upstream Electron: `https://github.com/electron/electron` — release `v44.11.5` (`electron-v44.11.5-win32-x64.zip`, sha256 `2938040ee81382bb8a99954425a316fee17f23d55f5be0ef413275f7e793c8af`).
- License: **MIT** (`Copyright (c) Electron contributors`, `Copyright (c) GitHub Inc.`). Electron's own `LICENSE` and `LICENSES.chromium.html` (Chromium BSD-style and bundled third-party component licenses) are shipped next to the packaged Electron executable by electron-builder (`win-unpacked`).
- Embedded Node.js `24.22.3` inside Electron: **MIT** (`Copyright Node.js contributors`), plus Node's bundled dependency notices (V8 BSD, libuv MIT, OpenSSL Apache-2.0, etc. — Electron's `LICENSES.chromium.html` / upstream Electron distribution notices apply).
- Binary modifications by this project: `tools/runtime/prepare-electron.mjs` and `win7 apply` apply PE import descriptor re-attribution (`shimimports`), reviewed `relink` substitutions, Chromium `ProcessPrng` and `GetHostNameW` dynamic lookup retargeting, and User-Agent pre-WIN10 `NOTREACHED` branch patch. Electron `LICENSE` / `LICENSES.chromium.html` are not altered. Upstream source corresponding to unmodified Electron binary is `https://github.com/electron/electron/tree/v44.11.5` and Chromium tag linked by that release; our binary transformations are fully specified by the source scripts in this repository (`tools/win7/*.mjs`, `tools/runtime/prepare-electron.mjs`, `config/win7-missing.json`).

## 5. Portable PowerShell 7.2.24 LTS

- Upstream: `https://github.com/PowerShell/PowerShell` release `v7.2.24` (`PowerShell-7.2.24-win-x64.zip`, sha256 `a1ccb6d8ad52f917470a136c3752af4465f261bcbe570cf44f52aa69ae6e867e`).
- License: **MIT** — `Copyright (c) Microsoft Corporation`. The official zip's `LICENSE.txt` and `ThirdPartyNotices.txt` are shipped **unmodified and byte-identical** in `resources/runtime/pwsh/`.
- Bundled .NET 7 runtime and libraries in that zip: **MIT** (and their respective third-party notices in `ThirdPartyNotices.txt`).
- Why version 7.2.24: PowerShell 7.3+ runs on .NET 7+, and Microsoft removed Windows 7 support from .NET 7. PowerShell 7.2 LTS is the highest upstream PowerShell version that runs on Windows 7 SP1. It is staged app-locally (never installed by MSI into `C:\Program Files\PowerShell`, never replacing system PowerShell, single copy inside install directory) with its own app-local UCRT DLLs from Microsoft, and `win7 apply` deliberately **does not modify** these pristine Microsoft-signed files (`config/win7-exclusions.json`).

## 6. Git for Windows MinGit 2.56.1.2 (bundled bash / GNU userland / Git / msys2-runtime)

- Upstream: `https://github.com/git-for-windows/git` release tag **`v2.56.1.windows.2`**, file `MinGit-2.56.1.2-64-bit.zip` (non-busybox x64 zip), sha256 `e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28`.
- Additional GNU coreutils 9.0 tools omitted by the minimal MinGit bundle (`usr/bin/base64.exe`, `usr/bin/sha256sum.exe`) are taken from the **same Git for Windows release** file `PortableGit-2.56.1.2-64-bit.7z.exe`, sha256 `61c3b2828a05e801c8b0f70abfd6df3d8af8c25dfd117d96aadb28f6f326f391`, and staged into `resources/runtime/posix/usr/bin/` by `stage-posix`; they are GPL-3.0-or-later GNU coreutils binaries from the same upstream build as the rest of MinGit's coreutils.
- Why MinGit 2.56.1.2: chosen explicitly **over** older MinGit 2.46 so agents get **GNU bash 5.3.20**, **GNU coreutils 9.0**, **sed 4.10**, **grep 3.12**, **GNU Awk 5.4.2** and **Git 2.56.1.windows.2** (modern builtins, options and regex features). Compatibility is absorbed by the PE/kit layer rather than by shipping 2023-era shells.

### Component licenses inside MinGit

Git for Windows combines permissive and GPL/LGPL-licensed packages. The following are shipped **unmodified in license text** in `resources/runtime/posix/`:

- Root `LICENSE.txt` (full verbatim GNU General Public License Version 2 text and Git's version note) plus top-level `COPYING.GPL-3.0.txt` (verbatim copy of MinGit's `usr/share/licenses/gcc-libs/COPYING3`, added by `stage-posix` for convenient top-level access to the full GPL-3.0 text) and `usr/share/licenses/gcc-libs/COPYING3` / `ucrt64/share/licenses/libgcc/COPYING3` and additional `COPYING`/`COPYING.LIB` texts under `share/licenses`;
- `usr/share/licenses/` (verified present packages: `gcc-libs`, `libopenssl`, `libsqlite`, `ncurses`, `openssh`, `zlib`);
- `ucrt64/share/licenses/` (`brotli`, `curl`, `docx2txt-rs`, `expat`, `gettext-runtime`, `libffi`, `libgcc`, `libiconv`, `libpsl`, `libssh2`, `libstdc++`, `libtasn1`, `libunistring`, `libwinpthread`, `nghttp2`, `openssl`, `pcre2`, `zlib`, `zstd`);
- `ucrt64/doc/git-credential-manager/LICENSE` (Git Credential Manager: **MIT**).

Per-component license families:

| Component | License family |
| --- | --- |
| Git (`git.exe` and subcommands) | **GPL-2.0-only** (full verbatim GNU General Public License Version 2 text plus Linus Torvalds's version note is shipped in MinGit root `LICENSE.txt`, 360 lines, inside `resources/runtime/posix/LICENSE.txt`) |
| GNU bash 5.3.20 | **GPL-3.0-or-later** |
| GNU coreutils 9.0, GNU sed 4.10, GNU grep 3.12, GNU awk 5.4.2 | **GPL-3.0-or-later** (gawk also under GPL-3.0-or-later) |
| `msys-2.0.dll` (`msys2-runtime` **3.6.12**, build git commit `d25c02bd8bbfef7da4b42eab6f0834bcb9d9343e`) | **GPL-3.0-or-later** with the MSYS2/Cygwin runtime linking exceptions as stated by upstream in source headers and bundled notices |
| Git Credential Manager (`ucrt64/bin/git-credential-manager.exe`) | **MIT** (`ucrt64/doc/git-credential-manager/LICENSE`) |
| OpenSSL (`libssl`/`libcrypto`/`libopenssl`) | **Apache-2.0** |
| curl, libssh2, nghttp2, brotli, expat, libpsl, zlib, zstd, pcre2, libffi, ncurses, libwinpthread, gettext/libiconv/libtasn1/libunistring | Permissive (MIT/X11, BSD, zlib, LGPL-2.1+ with exceptions as stated in each component's directory under `share/licenses`) |
| `libgcc`/`libstdc++` (`gcc-libs`) | **GPL-3.0-or-later WITH GCC Runtime Library Exception** (static/shared exception permits linking into non-GPL executables) |
| SQLite (`libsqlite` / `sqlite3` amalgamation) | Public domain (upstream SQLite dedication) |

### Binary modifications disclosure and Corresponding Source (GPL compliance)

Modifications made by `stage-posix` / `win7 apply` to MinGit files:

1. Three **byte-identical file copies** to provide canonical `bash` names MinGit omits: `usr/bin/sh.exe` copied to `usr/bin/bash.exe` and `bin/bash.exe` (`argv[0]` selects bash behavior — no binary patch involved in those copies; `sh.exe` itself is unchanged in place).
2. Additions of new files: `win7fixups.dll`, `api-ms-*.dll` forwarder DLLs, Microsoft UCRT/VC redist DLLs (in executable directories), `COPYING.GPL-3.0.txt` (a verbatim copy of MinGit's own `usr/share/licenses/gcc-libs/COPYING3`), `usr/bin/base64.exe` and `usr/bin/sha256sum.exe` (unmodified GNU coreutils 9.0 binaries from the matching PortableGit 2.56.1.2 archive, then passed through the same deterministic PE pass as other MinGit x64 binaries), and `posix-runtime.json` metadata.
3. Deterministic PE import-table adaptations on x64 PE files (`win7 apply`, `tools/win7/apply.mjs`):
   - `relink` (`tools/win7/relink.mjs`): in-place import name substitution with a shorter symbol name exported by the **same** Win7 system DLL, only for reviewed argument-compatible pairs (`IN_PLACE_SAFE`).
   - `shimimports` (`tools/win7/shimimports.mjs`): rewriting `IMAGE_IMPORT_DESCRIPTOR.Name` to `win7fixups.dll` when a descriptor contains kit-handled or Win7-unresolvable symbols; placing `win7fixups.dll` or target Win7 DLL name strings in unused zero tail space of sections; converting mapped static ordinal imports (`staticOrdinals`) into by-name `IMAGE_IMPORT_BY_NAME` records in the INT table without moving IAT addresses.
   - In-memory binary site patches (`procprng.mjs` / `lookup.mjs` / `useragent.mjs`) where matching Chromium/`GetProcAddress` code byte patterns exist (none alter copyright strings or license text).

No MinGit executable or DLL's embedded license/copyright strings were removed or modified, and `LICENSE.txt` / `share/licenses` trees are never pruned.

**Corresponding Source for the MinGit modifications (GPL-2.0 §3 / GPL-3.0 §6 corresponding source and written offer):**

Our PE binary modifications are not opaque: they are generated by source-code scripts distributed in full in this repository. Anyone receiving a binary from us also receives (or can immediately obtain from the same project repository/release URL):

1. **Complete build and transformation source scripts** (preferred form of the modification, machine-readable source): `tools/win7/apply.mjs`, `relink.mjs`, `shimimports.mjs`, `procprng.mjs`, `lookup.mjs`, `useragent.mjs`, `symbols.mjs`, `tools/lib/pe.mjs`, `win7table.mjs`, `tools/kit/build.mjs`, `tools/runtime/stage-posix.mjs`, `config/win7-missing.json`, `config/win7-exclusions.json` and `compat/src/win7fixups.c` (for building `win7fixups.dll` with MinGW-w64 GCC). Running `win7 apply --dir <extracted-posix>` regenerates the exact modified binaries from the pristine archive.
2. **Unmodified upstream MinGit source archive** (`MinGit-2.56.1.2-64-bit.zip`, exact URL and sha256 above; `https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/MinGit-2.56.1.2-64-bit.zip` — verified downloadable and sha256-pinned) plus the matching `PortableGit-2.56.1.2-64-bit.7z.exe` (`https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/PortableGit-2.56.1.2-64-bit.7z.exe`, sha256 `61c3b2828a05e801c8b0f70abfd6df3d8af8c25dfd117d96aadb28f6f326f391`) for `base64.exe`/`sha256sum.exe`.
3. **Upstream source code of the modified GPL components** at the exact pinned upstream versions (URLs verified HTTP 200 via HTTPS):
   - Git for Windows `v2.56.1.windows.2` source tarball: `https://codeload.github.com/git-for-windows/git/tar.gz/refs/tags/v2.56.1.windows.2` (`https://github.com/git-for-windows/git/tree/v2.56.1.windows.2`); build scripts submodule `.gitmodules` of that tag points at msys2/MinGW package sources.
   - MSYS2 runtime source at the exact build commit embedded in `msys-2.0.dll`: `https://codeload.github.com/git-for-windows/msys2-runtime/tar.gz/d25c02bd8bbfef7da4b42eab6f0834bcb9d9343e` (`https://github.com/git-for-windows/msys2-runtime/commit/d25c02bd8bbfef7da4b42eab6f0834bcb9d9343e`, version `3.6.12-d25c02bd8bbfef7da4b42eab6f0834bcb9d9343e`).
   - All other bundled packages' corresponding source versions and package recipes are tracked by Git for Windows `v2.56.1.windows.2` SDK / package lock files (`git-for-windows/build-extra` and MSYS2 package repositories at `https://github.com/msys2/MSYS2-packages` and `https://github.com/msys2/MINGW-packages`), reachable from the tag above; exact build instructions are in `docs/win7-compat.md` ("Reproducing bundled MinGit PE changes from source").

We commit to keeping these source locations available for at least three years from any public binary release of this project and to providing the corresponding source archive upon request through this repository's issue tracker, at no charge beyond reasonable media/distribution cost (and at zero cost for electronic download from the release page). `stage-posix` and `win7 apply` reproduce the modified PE files deterministically from source and the pinned upstream zip.

## 7. Microsoft Universal CRT and Visual C++ Runtime (app-local redistributables)

Files pinned and sha256-verified in `config/redist-manifest.json` and staged app-locally (never into `System32`):

- **UCRT 10.0.19041.0** from Windows 10 SDK Redist `Redist/10.0.19041.0/ucrt/DLLs/x64/`: `ucrtbase.dll` plus 15 `api-ms-win-crt-*` stub DLLs. License: Microsoft Windows SDK / Universal CRT redistributable terms (`Copyright (c) Microsoft Corporation`). Redistributed app-locally specifically to support Windows versions prior to Windows 10 (including Windows 7 without KB2999226), as Microsoft's app-local UCRT deployment model permits.
- **Visual C++ 2022 runtime 14.44.35112** from Visual Studio 2022 Redist `VC/Redist/MSVC/14.44.35112/x64/Microsoft.VC143.CRT`: `msvcp140.dll`, `msvcp140_1.dll`, `msvcp140_2.dll`, `msvcp140_atomic_wait.dll`, `msvcp140_codecvt_ids.dll`, `vcruntime140.dll`, `vcruntime140_1.dll`, `concrt140.dll` (exact set and sha256 in `config/redist-manifest.json`). License: Microsoft Visual Studio 2022 redistributable terms (`Copyright (c) Microsoft Corporation`).
- These DLLs are copied unmodified from Microsoft's SDK/VS Redist directories into `vendor/win7-redist/` (sha256-checked), then passed through `win7 apply` for Win7 PE import compatibility (documented PE import-table metadata adjustment only; no Microsoft DLL is placed in System32 by this project). Redist files already present in a destination directory (such as PowerShell's own bundled UCRT) are **never** overwritten by `apply`.

## 8. CPython 3.12.14, its wheels and Python packages

- CPython runtime: **`3.12.14`** from Astral `python-build-standalone` release `20260901` (`cpython-3.12.14+20260901-x86_64-pc-windows-msvc-install_only_stripped.tar.gz`, sha256 `7c45c9622400d578709a9b2cddbe8124cc21d382409d9f13406d706d28e31b14` — from `scripts/primary-runtime/lock.json` `win-x64` target).
  - Python standard library and interpreter: **PSF License (`PSF-2.0`)** — full text shipped in `dependencies/python/LICENSE.txt` inside the package.
  - Python's bundled OpenSSL (`OpenSSL 3.5.8`, verified via `ssl.OPENSSL_VERSION`): **Apache-2.0**. SQLite: **Public domain**. `python-build-standalone` packaging/build scripts: MIT (Gregory Szorc / Astral), itself not shipped at runtime.
- Node binary in `primary-runtime/dependencies/node/bin/node.exe` (`24.22.3`, sha256 `e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f` from `nodejs.org`): **MIT** (`LICENSE` file staged beside Node in `dependencies/node/` by upstream `prepare.ts` — line 87 comment confirms `bin/node and LICENSE` destination) plus Node's bundled third-party notices. PE-patched by `win7 apply` for Win7 API imports; upstream source `https://github.com/nodejs/node/tree/v24.22.3` and our PE transform scripts in this repo.

All Python packages below are installed from upstream `lock.json` sha256-pinned wheels, keeping their `.dist-info` directories, `METADATA`, `LICENSE*` files and `licenses/` directories. License strings below were read directly from each installed wheel's `METADATA`/`Classifier` fields:

| Package | Pinned version | Verified license |
| --- | --- | --- |
| `numpy` | `2.3.5` | BSD 3-Clause (`License` classifier BSD License, `LICENSE.txt` in dist-info; bundled OpenBLAS/lapack notices in `numpy` `LICENSE.txt`) |
| `pandas` | `3.0.1` | `BSD 3-Clause License` (`LICENSE` in dist-info) |
| `pillow` | `12.3.0` | `MIT-CMU` (`License-Expression: MIT-CMU`, `licenses/` in dist-info; bundles libjpeg/zlib/libpng/freetype notices under `licenses/`) |
| `lxml` | `6.1.3` | `BSD-3-Clause` (`License: BSD-3-Clause`, `licenses/` in dist-info; bundled libxml2/libxslt MIT notices included there) |
| `python-dateutil` | `2.9.0.post0` | Dual License: BSD-3-Clause or Apache-2.0 (`License: Dual License` + both classifiers; `LICENSE` in dist-info) |
| `six` | `1.17.0` | MIT (`LICENSE` in dist-info) |
| `tzdata` | `2025.2` | Apache-2.0 (`License: Apache-2.0`, `licenses/` in dist-info; IANA tz database public domain) |
| `python-docx` | `1.2.0` | MIT (`License: MIT` + MIT classifier, `licenses/` in dist-info) |
| `python-pptx` | `1.0.2` | MIT (`LICENSE` in dist-info) |
| `openpyxl` | `3.1.5` | MIT (MIT classifier) |
| `et_xmlfile` | `2.0.0` | MIT (MIT classifier) |
| `XlsxWriter` | `3.2.9` | BSD-2-Clause (`LICENSE.txt` in dist-info, BSD License classifier) |
| `pypdf` | `6.21.4` | `BSD-3-Clause` (`License-Expression: BSD-3-Clause`, `licenses/` in dist-info) |
| `typing_extensions` | `4.16.0` | `PSF-2.0` (`License-Expression: PSF-2.0`, `licenses/` in dist-info) |
| `pip` (bundled in primary runtime) | `26.2.1` | `MIT` (`License-Expression: MIT`, `licenses/` in dist-info; pip's vendored third-party notices in `pip/_vendor/vendor.txt`) |
| `pnpm` (bundled in primary runtime) | `11.28.5` (upstream `lock.json` pinned) | MIT (`Copyright (c) pnpm contributors`, `LICENSE` shipped in `dependencies/pnpm/`) |

Python native extensions (`.pyd` and `.dll`) in `primary-runtime` are processed by `win7 apply` (PE import metadata adaptation only). Their license files are unmodified.

## 9. LibreOffice engine (`@deepseek-ai/libreoffice-kit-win32-x64`)

- Shipped package: `@deepseek-ai/libreoffice-kit-win32-x64` (`0.2.4`, upstream `libreoffice-kit` JS wrapper `0.2.5`, declared upstream dependencies from `work` `package.json`/npm registry; package repository `https://github.com/deepseek-ai/dsh-libreoffice-kit`).
- License of the LibreOffice engine (`dsoffice.exe` and LibreOffice program resources): **MPL-2.0** (LibreOffice is dual-licensed under upstream's terms; this package carries `licenses/LibreOffice-MPL-2.0.txt`), plus `licenses/LibreOffice-third-party.html` (third-party library licenses bundled with LibreOffice) and `licenses/DeepSeek-Harness-MIT.txt` (DeepSeek's packaging code, MIT).
- Both `licenses/` and `sources/` directories ship unmodified inside the package (upstream `libreoffice-kit-win32-x64` includes `sources/` with LibreOffice source packages/patches; verified directory listing `['bin', 'licenses', 'package.json', 'prebuilds.json', 'program', 'sources']`). Upstream `desktopRuntimeFileExclusion` (`runtime-file-policy.ts`) does **not** exclude `licenses/` or `sources/` for the selected engine, so they remain in the packaged runtime, and upstream `verifyDesktopRuntime` hashes them.
- Local modification disclosure: `dsoffice.exe` has its PE import descriptors adapted for Win7 exports via `win7 apply` (import names/descriptors only — no copyright strings or license texts changed). Corresponding source for our binary modifications is the deterministic source scripts in this repository (`tools/win7/*.mjs` and `config/win7-missing.json`) plus the unmodified upstream engine archive/lock. Upstream LibreOffice source is `https://gerrit.libreoffice.org/core` (and the `sources/` content bundled in the package); engine build repo is `https://github.com/deepseek-ai/dsh-libreoffice-kit`.
- Under MPL-2.0 §3.3 source code form availability: recipients can obtain the source code form of the Covered Software (LibreOffice Covered Software) from the package's `sources/` directory / upstream repository URLs above without charge via electronic download from the same project/release distribution location.

## 10. Build-time tools and static link components

- **YY-Thunks** (`Chuyu-Team/YY-Thunks` `v1.2.1` `YY-Thunks-Objs.zip`, sha256 `36b6cf1f8f9ac0d05863140d20d8ca70a796775e520fed2842667b517a867f52`, declared MIT in `vendor/manifest.json`):
  - Used on the **build host only** for Windows `6.1.7600`/`6.2.9200`/`10.0.10240` export dump tables (`vendor/yy-thunks/Config/x64/`) and optional second-opinion `YY.Depends.Analyzer.exe` (not shipped in our installer).
  - `objs/x86/YY_Thunks_for_Win7.obj` **is statically linked** into the x86 installer helper `window-frame.dll` (`prepare-windows-installer.ps1` links `DSH_WIN7_YY_OBJ_X86` under `/MT`). YY-Thunks is MIT licensed (`Copyright (c) 2018 Chuyu-Team` — full verbatim MIT text reproduced in Appendix A below). This patch project's complete `THIRD_PARTY_NOTICES.md` (including that verbatim YY-Thunks MIT notice and the GCC Runtime Library Exception / MinGW-w64 notices below) is itself shipped inside the installed application as `DSH-WIN7-THIRD_PARTY_NOTICES.txt` (both at `<install>` root and under `resources/win7-kit/`, enforced by `package-assertions.json`), so binary copies distributed inside the installer carry the required notices with them. YY-Thunks is a compatibility shim library (not GPL) and its static link is license-compatible with the installer components.
- **MinGW-w64 GCC (w64devkit / MSYS2 gcc)** — compiler used only to build `win7fixups.dll` (and `kit-smoke.exe` which is test-only and never shipped in installers — verify `beforePack` copies only `.dll` from `compat/out`, so `kit-smoke.exe` is **never** bundled). `win7fixups.dll` uses `-nostdlib` (so no MinGW CRT startup/runtime objects are linked) and links `-lgcc` solely for `___chkstk_ms` stack probing, which is covered by the **GCC Runtime Library Exception v3.1** (permits linking into non-GPL binaries without GPL obligation — verbatim text in Appendix B below). mingw-w64 headers and import libraries are largely public domain (`DISCLAIMER.PD`) with some permissively licensed parts; the full MinGW-w64 runtime binary-distribution notices from w64devkit `COPYING.MinGW-w64-runtime.txt` are also reproduced verbatim in Appendix C below for completeness.
- **NSIS (via electron-builder)**: NSIS 3.x license is permissive (zlib/libpng-style license plus special exception for distributables; NSIS runtime library license explicitly permits distributing compiled installers under your chosen terms, including closed/proprietary terms). Upstream's custom NSIS scripts (`installer.nsh`, `uninstall.nsh`, `window-frame.cpp`) remain upstream MIT (plus our MITNC-1.0 patch changes).

---

### Reproducing / verifying hashes

Every archive and redist DLL above has its sha256 recorded in machine-readable form inside this repository (`vendor/manifest.json`, `config/toolchain.json`, `config/redist-manifest.json`, upstream `scripts/primary-runtime/lock.json`) and verified on download or staging. `tools/release/prepare.mjs` embeds `compat/out/manifest.json` (kit DLL manifest) into `dist/release-meta.json` for every release build.


---

## Appendices: verbatim license notices for statically linked components (shipped inside `<install>/DSH-WIN7-THIRD_PARTY_NOTICES.txt`)

This file is copied verbatim into the packaged application (at `<install>/DSH-WIN7-THIRD_PARTY_NOTICES.txt` and `<install>/resources/win7-kit/DSH-WIN7-THIRD_PARTY_NOTICES.txt`) by `electron-builder.config.mjs` `beforePack`, alongside upstream's aggregated `UPSTREAM-THIRD_PARTY_NOTICES.txt`, Electron's `LICENSE.electron.txt` and `LICENSES.chromium.html`, PowerShell's `LICENSE.txt`/`ThirdPartyNotices.txt`, CPython's `LICENSE.txt`, MinGit's `LICENSE.txt`/`COPYING.GPL-3.0.txt`/`usr/share/licenses/`, and LibreOffice's `licenses/`/`sources/`.

### Appendix A — YY-Thunks MIT License (`https://github.com/Chuyu-Team/YY-Thunks` `v1.2.1` `LICENSE`)

```text
MIT License

Copyright (c) 2018 Chuyu-Team

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Appendix B — GCC Runtime Library Exception Version 3.1 (`libgcc` `___chkstk_ms` static link exception)

```text
GCC RUNTIME LIBRARY EXCEPTION

Version 3.1, 31 March 2009

Copyright (C) 2009 Free Software Foundation, Inc. <http://fsf.org/>

Everyone is permitted to copy and distribute verbatim copies of this
license document, but changing it is not allowed.

This GCC Runtime Library Exception ("Exception") is an additional
permission under section 7 of the GNU General Public License, version
3 ("GPLv3"). It applies to a given file (the "Runtime Library") that
bears a notice placed by the copyright holder of the file stating that
the file is governed by GPLv3 along with this Exception.

When you use GCC to compile a program, GCC may combine portions of
certain GCC header files and runtime libraries with the compiled
program. The purpose of this Exception is to allow compilation of
non-GPL (including proprietary) programs to use, in this way, the
header files and runtime libraries covered by this Exception.

0. Definitions.

A file is an "Independent Module" if it either requires the Runtime
Library for execution after a Compilation Process, or makes use of an
interface provided by the Runtime Library, but is not otherwise based
on the Runtime Library.

"GCC" means a version of the GNU Compiler Collection, with or without
modifications, governed by version 3 (or a specified later version) of
the GNU General Public License (GPL) with the option of using any
subsequent versions published by the FSF.

"GPL-compatible Software" is software whose conditions of propagation,
modification and use would permit combination with GCC in accord with
the license of GCC.

"Target Code" refers to output from any compiler for a real or virtual
target processor architecture, in executable form or suitable for
input to an assembler, loader, linker and/or execution
phase. Notwithstanding that, Target Code does not include data in any
format that is used as a compiler intermediate representation, or used
for producing a compiler intermediate representation.

The "Compilation Process" transforms code entirely represented in
non-intermediate languages designed for human-written code, and/or in
Java Virtual Machine byte code, into Target Code. Thus, for example,
use of source code generators and preprocessors need not be considered
part of the Compilation Process, since the Compilation Process can be
understood as starting with the output of the generators or
preprocessors.

A Compilation Process is "Eligible" if it is done using GCC, alone or
with other GPL-compatible software, or if it is done without using any
work based on GCC. For example, using non-GPL-compatible Software to
optimize any GCC intermediate representations would not qualify as an
Eligible Compilation Process.

1. Grant of Additional Permission.

You have permission to propagate a work of Target Code formed by
combining the Runtime Library with Independent Modules, even if such
propagation would otherwise violate the terms of GPLv3, provided that
all Target Code was generated by Eligible Compilation Processes. You
may then convey such a combination under terms of your choice,
consistent with the licensing of the Independent Modules.

2. No Weakening of GCC Copyleft.

The availability of this Exception does not imply any general
presumption that third-party software is unaffected by the copyleft
requirements of the license of GCC.
```

### Appendix C — MinGW-w64 runtime binary distribution notices (`COPYING.MinGW-w64-runtime.txt` from w64devkit; included for completeness)

```text
MinGW-w64 runtime licensing
***************************

This program or library was built using MinGW-w64 and statically
linked against the MinGW-w64 runtime. Some parts of the runtime
are under licenses which require that the copyright and license
notices are included when distributing the code in binary form.
These notices are listed below.


========================
Overall copyright notice
========================

Copyright (c) 2009, 2010, 2011, 2012, 2013 by the mingw-w64 project

This license has been certified as open source. It has also been designated
as GPL compatible by the Free Software Foundation (FSF).

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

   1. Redistributions in source code must retain the accompanying copyright
      notice, this list of conditions, and the following disclaimer.
   2. Redistributions in binary form must reproduce the accompanying
      copyright notice, this list of conditions, and the following disclaimer
      in the documentation and/or other materials provided with the
      distribution.
   3. Names of the copyright holders must not be used to endorse or promote
      products derived from this software without prior written permission
      from the copyright holders.
   4. The right to distribute this software or to use it for any purpose does
      not give you the right to use Servicemarks (sm) or Trademarks (tm) of
      the copyright holders.  Use of them is covered by separate agreement
      with the copyright holders.
   5. If any files are modified, you must cause the modified files to carry
      prominent notices stating that you changed the files and the date of
      any change.

Disclaimer

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS ``AS IS'' AND ANY EXPRESSED
OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES
OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO
EVENT SHALL THE COPYRIGHT HOLDERS BE LIABLE FOR ANY DIRECT, INDIRECT,
INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA,
OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE,
EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

======================================== 
getopt, getopt_long, and getop_long_only
======================================== 

Copyright (c) 2002 Todd C. Miller <Todd.Miller@courtesan.com> 
 
Permission to use, copy, modify, and distribute this software for any 
purpose with or without fee is hereby granted, provided that the above 
copyright notice and this permission notice appear in all copies. 
 	 
THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

Sponsored in part by the Defense Advanced Research Projects
Agency (DARPA) and Air Force Research Laboratory, Air Force
Materiel Command, USAF, under agreement number F39502-99-1-0512.

        *       *       *       *       *       *       * 

Copyright (c) 2000 The NetBSD Foundation, Inc.
All rights reserved.

This code is derived from software contributed to The NetBSD Foundation
by Dieter Baron and Thomas Klausner.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:
 1. Redistributions of source code must retain the above copyright
    notice, this list of conditions and the following disclaimer.
 2. Redistributions in binary form must reproduce the above copyright
    notice, this list of conditions and the following disclaimer in the
    documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE NETBSD FOUNDATION, INC. AND CONTRIBUTORS
``AS IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED
TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL THE FOUNDATION OR CONTRIBUTORS
BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.


===============================================================
gdtoa: Converting between IEEE floating point numbers and ASCII
===============================================================

The author of this software is David M. Gay.

Copyright (C) 1997, 1998, 1999, 2000, 2001 by Lucent Technologies
All Rights Reserved

Permission to use, copy, modify, and distribute this software and
its documentation for any purpose and without fee is hereby
granted, provided that the above copyright notice appear in all
copies and that both that the copyright notice and this
permission notice and warranty disclaimer appear in supporting
documentation, and that the name of Lucent or any of its entities
not be used in advertising or publicity pertaining to
distribution of the software without specific, written prior
permission.

LUCENT DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE,
INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS.
IN NO EVENT SHALL LUCENT OR ANY OF ITS ENTITIES BE LIABLE FOR ANY
SPECIAL, INDIRECT OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER
IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.

        *       *       *       *       *       *       *

The author of this software is David M. Gay.

Copyright (C) 2005 by David M. Gay
All Rights Reserved

Permission to use, copy, modify, and distribute this software and its
documentation for any purpose and without fee is hereby granted,
provided that the above copyright notice appear in all copies and that
both that the copyright notice and this permission notice and warranty
disclaimer appear in supporting documentation, and that the name of
the author or any of his current or former employers not be used in
advertising or publicity pertaining to distribution of the software
without specific, written prior permission.

THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE,
INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS.  IN
NO EVENT SHALL THE AUTHOR OR ANY OF HIS CURRENT OR FORMER EMPLOYERS BE
LIABLE FOR ANY SPECIAL, INDIRECT OR CONSEQUENTIAL DAMAGES OR ANY
DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS
SOFTWARE.

        *       *       *       *       *       *       *

The author of this software is David M. Gay.

Copyright (C) 2004 by David M. Gay.
All Rights Reserved
Based on material in the rest of /netlib/fp/gdota.tar.gz,
which is copyright (C) 1998, 2000 by Lucent Technologies.

Permission to use, copy, modify, and distribute this software and
its documentation for any purpose and without fee is hereby
granted, provided that the above copyright notice appear in all
copies and that both that the copyright notice and this
permission notice and warranty disclaimer appear in supporting
documentation, and that the name of Lucent or any of its entities
not be used in advertising or publicity pertaining to
distribution of the software without specific, written prior
permission.

LUCENT DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE,
INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS.
IN NO EVENT SHALL LUCENT OR ANY OF ITS ENTITIES BE LIABLE FOR ANY
SPECIAL, INDIRECT OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER
IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.


=========================
Parts of the math library
=========================

Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.

Developed at SunSoft, a Sun Microsystems, Inc. business.
Permission to use, copy, modify, and distribute this
software is freely granted, provided that this notice
is preserved.

        *       *       *       *       *       *       *

Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.

Developed at SunPro, a Sun Microsystems, Inc. business.
Permission to use, copy, modify, and distribute this
software is freely granted, provided that this notice
is preserved.

        *       *       *       *       *       *       *

FIXME: Cephes math lib
Copyright (C) 1984-1998 Stephen L. Moshier

It sounds vague, but as to be found at
<http://lists.debian.org/debian-legal/2004/12/msg00295.html>, it gives an
impression that the author could be willing to give an explicit
permission to distribute those files e.g. under a BSD style license. So
probably there is no problem here, although it could be good to get a
permission from the author and then add a license into the Cephes files
in MinGW runtime. At least on follow-up it is marked that debian sees the
version a-like BSD one. As MinGW.org (where those cephes parts are coming
from) distributes them now over 6 years, it should be fine.

=================================================
Some string, memory and time conversion functions
=================================================

Copyright © 2005-2020 Rich Felker, et al.

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

===================================
Headers and IDLs imported from Wine
===================================

Some header and IDL files were imported from the Wine project. These files
are prominent maked in source. Their copyright belongs to contributors and
they are distributed under LGPL license.

Disclaimer

This library is free software; you can redistribute it and/or
modify it under the terms of the GNU Lesser General Public
License as published by the Free Software Foundation; either
version 2.1 of the License, or (at your option) any later version.

This library is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
Lesser General Public License for more details.

===========
winpthreads
===========

Copyright (c) 2011 mingw-w64 project

Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and associated documentation files (the "Software"),
to deal in the Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.


/*
 * Parts of this library are derived by:
 *
 * Posix Threads library for Microsoft Windows
 *
 * Use at own risk, there is no implied warranty to this code.
 * It uses undocumented features of Microsoft Windows that can change
 * at any time in the future.
 *
 * (C) 2010 Lockless Inc.
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without modification,
 * are permitted provided that the following conditions are met:
 *
 *
 *  * Redistributions of source code must retain the above copyright notice,
 *    this list of conditions and the following disclaimer.
 *  * Redistributions in binary form must reproduce the above copyright notice,
 *    this list of conditions and the following disclaimer in the documentation
 *    and/or other materials provided with the distribution.
 *  * Neither the name of Lockless Inc. nor the names of its contributors may be
 *    used to endorse or promote products derived from this software without
 *    specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AN
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED.
 * IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT,
 * INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING,
 * BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
 * DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
 * LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE
 * OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED
 * OF THE POSSIBILITY OF SUCH DAMAGE.
 */
```
