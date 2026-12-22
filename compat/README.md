# compat/ — built-in Windows 7 compatibility kit (`win7fixups.dll` + api-set forwarders)

The compatibility kit absorbs Win8+ API import gaps in **unmodified upstream and third-party binaries** (Electron, Node, CPython, MinGit/msys, LibreOffice `dsoffice.exe`, native `.node` modules) so those binaries do **not** have to be downgraded for Windows 7 SP1 x64.

## Design invariants

1. **App-local only — zero injection, zero system modification.**
   `win7fixups.dll` and the `api-ms-*.dll` forwarders are ordinary DLL files loaded by the standard Windows loader from the application directory / `PATH`. We never use IFEO, AppInit_DLLs, VxKex, DLL injection into other processes or global API hooks, and nothing is written to `System32` or `SysWOW64`. This is why the kit must sit next to target executables (and/or on bundled `PATH` via `resources/win7-kit/`), and why `win7 imports` and `win7 graph` exist to prove no unresolved import points at a Win7 system DLL.
2. **No CRT dependency inside `win7fixups.dll` itself.**
   Compiled with `x86_64-w64-mingw32-gcc -shared -O2 -static -nostdlib -fno-builtin -Wl,--entry=0 -Wl,--build-id=none -Wl,--no-insert-timestamp` linking `-lshlwapi -lkernel32 -luser32 -lgdi32 -ladvapi32 -lgcc`:
   - zero UCRT imports (so the kit does not create a chicken-and-egg UCRT dependency on bare Win7);
   - `-fno-builtin` plus manual byte loops prevent GCC from synthesizing unlinked CRT `memcpy`/`memset` calls;
   - `-lgcc` supplies only static compiler runtime helpers such as `___chkstk_ms` (stack probing for large stack frames), which is pure assembly under the **GCC Runtime Library Exception** and has no CRT dependency;
   - `.def` files generate export/forward entries; `-Wl,--build-id=none -Wl,--no-insert-timestamp` makes builds deterministic (identical inputs produce byte-identical `win7fixups.dll`).
3. **Delegate to the real OS first (`KIM_REAL`).**
   Where the OS actually exports the real function, call it — kit emulations exist only for systems missing the primitive (or specific broken behavior we deliberately override via `semanticRedirects` like `LoadLibraryExW`). `DSH_WIN7_KIT_EMULATE_ONLY=1` disables that delegation so `kit smoke` exercises our Win7 code paths even when run on a Windows 11 build host.
4. **Never fake capabilities; fail open honestly and record the semantic difference.**
   Missing capabilities (WinRT activation `RoGetActivationFactory`, WinRT restricted error origination, DPI awareness contexts, synthetic pointer injection, DXGI2 factory creation, XState VA clone snapshots, etc.) return documented `E_NOTIMPL`, `ERROR_NOT_SUPPORTED`, `FALSE` or `NULL` (with optional `out` pointers nulled only where the signature marks them as `out`) so callers take their own legacy fallback paths rather than crashing on `int3` `CHECK`s. Semantic losses are listed in `docs/win7-compat.md`.
5. **Two-tier CRT/loader architecture.**
   - Tier A: `win7fixups.dll` + `api-ms-*` forwarders + `LoadLibraryExW` wrapper + PE import descriptor re-attribution (`tools/win7/shimimports.mjs`) + reviewed `relink` name substitutions + dynamic `ProcessPrng`/`GetHostNameW`/User-Agent binary patches.
   - Tier B: **app-local Microsoft UCRT + VC++ redist** (`ucrtbase.dll`, `api-ms-win-crt-*.dll` from Windows SDK `10.0.19041.0` and `msvcp140*.dll`/`vcruntime140*.dll`/`concrt140.dll` from VS 2022 `14.44.35112`, sha256-pinned in `config/redist-manifest.json`). On Windows 7 without KB2999226, `System32\ucrtbase.dll` does not exist, so the loader finds `ucrtbase.dll` and its `api-ms-win-crt-*` contracts from application directories (where `win7 apply` stages them) and `PATH` (`win7-kit`). On Win10/11 the OS already ships UCRT in `System32`, which `KIM_REAL`/OS behavior uses normally.

