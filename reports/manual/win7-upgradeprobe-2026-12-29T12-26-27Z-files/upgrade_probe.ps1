# Upgrade and official-isolation verification on real Windows 7 SP1 (PowerShell 2.0, pure ASCII).
# Uploaded to <Up>\upgrade_probe.ps1 and invoked one -Step at a time over SSH by tools/win7/upgradeprobe.mjs.
# Uses ps-common.ps1 (same folder as -Root) and writes <Root>\results\<step>.json via Save-StepResult.
param(
    [string]$Step = '',
    [string]$Root = 'D:\Code\deepseek-harness-win7-test\upgrade-probe',
    [string]$NewInstaller = '',
    [string]$OldInstaller = '',
    [string]$BaseUrl = 'http://192.168.0.112:8080/v1',
    [string]$Model = 'qwen3.8-flash-next-iq3_s',
    [string]$ApiKey = 'local-dummy'
)

. (Join-Path $Root 'ps-common.ps1')

$script:Win7AppId = 'dev.deepseek-harness-win7.app'
$script:Win7Guid = 'e0f68cf3-0f6d-54ca-ae26-44167b38c760'
$script:OfficialAppId = 'com.deepseek.harness'
$script:OfficialGuid = '7808434f-469e-5eba-848e-edf64d3b94ce'
$script:DefaultDirName = 'DeepSeek-Harness-win7'
$script:OldDefaultDirName = 'DeepSeek Harness Win7'
$script:ProtocolScheme = 'dsh-win7'
$script:OfficialProtocol = 'dsh'
$script:HomeDirName = '.dsh-win7'
$script:AgentsHomeDirName = '.agents-win7'
$script:OwnerKeyRel = 'Software\DeepSeekHarnessWin7\Command'
$script:LegacyOwnerKeyRel = 'Software\DeepSeekHarness\Command'
$script:UserDataDirName = 'DeepSeek Harness Win7'
$script:OfficialUpdaterDirName = '@deepseek-aidsh-desktop-updater'
$script:Win7UpdaterDirName = 'DeepSeek-Harness-win7-updater'

$script:Win7RegRel = 'Software\' + $script:Win7Guid
$script:Win7UnRel = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\' + $script:Win7Guid
$script:OfficialUnRel = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\' + $script:OfficialGuid
$script:OfficialProtoRel = 'Software\Classes\' + $script:OfficialProtocol
$script:Win7ProtoRel = 'Software\Classes\' + $script:ProtocolScheme
$script:Win7ProtoCmdRel = $script:Win7ProtoRel + '\shell\open\command'

$script:RealUserProfile = $env:USERPROFILE
$script:RealAppData = $env:APPDATA
$script:RealLocalAppData = $env:LOCALAPPDATA
$script:OfficialHomeDir = Join-Path $script:RealUserProfile '.dsh'
$script:OfficialUserDataDir = Join-Path $script:RealAppData '@deepseek-ai\dsh-desktop'
$script:OfficialUpdaterDir = Join-Path $script:RealLocalAppData $script:OfficialUpdaterDirName
$script:Win7UserDataDir = Join-Path $script:RealAppData $script:UserDataDirName
$script:Win7UpdaterDir = Join-Path $script:RealLocalAppData $script:Win7UpdaterDirName
$script:LocalPrograms = Join-Path $script:RealLocalAppData 'Programs'
$script:DefDir = Join-Path $script:LocalPrograms $script:DefaultDirName
$script:OldDefDir = Join-Path $script:LocalPrograms $script:OldDefaultDirName
$script:FakeOfficialDir = Join-Path $Root 'official-install-sim'
$script:FakeOfficialBin = Join-Path $script:FakeOfficialDir 'resources\runtime\cli\bin'
$script:FakeOfficialCommand = '"C:\Program Files\OfficialDeepSeek\DeepSeek Harness.exe" "%1"'

foreach ($d in @('tmp', 'home', 'appdata', 'localappdata', 'out', 'in', 'results')) {
    $p = Join-Path $Root $d
    if (-not (Test-Path -LiteralPath $p)) { New-Item -ItemType Directory -Path $p -Force | Out-Null }
}

function Q($s) { return '"' + $s + '"' }
function Norm-Dir($p) { if (-not $p) { return '' }; return ([string]$p).TrimEnd('\').ToLowerInvariant() }

function Invoke-InheritedRun($exe, $argLine, $workDir, $timeoutMs) {
    $cpid = [DshHpNs.DshHp]::Start($exe, $argLine, $workDir, $null, $true)
    $r = [DshHpNs.DshHp]::Finish([int]$cpid, [int]$timeoutMs)
    return @{ timedOut = ($r[0] -eq '1'); exitCode = [int]$r[1]; stdout = $r[2]; stderr = $r[3]; pid = $cpid }
}

function Invoke-RunWait($exe, $argLine, $workDir, $pathExtra, $extraEnv, $timeoutMs) {
    $env = Env-Clean $Root $pathExtra $extraEnv
    $cpid = [DshHpNs.DshHp]::Start($exe, $argLine, $workDir, $env, $true)
    $r = [DshHpNs.DshHp]::Finish([int]$cpid, [int]$timeoutMs)
    return @{ timedOut = ($r[0] -eq '1'); exitCode = [int]$r[1]; stdout = $r[2]; stderr = $r[3]; pid = $cpid }
}

function Kill-UnderDir($dirPrefix) {
    if (-not $dirPrefix) { return }
    $prefix = $dirPrefix.TrimEnd('\') + '\'
    $names = @('DeepSeek Harness Win7.exe', 'node.exe', 'python.exe', 'bash.exe', 'git.exe', 'pwsh.exe', 'dsoffice.exe')
    foreach ($n in $names) {
        $procs = Get-WmiObject Win32_Process -Filter ("Name = '" + $n + "'") -ErrorAction SilentlyContinue
        foreach ($w in $procs) {
            if ($w.ExecutablePath -and $w.ExecutablePath.ToLowerInvariant().StartsWith($prefix.ToLowerInvariant())) {
                try {
                    $r = [DshHpNs.DshHp]::Start('C:\Windows\System32\taskkill.exe', ('/PID ' + [string]$w.ProcessId + ' /T /F'), $Root, $null, $false)
                    [DshHpNs.DshHp]::Finish([int]$r, 15000) | Out-Null
                } catch {}
            }
        }
    }
}

function Sha256FileHex($path) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return $null }
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $fs = [System.IO.File]::Open($path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try {
        return ([BitConverter]::ToString($sha.ComputeHash($fs))).Replace('-', '').ToLowerInvariant()
    } finally { $fs.Close(); $sha.Clear() }
}

function Get-DirDigest($dir) {
    if (-not (Test-Path -LiteralPath $dir)) { return ,@('__ABSENT__') }
    $rows = New-Object System.Collections.ArrayList
    $files = @(Get-ChildItem -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue | Where-Object { -not $_.PSIsContainer })
    $prefix = $dir.TrimEnd('\') + '\'
    foreach ($f in $files) {
        $rel = $f.FullName.Substring($prefix.Length)
        $sha = Sha256FileHex $f.FullName
        [void]$rows.Add($rel + '|' + $f.Length + '|' + $sha)
    }
    if ($rows.Count -eq 0) { return ,@('__EMPTY_DIR__') }
    $arr = @($rows | Sort-Object)
    return ,$arr
}

function Get-RegValuesRecursive($baseKey, $rel) {
    $out = New-Object System.Collections.ArrayList
    $key = $null
    try { $key = $baseKey.OpenSubKey($rel, $false) } catch { $key = $null }
    if ($key -eq $null) { return ,@('__ABSENT__') }
    try {
        foreach ($vn in $key.GetValueNames()) {
            $kind = [string]$key.GetValueKind($vn)
            $val = $key.GetValue($vn, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
            $sval = ''
            if ($val -is [byte[]]) { $sval = [BitConverter]::ToString($val) }
            elseif ($null -ne $val) { $sval = [string]$val }
            $namePart = $vn
            if ($vn -eq '') { $namePart = '(default)' }
            [void]$out.Add($rel + '|' + $namePart + '|' + $kind + '|' + $sval)
        }
        $subNames = $key.GetSubKeyNames()
        foreach ($sn in $subNames) {
            foreach ($item in @(Get-RegValuesRecursive $baseKey ($rel + '\' + $sn))) { [void]$out.Add($item) }
        }
    } finally { $key.Close() }
    if ($out.Count -eq 0) { return ,@('__EMPTY_KEY__') }
    $arr = @($out | Sort-Object)
    return ,$arr
}

function Get-RegValueData($rel, $name) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($rel, $false)
    if ($key -eq $null) { return $null }
    try {
        $v = $key.GetValue($name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        if ($null -eq $v) { return $null }
        return [string]$v
    } finally { $key.Close() }
}

function Set-RegValueData($rel, $name, $value) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($rel)
    try { $key.SetValue($name, $value, [Microsoft.Win32.RegistryValueKind]::String) } finally { $key.Close() }
}

function Test-KeyExists($rel) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($rel, $false)
    if ($key -eq $null) { return $false }
    $key.Close()
    return $true
}

function Get-UserPathInfo($name = 'Path') {
    $k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $false)
    try {
        if ($k -eq $null) { return @{ exists = $false; value = $null; kind = 'ExpandString' } }
        $v = $k.GetValue($name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        $kind = 'ExpandString'
        if ($null -ne $v) { $kind = [string]$k.GetValueKind($name) }
        return @{ exists = ($null -ne $v); value = $v; kind = $kind }
    } finally { $k.Close() }
}

function Set-UserPathInfo($info, $name = 'Path') {
    $k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    try {
        if (-not $info['exists']) { $k.DeleteValue($name, $false) }
        else {
            $kindObj = [Microsoft.Win32.RegistryValueKind]::ExpandString
            if ($info['kind'] -eq 'String') { $kindObj = [Microsoft.Win32.RegistryValueKind]::String }
            $k.SetValue($name, [string]$info['value'], $kindObj)
        }
    } finally { $k.Close() }
}

function Test-UserPathSame($a, $b) {
    $ex = ([bool]$a['exists'] -eq [bool]$b['exists'])
    $kd = ([string]$a['kind'] -eq [string]$b['kind'])
    $vl = ([string]$a['value'] -ceq [string]$b['value'])
    return ($ex -and $kd -and $vl)
}

function Get-ShortcutMap {
    $map = @{}
    $desk = [Environment]::GetFolderPath('Desktop')
    $prog = [Environment]::GetFolderPath('Programs')
    foreach ($pair in @(@('desktop', $desk), @('programs', $prog))) {
        $tag = $pair[0]
        $base = $pair[1]
        if (-not $base -or -not (Test-Path -LiteralPath $base)) { continue }
        $files = @(Get-ChildItem -LiteralPath $base -Recurse -Force -Filter '*.lnk' -ErrorAction SilentlyContinue | Where-Object { -not $_.PSIsContainer })
        $prefix = $base.TrimEnd('\') + '\'
        foreach ($f in $files) {
            $map[$tag + '\' + $f.FullName.Substring($prefix.Length)] = (Sha256FileHex $f.FullName)
        }
    }
    return $map
}

function Get-ShortcutFlat($map) {
    $list = @()
    foreach ($k in ($map.Keys | Sort-Object)) { $list += ($k + '=' + [string]$map[$k]) }
    return ,$list
}

function Get-OfficialDirDigests {
    $d = @{}
    $d['officialHome'] = (Get-DirDigest $script:OfficialHomeDir)
    $d['officialUserData'] = (Get-DirDigest $script:OfficialUserDataDir)
    $d['officialUpdater'] = (Get-DirDigest $script:OfficialUpdaterDir)
    $d['fakeOfficialInstall'] = (Get-DirDigest $script:FakeOfficialDir)
    return $d
}

function Get-OfficialRegSnapshots {
    $d = @{}
    $d['protoHkcu'] = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) $script:OfficialProtoRel)
    $d['protoHklm'] = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::LocalMachine) 'Software\Classes\dsh')
    $d['win7ProtoHklm'] = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::LocalMachine) 'Software\Classes\dsh-win7')
    $d['uninstallHkcu'] = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) $script:OfficialUnRel)
    $d['installKeyHkcu'] = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) ('Software\' + $script:OfficialGuid))
    $d['legacyOwner'] = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) $script:LegacyOwnerKeyRel)
    return $d
}

