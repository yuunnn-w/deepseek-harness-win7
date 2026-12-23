# Windows 7 official (VxKex-adapted) vs Win7 (no VxKex) coexistence probe — 2026-12-23T08-27-11Z

- host: `azusa@192.168.0.107:22` (probe staging `D:\Code\deepseek-harness-win7-test\coexist-probe`)
- official installer: sha256 `3fecf421897df50603e2a559ca900212b5274d629ab2621dba8c64478a5d2e0f`, Authenticode `Valid` signer `CN="Hangzhou DeepSeek Artificial Intelligence Co., Ltd.", O="Hangzhou DeepSeek Artificial Intelligence Co., Ltd.", L=Hangzhou, S=Zhejiang, C=CN, OID.1.3.6.1.4.1.311.60.2.1.1=Hangzhou, OID.1.3.6.1.4.1.311.60.2.1.2=Zhejiang, OID.1.3.6.1.4.1.311.60.2.1.3=CN, SERIALNUMBER=91330105MACPN4X08Y, OID.2.5.4.15=Private Organization`, URL `https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe`
- new Win7 installer sha256: `b41466baf4d2cef97fa7d313098e8b89e12229268121c4820a748816a56c26f8`; old Win7 installer sha256: `340ec249bff927274d4ce115e1bc254be13dda9f95da3fefa4ba49f61cd4abf7`
- model for Win7 agent runs: `http://192.168.0.112:8080/v1` (`qwen3.8-flash-next-iq3_s`)
- result: **FAIL** (passed 2/9, skipped 6, cleanupOk=true, stagingRemoved=true, officialLeftInstalled=true)

## precheck-official-installer — PASS (1165 ms)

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

## install-official — PASS (1123 ms)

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

## adapt-vxkex-and-test-official — FAIL (233283 ms)

- script: `coexist_official_setup.ps1`
- detail: officialVxKexWindowOk=False workingSpoof= workingStrongSpoof= lnkArgs=--disable-direct-composition --disable-gpu-compositing dshPointsToOfficial=True lnkCreatedByUs=False
- remote exit code: 1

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
        "Chrome_WidgetWin_1|DeepSeek Harness|1573334"
      ],
      "screenshot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-4-strong-0-shot-1.png",
      "ok": false,
      "cleanBeforeLaunch": true,
      "ifeoSubRel": "Software\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\DeepSeek Harness.exe\\VxKex_8B6B31EC0389E7BE",
      "screenshot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-4-strong-0-shot-2.png",
      "vFlagsOk": true,
      "windowsCount": 1,
      "maxDiffRatio": 0.4794,
      "vxKexModuleCount": 13
    },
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
      "strongSpoof": 1,
      "spoof": 4,
      "windowsSeen": [
        "Chrome_WidgetWin_1|DeepSeek Harness|4063346"
      ],
      "screenshot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-4-strong-1-shot-1.png",
      "ok": false,
      "cleanBeforeLaunch": true,
      "ifeoSubRel": "Software\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\DeepSeek Harness.exe\\VxKex_8B6B31EC0389E7BE",
      "screenshot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-4-strong-1-shot-2.png",
      "vFlagsOk": true,
      "windowsCount": 1,
      "maxDiffRatio": 0.4794,
      "vxKexModuleCount": 13
    },
    {
      "vxKexModules": [],
      "strongSpoof": 0,
      "spoof": 5,
      "windowsSeen": [],
      "screenshot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-5-strong-0-shot-1.png",
      "ok": false,
      "cleanBeforeLaunch": true,
      "ifeoSubRel": "Software\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\DeepSeek Harness.exe\\VxKex_8B6B31EC0389E7BE",
      "screenshot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-5-strong-0-shot-2.png",
      "vFlagsOk": true,
      "windowsCount": 0,
      "maxDiffRatio": 0,
      "vxKexModuleCount": 0
    },
    {
      "vxKexModules": [],
      "strongSpoof": 1,
      "spoof": 5,
      "windowsSeen": [],
      "screenshot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-5-strong-1-shot-1.png",
      "ok": false,
      "cleanBeforeLaunch": true,
      "ifeoSubRel": "Software\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\DeepSeek Harness.exe\\VxKex_8B6B31EC0389E7BE",
      "screenshot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-5-strong-1-shot-2.png",
      "vFlagsOk": true,
      "windowsCount": 0,
      "maxDiffRatio": 0,
      "vxKexModuleCount": 0
    },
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
      "spoof": 0,
      "windowsSeen": [
        "Chrome_WidgetWin_1|DeepSeek Harness|3342436"
      ],
      "screenshot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-0-strong-0-shot-1.png",
      "ok": false,
      "cleanBeforeLaunch": true,
      "ifeoSubRel": "Software\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\DeepSeek Harness.exe\\VxKex_8B6B31EC0389E7BE",
      "screenshot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-0-strong-0-shot-2.png",
      "vFlagsOk": true,
      "windowsCount": 1,
      "maxDiffRatio": 0.4794,
      "vxKexModuleCount": 13
    }
  ]
}
```

## official-active-baseline — SKIP (0 ms)

- script: ``
- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## win7-install-default — SKIP (0 ms)

- script: ``
- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## coexist-env-and-model — SKIP (0 ms)

- script: ``
- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## coexist-gui-side-by-side — SKIP (0 ms)

- script: ``
- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## coexist-upgrade-win7 — SKIP (0 ms)

- script: ``
- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## coexist-uninstall-win7-verify-official — SKIP (0 ms)

- script: ``
- detail: skipped after earlier step failure (use --no-stop-on-failure to continue)

## cleanup-coexist-staging — PASS (1801 ms)

- script: `coexist_matrix.ps1`
- detail: officialLeftInstalled=True officialDesktopShortcutKept=True officialVxKexIfeoKept=True dshProtocolStillOfficial=True win7TestInstallRemoved=True
- remote exit code: 0

```json
{
  "notes": [
    "installer VxKex IFEO probe entry removed; official exe IFEO left intact"
  ]
}
```
