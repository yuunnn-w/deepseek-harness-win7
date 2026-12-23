# Windows 7 official (VxKex-adapted) vs Win7 (no VxKex) coexistence probe — 2026-12-23T08-34-59Z

- host: `azusa@192.168.0.107:22` (probe staging `D:\Code\deepseek-harness-win7-test\coexist-probe`)
- official installer: sha256 `3fecf421897df50603e2a559ca900212b5274d629ab2621dba8c64478a5d2e0f`, Authenticode `Valid` signer `CN="Hangzhou DeepSeek Artificial Intelligence Co., Ltd.", O="Hangzhou DeepSeek Artificial Intelligence Co., Ltd.", L=Hangzhou, S=Zhejiang, C=CN, OID.1.3.6.1.4.1.311.60.2.1.1=Hangzhou, OID.1.3.6.1.4.1.311.60.2.1.2=Zhejiang, OID.1.3.6.1.4.1.311.60.2.1.3=CN, SERIALNUMBER=91330105MACPN4X08Y, OID.2.5.4.15=Private Organization`, URL `https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe`
- new Win7 installer sha256: `b41466baf4d2cef97fa7d313098e8b89e12229268121c4820a748816a56c26f8`; old Win7 installer sha256: `340ec249bff927274d4ce115e1bc254be13dda9f95da3fefa4ba49f61cd4abf7`
- model for Win7 agent runs: `http://192.168.0.112:8080/v1` (`qwen3.8-flash-next-iq3_s`)
- result: **PASS** (passed 9/9, skipped 0, cleanupOk=true, stagingRemoved=true, officialLeftInstalled=true)

## precheck-official-installer — PASS (1156 ms)

- script: `coexist_official_setup.ps1`
- detail: bad=0 kexdllExists=True ifeoInstPre=False ifeoOffExePre=True officialAlreadyInstalled=True ramGiB=63.8
- remote exit code: 0

```json
{
  "bad": [],
  "officialExeIfeoRootPreExisted": true,
  "installerIfeoRootPreExisted": false,
  "officialAlreadyInstalled": true,
  "officialDesktopLnkPreExisted": true,
  "ramBytes": 68520034304
}
```

## install-official — PASS (1068 ms)

- script: `coexist_official_setup.ps1`
- detail: officialInstalled=True skippedInstall=True attempts=1 installDir=C:\Users\azusa\AppData\Local\Programs\DeepSeek Harness
- remote exit code: 0

```json
{
  "version": "0.3.0-rc.4",
  "attempts": [
    {
      "installDir": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek Harness",
      "skippedInstall": true,
      "ok": true,
      "spoof": -1,
      "exePath": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek Harness\\DeepSeek Harness.exe"
    }
  ]
}
```

## adapt-vxkex-and-test-official — PASS (47548 ms)

- script: `coexist_official_setup.ps1`
- detail: officialVxKexWindowOk=True workingSpoof=4 workingStrongSpoof=0 lnkArgs=--disable-direct-composition --disable-gpu-compositing dshPointsToOfficial=True lnkCreatedByUs=False
- remote exit code: 0

```json
{
  "expectedAppDataAlt": "C:\\Users\\azusa\\AppData\\Roaming\\DeepSeek Harness",
  "officialHomeExists": true,
  "lnkArguments": "--disable-direct-composition --disable-gpu-compositing",
  "officialUserDataAltExists": false,
  "officialUserDataExpectedExists": true,
  "desktopShortcutPath": "C:\\Users\\azusa\\Desktop\\DeepSeek Harness.lnk",
  "launcherExe": "C:\\Program Files\\VxKex\\VxKexLdr.exe",
  "expectedAppDataPrimary": "C:\\Users\\azusa\\AppData\\Roaming\\@deepseek-ai\\dsh-desktop",
  "dshCmd": "\"C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek Harness\\DeepSeek Harness.exe\" \"%1\"",
  "attempts": [
    {
      "vxKexModules": [
        "C:\\Program Files\\VxKex\\Kex64\\kxnet.DLL",
        "C:\\Program Files\\VxKex\\Kex64\\kxcrt.DLL",
        "C:\\Program Files\\VxKex\\Kex64\\kxnt.dll",
        "C:\\Program Files\\VxKex\\Kex64\\kxcryp.DLL",
        "C:\\Program Files\\VxKex\\Kex64\\kxbase.DLL",
        "C:\\Program Files\\VxKex\\Kex64\\kxadvapi.DLL",
        "C:\\Program Files\\VxKex\\Kex64\\kxcom.DLL",
        "C:\\Program Files\\VxKex\\Kex64\\ucrtbase.DLL",
        "C:\\Program Files\\VxKex\\Kex64\\kxdw.DLL",
        "C:\\Program Files\\VxKex\\Kex64\\kxmi.DLL",
        "C:\\Program Files\\VxKex\\Kex64\\kxuser.DLL",
        "C:\\Windows\\SYSTEM32\\KexDll.dll",
        "C:\\Program Files\\VxKex\\Kex64\\dwrw10.dll"
      ],
      "strongSpoof": 0,
      "spoof": 4,
      "windowsSeen": [
        "Chrome_WidgetWin_1|DeepSeek Harness|3080844"
      ],
      "screenshot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-4-strong-0-shot-1.png",
      "ok": true,
      "cleanBeforeLaunch": true,
      "ifeoSubRel": "Software\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\DeepSeek Harness.exe\\VxKex_8B6B31EC0389E7BE",
      "screenshot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-4-strong-0-shot-2.png",
      "vFlagsOk": true,
      "windowsCount": 1,
      "maxDiffRatio": 0.9953,
      "vxKexModuleCount": 13
    }
  ]
}
```

## official-active-baseline — PASS (9417 ms)