function Test-ListSame($a, $b) {
    return ((ConvertTo-DshJson @($a)) -ceq (ConvertTo-DshJson @($b)))
}

function Compare-OfficialBaseline {
    $baseline = Read-DshJsonFile (Join-Path $Root 'baseline.json')
    $mismatches = New-Object System.Collections.ArrayList
    $nowDirs = Get-OfficialDirDigests
    $baseDirs = $baseline['dirDigests']
    foreach ($k in @($nowDirs.Keys)) {
        if (-not (Test-ListSame $nowDirs[$k] $baseDirs[$k])) { [void]$mismatches.Add('dirDigest changed: ' + $k) }
    }
    $nowReg = Get-OfficialRegSnapshots
    $baseReg = $baseline['regSnapshots']
    foreach ($k in @($nowReg.Keys)) {
        if (-not (Test-ListSame $nowReg[$k] $baseReg[$k])) { [void]$mismatches.Add('registry changed: ' + $k) }
    }
    $nowLinks = Get-ShortcutMap
    $baseLinks = $baseline['shortcuts']
    foreach ($k in @($baseLinks.Keys)) {
        if (-not $nowLinks.ContainsKey($k)) { [void]$mismatches.Add('baseline shortcut missing: ' + $k) }
        elseif ($nowLinks[$k] -ne $baseLinks[$k]) { [void]$mismatches.Add('baseline shortcut modified: ' + $k) }
    }
    foreach ($k in @($nowLinks.Keys)) {
        if (-not $baseLinks.ContainsKey($k) -and $k -notmatch '(?i)win7') { [void]$mismatches.Add('non-win7 shortcut added: ' + $k) }
    }
    return @{ ok = ($mismatches.Count -eq 0); mismatches = $mismatches.ToArray() }
}

function Load-Owned { return (Read-DshJsonFile (Join-Path $Root 'owned.json')) }
function Save-Owned($owned) { Write-DshJsonFile (Join-Path $Root 'owned.json') $owned }

function Set-CurrentInstall($owned, $dir) {
    $owned['currentInstall'] = $dir
    $dirs = @($owned['installedDirs'])
    if ($dirs -notcontains $dir) { $owned['installedDirs'] = @($dirs + $dir) }
    Save-Owned $owned
}

function Get-Win7UninstallKeys {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Uninstall', $false)
    $found = @()
    if ($key -eq $null) { return ,$found }
    try {
        foreach ($sn in $key.GetSubKeyNames()) {
            $sub = $key.OpenSubKey($sn, $false)
            try {
                if ($sub -eq $null) { continue }
                $disp = [string]$sub.GetValue('DisplayName', '')
                $loc = [string]$sub.GetValue('InstallLocation', '')
                $us = [string]$sub.GetValue('UninstallString', '')
                if ($sn -eq $script:Win7Guid -or $disp -eq 'DeepSeek Harness Win7' -or $us -like '*Uninstall DeepSeek Harness Win7*') {
                    $found += $sn
                }
            } finally { if ($sub) { $sub.Close() } }
        }
    } finally { $key.Close() }
    return $found
}

function Get-StaleStageDirs($parent, $baseName) {
    $names = @()
    if (-not (Test-Path -LiteralPath $parent)) { return ,$names }
    foreach ($d in @(Get-ChildItem -LiteralPath $parent -Force -ErrorAction SilentlyContinue | Where-Object { $_.PSIsContainer })) {
        if ($d.Name -like ($baseName + '.old-*') -or $d.Name -like ($baseName + '.new-*')) { $names += $d.FullName }
    }
    return $names
}

function Invoke-NsisSilent($installerPath, $dSwitch) {
    $arg = '/S'
    if ($dSwitch) { $arg = '/S /D=' + $dSwitch }
    return (Invoke-InheritedRun $installerPath $arg $Root 900000)
}

function Invoke-SilentUninstall($installDir) {
    Kill-UnderDir $installDir
    Start-Sleep -Seconds 1
    $un = Join-Path $installDir 'Uninstall DeepSeek Harness Win7.exe'
    if (-not (Test-Path -LiteralPath $un)) { return @{ ok = $false; exitCode = -1; detail = ('uninstaller missing: ' + $un) } }
    $r = Invoke-InheritedRun $un '/S' $Root 180000
    $exe = Join-Path $installDir 'DeepSeek Harness Win7.exe'
    $deadline = (Get-Date).AddSeconds(120)
    $regLeft = @()
    $installLoc = $null
    $exeGone = $false
    while ((Get-Date) -lt $deadline) {
        $regLeft = @(Get-Win7UninstallKeys)
        $installLoc = Get-RegValueData $script:Win7RegRel 'InstallLocation'
        $exeGone = -not (Test-Path -LiteralPath $exe)
        if ($exeGone -and $regLeft.Count -eq 0 -and (-not $installLoc)) { break }
        Start-Sleep -Milliseconds 500
    }
    Start-Sleep -Seconds 2
    $ok = ($r.exitCode -eq 0 -and -not $r.timedOut -and $exeGone -and $regLeft.Count -eq 0 -and (-not $installLoc))
    return @{
        ok = $ok; exitCode = $r.exitCode; timedOut = $r.timedOut; mainExeGone = $exeGone
        uninstallKeysLeft = @($regLeft); installLocLeft = $installLoc; targetDirLeft = (Test-Path -LiteralPath $installDir)
    }
}

function Invoke-CommandPathOp($installDir, $operation, $expected, $win7Compat) {
    $pwsh = Join-Path $installDir 'resources\runtime\pwsh\pwsh.exe'
    $cp = Join-Path $installDir 'resources\runtime\cli\command-path.ps1'
    $binDir = Join-Path $installDir 'resources\runtime\cli\bin'
    $reqFile = Join-Path $Root 'out\cp-req.json'
    $outFile = Join-Path $Root 'out\cp-out.json'
    $errFile = Join-Path $Root 'out\cp-err.txt'
    if (Test-Path -LiteralPath $outFile) { Remove-Item -LiteralPath $outFile -Force }
    Write-DshJsonFile $reqFile @{ operation = $operation; directory = $binDir; expected = $expected }
    $argStr = '/d /s /c ""' + $pwsh + '" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $cp + '" < ' + $reqFile + ' > ' + $outFile + ' 2> ' + $errFile + '"'
    $extra = @()
    if ($win7Compat) { $extra = @('DSH_WIN7_COMPAT=1') }
    $r = Invoke-RunWait 'C:\Windows\System32\cmd.exe' $argStr $Root '' $extra 120000
    $resp = $null
    if (Test-Path -LiteralPath $outFile) {
        try { $resp = Read-DshJsonFile $outFile } catch { $resp = $null }
    }
    $errText = ''
    if (Test-Path -LiteralPath $errFile) { $errText = [IO.File]::ReadAllText($errFile) }
    return @{ rc = $r.exitCode; resp = $resp; stderr = $errText; binDir = $binDir }
}

function Test-MainInstallBasics($dir) {
    $mainExe = Join-Path $dir 'DeepSeek Harness Win7.exe'
    $checks = @{}
    $checks['mainExe'] = (Test-Path -LiteralPath $mainExe -PathType Leaf)
    $checks['dshCmd'] = (Test-Path -LiteralPath (Join-Path $dir 'dsh.cmd') -PathType Leaf)
    $checks['rootDshWin7Cmd'] = (Test-Path -LiteralPath (Join-Path $dir 'dsh-win7.cmd') -PathType Leaf)
    $checks['binDshWin7Cmd'] = (Test-Path -LiteralPath (Join-Path $dir 'resources\runtime\cli\bin\dsh-win7.cmd') -PathType Leaf)
    $checks['bash'] = (Test-Path -LiteralPath (Join-Path $dir 'resources\runtime\posix\usr\bin\bash.exe') -PathType Leaf)
    $checks['pwsh'] = (Test-Path -LiteralPath (Join-Path $dir 'resources\runtime\pwsh\pwsh.exe') -PathType Leaf)
    $allOk = $true
    foreach ($k in @($checks.Keys)) { if (-not $checks[$k]) { $allOk = $false } }
    return @{ ok = $allOk; checks = $checks }
}

function Get-Win7UnRegClean {
    $protoGone = -not (Test-KeyExists $script:Win7ProtoRel)
    $regKeyGone = -not (Test-KeyExists $script:Win7RegRel)
    $wOwnerDir = Get-RegValueData $script:OwnerKeyRel 'Directory'
    return @{ protoGone = $protoGone; regKeyGone = $regKeyGone; wOwnerDir = $wOwnerDir; ok = ($protoGone -and $regKeyGone -and (-not $wOwnerDir)) }
}

# ---------------- Steps ----------------

