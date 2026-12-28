# Upstream sync runbook — moving the DeepSeek Harness pin safely

This repository tracks `deepseek-ai/deepseek-harness` **branch `master` locked to an exact commit sha** (`upstream.json`: `tracking.pin: "master"`, `tracking.commit: "<40-hex sha>"`, `tracking.refPattern: "refs/tags/dsh-v*"`).

Never edit `upstream.json` by hand without re-rolling the series through `upstream bump` (or `work prepare` + `patch reroll` after conflict resolution) — an unverified pin change risks breaking patches silently or shipping a half-applied series.

## 1. Automated path: `upstream-sync.yml` PRs

- Workflow `.github/workflows/upstream-sync.yml` runs on schedule (every 6 hours at minute 17) and manual dispatch (optional `ref` input override).
- Gate `tools/ci/upstream-gate.mjs`:
  - for branch pins (`pin` has no `X.Y.Z` semver pattern): `git ls-remote <upstream> refs/heads/<branch>` gives latest HEAD sha; runs if it differs from `tracking.commit` AND the previous completed run was not a `failure` on the current `GITHUB_HEAD`/repo `headSha` (any commit to this repository re-arms the gate after a failure).
  - for tag pins: compares `dsh-vX.Y.Z(-alpha|beta|rc[.-]N)?` semver keys via `compareTags` (`hasSemverTag` recognizes `0.x` tags — major 0 is a version, not a branch).
- If gate says `run: true`, workflow runs `node tools/cli.mjs upstream bump --ref "<ref>"` (dry run — tests sequential `git am --3way` without touching `upstream.json`).
- If the series applies cleanly, it runs `bump --ref "<ref>" --apply` on a `bump/<label>` branch, commits `upstream.json` and `patches/`, pushes and opens a GitHub PR to `main`.
- On `bump/*` pull requests, `ci.yml` automatically runs the **`app` job** (full `build app`, `package check`, `win7 runcheck`, `build dist`, NSIS `install-check`) in addition to the `series` contract job — because "patches apply cleanly" is NOT evidence that the app still builds or that Win7 binary gates still hold.

Review a `bump/*` PR with the checklist in section 4 before merging.

## 2. Manual dry-run and pin bump on a workstation

Local proxy (needed on machines behind restricted networks to fetch GitHub objects/releases):

```sh
export https_proxy=http://127.0.0.1:7890
export http_proxy=http://127.0.0.1:7890
export NODE_USE_ENV_PROXY=1
```

Steps:

1. Make sure `work/` is clean and no build is running:
   ```sh
   git -C work status --short
   ```
2. Dry-run a target ref (branch name, tag or commit sha — `bump` fetches via `fetchRef` and resolves commit sha without using stale `tracking.commit`):
   ```sh
   node tools/cli.mjs upstream bump --ref master
   # or a specific tag/commit:
   node tools/cli.mjs upstream bump --ref dsh-v0.3.0-rc.5
   ```
   - `bump` runs `checkSeriesInOrder` in a throwaway standalone clone at `.cache/bump-series-check` (uses `stageOverlay` then sequential `git am --3way` in exact `patches/series` order).
   - If all apply cleanly it prints `series applies cleanly against <ref> (N/N patches applied sequentially by git am --3way)` and **does not modify `upstream.json`**.
3. Apply pin move and re-roll:
   ```sh
   node tools/cli.mjs upstream bump --ref master --apply
   ```
   This updates `upstream.json` (`tracking.pin` = ref, `tracking.commit` = resolved exact commit sha), runs `work prepare` (rebuilds `work/` from scratch — this deletes `work/node_modules`) and `patch reroll`, then `patch verify --report-only`.

## 3. When patches conflict with new upstream (manual resolution)

If `bump` reports failing patches (`... failed sequential git am --3way against ...; the pin was NOT moved`):