- script: `coexist_matrix.ps1`
- detail: officialBaselineReady=True dshPointsToOfficial=True offProcsGone=True officialDir=C:\Users\azusa\AppData\Local\Programs\DeepSeek Harness homeDigestEntries=9
- remote exit code: 0

```json
{
  "dshCmd": "\"C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek Harness\\DeepSeek Harness.exe\" \"%1\"",
  "mismatches": [],
  "officialUserDataAltExists": false,
  "officialVersion": "0.3.0-rc.4",
  "officialHomeExists": true,
  "officialDir": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek Harness",
  "offProcsGone": true,
  "officialUserDataPrimaryExists": true
}
```

## win7-install-default — PASS (24164 ms)

- script: `coexist_matrix.ps1`
- detail: win7Installed=True rc=0 locOk=True shimsOk=True officialFullUnchanged=True ourIfeoClean=True
- remote exit code: 0

```json
{
  "defDir": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek-Harness-win7",
  "stderr": "",
  "mismatches": [],
  "win7DesktopShortcut": "C:\\Users\\azusa\\Desktop\\DeepSeek Harness Win7.lnk"
}
```

## coexist-env-and-model — PASS (15307 ms)

- script: `coexist_matrix.ps1`
- detail: dshWin7VersionOk=True ambientOfficialDshIgnoredModelOk=True dedicatedWin7HomeModelOk=True envRestored=True officialFullUnchanged=True
- remote exit code: 0

```json
{
  "mismatches": [],
  "versionOut": "0.3.0-rc.4",
  "caseB": {
    "stdoutSample": "DSH_COEX_DEDICATED_OVERRIDE_OK",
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
    "stderrTail": "dsh: reasoning:\nThe user asked to reply with exactly the token and nothing else.\ndsh: reasoning:\nThe command can't run, but the user only asked me to reply with a token. I should reply with exactly that token and nothing else.\n",
    "homeFiles": 7
  },
  "caseA": {
    "stdoutSample": "DSH_COEX_AMBIENT_OFFICIAL_OK",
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
    "stderrTail": "dsh: reasoning:\nThe user wants exactly the token DSH_COEX_AMBIENT_OFFICIAL_OK and nothing else.\n",
    "homeFiles": 7
  }
}
```

## coexist-gui-side-by-side — PASS (116477 ms)

- script: `coexist_matrix.ps1`
- detail: win7SoloOk=True win7SoloOfficialUntouched=True bothSimultaneousOk=True dshOfficialUntouched=True dswIsOurs=True staticOk=True postRefreshOk=True
- remote exit code: 0

```json
{
  "soloShot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\win7-solo-coexist-shot-1.png",
  "soloShot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\win7-solo-coexist-shot-2.png",
  "bothStaticMismatches": [],
  "offLnk": "C:\\Users\\azusa\\Desktop\\DeepSeek Harness.lnk",
  "postRefreshMismatches": [],
  "soloMismatches": [],
  "sideBySideApps": [
    {
      "maxRenderers": 2,
      "kitFromOwnDir": false,
      "ok": true,
      "name": "official-vxkex",
      "lastMain": 1,
      "uniqueWindows": 1,
      "expectKind": "official-vxkex",
      "vxKexSeen": true,
      "maxDiffRatio": 0.9953,
      "vxKexModuleCount": 13
    },
    {
      "maxRenderers": 2,
      "kitFromOwnDir": true,
      "ok": true,
      "name": "win7-no-vxkex",
      "lastMain": 1,
      "uniqueWindows": 1,
      "expectKind": "win7-no-vxkex",
      "vxKexSeen": false,
      "maxDiffRatio": 0.9972,
      "vxKexModuleCount": 0
    }
  ],
  "win7Lnk": "C:\\Users\\azusa\\Desktop\\DeepSeek Harness Win7.lnk",
  "dshCmd": "\"C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek Harness\\DeepSeek Harness.exe\" \"%1\"",
  "bothShot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\coexist-side-by-side-shot-1.png",
  "bothShot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\coexist-side-by-side-shot-2.png",
  "dswCmd": "\"C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek-Harness-win7\\DeepSeek Harness Win7.exe\" \"%1\""
}
```

## coexist-upgrade-win7 — PASS (50744 ms)

- script: `coexist_matrix.ps1`
- detail: preUninstallOk=True oldInstalled=True newUpgradeRc=0 asarChanged=True newShim=True keepOk=True win7UnKeys=1 officialFullUnchanged=True
- remote exit code: 0

```json
{
  "oldStderr": "",
  "newStderr": "",
  "mismatches": []
}
```

## coexist-uninstall-win7-verify-official — PASS (48329 ms)

- script: `coexist_matrix.ps1`
- detail: win7UninstallOk=True win7KeysGone=True pathRestoredByUninstaller=True userDataClean=True updaterCacheClean=True officialFullUnchangedBeforeRelaunch=True officialRelaunchAfterOurUninstallOk=True
- remote exit code: 0

```json
{
  "postUninstallOfficialShot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-after-win7-uninstall-shot-1.png",
  "uninstall": {
    "exeGone": true,
    "dirLeft": false,
    "ok": true,
    "rc": 0
  },
  "postUninstallOfficialShot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-after-win7-uninstall-shot-2.png",
  "mismatches": []
}
```

## cleanup-coexist-staging — PASS (1732 ms)

- script: `coexist_matrix.ps1`
- detail: officialLeftInstalled=True officialDesktopShortcutKept=True officialVxKexIfeoKept=True dshProtocolStillOfficial=True win7TestInstallRemoved=True
- remote exit code: 0

```json
{
  "notes": [
    "user Path and DSH_HOME/DSH_AGENTS_HOME restored from baseline",
    "installer VxKex IFEO probe entry removed; official exe IFEO left intact"
  ]
}
```
