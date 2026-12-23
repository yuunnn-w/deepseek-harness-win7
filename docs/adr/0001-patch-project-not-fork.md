# ADR 0001: Patch project, not a fork of upstream source

Status: Accepted (2026-12-23)

## Context

DeepSeek Harness (`github.com/deepseek-ai/deepseek-harness`) moves fast (hundreds of workspace packages, frequent master commits, large TypeScript project-reference graph, custom `run-gates` build orchestration, and tightly integrated packaging scripts that compute runtime descriptors and hashes). Forking and editing upstream files directly on a branch makes rebasing painful, makes it hard to prove which changes are ours vs upstream's, and buries platform-only patches inside thousands of unrelated commits. Licensing also differs: upstream `dsh` is MIT (`Copyright (c) 2026 DeepSeek`), while our Win7 additions and derived tooling are MITNC-1.0 (`MIT + NO CLAUDE`).

The reference project `kimi-code-win7` solves the same problem as a **patch project**: upstream source is never committed into the patch repo; a build deterministically reconstructs the patched tree from an exact upstream commit, additive overlay files, and an ordered `git am` patch series.

## Decision

We model `deepseek-harness-win7` after `kimi-code-win7` as a standalone patch repository:

- `upstream.json` pins `tracking.commit` to an exact upstream commit sha (currently `c6539ebc8944965a06ebcc78df817f79feaea9fb`, branch `master`, upstream version `0.4.0-alpha.1`), plus `tracking.pin` (`master`) and `repository` URL. `make sync` fetches and verifies that exact commit in `.cache/upstream.git`; once present locally, repeated builds are offline-verifiable for upstream source.
- `overlay/` holds new additive helper files. Prefixes outside `companion/` must be declared in `overlay/ALLOWED_PATHS.json` and must not exist at the upstream pin.
- `patches/` holds `git format-patch` mail files listed in `patches/series`, generated only via `patch reroll` from commits stacked on the overlay base commit in `work/`.
- `work/` is a **standalone non-bare clone** of `.cache/upstream.git` (branch `cm-patchset`), never a shared `git worktree` of a `core.bare=true` mirror (upstream's `install-lefthook.mjs` enables `extensions.worktreeConfig` which breaks on shared bare config).
- Three independent layers of reviewable artifact exist in git:
  - MITNC-1.0 project files (`patches/`, `overlay/`, `compat/`, `tools/`, `config/`, `tests/`, `docs/`);
  - exact upstream pin (`upstream.json`, never forked source);
  - upstream license (`LICENSE` MITNC-1.0 for our additions; `LICENSES/UPSTREAM-MIT.txt` for upstream MIT code).

## Consequences

- Rebuilding from scratch is deterministic: `make work` rebuilds `work/` from `pin + overlay + series`; `make check` repeats that in a fresh `.cache/check-series` scratch clone and asserts identical surface baseline and patch contract.
- Upstream pin moves (`upstream bump`) test **sequential** `git am --3way` of the whole series (later patches edit lines introduced by earlier ones) in a throwaway standalone clone before touching `upstream.json`.
- Maintainers must never hand-edit `patches/*.patch` or leave uncommitted edits in `work/`. Editing follows `work/` → commit/fixup → autosquash onto non-base commits → `patch reroll` → `patch lint` (`docs/patch-policy.md`).
- `node_modules` and incremental build caches live untracked/ignored inside `work/` and survive patch fixup rebases, so fix cycles stay fast (~1–5 minutes incremental instead of full clean install each time).
