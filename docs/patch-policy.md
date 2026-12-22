# Patch policy and lifecycle

This project maintains upstream compatibility through **reproducible transformations**, never through a long-lived fork of upstream source committed into git.

The patched tree is a pure function of:

```text
work tree  =  upstream commit (upstream.json tracking.commit)
           +  overlay/           (commit 1: "companion: add overlay packages (not an upstream patch)")
           +  patches/series     (commits 2..N+1, applied in order by `git am --3way`)
```

`work/` is a **standalone non-bare clone** of `.cache/upstream.git` on local branch `cm-patchset` (`createWorktree` in `tools/lib/upstream.mjs`). It is not a `git worktree add` from the bare mirror: upstream's `install-lefthook.mjs` enables `extensions.worktreeConfig` on `core.bare=true` repositories and fails on shared bare mirrors. Standalone clones also let `node_modules/` and `.tsbuildinfo` survive fast patch-stack rebuilds.

## 1. Creating or modifying a patch

1. Ensure `work/` is clean and matches the current series (`node tools/cli.mjs work prepare` — destructive to `work/` tracked content, rebuilds from pin+overlay+patches; run `pnpm install` via recipe `make build-install` afterwards because `.git` tree was recreated).
2. Edit upstream files inside `work/` only when the change is wiring, hooks or a small behavior change that cannot live in `overlay/`. Put new helper modules in `overlay/<pkg-local-path>` and declare the prefix in `overlay/ALLOWED_PATHS.json` (package-local `src/` placement is required so tsconfig project references include them without TS6307/TS6059).
3. Test the change with isolated Node 24.22.3 (`.cache/toolchain/node-v24.22.3/node.exe` or `tools/cli.mjs build ...` which injects the isolated toolchain into `PATH`).
4. Commit in `work/`:
   - subject: `<topic>/<NNNN>: summary` (number matches file sequence; keep `NNNN` of the commit you are amending);
   - body ≥ 20 chars + trailers `Upstream: not-required`, `Topic: <topic>`, `Verified: YYYY-MM-DD <short-upstream-sha>`;
   - use `LEFTHOOK=0 git commit --no-verify` when committing from automation so upstream's pre-commit hooks don't rewrite unrelated files or stall.
5. Rewrite patches: `node tools/cli.mjs patch reroll` (never edit `patches/*.patch` directly). `reroll` finds the commit with subject containing `companion: add overlay packages` as base, formats `<base>..HEAD` with `git format-patch --stdout --no-signature`, checks each subject matches the corresponding `patches/series` entry `<topic>/<NNNN>-` prefix, and writes the files with LF line endings.
6. Validate: `node tools/cli.mjs patch lint`, `node tools/cli.mjs overlay check`, `node tools/cli.mjs check`.

### Amending an existing patch (fixup + autosquash)

For a patch commit `C` (not the overlay base commit):

```sh
git -C work add <changed upstream files>
LEFTHOOK=0 git -C work commit --no-verify --fixup <sha-of-C>
OV=$(git -C work log --format=%H --grep='^companion: add overlay packages' -1)
LEFTHOOK=0 GIT_SEQUENCE_EDITOR=true git -C work rebase -i --autosquash --no-verify "$OV"
node tools/cli.mjs patch reroll
node tools/cli.mjs patch lint
```

Unmerged untracked build outputs (`node_modules/`, `lib/`, `.desktop-build/`, all covered by upstream `.gitignore`) survive the rebase. If more than one file belongs to different patch commits, create **separate `--fixup` commits per target commit** before running the single `rebase --autosquash` — never put two unrelated patches' files in one fixup commit.

**Overlay base commit is special:** `git rebase <overlayBase>` does not include `<overlayBase>` in the todo list, so a `--fixup` of the overlay base is left dangling on top instead of squashed. To update overlay files in `work/` without losing `node_modules`, run `git reset --hard <pin>` (keeps untracked files) and re-run `stageOverlay(workDir)` + `applySeriesSequential(workDir)` (from `tools/lib/series.mjs`), then `patch reroll`.

