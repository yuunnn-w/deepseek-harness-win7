# Windows 7 official (VxKex-adapted) vs Win7 (no VxKex) coexistence probe — 2026-12-23T07-48-46Z

- host: `azusa@192.168.0.107:22` (probe staging `D:\Code\deepseek-harness-win7-test\coexist-probe`)
- official installer: sha256 `3fecf421897df50603e2a559ca900212b5274d629ab2621dba8c64478a5d2e0f`, Authenticode `Valid` signer `CN="Hangzhou DeepSeek Artificial Intelligence Co., Ltd.", O="Hangzhou DeepSeek Artificial Intelligence Co., Ltd.", L=Hangzhou, S=Zhejiang, C=CN, OID.1.3.6.1.4.1.311.60.2.1.1=Hangzhou, OID.1.3.6.1.4.1.311.60.2.1.2=Zhejiang, OID.1.3.6.1.4.1.311.60.2.1.3=CN, SERIALNUMBER=91330105MACPN4X08Y, OID.2.5.4.15=Private Organization`, URL `https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe`
- new Win7 installer sha256: `b41466baf4d2cef97fa7d313098e8b89e12229268121c4820a748816a56c26f8`; old Win7 installer sha256: `340ec249bff927274d4ce115e1bc254be13dda9f95da3fefa4ba49f61cd4abf7`
- model for Win7 agent runs: `http://192.168.0.112:8080/v1` (`qwen3.8-flash-next-iq3_s`)
- result: **FAIL** (passed 5/9, skipped 0, cleanupOk=false, stagingRemoved=true, officialLeftInstalled=true)

## precheck-official-installer — PASS (1096 ms)

- script: `coexist_official_setup.ps1`
- detail: bad=0 kexdllExists=True ifeoInstPre=False ifeoOffExePre=False officialAlreadyInstalled=False ramGiB=63.8
- remote exit code: 0

```json
{
  "bad": [],
  "officialExeIfeoRootPreExisted": false,
  "installerIfeoRootPreExisted": false,
  "officialAlreadyInstalled": false,
  "officialDesktopLnkPreExisted": false,
  "ramBytes": 68520034304
}
```

## install-official — PASS (11258 ms)

- script: `coexist_official_setup.ps1`
- detail: officialInstalled=True skippedInstall=False attempts=1 installDir=C:\Users\azusa\AppData\Local\Programs\DeepSeek Harness
- remote exit code: 0

```json
{
  "version": "0.3.0-rc.4",
  "attempts": [
    {
      "rc": 0,
      "strongSpoof": 0,
      "spoof": 4,
      "ok": true,
      "verifierFlagsHex": "80000000",
      "vFlagsOk": true,
      "installDir": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek Harness",
      "timedOut": false
    }
  ]
}
```

## adapt-vxkex-and-test-official — FAIL (223788 ms)

- script: `coexist_official_setup.ps1`
- detail: officialVxKexWindowOk=False workingSpoof= workingStrongSpoof= dshPointsToOfficial=False dshCmd="D:\Code\deepseek-harness-win7-test\app\DeepSeek Harness Win7.exe" "%1" lnkCreatedByUs=False
- remote exit code: 1

```json
{
  "expectedAppDataAlt": "C:\\Users\\azusa\\AppData\\Roaming\\DeepSeek Harness",
  "officialUserDataAltExists": false,
  "dshCmd": "\"D:\\Code\\deepseek-harness-win7-test\\app\\DeepSeek Harness Win7.exe\" \"%1\"",
  "officialHomeExists": false,
  "desktopShortcutPath": "C:\\Users\\azusa\\Desktop\\DeepSeek Harness.lnk",
  "expectedAppDataPrimary": "C:\\Users\\azusa\\AppData\\Roaming\\@deepseek-ai\\dsh-desktop",
  "officialUserDataExpectedExists": false,
  "attempts": [
    {
      "vxKexModules": [],
      "strongSpoof": 0,
      "spoof": 4,
      "windowsSeen": [],
      "screenshot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-4-strong-0-shot-1.png",
      "ok": false,
      "vFlagsOk": true,
      "screenshot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-4-strong-0-shot-2.png",
      "windowsCount": 0,
      "ifeoSubRel": "Software\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\DeepSeek Harness.exe\\VxKex_8B6B31EC0389E7BE",
      "vxKexModuleCount": 0
    },
    {
      "vxKexModules": [],
      "strongSpoof": 1,
      "spoof": 4,
      "windowsSeen": [],
      "screenshot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-4-strong-1-shot-1.png",
      "ok": false,
      "vFlagsOk": true,
      "screenshot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-4-strong-1-shot-2.png",
      "windowsCount": 0,
      "ifeoSubRel": "Software\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\DeepSeek Harness.exe\\VxKex_8B6B31EC0389E7BE",
      "vxKexModuleCount": 0
    },
    {
      "vxKexModules": [],
      "strongSpoof": 0,
      "spoof": 5,
      "windowsSeen": [],
      "screenshot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-5-strong-0-shot-1.png",
      "ok": false,
      "vFlagsOk": true,
      "screenshot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-5-strong-0-shot-2.png",
      "windowsCount": 0,
      "ifeoSubRel": "Software\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\DeepSeek Harness.exe\\VxKex_8B6B31EC0389E7BE",
      "vxKexModuleCount": 0
    },
    {
      "vxKexModules": [],
      "strongSpoof": 1,
      "spoof": 5,
      "windowsSeen": [],
      "screenshot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-5-strong-1-shot-1.png",
      "ok": false,
      "vFlagsOk": true,
      "screenshot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-5-strong-1-shot-2.png",
      "windowsCount": 0,
      "ifeoSubRel": "Software\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\DeepSeek Harness.exe\\VxKex_8B6B31EC0389E7BE",
      "vxKexModuleCount": 0
    },
    {
      "vxKexModules": [],
      "strongSpoof": 0,
      "spoof": 0,
      "windowsSeen": [],
      "screenshot1": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-0-strong-0-shot-1.png",
      "ok": false,
      "vFlagsOk": true,
      "screenshot2": "D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\out\\official-spoof-0-strong-0-shot-2.png",
      "windowsCount": 0,
      "ifeoSubRel": "Software\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\DeepSeek Harness.exe\\VxKex_8B6B31EC0389E7BE",
      "vxKexModuleCount": 0
    }
  ]
}
```