function Do-preconditions {
    $bad = @()
    if ($script:Root -match '\s') { $bad += 'Root contains whitespace' }
    if (-not (Test-Path -LiteralPath $NewInstaller -PathType Leaf)) { $bad += ('new installer missing: ' + $NewInstaller) }
    if ($OldInstaller -and -not (Test-Path -LiteralPath $OldInstaller -PathType Leaf)) { $bad += ('old installer missing: ' + $OldInstaller) }
    $ver = [Environment]::OSVersion.Version
    if ($ver.Major -ne 6 -or $ver.Minor -ne 1) { $bad += ('expected Windows 6.1, got ' + $ver.ToString()) }

    $defDirPre = Test-Path -LiteralPath $script:DefDir
    $oldDefDirPre = Test-Path -LiteralPath $script:OldDefDir
    $win7UnPre = Test-KeyExists $script:Win7UnRel
    $win7InstallLoc = Get-RegValueData $script:Win7RegRel 'InstallLocation'
    $win7ProtoPre = Test-KeyExists $script:Win7ProtoRel
    $win7OwnerPre = Get-RegValueData $script:OwnerKeyRel 'Directory'
    if ($defDirPre -or $oldDefDirPre -or $win7UnPre -or $win7InstallLoc -or $win7ProtoPre -or $win7OwnerPre) {
        $bad += ('pre-existing Win7 state outside probe: defDir=' + $defDirPre + ' oldDefDir=' + $oldDefDirPre + ' unKey=' + $win7UnPre + ' loc=' + $win7InstallLoc + ' proto=' + $win7ProtoPre + ' owner=' + $win7OwnerPre)
    }
    if ($bad.Count -gt 0) {
        Save-StepResult $Root 'preconditions' $false ($bad -join '; ') @{ bad = $bad }
        return
    }

    $owned = @{}
    $owned['createdOfficialHome'] = $false; $owned['createdOfficialProto'] = $false; $owned['createdOfficialUnKey'] = $false
    $owned['createdOfficialUserData'] = $false; $owned['createdOfficialUpdaterDir'] = $false
    $owned['createdOfficialOwnerKey'] = $false; $owned['createdOfficialOwnerDirVal'] = $false
    $owned['win7UserDataPreExisted'] = (Test-Path -LiteralPath $script:Win7UserDataDir)
    $owned['win7UpdaterPreExisted'] = (Test-Path -LiteralPath $script:Win7UpdaterDir)
    $owned['defDirPreExisted'] = $false; $owned['oldDefDirPreExisted'] = $false
    $owned['installedDirs'] = @(); $owned['currentInstall'] = ''

    if (-not (Test-Path -LiteralPath $script:OfficialHomeDir)) {
        New-Item -ItemType Directory -Path (Join-Path $script:OfficialHomeDir 'profiles\p') -Force | Out-Null
        [IO.File]::WriteAllText((Join-Path $script:OfficialHomeDir 'AGENTS.md'), 'OFFICIAL-HOME-AGENTS-SENTINEL', [Text.Encoding]::UTF8)
        [IO.File]::WriteAllText((Join-Path $script:OfficialHomeDir 'profiles\p\marker.txt'), 'OFFICIAL-PROFILE-MARKER', [Text.Encoding]::UTF8)
        $owned['createdOfficialHome'] = $true
    }
    if (-not (Test-KeyExists $script:OfficialProtoRel)) {
        Set-RegValueData ($script:OfficialProtoRel + '\shell\open\command') '' $script:FakeOfficialCommand
        Set-RegValueData $script:OfficialProtoRel '' 'URL:DeepSeek Harness Protocol (synthetic official sentinel)'
        $owned['createdOfficialProto'] = $true
    }
    New-Item -ItemType Directory -Path $script:FakeOfficialBin -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $script:FakeOfficialDir 'DeepSeek Harness.exe'), 'FAKE-OFFICIAL-EXE-BYTES', [Text.Encoding]::ASCII)
    [IO.File]::WriteAllText((Join-Path $script:FakeOfficialDir 'Uninstall DeepSeek Harness.exe'), 'FAKE-OFFICIAL-UNINSTALLER-BYTES', [Text.Encoding]::ASCII)
    [IO.File]::WriteAllText((Join-Path $script:FakeOfficialBin 'dsh.cmd'), ('@echo off' + "`r`n" + 'rem official sentinel' + "`r`n"), [Text.Encoding]::ASCII)
    if (-not (Test-KeyExists $script:OfficialUnRel)) {
        Set-RegValueData $script:OfficialUnRel 'DisplayName' 'DeepSeek Harness'
        Set-RegValueData $script:OfficialUnRel 'DisplayVersion' '0.3.0-official-sentinel'
        Set-RegValueData $script:OfficialUnRel 'InstallLocation' $script:FakeOfficialDir
        Set-RegValueData $script:OfficialUnRel 'UninstallString' (Q (Join-Path $script:FakeOfficialDir 'Uninstall DeepSeek Harness.exe'))
        $owned['createdOfficialUnKey'] = $true
    }
    if (-not (Test-Path -LiteralPath $script:OfficialUserDataDir)) {
        New-Item -ItemType Directory -Path (Join-Path $script:OfficialUserDataDir 'Local Storage') -Force | Out-Null
        [IO.File]::WriteAllText((Join-Path $script:OfficialUserDataDir 'sentinel.txt'), 'OFFICIAL-ELECTRON-USERDATA-SENTINEL', [Text.Encoding]::UTF8)
        $owned['createdOfficialUserData'] = $true
    }
    if (-not (Test-Path -LiteralPath $script:OfficialUpdaterDir)) {
        New-Item -ItemType Directory -Path (Join-Path $script:OfficialUpdaterDir 'installer-logs') -Force | Out-Null
        [IO.File]::WriteAllText((Join-Path $script:OfficialUpdaterDir 'installer-logs\sentinel.log'), 'OFFICIAL-UPDATER-CACHE-SENTINEL', [Text.Encoding]::UTF8)
        $owned['createdOfficialUpdaterDir'] = $true
    }
    if (-not (Test-KeyExists $script:LegacyOwnerKeyRel)) { $owned['createdOfficialOwnerKey'] = $true }
    if ($null -eq (Get-RegValueData $script:LegacyOwnerKeyRel 'Directory')) {
        Set-RegValueData $script:LegacyOwnerKeyRel 'Directory' $script:FakeOfficialBin
        $owned['createdOfficialOwnerDirVal'] = $true
    }
    $owned['legacyOwnerDirWasPreExisting'] = (-not $owned['createdOfficialOwnerDirVal'])
    Save-Owned $owned

    $shortcutMap = Get-ShortcutMap
    $hasWin7ShortcutPre = $false
    foreach ($k in @($shortcutMap.Keys)) { if ($k -match '(?i)win7') { $hasWin7ShortcutPre = $true } }

    $baseline = @{}
    $baseline['createdAt'] = (Get-Date).ToString('o')
    $baseline['osVersion'] = [Environment]::OSVersion.Version.ToString()
    $baseline['psVersion'] = $PSVersionTable.PSVersion.ToString()
    $baseline['dirDigests'] = (Get-OfficialDirDigests)
    $baseline['regSnapshots'] = (Get-OfficialRegSnapshots)
    $baseline['shortcuts'] = $shortcutMap
    $baseline['userPathInfo'] = (Get-UserPathInfo)
    $baseline['win7UserDataDigest'] = (Get-DirDigest $script:Win7UserDataDir)
    $baseline['win7UpdaterDigest'] = (Get-DirDigest $script:Win7UpdaterDir)
    Write-DshJsonFile (Join-Path $Root 'baseline.json') $baseline

    $cmp = Compare-OfficialBaseline
    $ok = ($cmp['ok'] -and -not $hasWin7ShortcutPre)
    Save-StepResult $Root 'preconditions' $ok ('sentinels ready; win7ShortcutPre=' + $hasWin7ShortcutPre + ' mismatches=' + @($cmp['mismatches']).Count) @{
        osVersion = $baseline['osVersion']; psVersion = $baseline['psVersion']
        createdOfficialHome = $owned['createdOfficialHome']; createdOfficialProto = $owned['createdOfficialProto']
        mismatches = $cmp['mismatches']
    }
}

function Do-default-install {
    $r = Invoke-NsisSilent $NewInstaller ''
    Start-Sleep -Seconds 2
    $basics = Test-MainInstallBasics $script:DefDir
    $loc = Get-RegValueData $script:Win7RegRel 'InstallLocation'
    $disp = Get-RegValueData $script:Win7UnRel 'DisplayName'
    $us = Get-RegValueData $script:Win7UnRel 'UninstallString'
    $unKeys = @(Get-Win7UninstallKeys)
    $protoCmd = Get-RegValueData $script:Win7ProtoCmdRel ''
    $cmp = Compare-OfficialBaseline
    $baseline = Read-DshJsonFile (Join-Path $Root 'baseline.json')
    $pathSame = Test-UserPathSame (Get-UserPathInfo) $baseline['userPathInfo']
    $ownerDir = Get-RegValueData $script:OwnerKeyRel 'Directory'

    $leafOk = ((Split-Path $script:DefDir -Leaf) -eq $script:DefaultDirName -and $script:DefDir.EndsWith('win7'))
    $mainExeExpected = Join-Path $script:DefDir 'DeepSeek Harness Win7.exe'
$protoOk = (-not $protoCmd -or $protoCmd.Contains($mainExeExpected))
    $locOk = ((Norm-Dir $loc) -eq (Norm-Dir $script:DefDir))
    $unOk = ($unKeys.Count -eq 1 -and $disp -eq 'DeepSeek Harness Win7' -and $us -and $us.Contains($script:DefDir))
    $rcOk = ($r.exitCode -eq 0 -and -not $r.timedOut)
    $ok = ($rcOk -and $basics['ok'] -and $leafOk -and $locOk -and $unOk -and $protoOk -and $cmp['ok'] -and $pathSame -and (-not $ownerDir))

    if ((Test-Path -LiteralPath (Join-Path $script:DefDir 'DeepSeek Harness Win7.exe')) -or $locOk) {
        Set-CurrentInstall (Load-Owned) $script:DefDir
    }
    Save-StepResult $Root 'default-install' $ok ("rc=" + $r.exitCode + " defDir=" + $script:DefDir + " leafOk=" + $leafOk + " locOk=" + $locOk + " unOk=" + $unOk + " protoOk=" + $protoOk + " officialOk=" + $cmp['ok'] + " pathSame=" + $pathSame) @{
        basics = $basics; mismatches = $cmp['mismatches']; uninstallKeys = $unKeys; protoCmd = $protoCmd; ownerDir = $ownerDir
        installerStderr = $r.stderr
    }
}

function Invoke-DriverScenario($name, $win7Home, $win7Agents) {
    $owned = Load-Owned
    $appDir = [string]$owned['currentInstall']
    $scDir = Join-Path $Root ('env-' + $name)
    $profDir = Join-Path $scDir 'profile'
    $workDir = Join-Path $scDir 'work'
    New-Item -ItemType Directory -Path $profDir -Force | Out-Null
    New-Item -ItemType Directory -Path $workDir -Force | Out-Null
    $sentDsh = Join-Path $scDir 'official-dsh-sentinel'
    $sentAgents = Join-Path $scDir 'official-agents-sentinel'
    New-Item -ItemType Directory -Path $sentDsh -Force | Out-Null
    New-Item -ItemType Directory -Path $sentAgents -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $sentDsh 'marker.txt'), 'SCEN-OFFICIAL-DSH-SENTINEL', [Text.Encoding]::UTF8)
    [IO.File]::WriteAllText((Join-Path $sentAgents 'marker.txt'), 'SCEN-OFFICIAL-AGENTS-SENTINEL', [Text.Encoding]::UTF8)
    $sentDshBefore = Get-DirDigest $sentDsh
    $sentAgentsBefore = Get-DirDigest $sentAgents

    $defHome = Join-Path $profDir '.dsh-win7'
    $defAgents = Join-Path $profDir '.agents-win7'
    $expHome = $defHome; if ($win7Home) { $expHome = $win7Home }
    $expAgents = $defAgents; if ($win7Agents) { $expAgents = $win7Agents }

    $argsObj = @{}
    $argsObj['expectedDefaultHome'] = $defHome; $argsObj['expectedDefaultAgentsHome'] = $defAgents
    $argsObj['expectedHome'] = $expHome; $argsObj['expectedAgentsHome'] = $expAgents
    $argsObj['expectedChildHome'] = $expHome; $argsObj['expectedChildAgentsHome'] = $expAgents
    $argsObj['explicitConfiguredHome'] = (Join-Path $scDir 'explicit-config-home')
    $argsObj['explicitChildHome'] = (Join-Path $scDir 'explicit-child-home')
    $argsObj['workDir'] = $workDir
    $argsObj['sentinelOfficialHome'] = $sentDsh
    $argsObj['sentinelOfficialAgents'] = $sentAgents
    $argsObj['explicitEnvHome'] = (Join-Path $scDir 'explicit-env-home')
    $argsObj['explicitEnvAgents'] = (Join-Path $scDir 'explicit-env-agents')
    $argsFile = Join-Path $scDir 'args.json'
    $outJson = Join-Path $scDir 'result.json'
    Write-DshJsonFile $argsFile $argsObj

    $driver = Join-Path $Root 'upgrade_probe_driver.cjs'
    $mainExe = Join-Path $appDir 'DeepSeek Harness Win7.exe'
    $extra = @(
        'ELECTRON_RUN_AS_NODE=1',
        'DSH_WIN7_COMPAT=1',
        ('DSH_HOME=' + $sentDsh),
        ('DSH_AGENTS_HOME=' + $sentAgents),
        ('DSH_WIN7_RESOURCES=' + (Join-Path $appDir 'resources')),
        ('USERPROFILE=' + $profDir),
        ('HOME=' + $profDir),
        ('APPDATA=' + (Join-Path $profDir 'appdata')),
        ('LOCALAPPDATA=' + (Join-Path $profDir 'localappdata'))
    )
    if ($win7Home) { $extra += ('DSH_WIN7_HOME=' + $win7Home) }
    if ($win7Agents) { $extra += ('DSH_WIN7_AGENTS_HOME=' + $win7Agents) }
    $argLine = (Q $driver) + ' ' + (Q $appDir) + ' ' + (Q $argsFile) + ' ' + (Q $outJson)
    $r = Invoke-RunWait $mainExe $argLine $workDir '' $extra 120000
    $j = $null
    if (Test-Path -LiteralPath $outJson) { $j = Read-DshJsonFile $outJson }
    $sentinelsOk = ((Test-ListSame (Get-DirDigest $sentDsh) $sentDshBefore) -and (Test-ListSame (Get-DirDigest $sentAgents) $sentAgentsBefore))
    $jOk = $false
    if ($j) { $jOk = ($j['ok'] -eq $true) }
    $ok = ($r.exitCode -eq 0 -and $jOk -and $sentinelsOk)
    $detail = 'driver rc=' + $r.exitCode + ' driverOk=' + $jOk + ' sentinelsOk=' + $sentinelsOk
    $errs = @()
    if ($j -and $j['errors']) { $errs = @($j['errors']); $detail += ' errors=' + ($errs -join ' | ') }
    return @{ ok = $ok; detail = $detail; errors = $errs }
}