## Files

- `src/win7fixups.c` — all C implementations (~120 exported symbols). Every `functions` row with `kit: "win7fixups"` in `config/win7-missing.json` and every `semanticRedirects` row must have a matching `__declspec(dllexport)` implementation here (`kit build` fails otherwise).
- `tests/kit-smoke.c` — runtime semantic smoke program compiled by `make kit-smoke` and run **twice**: with `DSH_WIN7_KIT_EMULATE_ONLY=1` (emulation) and without (delegation). Both must exit 0.
- `tests/win7-exitcode.c` — helper C fixture (exit-code / loader failure probe utility).
- `out/` — build output (gitignored): `win7fixups.dll`, `api-ms-*.dll` complete forwarders, `win7fixups-forward.def` (non-kit Win7 host forwarders compiled into `win7fixups.dll`), per-set `.def` files, `manifest.json` and `kit-smoke.exe` (compiled by `kit smoke`).

## How api-set forwarders work on Windows 7

Windows 7's `apisetschema.dll` only knows Windows 7-era api-set contracts. When an import descriptor names a newer set (e.g. `api-ms-win-core-synch-l1-2-0.dll` for `WaitOnAddress`/`WakeByAddress*`, `api-ms-win-core-path-l1-1-0.dll` for Python's `PathCch*`, `api-ms-win-core-winrt-error-l1-1-1.dll` for `RoOriginateLanguageException`), Win7's loader looks for `<set>.dll` on disk — starting with the application directory and `PATH`.

`emitCompleteApiSetDefs` (`tools/win7/imports.mjs`, invoked by `tools/kit/build.mjs`) builds each needed forwarder from **all names imported from that set across all patched trees**:

- if the name is implemented by kit C code (`isKitImpl` / `cExports`), export forwards to `win7fixups.<Name>`;
- otherwise (Win7 already exports that function in a concrete host DLL, e.g. `kernel32`, `ntdll`, `shlwapi`), export forwards directly to `<win7-host-stem>.<Name>` — never point it at `win7fixups` when kit does not implement it;
- every forward target is verified at kit build time against the freshly built `win7fixups.dll` export table or the Win7 6.1 export dump — an unknown name like an unimplemented WinRT function fails `kit build` loudly instead of shipping a broken forwarder.

`win7fixups.dll` also embeds `win7fixups-forward.def` so descriptors re-attributed to `win7fixups.dll` by `shimimports` (whole `kernel32.dll` / `ntdll.dll` / `ws2_32.dll` descriptors moved because they contained kit symbols or ordinals) find all their non-kit imports as forwarder exports to the original Win7 host DLLs.

## Commands

```sh
make kit             # node tools/cli.mjs kit build -> builds compat/out, self-verifies forwards and imports
make kit-smoke       # compiles tests/kit-smoke.c (-O1 -static) and runs both emulation and delegation modes
make win7-symbols    # checks config/win7-missing.json against 6.1/6.2/10.0 export dumps
```

For ordinal imports that Win7 cannot satisfy, use `config/win7-missing.json` `staticOrdinals` (`dll`, `ordinal`, `name`, `targetModule`) plus `shimimports`'s INT-slot `IMAGE_IMPORT_BY_NAME` conversion (IAT addresses never move; INT array entries are rewritten in section tail space after verifying in memory before atomic file replacement). On ordinal forwarding inside a kit forwarder, ordinal exports in `.def` forward to a kit C symbol (never leave bare ordinal imports pointing at a Win7-absent module).

See `docs/win7-compat.md` for the complete symbol-by-symbol semantics table and measured evidence.