### Never run concurrent builds on `work/`

Upstream `package-target.ts` runs `build --profile local`, `pack-local-packages`, `prepare:runtime`, `prepare:packages`, `prepare:dsh` (which deletes and rebuilds `BUILD_PATHS.dsh` on failure) and electron-builder against the **same** `work/apps/desktop/.desktop-build/` tree. Launching a second `build app` before the first process tree has fully exited causes corrupted logs, races in `runtime`/`dsh` staging and false failures. Always verify task completion (and no lingering project `node.exe`/`dotnet.exe` processes) before starting another build.

## 2. Series integrity gates (`node tools/cli.mjs check`)

`tools/check.mjs` runs four independent steps without touching `work/`'s `node_modules`:

1. `patch lint` — topic directories (`10-win7`, `20-build`, `30-runtime`, `90-hold`), filename regex, subject prefix and length, `Topic`/`Upstream`/`Verified` trailers, body length, diff line counts, no `companion/` files.
2. `overlay check` — additive-only against `tracking.commit` (`git cat-file -e <commit>:<path>` must fail) and namespace (`companion/` or `overlay/ALLOWED_PATHS.json` prefixes).
3. Sequential `git am --3way` — creates a fresh standalone scratch clone at `doc.tracking.commit` (`.cache/check-series`), stages overlay via `stageOverlay` and applies every active `series` entry via `applySeriesSequential({ keepGoing: true })`. Reports exact failing patch names. Then runs `audit --win7 --root <checkDir>` against `reports/baseline/win7-surface.json` (fails if `statusFindings` non-empty or upstream introduced **new files** matching tracked risk-surface signals).
4. `win7 symbols` — checks every row of `config/win7-missing.json` against `vendor/yy-thunks/Config/x64/{6.1.7600,6.2.9200,10.0.10240}.txt` real Windows export dumps.

`check` leaves no state in `work/` and is safe to run while `work/` has an installed `node_modules`.

## 3. Moving the upstream pin

Use `node tools/cli.mjs upstream bump --ref <branch-or-tag>` (dry-run) and `--apply` to land:

- `bump` fetches the ref via `fetchRef` into `refs/cm-pin/<sanitized-ref>` (never uses stale `tracking.commit` even when `ref === tracking.pin`, so branch pins like `master` always resolve fresh remote HEAD).
- It tests **sequential** `git am --3way` of all active series entries on top of `stageOverlay` in a throwaway standalone clone (`checkSeriesInOrder`), not per-patch isolated checks (later patches build on earlier ones).
- Only when the whole series applies cleanly AND `--apply` is given does it update `upstream.json` (`tracking.pin` and exact `tracking.commit`), run `work prepare` and `patch reroll`, and run `patch verify --report-only`.
- `upstream-sync.yml` automates this into a `bump/*` pull request (human review required to merge; `upstream-sync.yml` never pushes directly to `main`). `ci.yml` runs the `app` build job automatically on `bump/*` PRs because `[series applies]` alone is not build evidence.

## 4. Lockfiles and upstream version bumps

- Never hand-edit `pnpm-lock.yaml` inside patches (`patch lint` warns). Runtime production dependency graph for the Electron runtime is resolved by upstream's own `prepare-dsh.ts` from packed tarballs and sha256-locked manifests (`verifyDesktopCoreLockfile`, `verifyDesktopRuntime`). Only upstream commit updates change upstream's own `pnpm-lock.yaml`.
- Primary-runtime Node/Python/wheel hashes are upstream-pinned (`scripts/primary-runtime/lock.json`) and verified by upstream's `prepare-primary-runtime` and our `runtime cache-primary` (sha256 pre-seeding into `BUILD_PATHS.downloads`). Never relax upstream sha256 checks.