function Do-env-isolation {
    $s1 = Invoke-DriverScenario 'default' '' ''
    $s2 = Invoke-DriverScenario 'override' (Join-Path $Root 'custom-override-home') (Join-Path $Root 'custom-override-agents')

    $owned = Load-Owned
    $appDir = [string]$owned['currentInstall']
    $verOuts = @()
    $verOk = $true
    foreach ($shimName in @('dsh-win7.cmd', 'dsh.cmd')) {
        $shim = Join-Path $appDir $shimName
        $cmdArg = '/d /s /c ""' + $shim + '" --version"'
        $vr = Invoke-RunWait 'C:\Windows\System32\cmd.exe' $cmdArg $Root '' @(('DSH_HOME=' + $script:OfficialHomeDir), ('DSH_WIN7_HOME=' + (Join-Path $Root 'cli-ver-home'))) 120000
        $verOuts += ($shimName + ': rc=' + $vr.exitCode + ' out=' + $vr.stdout.Trim())
        if ($vr.exitCode -ne 0 -or -not $vr.stdout.Trim()) { $verOk = $false }
    }
    $cmp = Compare-OfficialBaseline
    $ok = ($s1['ok'] -and $s2['ok'] -and $verOk -and $cmp['ok'])
    Save-StepResult $Root 'env-isolation' $ok ("scenDefault=" + $s1['ok'] + " scenOverride=" + $s2['ok'] + " shimsOk=" + $verOk + " officialOk=" + $cmp['ok']) @{
        s1Detail = $s1['detail']; s2Detail = $s2['detail']; s1Errors = $s1['errors']; s2Errors = $s2['errors']
        shimVersions = $verOuts; mismatches = $cmp['mismatches']
    }
}

function Invoke-ModelHomeCase($caseKey, $sentDsh, $sentAgents, $win7Home, $win7Agents, $expHome, $expectWin7DefaultNotCreated, $childDshHomeValue, $userProfileDir, $unsetHomeEnv = $false) {
    $token = 'DSH_W7_' + $caseKey.ToUpperInvariant().Replace('-', '_') + '_OK'
    $scDir = Join-Path $Root ('modelcase-' + $caseKey)
    New-Item -ItemType Directory -Path $scDir -Force | Out-Null
    $profDir = $userProfileDir
    New-Item -ItemType Directory -Path $profDir -Force | Out-Null
    if (-not (Test-Path -LiteralPath $sentDsh)) { New-Item -ItemType Directory -Path $sentDsh -Force | Out-Null }
    if (-not (Test-Path -LiteralPath $sentAgents)) { New-Item -ItemType Directory -Path $sentAgents -Force | Out-Null }
    [IO.File]::WriteAllText((Join-Path $sentDsh 'SENTINEL_MARK.txt'), 'SENTINEL-DO-NOT-TOUCH-' + $caseKey, [Text.Encoding]::UTF8)
    [IO.File]::WriteAllText((Join-Path $sentAgents 'SENTINEL_MARK.txt'), 'SENTINEL-AGENTS-DO-NOT-TOUCH-' + $caseKey, [Text.Encoding]::UTF8)
    $argsObj = @{}
    $argsObj['patchFile'] = (Join-Path $Root 'in\local-qwen.patch.yml'); $argsObj['apiKey'] = $ApiKey; $argsObj['baseUrl'] = $BaseUrl
    $argsObj['promptText'] = ('Reply with exactly this token and nothing else: ' + $token); $argsObj['expectedToken'] = $token
    $argsObj['expectedHomeDir'] = $expHome; $argsObj['userProfileDir'] = $profDir
    $argsObj['appDataDir'] = (Join-Path $scDir 'appdata'); $argsObj['localAppDataDir'] = (Join-Path $scDir 'localappdata')
    $argsObj['workDir'] = (Join-Path $scDir 'work'); $argsObj['officialDshHomeDir'] = $sentDsh; $argsObj['officialAgentsHomeDir'] = $sentAgents
    $argsObj['dshWin7HomeOverride'] = [string]$win7Home; $argsObj['dshWin7AgentsOverride'] = [string]$win7Agents
    $argsObj['childDshHomeValue'] = [string]$childDshHomeValue
    $argsObj['expectWin7DefaultNotCreated'] = [bool]$expectWin7DefaultNotCreated
    $argsObj['unsetOfficialHomeEnv'] = [bool]$unsetHomeEnv
    $argsFile = Join-Path $scDir 'args.json'
    $outJson = Join-Path $scDir 'result.json'
    Write-DshJsonFile $argsFile $argsObj
    $owned = Load-Owned
    $appDir = [string]$owned['currentInstall']
    $mainExe = Join-Path $appDir 'DeepSeek Harness Win7.exe'
    $driver = Join-Path $Root 'upgrade_probe_driver.cjs'
    $argLine = (Q $driver) + ' ' + (Q $appDir) + ' ' + (Q $argsFile) + ' ' + (Q $outJson) + ' model'
    $r = Invoke-RunWait $mainExe $argLine $scDir '' @('ELECTRON_RUN_AS_NODE=1') 300000
    $j = $null
    if (Test-Path -LiteralPath $outJson) { $j = Read-DshJsonFile $outJson }
    $ok = ($r.exitCode -eq 0 -and $j -ne $null -and $j['ok'] -eq $true)
    $checks = $null; $hf = -1; $sample = ''; $errTail = $r.stderr
    if ($j) { $checks = $j['checks']; $hf = $j['homeFileCount']; $sample = $j['stdoutSample']; $errTail = $j['stderrTail'] }
    return @{ ok = $ok; checks = $checks; homeFiles = $hf; stdoutSample = $sample; stderrTail = $errTail }
}

function Do-model-home {
    $scAHome = Join-Path $Root 'model-default-profile\.dsh-win7'
    $r1 = Invoke-ModelHomeCase 'default' (Join-Path $Root 'model-default-off-dsh-sentinel') (Join-Path $Root 'model-default-off-agents-sentinel') '' '' $scAHome $false '' (Join-Path $Root 'model-default-profile') $true
    $r2 = Invoke-ModelHomeCase 'override' (Join-Path $Root 'model-override-off-dsh-sentinel') (Join-Path $Root 'model-override-off-agents-sentinel') (Join-Path $Root 'model-custom-home') (Join-Path $Root 'model-custom-agents') (Join-Path $Root 'model-custom-home') $true '' (Join-Path $Root 'model-override-profile')
    $results = @{ default = $r1; override = $r2 }
    $allOk = ($r1['ok'] -and $r2['ok'])
    $cmp = Compare-OfficialBaseline
    $ok = ($allOk -and $cmp['ok'])
    Save-StepResult $Root 'model-home' $ok ("modelHomeScenariosOk=" + $allOk + " officialBaselineOk=" + $cmp['ok']) @{ scenarios = $results; mismatches = $cmp['mismatches'] }
}

function Do-ambient-registry-env {
    $origDsh = Get-UserPathInfo 'DSH_HOME'
    $origAgents = Get-UserPathInfo 'DSH_AGENTS_HOME'
    $simOffDsh = Join-Path $Root 'reg-persistent-official-dsh'
    $simOffAgents = Join-Path $Root 'reg-persistent-official-agents'
    $sA = @{ ok = $false }; $sB = @{ ok = $false }
    $regSetOk = $false
    try {
        Set-UserPathInfo @{ exists = $true; value = $simOffDsh; kind = 'ExpandString' } 'DSH_HOME'
        Set-UserPathInfo @{ exists = $true; value = $simOffAgents; kind = 'ExpandString' } 'DSH_AGENTS_HOME'
        $curD = Get-UserPathInfo 'DSH_HOME'
        $regSetOk = ([string]$curD['value'] -eq $simOffDsh)
        if ($regSetOk) {
            $sA = Invoke-ModelHomeCase 'reg-ambient' $simOffDsh $simOffAgents '' '' (Join-Path $Root 'reg-ambient-profile\.dsh-win7') $false '' (Join-Path $Root 'reg-ambient-profile')
            $explicitHome = Join-Path $Root 'reg-explicit-process-home'
            $sB = Invoke-ModelHomeCase 'reg-explicit' $simOffDsh $simOffAgents '' '' $explicitHome $true $explicitHome (Join-Path $Root 'reg-explicit-profile')
        }
    } catch {
        $sA = @{ ok = $false; checks = $null; homeFiles = -1; stdoutSample = ('EXC ' + $_.Exception.Message); stderrTail = '' }
        $sB = $sA
    } finally {
        Set-UserPathInfo $origDsh 'DSH_HOME'
        Set-UserPathInfo $origAgents 'DSH_AGENTS_HOME'
    }
    $regRestored = ((Test-UserPathSame (Get-UserPathInfo 'DSH_HOME') $origDsh) -and (Test-UserPathSame (Get-UserPathInfo 'DSH_AGENTS_HOME') $origAgents))
    $cmp = Compare-OfficialBaseline
    $sAOk = ($sA['ok'] -eq $true)
    $sBOk = ($sB['ok'] -eq $true)
    $ok = ($regSetOk -and $sAOk -and $sBOk -and $regRestored -and $cmp['ok'])
    Save-StepResult $Root 'ambient-registry-env' $ok ("regSet=" + $regSetOk + " ambientRegDshIgnoredUsedWin7Default=" + $sAOk + " explicitProcessDshHonored=" + $sBOk + " userEnvRestored=" + $regRestored + " officialBaselineOk=" + $cmp['ok']) @{ caseA = $sA; caseB = $sB; userEnvRestored = $regRestored; mismatches = $cmp['mismatches'] }
}

function Do-path-owner {
    $owned = Load-Owned
    $appDir = [string]$owned['currentInstall']
    $origPath = Get-UserPathInfo
    $binDir = Join-Path $appDir 'resources\runtime\cli\bin'
    $legacyBefore = Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) $script:LegacyOwnerKeyRel
    $notes = New-Object System.Collections.ArrayList
    $ok = $false
    try {
        $i1 = Invoke-CommandPathOp $appDir 'inspect' '' $true
        $f1 = $null
        if ($i1['resp'] -and $i1['resp']['state']) { $f1 = [string]$i1['resp']['state']['fingerprint'] }
        [void]$notes.Add('inspect1 rc=' + $i1['rc'] + ' fpLen=' + $(if ($f1) { $f1.Length } else { 0 }))

        $ins1 = Invoke-CommandPathOp $appDir 'install' $f1 $true
        $wOwner = Get-RegValueData $script:OwnerKeyRel 'Directory'
        $pAfterIns = Get-UserPathInfo
        $pathParts = @([string]$pAfterIns['value'] -split ';')
        $pathHasBin = ($pathParts -contains $binDir)
        $legacyAfterIns = Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) $script:LegacyOwnerKeyRel
        $legacyUntouched = (Test-ListSame $legacyAfterIns $legacyBefore)
        $insOk = ($ins1['rc'] -eq 0 -and $ins1['resp'] -and $ins1['resp']['ok'] -eq $true -and $wOwner -eq $binDir -and $pathHasBin -and $legacyUntouched)
        [void]$notes.Add('install1 ok=' + $insOk + ' wOwner=' + $wOwner + ' pathHasBin=' + $pathHasBin)

        $i2 = Invoke-CommandPathOp $appDir 'inspect' '' $true
        $f2 = $null
        if ($i2['resp'] -and $i2['resp']['state']) { $f2 = [string]$i2['resp']['state']['fingerprint'] }
        $rem = Invoke-CommandPathOp $appDir 'remove' $f2 $true
        $wOwnerRem = Get-RegValueData $script:OwnerKeyRel 'Directory'
        $pathAfterRem = Test-UserPathSame (Get-UserPathInfo) $origPath
        $remOk = ($rem['rc'] -eq 0 -and ($null -eq $wOwnerRem) -and $pathAfterRem -and (Test-ListSame (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) $script:LegacyOwnerKeyRel) $legacyBefore))
        [void]$notes.Add('remove ok=' + $remOk + ' wOwnerRem=' + $wOwnerRem + ' pathRestored=' + $pathAfterRem)

        $i3 = Invoke-CommandPathOp $appDir 'inspect' '' $true
        $f3 = $null
        if ($i3['resp'] -and $i3['resp']['state']) { $f3 = [string]$i3['resp']['state']['fingerprint'] }
        $ins2 = Invoke-CommandPathOp $appDir 'install' $f3 $true
        $wOwner2 = Get-RegValueData $script:OwnerKeyRel 'Directory'
        $ins2Ok = ($ins2['rc'] -eq 0 -and $wOwner2 -eq $binDir -and (Test-ListSame (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) $script:LegacyOwnerKeyRel) $legacyBefore))
        [void]$notes.Add('reinstall-for-uninstall-test ok=' + $ins2Ok)

        $ok = ($i1['rc'] -eq 0 -and $f1 -and $insOk -and $remOk -and $ins2Ok)
        $owned['pathInstalledBeforeUninstall'] = $ins2Ok
        Save-Owned $owned
        Save-StepResult $Root 'path-owner' $ok ($notes -join ' ; ') @{ notes = $notes.ToArray(); stderr = ($ins1['stderr'] + $rem['stderr'] + $ins2['stderr']) }
    } catch {
        Save-StepResult $Root 'path-owner' $false ('EXCEPTION: ' + $_.Exception.Message + ' ; ' + ($notes -join ' ; ')) @{ notes = $notes.ToArray() }
    }
    if (-not $ok) {
        try { Set-UserPathInfo $origPath } catch {}
        try { $ok2 = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($script:OwnerKeyRel, $true); if ($ok2) { try { $ok2.DeleteValue('Directory', $false) } finally { $ok2.Close() } } } catch {}
    }
}

