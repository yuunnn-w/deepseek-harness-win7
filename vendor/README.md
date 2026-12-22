# vendor/ — third-party build artifacts (not committed)

`make vendor` (`node tools/cli.mjs vendor fetch --no-clean`) downloads every artifact listed in
`vendor/manifest.json` and verifies its pinned sha256 before use. `make vendor PROXY=http://127.0.0.1:7890`
routes downloads through a proxy (needed for GitHub release assets where direct TLS times out).

Layout produced under `vendor/`:

- `downloads/` — verified archives: `MinGit-2.56.1.2-64-bit.zip` (latest Git for Windows minimal non-busybox
  bundle, providing `git`, GNU `bash`/`sh`, GNU coreutils) and `PowerShell-7.2.24-win-x64.zip` (portable
  PowerShell 7.2.24 LTS payload). Both are unpacked **app-locally into the install directory** during
  build; nothing is installed into `C:\Program Files` on the target machine.
- `yy-thunks/` — extracted from `YY-Thunks-Objs.zip`: `Config/x64/{6.1.7600,6.2.9200,10.0.10240,...}.txt`
  (real Windows export tables read by `win7 symbols` and `win7 graph`), `objs/x64/` and
  `YY.Depends.Analyzer.exe` (second-opinion `make gate` analyzer).

Third-party licenses: see `../NOTICE` and `../THIRD_PARTY_NOTICES.md`. Source archives for GPL-covered
components and exact rebuild/adaptation notes are recorded in `../docs/win7-compat.md`.
