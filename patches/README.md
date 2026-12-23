# patches/ — ordered git-am patch series

`patches/series` is the single source of truth for patch order. Each non-comment line is a path relative to
`patches/` (a leading `!` disables an entry without deleting its file; `readActiveSeries` skips those).

Format: `git format-patch` mail files, produced ONLY by `node tools/cli.mjs patch reroll` from commits stacked
on top of the overlay base commit in `work/`.

## Topics (`TOPICS` in `tools/lib/patchset.mjs`)

| Directory | Scope |
| --- | --- |
| `10-win7/` | Windows 7 runtime behavior: bundled pwsh/bash/posix/PATH env, pipe-backed terminals on pre-Win10 kernels, Job containment fallback inside Win7 outer Jobs (`0008`), CUA capability gating, PowerShell 2.0-safe helpers, process bootstrap, disabling official auto-update. |
| `20-build/` | Packaging, runtime preparation hooks (`win7 apply` before runtime descriptor hashing), Electron source reuse, MSVC VS 2022 selection, NSIS `window-frame.dll` DWM fallback, uninstaller bundled-pwsh usage and protocol key. |
| `30-runtime/` | Reserved for runtime layout/behavior changes that are neither build-only nor generic Win7 wiring. |
| `90-hold/` | Provenance-only workarounds, kept disabled (`!` in `series`); never applied by `work prepare`. |

## Commit and patch contract (`node tools/cli.mjs patch lint`)

- Commit subject and resulting filename: `<topic>/<NNNN>-<kebab-slug>.patch` and subject line starting with `<topic>/<NNNN>:` (e.g. `10-win7/0003: use pipe-backed interactive terminals on pre-Windows 10 kernels`). Subject length ≤ 80 chars.
- Message body ≥ 20 characters explaining why the patch exists and its boundary, followed by trailers:
  - `Upstream:` one of `not-required`, `proposed`, `pending`, `merged`, `declined`, `reverted` (platform-only adaptations are normally `not-required`);
  - `Topic:` matching the directory name;
  - `Verified: YYYY-MM-DD <sha>` (warn-level if missing — keep it present so `make patch-verify` has a baseline).
- Diff size: ≤ 120 changed lines preferred (`> 120` warns, `> 400` is an **error** — move helpers into `overlay/` and keep the patch to wiring/hooks).
- Patches may only modify upstream-owned files: never create `companion/**` files (`patch lint` error) and never create files that belong in `overlay/`. Overlay files never exist at the upstream pin (`overlay check` enforces additivity).
- Do not hand-edit `patches/*.patch`. Edit in `work/`, commit, then run `node tools/cli.mjs patch reroll` (which also fails if `work/` has extra commits or missing commits relative to `patches/series`).

See `docs/patch-policy.md` for workflow details, amend-in-place with `--fixup` + `rebase --autosquash`, and pin-bump flow.