function Do-gui-isolation {
    $owned = Load-Owned
    $appDir = [string]$owned['currentInstall']
    $outDir = Join-Path $Root 'out'
    $resFile = Join-Path $outDir 'gui-result.json'
    if (Test-Path -LiteralPath $resFile) { Remove-Item -LiteralPath $resFile -Force }
    $taskName = 'DSHWin7UpgradeProbeGui_' + [string](Get-Random -Minimum 1000 -Maximum 999999)
    $guiScript = Join-Path $Root 'gui_launch.ps1'
    $cmdFile = Join-Path $Root 'gui-task.cmd'
    $psFull = 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe'
    $cmdBody = '@echo off' + "`r`n" + (Q $psFull) + ' -NoLogo -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ' + (Q $guiScript) + ' -Root ' + (Q $Root) + ' -InstallDir ' + (Q $appDir) + "`r`n"
    [IO.File]::WriteAllText($cmdFile, $cmdBody, [Text.Encoding]::ASCII)
    $st = (Get-Date).AddMinutes(5).ToString('HH:mm:ss')
    $cArgs = '/Create /TN ' + $taskName + ' /TR "' + $cmdFile + '" /SC ONCE /ST ' + $st + ' /IT /F'
    $c = Start-Process -FilePath 'C:\Windows\System32\schtasks.exe' -ArgumentList $cArgs -Wait -PassThru -WindowStyle Hidden
    $runExit = -1
    if ($c.ExitCode -eq 0) {
        $r = Start-Process -FilePath 'C:\Windows\System32\schtasks.exe' -ArgumentList ('/Run /TN ' + $taskName) -Wait -PassThru -WindowStyle Hidden
        $runExit = $r.ExitCode
    }
    $deadline = (Get-Date).AddSeconds(180)
    while (-not (Test-Path -LiteralPath $resFile) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
    Start-Sleep -Seconds 3
    [void](Start-Process -FilePath 'C:\Windows\System32\schtasks.exe' -ArgumentList ('/Delete /TN ' + $taskName + ' /F') -Wait -PassThru -WindowStyle Hidden)

    $j = $null
    if (Test-Path -LiteralPath $resFile) { $j = Read-DshJsonFile $resFile }
    Start-Sleep -Seconds 2
    Kill-UnderDir $appDir

    $appDataEnvUserData = Join-Path $Root 'appdata\DeepSeek Harness Win7'
    $win7UserDataDirFound = $appDataEnvUserData
    $win7UserDataExists = Test-Path -LiteralPath $appDataEnvUserData
    if (-not $win7UserDataExists -and (Test-Path -LiteralPath $script:Win7UserDataDir)) {
        $win7UserDataDirFound = $script:Win7UserDataDir
        $win7UserDataExists = $true
    }
    $win7UserDataCount = 0
    if ($win7UserDataExists) { $win7UserDataCount = @(Get-ChildItem -LiteralPath $win7UserDataDirFound -Force -ErrorAction SilentlyContinue).Count }
    $win7UserDataOk = ($win7UserDataExists -and $win7UserDataCount -gt 0)
    $protoCmd = Get-RegValueData $script:Win7ProtoCmdRel ''
    $mainExeExpected = Join-Path $appDir 'DeepSeek Harness Win7.exe'
    $protoStillOurs = ($protoCmd -and $protoCmd.Contains($mainExeExpected))
    $cmp = Compare-OfficialBaseline
    $guiOk = ($j -ne $null -and $j['ok'] -eq $true)
    $ok = ($c.ExitCode -eq 0 -and $runExit -eq 0 -and $guiOk -and $win7UserDataOk -and $protoStillOurs -and $cmp['ok'])
    $guiDetail = ''
    if ($j) { $guiDetail = [string]$j['detail'] } else { $guiDetail = 'no gui-result.json' }
    Save-StepResult $Root 'gui-isolation' $ok ("gui=" + $guiDetail + " userDataOk=" + $win7UserDataOk + " userDataEntries=" + $win7UserDataCount + " protoStillOurs=" + $protoStillOurs + " officialOk=" + $cmp['ok']) @{
        guiDetail = $guiDetail; win7UserDataDir = $win7UserDataDirFound; win7UserDataCount = $win7UserDataCount
        protoCmd = $protoCmd; mismatches = $cmp['mismatches']; hasScreens = ((Test-Path (Join-Path $outDir 'gui-shot-1.png')) -and (Test-Path (Join-Path $outDir 'gui-shot-2.png')))
        stderrTail = $(if ($j -and $j['extra']) { [string]$j['extra']['stderrTail'] } else { '' })
    }
}

function Do-repeat-upgrade {
    $owned = Load-Owned
    $appDir = [string]$owned['currentInstall']
    $userMarkerDir = Join-Path $Root 'user-keep-state'
    New-Item -ItemType Directory -Path (Join-Path $userMarkerDir 'profiles\p') -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $userMarkerDir 'keep-me.txt'), 'USER-DATA-MUST-SURVIVE-UPGRADE-12345', [Text.Encoding]::UTF8)
    $userInside = Join-Path $appDir 'user-file-inside-install-keep.txt'
    [IO.File]::WriteAllText($userInside, 'USER-FILE-INSIDE-INSTALL-KEEP', [Text.Encoding]::UTF8)
    $obsoletePayload = Join-Path $appDir 'obsolete-payload-should-be-removed.bin'
    [IO.File]::WriteAllText($obsoletePayload, 'OBSOLETE-OLD-PAYLOAD', [Text.Encoding]::ASCII)
    $manifestPath = Join-Path $appDir '.dsh-win7-install-manifest'
    $manifestText = [IO.File]::ReadAllText($manifestPath, [Text.Encoding]::Unicode)
    [IO.File]::WriteAllText($manifestPath, ($manifestText + "obsolete-payload-should-be-removed.bin`r`n"), [Text.Encoding]::Unicode)
    $junctionTarget = Join-Path $Root 'junction-keep-target'
    New-Item -ItemType Directory -Force -Path $junctionTarget | Out-Null
    [IO.File]::WriteAllText((Join-Path $junctionTarget 'keep.txt'), 'JUNCTION-TARGET-KEEP', [Text.Encoding]::UTF8)
    $junctionLink = Join-Path $appDir 'junction-user-link'
    cmd /c mklink /J "$junctionLink" "$junctionTarget" | Out-Null

    $r = Invoke-NsisSilent $NewInstaller ''
    Start-Sleep -Seconds 2
    $loc = Get-RegValueData $script:Win7RegRel 'InstallLocation'
    $unKeys = @(Get-Win7UninstallKeys)
    $obsoletePayloadGone = -not (Test-Path -LiteralPath $obsoletePayload)
    $userInsideText = ''
    if (Test-Path -LiteralPath $userInside) { $userInsideText = [IO.File]::ReadAllText($userInside) }
    $userInsideKept = ($userInsideText -eq 'USER-FILE-INSIDE-INSTALL-KEEP')
    $junctionTargetKept = (Test-Path -LiteralPath (Join-Path $junctionTarget 'keep.txt'))
    $manifestPresent = Test-Path -LiteralPath $manifestPath
    $markerText = ''
    if (Test-Path -LiteralPath (Join-Path $userMarkerDir 'keep-me.txt')) { $markerText = [IO.File]::ReadAllText((Join-Path $userMarkerDir 'keep-me.txt')) }
    $markerKept = ($markerText -eq 'USER-DATA-MUST-SURVIVE-UPGRADE-12345')
    $wOwner = Get-RegValueData $script:OwnerKeyRel 'Directory'
    $expectedBin = Join-Path $appDir 'resources\runtime\cli\bin'
    $ownerPreserved = ($wOwner -eq $expectedBin)
    $pathInfo = Get-UserPathInfo
    $pathStillHasBin = (@([string]$pathInfo['value'] -split ';') -contains $expectedBin)
    $staleA = @(Get-StaleStageDirs $script:LocalPrograms $script:DefaultDirName)
    $staleB = @(Get-StaleStageDirs $script:LocalPrograms $script:OldDefaultDirName)
    $stale = $staleA + $staleB
    $cmp = Compare-OfficialBaseline
    $locSame = ((Norm-Dir $loc) -eq (Norm-Dir $appDir))
    $basicsOk = (Test-MainInstallBasics $appDir)['ok']
    $ok = ($r.exitCode -eq 0 -and -not $r.timedOut -and $locSame -and $unKeys.Count -eq 1 -and $obsoletePayloadGone -and $userInsideKept -and $junctionTargetKept -and $manifestPresent -and $markerKept -and $ownerPreserved -and $pathStillHasBin -and $stale.Count -eq 0 -and $cmp['ok'] -and $basicsOk)
    Save-StepResult $Root 'repeat-upgrade' $ok ("rc=" + $r.exitCode + " samePath=" + $locSame + " obsoletePayloadGone=" + $obsoletePayloadGone + " userInsideKept=" + $userInsideKept + " junctionTargetKept=" + $junctionTargetKept + " manifest=" + $manifestPresent + " markerKept=" + $markerKept + " ownerKept=" + $ownerPreserved + " pathKept=" + $pathStillHasBin + " stale=" + $stale.Count + " officialOk=" + $cmp['ok']) @{
        stale = $stale; mismatches = $cmp['mismatches']; uninstallKeys = $unKeys; stderr = $r.stderr
    }
}

function Do-relocate-upgrade {
    $owned = Load-Owned
    $oldDir = [string]$owned['currentInstall']
    $newDir = Join-Path $Root 'relocated-app'
    $r = Invoke-NsisSilent $NewInstaller $newDir
    Start-Sleep -Seconds 3
    $loc = Get-RegValueData $script:Win7RegRel 'InstallLocation'
    $unKeys = @(Get-Win7UninstallKeys)
    $oldMainGone = -not (Test-Path -LiteralPath (Join-Path $oldDir 'DeepSeek Harness Win7.exe'))
    $oldResGone = -not (Test-Path -LiteralPath (Join-Path $oldDir 'resources'))
    $pathNow = Get-UserPathInfo
    $oldBin = Join-Path $oldDir 'resources\runtime\cli\bin'
    $oldPathRemoved = -not (@([string]$pathNow['value'] -split ';') -contains $oldBin)
    $cmp = Compare-OfficialBaseline
    $locOk = ((Norm-Dir $loc) -eq (Norm-Dir $newDir))
    $basicsOk = (Test-MainInstallBasics $newDir)['ok']
    $ok = ($r.exitCode -eq 0 -and -not $r.timedOut -and $basicsOk -and $locOk -and $unKeys.Count -eq 1 -and $oldMainGone -and $oldResGone -and $oldPathRemoved -and $cmp['ok'])
    if ((Test-Path -LiteralPath (Join-Path $newDir 'DeepSeek Harness Win7.exe')) -or $locOk) { Set-CurrentInstall (Load-Owned) $newDir }
    $oldEntries = 0
    if (Test-Path -LiteralPath $oldDir) { $oldEntries = @(Get-ChildItem -LiteralPath $oldDir -Force -ErrorAction SilentlyContinue).Count }
    Save-StepResult $Root 'relocate-upgrade' $ok ("rc=" + $r.exitCode + " locOk=" + $locOk + " unKeys=" + $unKeys.Count + " oldMainGone=" + $oldMainGone + " oldResGone=" + $oldResGone + " oldPathRemoved=" + $oldPathRemoved + " officialOk=" + $cmp['ok']) @{
        oldDir = $oldDir; newDir = $newDir; oldDirStillExists = (Test-Path -LiteralPath $oldDir); oldDirEntries = $oldEntries
        mismatches = $cmp['mismatches']; stderr = $r.stderr
    }
}