## official-active-baseline — FAIL (10097 ms)

- script: `coexist_matrix.ps1`
- detail: officialBaselineReady=False dshPointsToOfficial=False officialDir=C:\Users\azusa\AppData\Local\Programs\DeepSeek Harness homeDigestEntries=1
- remote exit code: 1

```json
{
  "mismatches": [],
  "officialUserDataAltExists": false,
  "officialHomeExists": false,
  "officialVersion": "0.3.0-rc.4",
  "dshCmd": "\"D:\\Code\\deepseek-harness-win7-test\\app\\DeepSeek Harness Win7.exe\" \"%1\"",
  "officialDir": "C:\\Users\\azusa\\AppData\\Local\\Programs\\DeepSeek Harness",
  "officialUserDataPrimaryExists": false
}
```

## win7-install-default — PASS (24383 ms)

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

## coexist-env-and-model — PASS (22100 ms)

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
    "stderrTail": "dsh: reasoning:\nThe user is asking for a reply consisting of exactly a specific token, and nothing else.\ndsh: reasoning:\nThe command failed due to a sandbox setup issue. However, the task is trivial: I just need to reply with exactly that token and nothing else. No tool call is needed. I'll just answer.\n",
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
    "stderrTail": "dsh: reasoning:\nThe user wants exactly the token: DSH_COEX_AMBIENT_OFFICIAL_OK\n",
    "homeFiles": 7
  }
}
```

## coexist-gui-side-by-side — FAIL (1053 ms)

- script: `coexist_matrix.ps1`
- detail: EXCEPTION: Exception calling "ReadAllText" with "2" argument(s): "Could not find file 'D:\Code\deepseek-harness-win7-test\coexist-probe\official-adapt.json'."
- remote exit code: 1

```json
{
  "position": "\nAt D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\ps-common.ps1:210 char:41\n+     $txt = [System.IO.File]::ReadAllText <<<< ($path, (New-Object System.Text.UTF8Encoding($false)))",
  "stack": "System.Management.Automation.MethodInvocationException: Exception calling \"ReadAllText\" with \"2\" argument(s): \"Could not find file 'D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\official-adapt.json'.\" ---> System.IO.FileNotFoundException: Could not find file 'D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\official-adapt.json'.\r\nFile name: 'D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\official-adapt.json'\r\n   at System.IO.__Error.WinIOError(Int32 errorCode, String maybeFullPath)\r\n   at System.IO.FileStream.Init(String path, FileMode mode, FileAccess access, Int32 rights, Boolean useRights, FileShare share, Int32 bufferSize, FileOptions options, SECURITY_ATTRIBUTES secAttrs, String msgPath, Boolean bFromProxy)\r\n   at System.IO.FileStream..ctor(String path, FileMode mode, FileAccess access, FileShare share, Int32 bufferSize, FileOptions options, String msgPath, Boolean bFromProxy)\r\n   at System.IO.FileStream..ctor(String path, FileMode mode, FileAccess access, FileShare share, Int32 bufferSize, FileOptions options)\r\n   at System.IO.StreamReader..ctor(String path, Encoding encoding, Boolean detectEncodingFromByteOrderMarks, Int32 bufferSize)\r\n   at System.IO.StreamReader..ctor(String path, Encoding encoding)\r\n   at System.IO.File.ReadAllText(String path, Encoding encoding)\r\n   at ReadAllText(Object , Object[] )\r\n   at System.Management.Automation.DotNetAdapter.AuxiliaryMethodInvoke(Object target, Object[] arguments, MethodInformation methodInformation, Object[] originalArguments)\r\n   --- End of inner exception stack trace ---\r\n   at System.Management.Automation.DotNetAdapter.AuxiliaryMethodInvoke(Object target, Object[] arguments, MethodInformation methodInformation, Object[] originalArguments)\r\n   at System.Management.Automation.DotNetAdapter.MethodInvokeDotNet(String methodName, Object target, MethodInformation[] methodInformation, Object[] arguments)\r\n   at System.Management.Automation.Adapter.BaseMethodInvoke(PSMethod method, Object[] arguments)\r\n   at System.Management.Automation.ParserOps.CallMethod(Token token, Object target, String methodName, Object[] paramArray, Boolean callStatic, Object valueToSet)\r\n   at System.Management.Automation.MethodCallNode.InvokeMethod(Object target, Object[] arguments, Object value)\r\n   at System.Management.Automation.MethodCallNode.Execute(Array input, Pipe outputPipe, ExecutionContext context)\r\n   at System.Management.Automation.AssignmentStatementNode.Execute(Array input, Pipe outputPipe, ExecutionContext context)\r\n   at System.Management.Automation.StatementListNode.ExecuteStatement(ParseTreeNode statement, Array input, Pipe outputPipe, ArrayList& resultList, ExecutionContext context)"
}
```

## coexist-upgrade-win7 — PASS (49189 ms)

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

## coexist-uninstall-win7-verify-official — FAIL (9668 ms)

- script: `coexist_matrix.ps1`
- detail: EXCEPTION: Exception calling "ReadAllText" with "2" argument(s): "Could not find file 'D:\Code\deepseek-harness-win7-test\coexist-probe\official-adapt.json'."
- remote exit code: 1

```json
{
  "position": "\nAt D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\ps-common.ps1:210 char:41\n+     $txt = [System.IO.File]::ReadAllText <<<< ($path, (New-Object System.Text.UTF8Encoding($false)))",
  "stack": "System.Management.Automation.MethodInvocationException: Exception calling \"ReadAllText\" with \"2\" argument(s): \"Could not find file 'D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\official-adapt.json'.\" ---> System.IO.FileNotFoundException: Could not find file 'D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\official-adapt.json'.\r\nFile name: 'D:\\Code\\deepseek-harness-win7-test\\coexist-probe\\official-adapt.json'\r\n   at System.IO.__Error.WinIOError(Int32 errorCode, String maybeFullPath)\r\n   at System.IO.FileStream.Init(String path, FileMode mode, FileAccess access, Int32 rights, Boolean useRights, FileShare share, Int32 bufferSize, FileOptions options, SECURITY_ATTRIBUTES secAttrs, String msgPath, Boolean bFromProxy)\r\n   at System.IO.FileStream..ctor(String path, FileMode mode, FileAccess access, FileShare share, Int32 bufferSize, FileOptions options, String msgPath, Boolean bFromProxy)\r\n   at System.IO.FileStream..ctor(String path, FileMode mode, FileAccess access, FileShare share, Int32 bufferSize, FileOptions options)\r\n   at System.IO.StreamReader..ctor(String path, Encoding encoding, Boolean detectEncodingFromByteOrderMarks, Int32 bufferSize)\r\n   at System.IO.StreamReader..ctor(String path, Encoding encoding)\r\n   at System.IO.File.ReadAllText(String path, Encoding encoding)\r\n   at ReadAllText(Object , Object[] )\r\n   at System.Management.Automation.DotNetAdapter.AuxiliaryMethodInvoke(Object target, Object[] arguments, MethodInformation methodInformation, Object[] originalArguments)\r\n   --- End of inner exception stack trace ---\r\n   at System.Management.Automation.DotNetAdapter.AuxiliaryMethodInvoke(Object target, Object[] arguments, MethodInformation methodInformation, Object[] originalArguments)\r\n   at System.Management.Automation.ParserOps.CallMethod(Token token, Object target, String methodName, Object[] paramArray, Boolean callStatic, Object valueToSet)\r\n   at System.Management.Automation.MethodCallNode.InvokeMethod(Object target, Object[] arguments, Object value)\r\n   at System.Management.Automation.MethodCallNode.Execute(Array input, Pipe outputPipe, ExecutionContext context)\r\n   at System.Management.Automation.AssignmentStatementNode.Execute(Array input, Pipe outputPipe, ExecutionContext context)\r\n   at System.Management.Automation.StatementListNode.ExecuteStatement(ParseTreeNode statement, Array input, Pipe outputPipe, ArrayList& resultList, ExecutionContext context)"
}
```

## cleanup-coexist-staging — FAIL (1766 ms)

- script: `coexist_matrix.ps1`
- detail: officialLeftInstalled=True officialDesktopShortcutKept=False officialVxKexIfeoKept=True dshProtocolStillOfficial=False win7TestInstallRemoved=True
- remote exit code: 1

```json
{
  "notes": [
    "user Path and DSH_HOME/DSH_AGENTS_HOME restored from baseline",
    "installer VxKex IFEO probe entry removed; official exe IFEO left intact"
  ]
}
```
