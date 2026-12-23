# overlay/ — additive new files in the patched upstream tree

The directory tree under `overlay/` mirrors `work/` one-to-one: `overlay/<relative-path>` lands at `work/<relative-path>` as part of the dedicated overlay commit (`companion: add overlay packages (not an upstream patch)`) before `patches/series` is applied.

Hard rules enforced by `node tools/cli.mjs overlay check` (also part of `make check`):

1. **Additive only**: an overlay path that already exists at `upstream.json`'s `tracking.commit` fails `overlay check` (`git cat-file -e <commit>:<rel>`) and must be a patch in `patches/` instead. `copyOverlayTo` also refuses to overwrite any file tracked at `HEAD` of `work/`.
2. **Namespace**: files live under `companion/` by default, OR under prefixes explicitly declared in `overlay/ALLOWED_PATHS.json`. This project's overlay files are small package-local helpers placed inside the owning package's `src/` tree (`packages/subprocess/subprocess-local/src/win7/`, `apps/desktop/src/`, `apps/desktop-host/src/`, `apps/cli/src/`) and listed as exact prefixes in `overlay/ALLOWED_PATHS.json` — placement inside each package's `src/` makes upstream's TypeScript project references include them naturally (avoiding TS6307/TS6059 cross-project file errors), while `ALLOWED_PATHS.json` makes every non-`companion/` addition explicit and reviewable.
3. **Patches never create overlay files**: `patch lint` rejects patches touching `companion/` (`COMPANION_ROOTS`), and patches only touch upstream-owned files (entry-point bootstrap calls, hooks, `cua.patch.yml`, build scripts, installer scripts) that import overlay helpers via relative paths inside the same package.
4. **Repo metadata is not shipped**: `overlay/README.md` and `overlay/ALLOWED_PATHS.json` (any file directly under `overlay/` with no directory component) and any `README.md` under `overlay/` are documentation/metadata for maintainers and are **filtered out by `overlayFiles()`** — they are never copied into `work/`. Adding a new directory of helpers inside an existing `ALLOWED_PATHS.json` prefix works automatically; adding a brand-new top-level prefix requires adding that prefix to `ALLOWED_PATHS.json`.

Current overlay modules (7 files):

| Overlay path | Purpose |
| --- | --- |
| `packages/subprocess/subprocess-local/src/win7/runtime-env.ts` | `win7ResourcesDir`, `applyWin7BundledEnv` (injects win7-kit, posix (`usr/bin`, `bin`, `ucrt64/bin`, `mingw64/bin`, `cmd`), bundled python/node and pwsh into child `PATH` and sets `DSH_WIN7_COMPAT`/`DSH_WIN7_RESOURCES`/`NODE_SKIP_PLATFORM_CHECK`; no-op outside bundled layout), `shouldUsePipeTerminal` (pre-Win10 kernels or `DSH_WIN7_FORCE_PIPE_TERMINAL=1`). |
| `packages/subprocess/subprocess-local/src/win7/pipe-terminal.ts` | `PipeTerminalHandle` / `spawnPipeTerminal`: pipe-backed interactive terminal (`SubprocessTerminalHandle`) that never loads `node-pty`/ConPTY, merges stdout/stderr into `PassThrough`, resolves `done` on child close and terminates process trees idempotently via `taskkillProcessTree`. |
| `apps/desktop/src/win7-process-env-shared.ts` | Pure Node builtin bootstrap (`findResources`, `bootstrapWin7ProcessEnv`) usable in main and non-Electron processes. |
| `apps/desktop/src/win7-process-env.ts` | Electron main bootstrap `initDesktopWin7Env`: runs shared bootstrap and appends software compositing flags (`disable-gpu-compositing`, `disable-direct-composition`, `disable-smooth-scrolling`) on pre-Win10 kernels before `app` ready. |
| `apps/desktop-host/src/win7-process-env.ts` | Copy of `bootstrapWin7ProcessEnv` inside `desktop-host` package (used by both `index.ts` Host main and `cli.ts` `runDesktopCli`). |
| `apps/cli/src/win7-process-env.ts` | Copy of `bootstrapWin7ProcessEnv` inside CLI package (walks up from `process.execPath` up to 8 parents to find `<install>/resources` with `win7-kit` + `runtime`, or uses `DSH_WIN7_RESOURCES` / Electron `process.resourcesPath` / `DSH_DESKTOP_NODE_EXECUTABLE`). |
| `apps/cli/src/win7-cli-env.ts` | `initWin7CliEnv()` thin entry wrapper called by `apps/cli/src/bin.ts` `runCli` before argument parsing and `loadLayeredEnv` (so `.env` layer inheritance and `resolveDshHome()` see bundled defaults). |

Note on intentional duplication: the `bootstrapWin7ProcessEnv` body appears in 3 package-local copies because cross-package relative imports outside a package's tsconfig `include` break upstream's strict composite TypeScript project references, and these are internal upstream packages not exported as library entry points. They are pure Node-builtin code, small and covered by identical unit expectations; keep their logic in sync when editing.
