# Windows 7 upgrade & official-isolation probe — 2026-12-23T06-52-24Z

- host: `azusa@192.168.0.107:22` (test root `D:\Code\deepseek-harness-win7-test`, probe staging `D:\Code\deepseek-harness-win7-test\upgrade-probe`)
- new installer: `deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe` sha256: `3868a8ed8a16fe47b38e5115d649ad51851102d0c654a74b22f15f18019e9ac0`
- old installer: `old-installer-340ec249.exe` sha256: `340ec249bff927274d4ce115e1bc254be13dda9f95da3fefa4ba49f61cd4abf7`
- local model: `http://192.168.0.112:8080/v1` (`qwen3.8-flash-next-iq3_s`)
- result: **FAIL** (passed 2/15 planned steps, skipped 12, cleanupOk=true, stagingRemoved=true)

## preconditions — PASS (1374 ms)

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

## default-install — PASS (18174 ms)

- detail: rc=0 defDir=C:\Users\azusa\AppData\Local\Programs\DeepSeek-Harness-win7 leafOk=True locOk=True unOk=True protoOk=True officialOk=True pathSame=True
- remote exit code: 0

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
  "mismatches": [],
  "uninstallKeys": [
    "e0f68cf3-0f6d-54ca-ae26-44167b38c760"
  ]
}
```

## env-isolation — FAIL (3087 ms)

- detail: scenDefault=False scenOverride=False shimsOk=True officialOk=True
- remote exit code: 1

```json
{
  "mismatches": [],
  "s2Errors": [
    "childBashExit0: exit=127 err=bash: line 1: base64: command not found\n",
    "childBashHomeIsolated: [\"\"] expected D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\custom-override-home",
    "childBashAgentsHomeIsolated: [\"\"] expected D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\custom-override-agents",
    "childBashCompatFlagSet: [\"\"]",
    "explicitChildDshHomeHonored: [\"\"] expected D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\env-override\\explicit-child-home"
  ],
  "s2Detail": "driver rc=1 driverOk=False sentinelsOk=True errors=childBashExit0: exit=127 err=bash: line 1: base64: command not found\n | childBashHomeIsolated: [\"\"] expected D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\custom-override-home | childBashAgentsHomeIsolated: [\"\"] expected D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\custom-override-agents | childBashCompatFlagSet: [\"\"] | explicitChildDshHomeHonored: [\"\"] expected D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\env-override\\explicit-child-home",
  "shimVersions": [
    "dsh-win7.cmd: rc=0 out=0.3.0-rc.4",
    "dsh.cmd: rc=0 out=0.3.0-rc.4"
  ],
  "s1Errors": [
    "childBashExit0: exit=127 err=bash: line 1: base64: command not found\n",
    "childBashHomeIsolated: [\"\"] expected D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\env-default\\profile\\.dsh-win7",
    "childBashAgentsHomeIsolated: [\"\"] expected D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\env-default\\profile\\.agents-win7",
    "childBashCompatFlagSet: [\"\"]",
    "explicitChildDshHomeHonored: [\"\"] expected D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\env-default\\explicit-child-home"
  ],
  "s1Detail": "driver rc=1 driverOk=False sentinelsOk=True errors=childBashExit0: exit=127 err=bash: line 1: base64: command not found\n | childBashHomeIsolated: [\"\"] expected D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\env-default\\profile\\.dsh-win7 | childBashAgentsHomeIsolated: [\"\"] expected D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\env-default\\profile\\.agents-win7 | childBashCompatFlagSet: [\"\"] | explicitChildDshHomeHonored: [\"\"] expected D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\env-default\\explicit-child-home"
}
```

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

## cleanup-sentinels — PASS (5162 ms)

- detail: pathRestored=True syntheticSentinelsRemoved=True preCleanupOfficialBaselineOk=True win7DefaultDirsClean=True
- remote exit code: 0

```json
{
  "preCleanupMismatches": [],
  "notes": [
    "user Path restored to baseline"
  ]
}
```
