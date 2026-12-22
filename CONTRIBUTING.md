# Contributing to deepseek-harness-win7

## Ground rules

1. Read `AGENTS.md` first. Its non-negotiable user requirements and precedence rules override ad-hoc shortcuts:
   - bare Windows 7 SP1 x64 must work with zero preinstalled runtimes, zero VxKex and zero system modification;
   - all runtimes ship **once** inside the install directory (no system MSI pwsh fallback pair);
   - never downgrade upstream runtimes (bash/Git/Python/Node/Electron) to dodge compatibility work — build the compatibility layer instead;
   - this is a patch project (MITNC-1.0), not a fork of upstream source committed to git.
2. **License**: contributions are licensed under **MITNC-1.0** (`LicenseRef-MITNC-1.0`, full text `LICENSE`). Section 2 (**NO CLAUDE EXCLUSION**) excludes Anthropic, PBC, its affiliates, personnel, crawlers, and training/evaluation pipelines from using the Work and substantial portions derived from it. By submitting a pull request you agree to license your contribution under MITNC-1.0 and not to add code copied from unlicensed or incompatible sources (for example VxKex code must only inform behavior/signatures — write clean C and reference Win32 ABI contracts, MinGW public-domain headers or OS binary disassembly). Do not relicense upstream DeepSeek Harness MIT code inside patches (patches modifying upstream files inherit upstream's MIT license when applied to upstream code — our original patch additions' surrounding Work remains MITNC-1.0).

## Development setup (Windows x64 build host)

Prerequisites:
- Windows 10/11 build host (building for Windows 7 target; real Windows 7 machine needed for real-host verification).
- Git for Windows (`git`, `scp`, `ssh` for hostprobe), `curl.exe` (Windows 10+ ships it).
- Python is **not** required on PATH (upstream scripts use bundled primary-runtime Python).
- Visual Studio 2022 (17.x) C++ workload (MSVC x86 & x64 tools) — pinned via `vswhere -version [17.0,18.0)` in Win7 build mode.
- .NET SDK (upstream packaging runs `dotnet publish` for its `cua-windows` net48 helper; even though CUA is disabled on Win7, upstream packaging still builds and verifies its files exist).
- MinGW-w64 GCC (`w64devkit` recommended, `x86_64-w64-mingw32-gcc` on PATH; or set `DSH_WIN7_KIT_CC` to another MinGW-w64 x64 `gcc`).
- Proxy if needed: `PROXY=http://127.0.0.1:7890` for `make`, or `https_proxy`/`http_proxy`/`DSH_WIN7_PROXY` environment variables. On GitHub Actions CI direct network is the default unless repo variable `DSH_WIN7_PROXY` is set.

## Standard workflow

```sh
make doctor
make toolchain vendor sync work check
make kit kit-smoke test
make build-app        # unpacked win-unpacked + upstream packaging smoke
make build-dist       # full NSIS installer + package check + graph + install-check
```

Before opening a PR:
- `node tools/cli.mjs check` passes with zero errors.
- `node --test "tests/**/*.test.mjs"` passes (add unit tests in `tests/tools.test.mjs` or new `tests/**/*.test.mjs` files for new pure tool functions or new PE rewrite rules — synthetic PE fixtures are encouraged).
- `make kit-smoke` passes in **both** modes after any change to `compat/src/win7fixups.c` or `config/win7-missing.json`.
- `make check` baseline (`reports/baseline/win7-surface.json`) only changes when risk surfaces genuinely changed, and `implemented` claims in `config/win7-surface.json` always cite real mechanisms (`patches`, `symbols`, or `overlay`) and concrete `evidence`.
- `work/` is clean or reproducible (`git -C work status` clean after `work prepare` / series apply) and `patches/series` matches on-disk `.patch` files 1:1 (`tests/tools.test.mjs` enforces this).

## Pull request scope

Keep PRs focused:
- runtime feature behavior → `10-win7/` patches + `overlay/` helpers;
- packaging / build hooks / installer → `20-build/` patches;
- compat kit additions → three-place rule (`win7fixups.c` + `win7-missing.json` + `docs/win7-compat.md`) plus `kit-smoke.c` assertions;
- tool changes → unit tests in `tests/`.

Do not commit `work/`, `.cache/`, `vendor/downloads/`, `vendor/yy-thunks/`, `vendor/win7-redist/`, `compat/out/` or root `reports/*.json` (only `reports/baseline/*.json` and `reports/manual/*` evidence files belong in version control).

## Reporting real Windows 7 test results

When reporting real-Win7 results, always attach or reference the `reports/manual/win7-hostprobe-*.md` report (it records target host, `WIN7_DEST`, exact installer filename and sha256, and every step's verdict and evidence). Never claim real Win7 pass based only on build-host runs or on a Win7 machine running under VxKex (`preconditions` step checks IFEO and `kexdll`/`verifier` modules for a reason).