1. Keep `upstream.json` at its old pin and start from a clean scratch tree at the **candidate commit**:
   ```sh
   # Fetch candidate commit into .cache/upstream.git (use pinRef candidate or sync fetch):
   node tools/cli.mjs upstream sync --ref <candidateRef>   # fetches into refs/cm-pin/<candidateRef>
   # Build a standalone checkout at candidate commit without touching main work/:
   node -e "const {createWorktree}=require('./tools/lib/upstream.mjs'); " # or use CLI work prepare after temporary pin change — preferred below
   ```
   **Preferred clean method** (use a dedicated scratch dir, leave `work/` untouched):
   - Use `createWorktree` from `tools/lib/upstream.mjs` (or plain `git clone .cache/upstream.git .cache/bump-work && git -C .cache/bump-work checkout -B bump-work <candidateCommit>` with `core.autocrlf=false`).
   - Copy `overlay/` files and commit them once with subject `companion: add overlay packages (not an upstream patch)`.
   - Apply patches **in `patches/series` order** one by one with `git am --3way <patch>`:
     - When one conflicts, edit the conflicted files in that scratch tree, resolve carefully (check upstream refactors — sometimes upstream already added equivalent behavior so our patch hunk should be narrowed or dropped while keeping the topic subject format `<topic>/<NNNN>: ...` for reroll ordering, or update its number/slug in `series` if removed), then `git add` and `git am --continue`.
   - Also update or add `overlay/` files in the overlay commit where appropriate (amend the overlay base commit directly in the scratch tree — since overlay is commit #1, amend it first with `git rebase --onto` or interactive rebase before applying patches so there is no `fixup!` subject among the 10 patch commits!).
2. Verify the scratch tree's commits match `<overlay commit>..HEAD` with subjects `<topic>/<NNNN>: ...` and `patches/series` paths line up in exact order.
3. Decide pin update:
   - Update `upstream.json` `tracking.commit` to `<candidateCommit>` (and `tracking.pin` if branch/tag changed).
   - Run `node tools/cli.mjs work prepare` to rebuild `work/` cleanly from the new `pin + overlay + patches/series` (or copy regenerated `.patch` files into `patches/` and run `work prepare` to verify they apply cleanly via `git am`!).
   - If editing patches from the main `work/` stack instead, apply resolved changes in `work/` and run `patch reroll` (which formats patches from `work/` commits `<base>..HEAD` in series order and enforces count match with `patches/series`).
4. Run static gates:
   ```sh
   node tools/cli.mjs patch lint
   node tools/cli.mjs overlay check
   node tools/cli.mjs check
   ```

## 4. Post-pin-change audit checklist (do not skip when upstream bumps Electron / Node / dependencies)

Different upstream changes invalidate different parts of our compatibility layer. Check each explicitly:

### Electron version changed

1. Upstream `apps/desktop/package.json` or root `package.json` `electron` version changes (and `pnpm-lock.yaml` `electron@<ver>`).
   - `vendor/manifest.json` `electron-<version>-win32-x64` entry must be updated to the matching `electron-v<version>-win32-x64.zip` URL and **new sha256** (fetch the zip via proxy and compute its sha256, verifying Electron's published `SHASUMS256.txt`!). Upstream `prepare-runtime.ts` `prepareElectron` throws if `DSH_WIN7_ELECTRON_SOURCE`'s `version` file differs from `require('electron/package.json').version`.
2. Chromium binary byte patterns (`tools/win7/useragent.mjs` `ORIG_FIXED_PARTS` 25-byte slot, `tools/win7/procprng.mjs` checked `ProcessPrng` sites, `tools/win7/lookup.mjs` `GetHostNameW` dynamic lookup sites) are **specific to a Chromium/Electron build**:
   - Run `node tools/cli.mjs runtime electron` — it verifies `ProcessPrng` sites, `GetHostNameW` routed sites and UA hint site count and runs Electron-as-Node host check (`process.versions.node` etc.).
   - If patterns fail to match (`sites=0` or partial patch error), do **not** skip the gate. Disassemble the new Electron main `.text` around the `Kernel32Version()` calls (`GetUniversalApiContractVersion` inlined function — find the `Version::WIN10_RS4` comparison `cmp eax, 12` or inlined `WIN10` table mapping ending in `int3; ud2`) and locate new `ProcessPrng` `GetProcAddress` UTF-16 module strings and code patterns; update `useragent.mjs` pattern + replacement bytes with verified branch targets and update `config/package-assertions.json` `why` notes. Always verify Win10 behavior stays unchanged and pre-Win10 branch returns safe values.
3. Re-check `NtQueryInformationProcess` handle table class 58 (`NtQuerySystemInformation(16)` handle table on Win7 — class 58 `ProcessHandleTable` is Chromium's sandbox handle closer probe; verify kit's class 58 emulation still satisfies Chromium's new sandbox version).
4. Re-check `d3dcompiler_47.dll` (Electron ships it; keep `win7-kit` copy and `--shipped-dll` in `prepare-dsh.ts` aligned if Electron changes its D3D compiler version).

### Node or CPython version changed

1. **Bundled Node in `primary-runtime`**: `scripts/primary-runtime/lock.json` updates `nodeSha256` and URL. Update `config/toolchain.json` `node` pin (we use the **exact same** Node version for the build host toolchain and verify Electron's embedded `process.versions.node` matches: `runtime electron` smoke compares embedded Node version against `lock.json` — keep them equal if upstream keeps them aligned, and verify `config/win7-run-probes.json` `expect` strings `24.22.3` and Python `3.12.14` / numpy / pandas versions in `config/win7-run-probes.json`!).
2. **CPython version**: upstream `lock.json` Python `url`/`sha256` and wheel hashes change:
   - `tools/runtime/cache-primary.mjs` reads `lock.json` dynamically — verify no hardcoded sha in `config/build.json` comments/tools (check `tools/runtime/cache-primary.mjs` for hardcoded assumptions — it reads `lock.json` targets and seeds from upstream or local verified cache).
   - Re-run `win7 imports` on extracted CPython + all extracted `.pyd` wheels from the new lock to confirm every OS import is covered by `win7fixups` or Win7 6.1 host or local `python312.dll` — new Python patch/minor releases can add Win8+/Win10 imports (like `Pss*` or `PathCch*` or newer `WinRT` calls) and require new kit symbols under the three-place rule.
3. **`primary-runtime` install behavior**: run `make build-app` and watch `prepare:primary-runtime` smoke and `prepare:dsh` `runtime:primary-smoke` (pip check, Office roundtrip) pass.

### MinGit or PowerShell version changed

- MinGit: update `vendor/manifest.json` `mingit-*` entry (name, URL, sha256, `purpose`) **and the matching `portablegit-*` entry** (same Git for Windows release's `PortableGit-<ver>-64-bit.7z.exe`, sha256, `extract.targets` for `usr/bin/base64.exe` and `usr/bin/sha256sum.exe`; version must stay identical to MinGit so the staged coreutils version matches); update version references in `config/win7-run-probes.json` (`git version` and `BASH_VERSION` expect), `tests/smoke/win7/probe.ps1` posix base64/sha256sum version+hash expectations, `tools/runtime/stage-posix.mjs` layout assumptions (`usr/bin/sh.exe` presence), and `THIRD_PARTY_NOTICES.md` section 6 (exact `msys-2.0.dll` embedded `3.x.y-<commit>` version -> verify new msys2-runtime source commit URL HTTP 200!). Also re-run `stage-posix` to ensure new MinGit native helper exes (like `git-credential-manager.exe` XState imports) don't import new Win10-only symbols that our `shimimports` would refuse.
- Portable PowerShell: only bump within **7.2 LTS** unless Microsoft officially re-adds Win7 support to .NET (they will not for .NET 8/9/10). Update `vendor/manifest.json` and `config/toolchain.json` pwsh sha256/version and `config/win7-run-probes.json` `PWSH_OK` version expectation.

### Upstream scripts / hooks moved

If upstream renames `prepare-dsh.ts`, `prepare-runtime.ts`, `prepare-primary-runtime.ts`, `electron-builder-config.mjs`, `prepare-windows-installer.ps1`, `native-package-builds.mjs` or moves `window-frame.cpp`/`uninstall.nsh`:
- `patch verify` / `bump` sequential `git am --3way` will flag conflicts or `work prepare` will fail on missing context. Re-point hooks in the new file locations and update `docs/architecture.md` and `config/win7-surface.json` `globs` if file paths changed (then `make audit-baseline` after reviewing that the changes are intentional — never run `--update-baseline` blindly to silence a real regression).

### Final mandatory gates before merging a pin bump

```sh
make check                       # patch lint + overlay + sequential git am on fresh scratch tree + surface baseline + symbols
make kit kit-smoke test          # kit build, 2-mode kit smoke, unit tests
make build-app                   # full build, PE hooks, electron-builder --dir, upstream smoke-packaged-runtime
make build-dist                  # NSIS installer + package check + graph + install-check
# on real Windows 7 SP1 x64 over SSH:
node tools/cli.mjs win7 hostprobe
```

Only merge a pin bump after both the static/build gates and real-Win7 `hostprobe` pass on the exact candidate artifacts (check installer sha256 in the `hostprobe` Markdown report header matches the produced installer).
