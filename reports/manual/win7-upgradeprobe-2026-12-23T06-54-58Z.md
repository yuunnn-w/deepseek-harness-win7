# Windows 7 upgrade & official-isolation probe — 2026-12-23T06-54-58Z

- host: `azusa@192.168.0.107:22` (test root `D:\Code\deepseek-harness-win7-test`, probe staging `D:\Code\deepseek-harness-win7-test\upgrade-probe`)
- new installer: `deepseek-harness-win7-0.3.0-rc.4-win-x64-unsigned.exe` sha256: `3868a8ed8a16fe47b38e5115d649ad51851102d0c654a74b22f15f18019e9ac0`
- old installer: `old-installer-340ec249.exe` sha256: `340ec249bff927274d4ce115e1bc254be13dda9f95da3fefa4ba49f61cd4abf7`
- local model: `http://192.168.0.112:8080/v1` (`qwen3.8-flash-next-iq3_s`)
- result: **FAIL** (passed 8/15 planned steps, skipped 0, cleanupOk=false, stagingRemoved=true)

## preconditions — PASS (1211 ms)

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

## default-install — PASS (20695 ms)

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

## env-isolation — PASS (4871 ms)

- detail: scenDefault=True scenOverride=True shimsOk=True officialOk=True
- remote exit code: 0

```json
{
  "mismatches": [],
  "s2Errors": [],
  "s2Detail": "driver rc=0 driverOk=True sentinelsOk=True",
  "shimVersions": [
    "dsh-win7.cmd: rc=0 out=0.3.0-rc.4",
    "dsh.cmd: rc=0 out=0.3.0-rc.4"
  ],
  "s1Errors": [],
  "s1Detail": "driver rc=0 driverOk=True sentinelsOk=True"
}
```

## ambient-registry-env — PASS (11867 ms)

- detail: regSet=True ambientRegDshIgnoredUsedWin7Default=True explicitProcessDshHonored=True userEnvRestored=True officialBaselineOk=True
- remote exit code: 0

```json
{
  "userEnvRestored": true,
  "mismatches": [],
  "caseB": {
    "stdoutSample": "DSH_W7_REG_EXPLICIT_OK",
    "checks": {
      "exitCodeZero": true,
      "exactTokenStdout": true,
      "win7HomeWritten": true,
      "dotDshNotCreated": true,
      "win7DefaultNotCreatedWhenExpected": true,
      "officialDshHomeUntouched": true,
      "officialAgentsHomeUntouched": true
    },
    "ok": true,
    "stderrTail": "dsh: reasoning:\nThe user wants exactly the token. Just reply with it.\n",
    "homeFiles": 7
  },
  "caseA": {
    "stdoutSample": "DSH_W7_REG_AMBIENT_OK",
    "checks": {
      "exitCodeZero": true,
      "exactTokenStdout": true,
      "win7HomeWritten": true,
      "dotDshNotCreated": true,
      "win7DefaultNotCreatedWhenExpected": true,
      "officialDshHomeUntouched": true,
      "officialAgentsHomeUntouched": true
    },
    "ok": true,
    "stderrTail": "dsh: reasoning:\nThe user wants exactly the token.\n",
    "homeFiles": 7
  }
}
```

## model-home — FAIL (11423 ms)

- detail: modelHomeScenariosOk=False officialBaselineOk=True
- remote exit code: 1

```json
{
  "scenarios": {
    "default": {
      "stdoutSample": "DSH_W7_DEFAULT_OK",
      "checks": {
        "exitCodeZero": true,
        "exactTokenStdout": true,
        "win7HomeWritten": false,
        "dotDshNotCreated": true,
        "win7DefaultNotCreatedWhenExpected": true,
        "officialDshHomeUntouched": false,
        "officialAgentsHomeUntouched": true
      },
      "ok": false,
      "stderrTail": "dsh: reasoning:\nThe user is asking for a reply that contains exactly this token and nothing else: DSH_W7_DEFAULT_OK\n",
      "homeFiles": 0
    },
    "override": {
      "stdoutSample": "DSH_W7_OVERRIDE_OK",
      "checks": {
        "exitCodeZero": true,
        "exactTokenStdout": true,
        "win7HomeWritten": true,
        "dotDshNotCreated": true,
        "win7DefaultNotCreatedWhenExpected": true,
        "officialDshHomeUntouched": true,
        "officialAgentsHomeUntouched": true
      },
      "ok": true,
      "stderrTail": "dsh: reasoning:\nThe user wants exactly the token DSH_W7_OVERRIDE_OK and nothing else.\n",
      "homeFiles": 7
    }
  },
  "mismatches": []
}
```

## path-owner — PASS (5530 ms)

- detail: inspect1 rc=0 fpLen=64 ; install1 ok=True wOwner=C:\Users\azusa\AppData\Local\Programs\DeepSeek-Harness-win7\resources\runtime\cli\bin pathHasBin=True ; remove ok=True wOwnerRem= pathRestored=True ; reinstall-for-uninstall-test ok=True
- remote exit code: 0

```json
{
  "stderr": "",
  "notes": [
    "inspect1 rc=0 fpLen=64",
    "install1 ok=True wOwner=C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek-Harness-win7\\resources\\runtime\\cli\\bin pathHasBin=True",
    "remove ok=True wOwnerRem= pathRestored=True",
    "reinstall-for-uninstall-test ok=True"
  ]
}
```

## gui-isolation — FAIL (48554 ms)

