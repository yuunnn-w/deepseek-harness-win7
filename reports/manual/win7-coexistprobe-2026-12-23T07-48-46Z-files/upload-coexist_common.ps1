# Shared helpers for real official (VxKex-adapted) vs Win7 (self-contained, no VxKex) coexistence probes.
# Pure PowerShell 2.0 / .NET 2.0 compatible; pure ASCII. Caller sets $script:CoRoot before dot-sourcing this file.

. (Join-Path $script:CoRoot 'ps-common.ps1')

$script:VxKexIfeoBaseRel = 'Software\Microsoft\Windows NT\CurrentVersion\Image File Execution Options'

function Q($s) { return '"' + [string]$s + '"' }
function Norm-Dir($p) { if (-not $p) { return '' }; return ([string]$p).TrimEnd('\').ToLowerInvariant() }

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
        foreach ($sn in $key.GetSubKeyNames()) {
            foreach ($item in @(Get-RegValuesRecursive $baseKey ($rel + '\' + $sn))) { [void]$out.Add($item) }
        }
    } finally { $key.Close() }
    if ($out.Count -eq 0) { return ,@('__EMPTY_KEY__') }
    $arr = @($out | Sort-Object)
    return ,$arr
}

function Get-RegValueData($rel, $name, $hive = 'CurrentUser') {
    $base = [Microsoft.Win32.Registry]::CurrentUser
    if ($hive -eq 'LocalMachine') { $base = [Microsoft.Win32.Registry]::LocalMachine }
    $key = $base.OpenSubKey($rel, $false)
    if ($key -eq $null) { return $null }
    try {
        $v = $key.GetValue($name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        if ($null -eq $v) { return $null }
        return [string]$v
    } finally { $key.Close() }
}

function Set-HklmDword($rel, $name, $val) {
    $k = [Microsoft.Win32.Registry]::LocalMachine.CreateSubKey($rel)
    try { $k.SetValue($name, [int]$val, [Microsoft.Win32.RegistryValueKind]::DWord) } finally { $k.Close() }
}

function Set-HklmString($rel, $name, $val) {
    $k = [Microsoft.Win32.Registry]::LocalMachine.CreateSubKey($rel)
    try { $k.SetValue($name, [string]$val, [Microsoft.Win32.RegistryValueKind]::String) } finally { $k.Close() }
}

function Set-HkcuString($rel, $name, $val) {
    $k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($rel)
    try { $k.SetValue($name, [string]$val, [Microsoft.Win32.RegistryValueKind]::String) } finally { $k.Close() }
}

function Test-KeyExists($rel, $hive = 'CurrentUser') {
    $base = [Microsoft.Win32.Registry]::CurrentUser
    if ($hive -eq 'LocalMachine') { $base = [Microsoft.Win32.Registry]::LocalMachine }
    $key = $base.OpenSubKey($rel, $false)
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
    return (([bool]$a['exists'] -eq [bool]$b['exists']) -and ([string]$a['kind'] -eq [string]$b['kind']) -and ([string]$a['value'] -ceq [string]$b['value']))
}

function Test-ListSame($a, $b) {
    return ((ConvertTo-DshJson @($a)) -ceq (ConvertTo-DshJson @($b)))
}

function Get-IfeoRel($exeName) {
    return ($script:VxKexIfeoBaseRel + '\' + $exeName)
}

function Get-VxKexSubName($exeFullPath) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($exeFullPath.ToLowerInvariant()))
        $hex = ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
        return ('VxKex_' + $hex.Substring(0, 16).ToUpperInvariant())
    } finally { $sha.Clear() }
}

# VxKex IFEO per kxcfgp.c/setcfg.c: root UseFilter=1, subkey VxKex_<16hex> (VxKex suffix is 2 random DWORDs; ours deterministic in same format; match is by FilterFullPath)
# with FilterFullPath + kexdll.dll + GlobalFlag=0x100 + VerifierFlags=0x80000000 + KEX_* flags.
function Set-VxkexIfeo($exeFullPath, $winVerSpoof = 0, $strongSpoof = 0) {
    $exeName = Split-Path $exeFullPath -Leaf
    $ifRel = Get-IfeoRel $exeName
    $subName = Get-VxKexSubName $exeFullPath
    $subRel = $ifRel + '\' + $subName
    Set-HklmDword $ifRel 'UseFilter' 1
    Set-HklmString $subRel 'FilterFullPath' $exeFullPath
    Set-HklmDword $subRel 'KEX_DisableForChild' 0
    Set-HklmDword $subRel 'KEX_DisableAppSpecific' 0
    Set-HklmDword $subRel 'KEX_WinVerSpoof' ([int]$winVerSpoof)
    Set-HklmDword $subRel 'KEX_StrongVersionSpoof' ([int]$strongSpoof)
    Set-HklmDword $subRel 'GlobalFlag' 256
    Set-HklmDword $subRel 'VerifierFlags' -2147483648
    Set-HklmString $subRel 'VerifierDlls' 'kexdll.dll'
    $vFlagsHex = ''
    $vk = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey($subRel, $false)
    if ($vk) {
        try { $vFlags = $vk.GetValue('VerifierFlags', $null); if ($null -ne $vFlags) { $vFlagsHex = [Convert]::ToString([int]$vFlags, 16) } } finally { $vk.Close() }
    }
    return @{ ifeoRootRel = $ifRel; subName = $subName; subRel = $subRel; verifierFlagsHex = $vFlagsHex; vFlagsOk = ($vFlagsHex -eq '80000000') }
}

function Invoke-CoProc($exe, $argLine, $workDir, $extraEnv, $timeoutMs, $inheritEnv = $true) {
    $envArr = $null
    if (-not $inheritEnv) { $envArr = Env-Clean $script:CoRoot '' $extraEnv }
    $cpid = [DshHpNs.DshHp]::Start($exe, $argLine, $workDir, $envArr, $true)
    $r = [DshHpNs.DshHp]::Finish([int]$cpid, [int]$timeoutMs)
    return @{ timedOut = ($r[0] -eq '1'); exitCode = [int]$r[1]; stdout = $r[2]; stderr = $r[3]; pid = $cpid }
}

function Kill-CoDir($dirPrefix) {
    if (-not $dirPrefix -or $dirPrefix.Length -lt 8) { return }
    $prefix = $dirPrefix.TrimEnd('\') + '\'
    $names = @('DeepSeek Harness.exe', 'DeepSeek Harness Win7.exe', 'node.exe', 'python.exe', 'bash.exe', 'pwsh.exe', 'dsoffice.exe')
    foreach ($n in $names) {
        $procs = Get-WmiObject Win32_Process -Filter ("Name = '" + $n + "'") -ErrorAction SilentlyContinue
        foreach ($w in $procs) {
            if ($w.ExecutablePath -and $w.ExecutablePath.ToLowerInvariant().StartsWith($prefix.ToLowerInvariant())) {
                try {
                    $r = [DshHpNs.DshHp]::Start('C:\Windows\System32\taskkill.exe', ('/PID ' + [string]$w.ProcessId + ' /T /F'), $script:CoRoot, $null, $false)
                    [DshHpNs.DshHp]::Finish([int]$r, 15000) | Out-Null
                } catch {}
            }
        }
    }
}

function Get-ProcsUnderDir($dirPrefix, $exeName = '') {
    $prefix = $dirPrefix.TrimEnd('\') + '\'
    $list = @()
    $wql = 'Win32_Process'
    if ($exeName) { $wql = "Win32_Process WHERE Name = '" + $exeName + "'" }
    $all = Get-WmiObject $wql -ErrorAction SilentlyContinue
    foreach ($w in $all) {
        if ($w.ExecutablePath -and $w.ExecutablePath.ToLowerInvariant().StartsWith($prefix.ToLowerInvariant())) { $list += $w }
    }
    return ,$list
}

function Get-VxKexModulePathsFromPid($procId) {
    $vx = @()
    try {
        $p = Get-Process -Id ([int]$procId) -ErrorAction Stop
        foreach ($m in $p.Modules) {
            try {
                $fn = [string]$m.FileName
                if ($fn -match '(?i)\\vxkex\\|\\kexdll\.dll$') { $vx += $fn }
            } catch {}
        }
        $p.Dispose()
    } catch {}
    return @($vx | Select-Object -Unique)
}

function Get-OfficialInstallInfo {
    $uBaseRel = 'Software\Microsoft\Windows\CurrentVersion\Uninstall'
    $uKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($uBaseRel, $false)
    if ($uKey -eq $null) { return @{ found = $false } }
    try {
        foreach ($sn in $uKey.GetSubKeyNames()) {
            $sub = $uKey.OpenSubKey($sn, $false)
            try {
                if ($sub -eq $null) { continue }
                $disp = [string]$sub.GetValue('DisplayName', '')
                $loc = [string]$sub.GetValue('InstallLocation', '')
                $us = [string]$sub.GetValue('UninstallString', '')
                $dv = [string]$sub.GetValue('DisplayVersion', '')
                $isOff = ($disp -eq 'DeepSeek Harness')
                if (-not $isOff -and $loc -and (Test-Path -LiteralPath (Join-Path $loc 'DeepSeek Harness.exe') -PathType Leaf)) { $isOff = $true }
                if ($isOff -and $loc) {
                    return @{
                        found = $true; uninstallKeyName = $sn; uninstallKeyRel = ($uBaseRel + '\' + $sn)
                        installLocation = $loc; uninstallString = $us; displayVersion = $dv
                        exePath = (Join-Path $loc 'DeepSeek Harness.exe'); installRegRel = ('Software\' + $sn)
                    }
                }
            } finally { if ($sub) { $sub.Close() } }
        }
    } finally { $uKey.Close() }
    return @{ found = $false }
}

function Get-ShortcutByTarget($targetExe) {
    if (-not $targetExe) { return $null }
    $ws = New-Object -ComObject WScript.Shell
    foreach ($d in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
        if (-not $d -or -not (Test-Path -LiteralPath $d)) { continue }
        foreach ($f in @(Get-ChildItem -LiteralPath $d -Recurse -Force -Filter '*.lnk' -ErrorAction SilentlyContinue | Where-Object { -not $_.PSIsContainer })) {
            try {
                $tp = [string]$ws.CreateShortcut($f.FullName).TargetPath
                if ($tp -eq $targetExe) { return $f.FullName }
            } catch {}
        }
    }
    return $null
}

function Invoke-GuiSampleTask($argsObj) {
    $tag = [string]$argsObj['tag']
    $argsFile = Join-Path $script:CoRoot ('gui-args-' + $tag + '.json')
    $resFile = Join-Path $script:CoRoot ('results\gui-sample-' + $tag + '.json')
    if (Test-Path -LiteralPath $resFile) { Remove-Item -LiteralPath $resFile -Force }
    Write-DshJsonFile $argsFile $argsObj
    $runner = Join-Path $script:CoRoot 'coexist_sample_runner.ps1'
    $cmdFile = Join-Path $script:CoRoot ('gui-task-' + $tag + '.cmd')
    $psFull = 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe'
    $cmdBody = '@echo off' + "`r`n" + (Q $psFull) + ' -NoLogo -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ' + (Q $runner) + ' -Root ' + (Q $script:CoRoot) + ' -ArgsFile ' + (Q $argsFile) + "`r`n"
    [IO.File]::WriteAllText($cmdFile, $cmdBody, [Text.Encoding]::ASCII)
    $taskName = 'DSHCoexist_' + $tag + '_' + [string](Get-Random -Minimum 1000 -Maximum 999999)
    $taskName = ($taskName -replace '[^A-Za-z0-9_]', '_')
    $st = (Get-Date).AddMinutes(5).ToString('HH:mm:ss')
    $cArgs = '/Create /TN ' + $taskName + ' /TR "' + $cmdFile + '" /SC ONCE /ST ' + $st + ' /IT /F'
    $c = Start-Process -FilePath 'C:\Windows\System32\schtasks.exe' -ArgumentList $cArgs -Wait -PassThru -WindowStyle Hidden
    $runExit = -1
    if ($c.ExitCode -eq 0) {
        $r = Start-Process -FilePath 'C:\Windows\System32\schtasks.exe' -ArgumentList ('/Run /TN ' + $taskName) -Wait -PassThru -WindowStyle Hidden
        $runExit = $r.ExitCode
    }
    $timeoutSec = 180
    if ($argsObj['sampleSeconds']) { $timeoutSec = ([int]$argsObj['sampleSeconds']) + 150 }
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while (-not (Test-Path -LiteralPath $resFile) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
    Start-Sleep -Seconds 2
    [void](Start-Process -FilePath 'C:\Windows\System32\schtasks.exe' -ArgumentList ('/Delete /TN ' + $taskName + ' /F') -Wait -PassThru -WindowStyle Hidden)
    $j = $null
    if (Test-Path -LiteralPath $resFile) { try { $j = Read-DshJsonFile $resFile } catch { $j = $null } }
    $jOk = $false
    if ($j) { $jOk = ($j['ok'] -eq $true) }
    return @{ ok = ($c.ExitCode -eq 0 -and $runExit -eq 0 -and $jOk); createExit = $c.ExitCode; runExit = $runExit; result = $j; resFile = $resFile }
}
