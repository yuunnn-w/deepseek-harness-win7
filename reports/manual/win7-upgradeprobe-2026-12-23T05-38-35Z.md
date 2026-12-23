# Windows 7 upgrade & official-isolation probe — 2026-12-23T05-38-35Z

- host: `azusa@192.168.0.107:22` (test root `D:\Code\deepseek-harness-win7-test`, probe staging `D:\Code\deepseek-harness-win7-test\upgrade-probe`)
- new installer: `deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe` sha256: `8af8b66bf0c672bdb7439e570155a875206460a74f564398eb8e3afd83ed5c90`
- old installer: `old-installer-340ec249.exe` sha256: `340ec249bff927274d4ce115e1bc254be13dda9f95da3fefa4ba49f61cd4abf7`
- local model: `http://192.168.0.112:8080/v1` (`qwen3.8-flash-next-iq3_s`)
- result: **FAIL** (passed 1/15 planned steps, skipped 13, cleanupOk=false, stagingRemoved=true)

## preconditions — PASS (1177 ms)

- detail: sentinels ready; win7ShortcutPre=False mismatches=0
- remote exit code: 0

```json
{
  "createdOfficialProto": false,
  "osVersion": "6.1.7601.65536",
  "createdOfficialHome": true,
  "psVersion": "2.0",
  "mismatches": []
}
```

## default-install — FAIL (22953 ms)

- detail: rc=0 defDir=C:\Users\azusa\AppData\Local\Programs\DeepSeek-Harness-win7 leafOk=True locOk=True unOk=True protoOk=True officialOk=False pathSame=True
- remote exit code: 1

```json
{
  "ownerDir": null,
  "basics": {
    "checks": {
      "dshCmd": true,
      "pwsh": true,
      "mainExe": true,
      "rootDshWin7Cmd": true,
      "bash": true,
      "binDshWin7Cmd": true
    },
    "ok": true
  },
  "installerStderr": "",
  "protoCmd": null,
  "mismatches": [
    "dirDigest changed: officialUpdater"
  ],
  "uninstallKeys": [
    "e0f68cf3-0f6d-54ca-ae26-44167b38c760"
  ]
}
```

## env-isolation — SKIP (0 ms)

- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## ambient-registry-env — SKIP (0 ms)

- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## model-home — SKIP (0 ms)

- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## path-owner — SKIP (0 ms)

- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## gui-isolation — SKIP (0 ms)

- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## repeat-upgrade — SKIP (0 ms)

- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## relocate-upgrade — SKIP (0 ms)

- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## uninstall-relocated — SKIP (0 ms)

- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## old-custom-install — SKIP (0 ms)

- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## old-to-new-custom-upgrade — SKIP (0 ms)

- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## uninstall-upgraded-custom — SKIP (0 ms)

- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## old-default-to-new-default-upgrade — SKIP (0 ms)

- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## final-uninstall-audit — SKIP (0 ms)

- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## cleanup-sentinels — FAIL (3200 ms)

- detail: pathRestored=True syntheticSentinelsRemoved=True preCleanupOfficialBaselineOk=False win7DefaultDirsClean=False
- remote exit code: 1

```json
{
  "preCleanupMismatches": [
    "dirDigest changed: officialUpdater"
  ],
  "notes": [
    "user Path restored to baseline"
  ]
}
```