- detail: gui=mainAlive=True maxRenderers=0 visibleWindows=1 kitOk=True ucrtOk=True userDataOk=False userDataEntries=0 protoStillOurs=False officialOk=True
- remote exit code: 1

```json
{
  "win7UserDataCount": 0,
  "hasScreens": true,
  "protoCmd": null,
  "win7UserDataDir": "C:\\Users\\azusa\\AppData\\Roaming\\DeepSeek Harness Win7",
  "guiDetail": "mainAlive=True maxRenderers=0 visibleWindows=1 kitOk=True ucrtOk=True",
  "mismatches": []
}
```

## repeat-upgrade — PASS (20441 ms)

- detail: rc=0 samePath=True junkGone=True markerKept=True ownerKept=True pathKept=True stale=0 officialOk=True
- remote exit code: 0

```json
{
  "stale": [],
  "stderr": "",
  "mismatches": [],
  "uninstallKeys": [
    "e0f68cf3-0f6d-54ca-ae26-44167b38c760"
  ]
}
```

## relocate-upgrade — FAIL (23169 ms)

- detail: rc=0 locOk=True unKeys=1 oldMainGone=True oldResGone=True oldPathRemoved=False officialOk=True
- remote exit code: 1

```json
{
  "newDir": "D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\relocated-app",
  "oldDir": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek-Harness-win7",
  "oldDirEntries": 0,
  "oldDirStillExists": false,
  "stderr": "",
  "mismatches": []
}
```

## uninstall-relocated — FAIL (5406 ms)

- detail: un=True pathSame=False regClean=False userDataCleaned=True officialOk=True
- remote exit code: 1

```json
{
  "regClean": {
    "ok": false,
    "regKeyGone": true,
    "protoGone": true,
    "wOwnerDir": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek-Harness-win7\\resources\\runtime\\cli\\bin"
  },
  "uninstall": {
    "targetDirLeft": false,
    "exitCode": 0,
    "uninstallKeysLeft": [],
    "ok": true,
    "installLocLeft": null,
    "timedOut": false,
    "mainExeGone": true
  },
  "mismatches": []
}
```

## old-custom-install — PASS (22286 ms)

- detail: oldInstaller rc=0 oldDir=D:\Code\deepseek-harness-win7-test\upgrade-probe\old-custom-app oldShimAbsent=True legacyInstallOk=True
- remote exit code: 0

```json
{
  "legacyNote": "legacyDir=D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\old-custom-app\\resources\\runtime\\cli\\bin rc=0 err=",
  "stderr": "",
  "location": "D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\old-custom-app"
}
```

## old-to-new-custom-upgrade — PASS (21112 ms)

- detail: rc=0 asarChanged=True newShims=True keepOk=True legacyMigrated=True legacyRestored=True pathKept=True
- remote exit code: 0

```json
{
  "legDirAfterMigration": null,
  "stale": [],
  "wOwner": "D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\old-custom-app\\resources\\runtime\\cli\\bin",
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
  "stderr": "",
  "uninstallKeys": [
    "e0f68cf3-0f6d-54ca-ae26-44167b38c760"
  ]
}
```

## uninstall-upgraded-custom — FAIL (7799 ms)

- detail: un=True pathRestoredByUninstaller=False legacyOwnerUntouched=True officialBaselineOk=False
- remote exit code: 1

```json
{
  "uninstall": {
    "targetDirLeft": false,
    "exitCode": 0,
    "uninstallKeysLeft": [],
    "ok": true,
    "installLocLeft": null,
    "timedOut": false,
    "mainExeGone": true
  },
  "mismatches": [
    "dirDigest changed: officialUpdater"
  ]
}
```

## old-default-to-new-default-upgrade — FAIL (45262 ms)

- detail: oldInstalledAtOldDefault=True newInPlaceAtRegisteredPath=True noDuplicateNewDefault=True unKeys=1 officialOk=False
- remote exit code: 1

```json
{
  "mismatches": [
    "dirDigest changed: officialUpdater"
  ],
  "locAfterNew": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek Harness Win7",
  "newDefaultDir": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek-Harness-win7",
  "oldStderr": "",
  "newStderr": "",
  "locAfterOld": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek Harness Win7",
  "oldDefaultDir": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek Harness Win7"
}
```

## final-uninstall-audit — FAIL (7730 ms)

- detail: un=True pathRestoredByUninstaller=False shortcutsExactBaseline=True userDataClean=True officialMismatches=1 payloadLeft=0
- remote exit code: 1

```json
{
  "officialBaselineMismatches": [
    "dirDigest changed: officialUpdater"
  ],
  "shortcutsIdenticalToBaseline": true,
  "uninstall": {
    "targetDirLeft": false,
    "exitCode": 0,
    "uninstallKeysLeft": [],
    "ok": true,
    "installLocLeft": null,
    "timedOut": false,
    "mainExeGone": true
  },
  "regClean": {
    "ok": false,
    "regKeyGone": true,
    "protoGone": true,
    "wOwnerDir": "D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\old-custom-app\\resources\\runtime\\cli\\bin"
  },
  "pathRestoredByUninstaller": false,
  "win7UserDataClean": true,
  "payloadLeft": []
}
```

## cleanup-sentinels — FAIL (4699 ms)

- detail: pathRestored=True syntheticSentinelsRemoved=True preCleanupOfficialBaselineOk=False win7DefaultDirsClean=True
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
