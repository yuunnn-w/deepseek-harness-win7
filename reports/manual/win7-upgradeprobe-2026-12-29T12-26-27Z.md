# Windows 7 upgrade & official-isolation probe — 2026-12-29T12-26-27Z

- host: `azusa@192.168.0.107:22` (test root `D:\Code\deepseek-harness-win7-test`, probe staging `D:\Code\deepseek-harness-win7-test\upgrade-probe`)
- new installer: `deepseek-harness-win7-0.4.0-rc.1-win-x64-unsigned.exe` sha256: `c53a4003ac3798e852afb22dd62fa849d6e3321f017ad071727a2c84480275a5`
- old installer: `old-0.1.2.exe` sha256: `fc13faa3f73d0776a2a18c08b6bca3bfa2e287400c476e82b2325d2ffffb9952`
- local model: `http://192.168.0.112:8080/v1` (`deepseek-v4.1-flash-1214`)
- result: **PASS** (passed 15/15 planned steps, skipped 0, cleanupOk=true, stagingRemoved=true)

## preconditions — PASS (7295 ms)

- detail: sentinels ready; win7ShortcutPre=False mismatches=0
- remote exit code: 0

```json
{
  "createdOfficialProto": false,
  "osVersion": "6.1.7601.65536",
  "createdOfficialHome": false,
  "psVersion": "2.0",
  "mismatches": []
}
```

## default-install — PASS (21933 ms)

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

## env-isolation — PASS (5848 ms)

- detail: scenDefault=True scenOverride=True shimsOk=True officialOk=True
- remote exit code: 0

```json
{
  "mismatches": [],
  "s2Errors": [],
  "s2Detail": "driver rc=0 driverOk=True sentinelsOk=True",
  "shimVersions": [
    "dsh-win7.cmd: rc=0 out=0.4.0-rc.1",
    "dsh.cmd: rc=0 out=0.4.0-rc.1"
  ],
  "s1Errors": [],
  "s1Detail": "driver rc=0 driverOk=True sentinelsOk=True"
}
```

## ambient-registry-env — PASS (63155 ms)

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
    "stderrTail": "dsh: reasoning:\nThe user asks to reply with exactly that token and nothing else. No tools needed. Just output.\n",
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
    "stderrTail": "dsh: reasoning:\nThe user wants exactly the token DSH_W7_REG_AMBIENT_OK and nothing else. Just reply. No tools needed.\n",
    "homeFiles": 7
  }
}
```

## model-home — PASS (59801 ms)

- detail: modelHomeScenariosOk=True officialBaselineOk=True
- remote exit code: 0

```json
{
  "scenarios": {
    "default": {
      "stdoutSample": "DSH_W7_DEFAULT_OK",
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
      "stderrTail": "",
      "homeFiles": 7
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
      "stderrTail": "",
      "homeFiles": 7
    }
  },
  "mismatches": []
}
```

## path-owner — PASS (5443 ms)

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

## gui-isolation — PASS (51149 ms)

- detail: gui=mainAlive=True maxRenderers=2 visibleWindows=1 kitOk=True ucrtOk=True userDataOk=True userDataEntries=21 protoStillOurs=True officialOk=True
- remote exit code: 0

```json
{
  "win7UserDataCount": 21,
  "hasScreens": true,
  "stderrTail": "[1868:1229/203137.382:ERROR:net\\dns\\dns_config_service_win.cc:528] DNS registry watch failed to start.\r\nError occurred in handler for 'dsh-desktop:mandatory-status': Error: No handler registered for 'dsh-desktop:mandatory-status'\r\n    at Session.<anonymous> (node:electron/js2c/browser_init:1:119221)\r\n    at Session.emit (node:events:514:28)\r\n",
  "protoCmd": "\"C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek-Harness-win7\\DeepSeek Harness Win7.exe\" \"%1\"",
  "win7UserDataDir": "D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\appdata\\DeepSeek Harness Win7",
  "guiDetail": "mainAlive=True maxRenderers=2 visibleWindows=1 kitOk=True ucrtOk=True",
  "mismatches": []
}
```

## repeat-upgrade — PASS (22495 ms)

- detail: rc=0 samePath=True obsoletePayloadGone=True userInsideKept=True junctionTargetKept=True manifest=True markerKept=True ownerKept=True pathKept=True stale=0 officialOk=True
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

## relocate-upgrade — PASS (22694 ms)

- detail: rc=0 locOk=True unKeys=1 oldMainGone=True oldResGone=True oldPathRemoved=True officialOk=True
- remote exit code: 0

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

## uninstall-relocated — PASS (9932 ms)

- detail: un=True pathSame=True regClean=True userDataCleaned=True officialOk=True
- remote exit code: 0

```json
{
  "regClean": {
    "ok": true,
    "regKeyGone": true,
    "protoGone": true,
    "wOwnerDir": null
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

## old-custom-install — PASS (21321 ms)

- detail: oldInstaller rc=0 oldDir=D:\Code\deepseek-harness-win7-test\upgrade-probe\old-custom-app oldGeneration=modern oldShimConsistent=True legacyInstallOk=True oldPkgWroteSharedUpdaterCache=False
- remote exit code: 0

```json
{
  "legacyNote": "legacyDir=D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\old-custom-app\\resources\\runtime\\cli\\bin rc=0 err=",
  "oldPkgWroteSharedUpdaterCache": false,
  "stderr": "",
  "location": "D:\\Code\\deepseek-harness-win7-test\\upgrade-probe\\old-custom-app"
}
```

## old-to-new-custom-upgrade — PASS (26050 ms)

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

## uninstall-upgraded-custom — PASS (11076 ms)

- detail: un=True pathRestoredByUninstaller=True legacyOwnerUntouched=True officialBaselineOk=True
- remote exit code: 0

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
  "mismatches": []
}
```

## old-default-to-new-default-upgrade — PASS (48265 ms)

- detail: oldGeneration=modern oldInstalledAtExpectedDefault=True oldDefaultDir=C:\Users\azusa\AppData\Local\Programs\DeepSeek-Harness-win7 newInPlaceAtRegisteredPath=True noDuplicateOtherDefault=True unKeys=1 officialOk=True oldPkgWroteSharedUpdaterCache=False
- remote exit code: 0

```json
{
  "locAfterNew": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek-Harness-win7",
  "mismatches": [],
  "oldPkgWroteSharedUpdaterCache": false,
  "oldDefaultDir": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek-Harness-win7",
  "otherDefaultDir": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek Harness Win7",
  "locAfterOld": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek-Harness-win7",
  "oldGeneration": "modern",
  "oldStderr": "",
  "newStderr": ""
}
```

## final-uninstall-audit — PASS (10176 ms)

- detail: un=True pathRestoredByUninstaller=True shortcutsExactBaseline=True userDataClean=True officialMismatches=0 payloadLeft=0
- remote exit code: 0

```json
{
  "officialBaselineMismatches": [],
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
    "ok": true,
    "regKeyGone": true,
    "protoGone": true,
    "wOwnerDir": null
  },
  "pathRestoredByUninstaller": true,
  "win7UserDataClean": true,
  "payloadLeft": []
}
```

## cleanup-sentinels — PASS (3569 ms)

- detail: pathRestored=True syntheticSentinelsRemoved=True preCleanupOfficialBaselineOk=True win7DefaultDirsClean=True
- remote exit code: 0

```json
{
  "preCleanupMismatches": [],
  "notes": [
    "probe-owned legacy OwnerKey restored before audit",
    "user Path restored to baseline"
  ]
}
```