function Do-uninstall-relocated {
    $owned = Load-Owned
    $dir = [string]$owned['currentInstall']
    $u = Invoke-SilentUninstall $dir
    $baseline = Read-DshJsonFile (Join-Path $Root 'baseline.json')
    $pathSame = Test-UserPathSame (Get-UserPathInfo) $baseline['userPathInfo']
    $regClean = Get-Win7UnRegClean
    $userDataGone = $true
    if (-not $owned['win7UserDataPreExisted']) { $userDataGone = -not (Test-Path -LiteralPath $script:Win7UserDataDir) }
    else { $userDataGone = (Test-ListSame (Get-DirDigest $script:Win7UserDataDir) $baseline['win7UserDataDigest']) }
    $cmp = Compare-OfficialBaseline
    $ok = ($u['ok'] -and $pathSame -and $regClean['ok'] -and $userDataGone -and $cmp['ok'])
    if ($ok) {
        $owned['currentInstall'] = ''
        Save-Owned $owned
    }
    Save-StepResult $Root 'uninstall-relocated' $ok ("un=" + $u['ok'] + " pathSame=" + $pathSame + " regClean=" + $regClean['ok'] + " userDataCleaned=" + $userDataGone + " officialOk=" + $cmp['ok']) @{
        uninstall = $u; mismatches = $cmp['mismatches']; regClean = $regClean
    }
}

function Do-old-custom-install {
    $oldDir = Join-Path $Root 'old-custom-app'
    $baselinePreOld = Read-DshJsonFile (Join-Path $Root 'baseline.json')
    $offUpBeforeOld = $baselinePreOld['dirDigests']['officialUpdater']
    $r = Invoke-NsisSilent $OldInstaller $oldDir
    Start-Sleep -Seconds 2
    $offUpAfterOld = (Get-DirDigest $script:OfficialUpdaterDir)
    $baselinePreOld['dirDigests']['officialUpdater'] = $offUpAfterOld
    Write-DshJsonFile (Join-Path $Root 'baseline.json') $baselinePreOld
    $oldPkgTouchedOfficialUpdaterDir = (-not (Test-ListSame $offUpBeforeOld $offUpAfterOld))
    $mainExe = Join-Path $oldDir 'DeepSeek Harness Win7.exe'
    $loc = Get-RegValueData $script:Win7RegRel 'InstallLocation'
    # The first Win7 build (0.1.0) shipped no dsh-win7.cmd shims; 0.1.1+ ships both root and bin shims.
    $oldRootShim = Test-Path -LiteralPath (Join-Path $oldDir 'dsh-win7.cmd')
    $oldBinShim = Test-Path -LiteralPath (Join-Path $oldDir 'resources\runtime\cli\bin\dsh-win7.cmd')
    $oldShimConsistent = ($oldRootShim -eq $oldBinShim)
    $oldGeneration = 'legacy'
    if ($oldRootShim) { $oldGeneration = 'modern' }
    $oldAsar = Join-Path $oldDir 'resources\app.asar'
    $oldAsarSha = Sha256FileHex $oldAsar

    $keepDir = Join-Path $Root 'old-user-home-keep'
    New-Item -ItemType Directory -Path (Join-Path $keepDir 'profiles\p') -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $keepDir 'keep-me.txt'), 'PRE-UPGRADE-USER-HOME-FILE-KEEP-ME', [Text.Encoding]::UTF8)
    [IO.File]::WriteAllText((Join-Path $keepDir 'profiles\p\config.yaml'), ('user-config: keep-me' + "`r`n"), [Text.Encoding]::UTF8)

    $legacyInstallOk = $false
    $legacyNote = ''
    $ownPre = Load-Owned
    if ($ownPre['legacyOwnerDirWasPreExisting']) { $legacyInstallOk = $true; $legacyNote = 'legacy OwnerKey Directory pre-existed on host: left untouched by probe' }
    elseif (Test-Path -LiteralPath (Join-Path $oldDir 'resources\runtime\cli\command-path.ps1')) {
        $i1 = Invoke-CommandPathOp $oldDir 'inspect' '' $false
        $f1 = $null
        if ($i1['resp'] -and $i1['resp']['state']) { $f1 = [string]$i1['resp']['state']['fingerprint'] }
        $ins = Invoke-CommandPathOp $oldDir 'install' $f1 $false
        $legDir = Get-RegValueData $script:LegacyOwnerKeyRel 'Directory'
        $expectedOldBin = Join-Path $oldDir 'resources\runtime\cli\bin'
        $legacyInstallOk = ($ins['rc'] -eq 0 -and $legDir -eq $expectedOldBin)
        $legacyNote = 'legacyDir=' + $legDir + ' rc=' + $ins['rc'] + ' err=' + $ins['stderr']
    }
    $locOk = ((Norm-Dir $loc) -eq (Norm-Dir $oldDir))
    $ok = ($r.exitCode -eq 0 -and (Test-Path -LiteralPath $mainExe) -and $locOk -and $oldShimConsistent -and $oldAsarSha -and $legacyInstallOk)
    if (Test-Path -LiteralPath $mainExe) {
        $owned = Load-Owned
        $owned['oldCustomAsarSha'] = $oldAsarSha
        $owned['oldGeneration'] = $oldGeneration
        Set-CurrentInstall $owned $oldDir
        $owned['legacyOverwrittenByOldInstall'] = $true
        Save-Owned $owned
    }
    Save-StepResult $Root 'old-custom-install' $ok ("oldInstaller rc=" + $r.exitCode + " oldDir=" + $oldDir + " oldGeneration=" + $oldGeneration + " oldShimConsistent=" + $oldShimConsistent + " legacyInstallOk=" + $legacyInstallOk + " oldPkgWroteSharedUpdaterCache=" + $oldPkgTouchedOfficialUpdaterDir) @{
        legacyNote = $legacyNote; location = $loc; stderr = $r.stderr; oldPkgWroteSharedUpdaterCache = $oldPkgTouchedOfficialUpdaterDir
    }
}

function Do-old-to-new-custom-upgrade {
    $owned = Load-Owned
    $dir = [string]$owned['currentInstall']
    $oldAsarSha = [string]$owned['oldCustomAsarSha']
    $keepDir = Join-Path $Root 'old-user-home-keep'

    $r = Invoke-NsisSilent $NewInstaller $dir
    Start-Sleep -Seconds 3
    $loc = Get-RegValueData $script:Win7RegRel 'InstallLocation'
    $unKeys = @(Get-Win7UninstallKeys)
    $newAsarSha = Sha256FileHex (Join-Path $dir 'resources\app.asar')
    $newShims = ((Test-Path -LiteralPath (Join-Path $dir 'dsh-win7.cmd')) -and (Test-Path -LiteralPath (Join-Path $dir 'resources\runtime\cli\bin\dsh-win7.cmd')))
    $keepFile = Join-Path $keepDir 'keep-me.txt'
    $keepText = ''
    if (Test-Path -LiteralPath $keepFile) { $keepText = [IO.File]::ReadAllText($keepFile) }
    $keepOk = ($keepText -eq 'PRE-UPGRADE-USER-HOME-FILE-KEEP-ME' -and (Test-Path -LiteralPath (Join-Path $keepDir 'profiles\p\config.yaml')))

    $binDir = Join-Path $dir 'resources\runtime\cli\bin'
    $wOwner = Get-RegValueData $script:OwnerKeyRel 'Directory'
    $legDirAfter = Get-RegValueData $script:LegacyOwnerKeyRel 'Directory'
    $pathInfo = Get-UserPathInfo
    $pathHasBin = (@([string]$pathInfo['value'] -split ';') -contains $binDir)
    $stale = @((Get-StaleStageDirs $Root 'old-custom-app'))
    $basics = Test-MainInstallBasics $dir

    $baseline = Read-DshJsonFile (Join-Path $Root 'baseline.json')
    $migratedOk = ($wOwner -eq $binDir -and ($null -eq $legDirAfter) -and $pathHasBin)
    $legacyRestoredMatchesBaseline = $false
    if ($owned['legacyOwnerDirWasPreExisting']) {
        $legacyRestoredMatchesBaseline = (Test-ListSame (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) $script:LegacyOwnerKeyRel) $baseline['regSnapshots']['legacyOwner'])
    } else {
        Set-RegValueData $script:LegacyOwnerKeyRel 'Directory' $script:FakeOfficialBin
        $legacyRestoredMatchesBaseline = (Test-ListSame (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) $script:LegacyOwnerKeyRel) $baseline['regSnapshots']['legacyOwner'])
    }
    $locOk = ((Norm-Dir $loc) -eq (Norm-Dir $dir))
    $ok = ($r.exitCode -eq 0 -and -not $r.timedOut -and $basics['ok'] -and $newShims -and ($newAsarSha -ne $oldAsarSha) -and $keepOk -and $locOk -and $unKeys.Count -eq 1 -and $stale.Count -eq 0 -and $migratedOk -and $legacyRestoredMatchesBaseline)
    Save-StepResult $Root 'old-to-new-custom-upgrade' $ok ("rc=" + $r.exitCode + " asarChanged=" + ($newAsarSha -ne $oldAsarSha) + " newShims=" + $newShims + " keepOk=" + $keepOk + " legacyMigrated=" + $migratedOk + " legacyRestored=" + $legacyRestoredMatchesBaseline + " pathKept=" + $pathHasBin) @{
        stale = $stale; uninstallKeys = $unKeys; basics = $basics; wOwner = $wOwner; legDirAfterMigration = $legDirAfter; stderr = $r.stderr
    }
}

function Do-uninstall-upgraded-custom {
    $owned = Load-Owned
    $dir = [string]$owned['currentInstall']
    $u = Invoke-SilentUninstall $dir
    $baseline = Read-DshJsonFile (Join-Path $Root 'baseline.json')
    $pathSame = Test-UserPathSame (Get-UserPathInfo) $baseline['userPathInfo']
    $legacyMatchesBaseline = (Test-ListSame (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) $script:LegacyOwnerKeyRel) $baseline['regSnapshots']['legacyOwner'])
    $wOwnerDir = Get-RegValueData $script:OwnerKeyRel 'Directory'
    $cmp = Compare-OfficialBaseline
    $ok = ($u['ok'] -and $pathSame -and $legacyMatchesBaseline -and (-not $wOwnerDir) -and $cmp['ok'])
    if ($ok) {
        $owned['currentInstall'] = ''
        Save-Owned $owned
    }
    Save-StepResult $Root 'uninstall-upgraded-custom' $ok ("un=" + $u['ok'] + " pathRestoredByUninstaller=" + $pathSame + " legacyOwnerUntouched=" + $legacyMatchesBaseline + " officialBaselineOk=" + $cmp['ok']) @{
        uninstall = $u; mismatches = $cmp['mismatches']
    }
}

function Do-old-default-to-new-default-upgrade {
    $ownedPre = Load-Owned
    $oldGen = [string]$ownedPre['oldGeneration']
    if (-not $oldGen) { $oldGen = 'legacy' }
    # Legacy (0.1.0) defaults to the space-containing dir and ships no shims; modern builds default to -win7 and ship shims.
    $expectedDefault = $script:OldDefDir
    $otherDefault = $script:DefDir
    if ($oldGen -eq 'modern') {
        $expectedDefault = $script:DefDir
        $otherDefault = $script:OldDefDir
    }
    $baselinePreOld = Read-DshJsonFile (Join-Path $Root 'baseline.json')
    $offUpBeforeOld = $baselinePreOld['dirDigests']['officialUpdater']
    $rOld = Invoke-NsisSilent $OldInstaller ''
    Start-Sleep -Seconds 2
    $offUpAfterOld = (Get-DirDigest $script:OfficialUpdaterDir)
    $baselinePreOld['dirDigests']['officialUpdater'] = $offUpAfterOld
    Write-DshJsonFile (Join-Path $Root 'baseline.json') $baselinePreOld
    $oldPkgTouchedOfficialUpdaterDir = (-not (Test-ListSame $offUpBeforeOld $offUpAfterOld))
    $oldMain = Join-Path $expectedDefault 'DeepSeek Harness Win7.exe'
    $locAfterOld = Get-RegValueData $script:Win7RegRel 'InstallLocation'
    $oldAtOldDef = ((Test-Path -LiteralPath $oldMain) -and (Norm-Dir $locAfterOld) -eq (Norm-Dir $expectedDefault))
    $oldShimPresent = Test-Path -LiteralPath (Join-Path $expectedDefault 'dsh-win7.cmd')
    $oldShimExpected = ($oldGen -eq 'modern')
    $oldShimOk = ($oldShimPresent -eq $oldShimExpected)
    $oldAsarSha = Sha256FileHex (Join-Path $expectedDefault 'resources\app.asar')
    $newDefNotCreatedByOld = -not (Test-Path -LiteralPath (Join-Path $otherDefault 'DeepSeek Harness Win7.exe'))

    if ($oldAtOldDef -and $oldShimOk -and $newDefNotCreatedByOld) {
        $owned = Load-Owned
        Set-CurrentInstall $owned $expectedDefault
        $rNew = Invoke-NsisSilent $NewInstaller ''
        Start-Sleep -Seconds 3
        $locAfterNew = Get-RegValueData $script:Win7RegRel 'InstallLocation'
        $unKeys = @(Get-Win7UninstallKeys)
        $newAsarSha = Sha256FileHex (Join-Path $expectedDefault 'resources\app.asar')
        $newShimThere = Test-Path -LiteralPath (Join-Path $expectedDefault 'dsh-win7.cmd')
        $inPlaceAtRegistered = ((Norm-Dir $locAfterNew) -eq (Norm-Dir $expectedDefault) -and $newShimThere -and ($newAsarSha -ne $oldAsarSha))
        $noDuplicateDefault = -not (Test-Path -LiteralPath (Join-Path $otherDefault 'DeepSeek Harness Win7.exe'))
        $unstr = Get-RegValueData $script:Win7UnRel 'UninstallString'
        $unstrOk = ($unstr -and $unstr.Contains($expectedDefault))
        $cmp = Compare-OfficialBaseline
        $ok = ($rNew.exitCode -eq 0 -and -not $rNew.timedOut -and $inPlaceAtRegistered -and $noDuplicateDefault -and $unKeys.Count -eq 1 -and $unstrOk -and $cmp['ok'])
        Save-StepResult $Root 'old-default-to-new-default-upgrade' $ok ("oldGeneration=" + $oldGen + " oldInstalledAtExpectedDefault=" + $oldAtOldDef + " oldDefaultDir=" + $expectedDefault + " newInPlaceAtRegisteredPath=" + $inPlaceAtRegistered + " noDuplicateOtherDefault=" + $noDuplicateDefault + " unKeys=" + $unKeys.Count + " officialOk=" + $cmp['ok'] + " oldPkgWroteSharedUpdaterCache=" + $oldPkgTouchedOfficialUpdaterDir) @{
            oldGeneration = $oldGen; oldDefaultDir = $expectedDefault; otherDefaultDir = $otherDefault; locAfterOld = $locAfterOld; locAfterNew = $locAfterNew
            mismatches = $cmp['mismatches']; oldStderr = $rOld.stderr; newStderr = $rNew.stderr; oldPkgWroteSharedUpdaterCache = $oldPkgTouchedOfficialUpdaterDir
        }
        return
    }
    Save-StepResult $Root 'old-default-to-new-default-upgrade' $false ("old default install unexpected: oldGeneration=" + $oldGen + " oldMain=" + (Test-Path -LiteralPath $oldMain) + " loc=" + $locAfterOld + " expectedDefault=" + $expectedDefault + " oldShimOk=" + $oldShimOk + " otherDefaultNotCreatedByOld=" + $newDefNotCreatedByOld) @{ oldStdout = $rOld.stdout; oldStderr = $rOld.stderr }
}

function Do-final-uninstall-audit {
    $owned = Load-Owned
    $dir = [string]$owned['currentInstall']
    $baseline = Read-DshJsonFile (Join-Path $Root 'baseline.json')
    $u = @{ ok = $true; exitCode = 0; skippedUninstaller = $true }
    if ($dir -and (Test-Path -LiteralPath (Join-Path $dir 'Uninstall DeepSeek Harness Win7.exe'))) {
        $u = Invoke-SilentUninstall $dir
    }
    $pathInfoAfterUn = Get-UserPathInfo
    $pathSameByUninstaller = Test-UserPathSame $pathInfoAfterUn $baseline['userPathInfo']
    if (-not $pathSameByUninstaller) { Set-UserPathInfo $baseline['userPathInfo'] }

    $regClean = Get-Win7UnRegClean
    $linksNow = Get-ShortcutFlat (Get-ShortcutMap)
    $linksBase = Get-ShortcutFlat $baseline['shortcuts']
    $linksExact = (Test-ListSame $linksNow $linksBase)
    $win7UserDataClean = $true
    if (-not $owned['win7UserDataPreExisted']) { $win7UserDataClean = -not (Test-Path -LiteralPath $script:Win7UserDataDir) }
    else { $win7UserDataClean = (Test-ListSame (Get-DirDigest $script:Win7UserDataDir) $baseline['win7UserDataDigest']) }
    $cmp = Compare-OfficialBaseline

    $payloadLeft = @()
    foreach ($od in @($owned['installedDirs'])) {
        if (Test-Path -LiteralPath (Join-Path ([string]$od) 'DeepSeek Harness Win7.exe')) { $payloadLeft += [string]$od }
    }
    $ok = ($u['ok'] -and $pathSameByUninstaller -and $regClean['ok'] -and $linksExact -and $win7UserDataClean -and $cmp['ok'] -and $payloadLeft.Count -eq 0)
    $audit = @{
        uninstall = $u; pathRestoredByUninstaller = $pathSameByUninstaller; shortcutsIdenticalToBaseline = $linksExact
        win7UserDataClean = $win7UserDataClean; officialBaselineMismatches = $cmp['mismatches']; payloadLeft = $payloadLeft; regClean = $regClean
    }
    Write-DshJsonFile (Join-Path $Root 'official-audit.json') $audit
    Save-StepResult $Root 'final-uninstall-audit' $ok ("un=" + $u['ok'] + " pathRestoredByUninstaller=" + $pathSameByUninstaller + " shortcutsExactBaseline=" + $linksExact + " userDataClean=" + $win7UserDataClean + " officialMismatches=" + @($cmp['mismatches']).Count + " payloadLeft=" + $payloadLeft.Count) $audit
}

function Do-cleanup-sentinels {
    $notes = New-Object System.Collections.ArrayList
    $owned = $null
    if (Test-Path -LiteralPath (Join-Path $Root 'owned.json')) { $owned = Load-Owned }
    $baseline = $null
    if (Test-Path -LiteralPath (Join-Path $Root 'baseline.json')) { $baseline = Read-DshJsonFile (Join-Path $Root 'baseline.json') }

    $preCleanupCmp = $null
    if ($baseline -ne $null) {
        # A run aborted between old-custom-install and old-to-new-custom-upgrade leaves the probe's own
        # legacy OwnerKey (written for the old installer under $Root) pointing at the probe dir; restore the
        # baseline sentinel before auditing so only real product leaks are reported.
        if ($owned -ne $null -and $owned['createdOfficialOwnerDirVal']) {
            $legacyNow = Get-RegValueData $script:LegacyOwnerKeyRel 'Directory'
            if ($legacyNow -and $legacyNow.StartsWith($Root + '\')) {
                try {
                    Set-RegValueData $script:LegacyOwnerKeyRel 'Directory' $script:FakeOfficialBin
                    $kLeg = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($script:LegacyOwnerKeyRel, $true)
                    if ($kLeg) { try { $kLeg.DeleteValue('PathWasAbsent', $false); $kLeg.DeleteValue('RetainedEntries', $false) } finally { $kLeg.Close() } }
                    [void]$notes.Add('probe-owned legacy OwnerKey restored before audit')
                } catch { [void]$notes.Add('legacy owner pre-cleanup restore failed') }
            }
        }
        try { $preCleanupCmp = Compare-OfficialBaseline } catch { [void]$notes.Add('pre-cleanup compare exception: ' + $_.Exception.Message) }
    }

    if ($owned -ne $null) {
    $regLocNow = Get-RegValueData $script:Win7RegRel 'InstallLocation'
    if ($regLocNow -and $regLocNow.StartsWith($Root + '\') -and (Test-Path -LiteralPath (Join-Path $regLocNow 'Uninstall DeepSeek Harness Win7.exe'))) {
        [void](Invoke-SilentUninstall $regLocNow)
        [void]$notes.Add('uninstalled stray registered probe install: ' + $regLocNow)
    }

        $allCand = @($owned['installedDirs']) + @($script:DefDir, $script:OldDefDir)
        $seenDirs = @{}
        foreach ($d in $allCand) {
            $dir = [string]$d
            if (-not $dir -or $seenDirs.ContainsKey($dir)) { continue }
            $seenDirs[$dir] = $true
            if ($dir -eq $script:DefDir -or $dir -eq $script:OldDefDir -or $dir.StartsWith($Root + '\')) {
                Kill-UnderDir $dir
                if ((Test-Path -LiteralPath (Join-Path $dir 'DeepSeek Harness Win7.exe')) -and (Test-Path -LiteralPath (Join-Path $dir 'Uninstall DeepSeek Harness Win7.exe'))) {
                    [void](Invoke-SilentUninstall $dir)
                }
            }
        }
        $owned['currentInstall'] = ''
        Save-Owned $owned
    }

    if ($baseline -ne $null -and $baseline['userPathInfo']) {
        Set-UserPathInfo $baseline['userPathInfo']
        [void]$notes.Add('user Path restored to baseline')
    }

    $wDir = Get-RegValueData $script:OwnerKeyRel 'Directory'
    if ($wDir -and ($wDir.StartsWith($Root + '\') -or $wDir -eq (Join-Path $script:DefDir 'resources\runtime\cli\bin') -or $wDir -eq (Join-Path $script:OldDefDir 'resources\runtime\cli\bin'))) {
        $ok2 = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($script:OwnerKeyRel, $true)
        if ($ok2) { try { $ok2.DeleteValue('Directory', $false); $ok2.DeleteValue('PathWasAbsent', $false); $ok2.DeleteValue('RetainedEntries', $false) } finally { $ok2.Close() } }
    }

    if ($owned -ne $null) {
        foreach ($d in @($owned['installedDirs'])) {
            $dir = [string]$d
            if (-not $dir) { continue }
            if ($dir.StartsWith($Root + '\') -or (($dir -eq $script:DefDir -and -not $owned['defDirPreExisted']) -or ($dir -eq $script:OldDefDir -and -not $owned['oldDefDirPreExisted']))) {
                if (Test-Path -LiteralPath $dir) {
                    try { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue } catch { [void]$notes.Add('leftover dir remove failed: ' + $dir) }
                }
            }
        }
    }
    foreach ($candidate in @($script:DefDir, $script:OldDefDir)) {
        if ((Test-Path -LiteralPath $candidate) -and -not (Test-Path -LiteralPath (Join-Path $candidate 'DeepSeek Harness Win7.exe'))) {
            $items = @(Get-ChildItem -LiteralPath $candidate -Force -ErrorAction SilentlyContinue)
            $anyPre = $false
            if ($owned -ne $null -and ($owned['defDirPreExisted'] -or $owned['oldDefDirPreExisted'])) { $anyPre = $true }
            if ($items.Count -eq 0 -and -not $anyPre) {
                try { Remove-Item -LiteralPath $candidate -Force -ErrorAction SilentlyContinue } catch {}
            }
        }
    }

    if ($owned -ne $null) {
        if ($owned['createdOfficialProto'] -and (Test-KeyExists $script:OfficialProtoRel)) {
            if ((Get-RegValueData ($script:OfficialProtoRel + '\shell\open\command') '') -eq $script:FakeOfficialCommand) {
                try { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($script:OfficialProtoRel) } catch { [void]$notes.Add('proto cleanup failed') }
            } else { [void]$notes.Add('proto command changed; left for manual inspection') }
        }
        if ($owned['createdOfficialUnKey'] -and (Test-KeyExists $script:OfficialUnRel)) {
            if ((Get-RegValueData $script:OfficialUnRel 'DisplayVersion') -eq '0.3.0-official-sentinel') {
                try { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($script:OfficialUnRel) } catch { [void]$notes.Add('official unkey cleanup failed') }
            }
        }
        if ($owned['createdOfficialOwnerDirVal']) {
            $curDir = Get-RegValueData $script:LegacyOwnerKeyRel 'Directory'
            if ($curDir -eq $script:FakeOfficialBin -or $null -eq $curDir -or $curDir.StartsWith($Root + '\')) {
                try {
                    $k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($script:LegacyOwnerKeyRel, $true)
                    if ($k) { try { $k.DeleteValue('Directory', $false); $k.DeleteValue('PathWasAbsent', $false); $k.DeleteValue('RetainedEntries', $false) } finally { $k.Close() } }
                    if ($owned['createdOfficialOwnerKey'] -and (Test-KeyExists $script:LegacyOwnerKeyRel)) {
                        [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey($script:LegacyOwnerKeyRel)
                    }
                } catch { [void]$notes.Add('legacy owner cleanup failed') }
            }
        }
        foreach ($item in @(
            @($owned['createdOfficialHome'], $script:OfficialHomeDir, 'AGENTS.md'),
            @($owned['createdOfficialUserData'], $script:OfficialUserDataDir, 'sentinel.txt'),
            @($owned['createdOfficialUpdaterDir'], $script:OfficialUpdaterDir, 'installer-logs\sentinel.log')
        )) {
            if ($item[0] -and (Test-Path -LiteralPath ([string]$item[1]))) {
                $marker = Join-Path ([string]$item[1]) ([string]$item[2])
                if (Test-Path -LiteralPath $marker) {
                    try { Remove-Item -LiteralPath ([string]$item[1]) -Recurse -Force -ErrorAction Stop } catch { [void]$notes.Add('sentinel dir remove failed: ' + $item[1]) }
                } else { [void]$notes.Add('sentinel marker missing; left dir untouched: ' + $item[1]) }
            }
        }
    }

    $pathAfterRestore = $true
    if ($baseline -ne $null -and $baseline['userPathInfo']) { $pathAfterRestore = (Test-UserPathSame (Get-UserPathInfo) $baseline['userPathInfo']) }
    # Remove orphaned Win7 registration keys left by partial/failed installs whose target payload no longer exists.
    $locLeft = Get-RegValueData $script:Win7RegRel 'InstallLocation'
    if ($locLeft -and ($locLeft.StartsWith($Root + '\') -or -not (Test-Path -LiteralPath (Join-Path $locLeft 'DeepSeek Harness Win7.exe')))) {
        try { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($script:Win7RegRel) } catch {}
        try { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($script:Win7UnRel) } catch {}
    }
    $pLeftCmd = Get-RegValueData $script:Win7ProtoCmdRel ''
    if ($pLeftCmd -and ($pLeftCmd.Contains($Root + '\') -or $pLeftCmd.Contains('DeepSeek-Harness-win7\DeepSeek Harness Win7.exe'))) {
        try { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($script:Win7ProtoRel) } catch {}
    }
    # Remove orphaned Win7 shortcuts whose target executable no longer exists.
    try {
        $ws2 = New-Object -ComObject WScript.Shell
        $dsk = [Environment]::GetFolderPath('Desktop')
        $pgm = [Environment]::GetFolderPath('Programs')
        foreach ($sd in @($dsk, $pgm)) {
            if (-not $sd -or -not (Test-Path -LiteralPath $sd)) { continue }
            foreach ($f in @(Get-ChildItem -LiteralPath $sd -Recurse -Force -Filter '*.lnk' -ErrorAction SilentlyContinue | Where-Object { -not $_.PSIsContainer })) {
                if ($f.Name -notmatch '(?i)win7') { continue }
                $tp = [string]$ws2.CreateShortcut($f.FullName).TargetPath
                if ($tp -and -not (Test-Path -LiteralPath $tp)) { Remove-Item -LiteralPath $f.FullName -Force -ErrorAction SilentlyContinue }
            }
        }
    } catch {}

    $synthGone = $true
    if ($owned -ne $null) {
        if ($owned['createdOfficialHome'] -and (Test-Path -LiteralPath $script:OfficialHomeDir)) { $synthGone = $false }
        if ($owned['createdOfficialUserData'] -and (Test-Path -LiteralPath $script:OfficialUserDataDir)) { $synthGone = $false }
        if ($owned['createdOfficialUpdaterDir'] -and (Test-Path -LiteralPath $script:OfficialUpdaterDir)) { $synthGone = $false }
        if ($owned['createdOfficialProto'] -and (Test-KeyExists $script:OfficialProtoRel)) { $synthGone = $false }
        if ($owned['createdOfficialUnKey'] -and (Test-KeyExists $script:OfficialUnRel)) { $synthGone = $false }
    }
    $preOk = $true
    if ($preCleanupCmp -ne $null) { $preOk = [bool]$preCleanupCmp['ok'] }
    $win7InstallDirsClean = (-not (Test-Path -LiteralPath (Join-Path $script:DefDir 'DeepSeek Harness Win7.exe'))) -and (-not (Test-Path -LiteralPath (Join-Path $script:OldDefDir 'DeepSeek Harness Win7.exe')))
    $regLeftCount = @(Get-Win7UninstallKeys).Count
    $regKeyPresentLeft = (Test-KeyExists $script:Win7RegRel)
    $win7RegClean = ($regLeftCount -eq 0 -and -not $regKeyPresentLeft)
    if (-not $win7RegClean) {
        try { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($script:Win7RegRel) } catch {}
        try { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($script:Win7UnRel) } catch {}
        $win7RegClean = ($regLeftCount -eq 0 -and -not (Test-KeyExists $script:Win7RegRel))
    }
    $ok = ($pathAfterRestore -and $synthGone -and $preOk -and $win7InstallDirsClean -and $win7RegClean)
    $preMismatches = $null
    if ($preCleanupCmp -ne $null) { $preMismatches = $preCleanupCmp['mismatches'] }
    Save-StepResult $Root 'cleanup-sentinels' $ok ("pathRestored=" + $pathAfterRestore + " syntheticSentinelsRemoved=" + $synthGone + " preCleanupOfficialBaselineOk=" + $preOk + " win7DefaultDirsClean=" + $win7InstallDirsClean) @{
        notes = $notes.ToArray(); preCleanupMismatches = $preMismatches
    }
}

function Do-selftest-helpers {
    $stDir = Join-Path $Root 'selftest-data'
    $stReg = 'Software\DshUpgradeProbeSelfTest'
    $errs = New-Object System.Collections.ArrayList
    try {
        if (Test-Path -LiteralPath $stDir) { Remove-Item -LiteralPath $stDir -Recurse -Force }
        if (Test-KeyExists $stReg) { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($stReg) }
        New-Item -ItemType Directory -Path (Join-Path $stDir 'sub') -Force | Out-Null
        [IO.File]::WriteAllText((Join-Path $stDir 'a.txt'), 'alpha', [Text.Encoding]::ASCII)
        [IO.File]::WriteAllText((Join-Path $stDir 'sub\b.txt'), 'beta', [Text.Encoding]::ASCII)

        $missingD = Get-DirDigest (Join-Path $stDir 'does-not-exist')
        if (-not (Test-ListSame $missingD @('__ABSENT__'))) { [void]$errs.Add('missing dir digest not __ABSENT__') }

        $dClean = Get-DirDigest $stDir
        Write-DshJsonFile (Join-Path $Root 'out\selftest-dc.json') @{ digest = $dClean }
        $dCleanRead = Read-DshJsonFile (Join-Path $Root 'out\selftest-dc.json')
        if (-not (Test-ListSame $dClean $dCleanRead['digest'])) { [void]$errs.Add('clean dir digest JSON roundtrip failed') }
        if (-not (Test-ListSame (Get-DirDigest $stDir) $dCleanRead['digest'])) { [void]$errs.Add('re-read dir digest mismatch before change') }
        [IO.File]::WriteAllText((Join-Path $stDir 'sub\b.txt'), 'beta-CHANGED', [Text.Encoding]::ASCII)
        if (Test-ListSame (Get-DirDigest $stDir) $dCleanRead['digest']) { [void]$errs.Add('dir digest failed to detect modified byte') }

        $emptyDir = Join-Path $stDir 'empty'
        New-Item -ItemType Directory -Path $emptyDir -Force | Out-Null
        if (-not (Test-ListSame (Get-DirDigest $emptyDir) @('__EMPTY_DIR__'))) { [void]$errs.Add('empty dir digest wrong') }

        $k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($stReg)
        $k.SetValue('', 'default-val', [Microsoft.Win32.RegistryValueKind]::String)
        $k.SetValue('ExpandPath', '%USERPROFILE%\abc', [Microsoft.Win32.RegistryValueKind]::ExpandString)
        $k.SetValue('Num', 7, [Microsoft.Win32.RegistryValueKind]::DWord)
        $k.Close()
        $r1 = Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) $stReg
        Write-DshJsonFile (Join-Path $Root 'out\selftest-r1.json') @{ snap = $r1 }
        $r1Read = Read-DshJsonFile (Join-Path $Root 'out\selftest-r1.json')
        if (-not (Test-ListSame $r1 $r1Read['snap'])) { [void]$errs.Add('reg snapshot JSON roundtrip failed: ' + (ConvertTo-DshJson $r1)) }
        $foundExpand = $false
        foreach ($s in @($r1)) { if ($s -like '*ExpandPath|ExpandString|%USERPROFILE%\abc') { $foundExpand = $true } }
        if (-not $foundExpand) { [void]$errs.Add('DoNotExpandEnvironmentNames failed or kind format wrong: ' + ($r1 -join ' ; ')) }
        Set-RegValueData ($stReg + '\sub') 'extra' '1'
        if (Test-ListSame (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) $stReg) $r1Read['snap']) { [void]$errs.Add('reg snapshot failed to detect added value') }

        $map = @{ 'desktop\a.lnk' = 'abc123' }
        Write-DshJsonFile (Join-Path $Root 'out\selftest-map.json') $map
        $mapR = Read-DshJsonFile (Join-Path $Root 'out\selftest-map.json')
        if (-not $mapR.ContainsKey('desktop\a.lnk') -or $mapR['desktop\a.lnk'] -ne 'abc123') { [void]$errs.Add('map ContainsKey roundtrip failed') }

        $up = Get-UserPathInfo
        if (-not ($up['kind'] -eq 'ExpandString' -or $up['kind'] -eq 'String')) { [void]$errs.Add('unexpected user Path kind: ' + $up['kind']) }
    } catch {
        [void]$errs.Add('exception: ' + $_.Exception.Message)
    } finally {
        try { if (Test-Path -LiteralPath $stDir) { Remove-Item -LiteralPath $stDir -Recurse -Force -ErrorAction SilentlyContinue } } catch {}
        try { if (Test-KeyExists $stReg) { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($stReg) } } catch {}
    }
    $ok = ($errs.Count -eq 0)
    Save-StepResult $Root 'selftest-helpers' $ok ('helper selftest errors=' + $errs.Count) @{ errors = $errs.ToArray() }
}

if (-not $Step) { Write-Output 'missing -Step'; exit 2 }
try {
    switch ($Step) {
        'selftest-helpers' { Do-selftest-helpers }
        'preconditions' { Do-preconditions }
        'default-install' { Do-default-install }
        'env-isolation' { Do-env-isolation }
        'ambient-registry-env' { Do-ambient-registry-env }
        'model-home' { Do-model-home }
        'path-owner' { Do-path-owner }
        'gui-isolation' { Do-gui-isolation }
        'repeat-upgrade' { Do-repeat-upgrade }
        'relocate-upgrade' { Do-relocate-upgrade }
        'uninstall-relocated' { Do-uninstall-relocated }
        'old-custom-install' { Do-old-custom-install }
        'old-to-new-custom-upgrade' { Do-old-to-new-custom-upgrade }
        'uninstall-upgraded-custom' { Do-uninstall-upgraded-custom }
        'old-default-to-new-default-upgrade' { Do-old-default-to-new-default-upgrade }
        'final-uninstall-audit' { Do-final-uninstall-audit }
        'cleanup-sentinels' { Do-cleanup-sentinels }
        default { Write-Output ('unknown step: ' + $Step); exit 2 }
    }
} catch {
    Save-StepResult $Root $Step $false ('EXCEPTION: ' + $_.Exception.Message) @{ stack = [string]$_.Exception.ToString(); position = [string]$_.InvocationInfo.PositionMessage }
}

$resPath = Join-Path $Root ('results\' + $Step + '.json')
if (Test-Path -LiteralPath $resPath) {
    $rj = Read-DshJsonFile $resPath
    if ($rj['ok'] -eq $true) { exit 0 }
}
exit 1
