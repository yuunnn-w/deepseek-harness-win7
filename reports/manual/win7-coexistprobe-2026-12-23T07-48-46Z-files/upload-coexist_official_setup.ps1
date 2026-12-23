# Real official DeepSeek Harness installation + VxKex-NEXT adaptation on Win7 (PS 2.0, pure ASCII).
# Invoked one -Step at a time over SSH by tools/win7/coexistprobe.mjs. Never touches Win7 build's default dir.
param(
    [string]$Step = '',
    [string]$Root = 'D:\Code\deepseek-harness-win7-test\coexist-probe',
    [string]$OfficialInstaller = '',
    [string]$NewWin7Installer = '',
    [string]$OldWin7Installer = '',
    [string]$BaseUrl = 'http://192.168.0.112:8080/v1',
    [string]$Model = 'qwen3.8-flash-next-iq3_s',
    [string]$ApiKey = 'local-dummy',
    [int]$InstallerSpoof = 4
)

$script:CoRoot = $Root
. (Join-Path $Root 'coexist_common.ps1')

foreach ($d in @('tmp', 'home', 'appdata', 'localappdata', 'out', 'in', 'results')) {
    $p = Join-Path $Root $d
    if (-not (Test-Path -LiteralPath $p)) { New-Item -ItemType Directory -Path $p -Force | Out-Null }
}

$script:OfficialDesktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'DeepSeek Harness.lnk'
$script:OfficialKnownGuid = '7808434f-469e-5eba-848e-edf64d3b94ce'

function Do-precheck-official-installer {
    $bad = @()
    if (-not (Test-Path -LiteralPath $OfficialInstaller -PathType Leaf)) { $bad += ('official installer missing: ' + $OfficialInstaller) }
    $ver = [Environment]::OSVersion.Version
    if ($ver.Major -ne 6 -or $ver.Minor -ne 1) { $bad += ('expected Win 6.1, got ' + $ver.ToString()) }
    $kexDllPath = 'C:\Windows\System32\kexdll.dll'
    if (-not (Test-Path -LiteralPath $kexDllPath)) { $bad += ('kexdll.dll missing in System32: ' + $kexDllPath) }
    if (-not (Test-Path -LiteralPath 'C:\Program Files\VxKex')) { $bad += 'VxKex directory missing in C:\Program Files\VxKex' }

    $instName = Split-Path $OfficialInstaller -Leaf
    $offExeName = 'DeepSeek Harness.exe'
    $instIfRel = Get-IfeoRel $instName
    $offIfRel = Get-IfeoRel $offExeName
    $instRootPre = Test-KeyExists $instIfRel 'LocalMachine'
    $offRootPre = Test-KeyExists $offIfRel 'LocalMachine'
    $deskPre = Test-Path -LiteralPath $script:OfficialDesktopLnk

    $pre = @{
        installerName = $instName; installerIfeoRootRel = $instIfRel; installerIfeoRootPreExisted = $instRootPre
        installerIfeoPreValues = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::LocalMachine) $instIfRel)
        installerSubName = (Get-VxKexSubName $OfficialInstaller)
        officialExeIfeoRootRel = $offIfRel; officialExeIfeoRootPreExisted = $offRootPre
        officialExeIfeoPreValues = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::LocalMachine) $offIfRel)
        officialDesktopLnkPreExisted = $deskPre
    }
    Write-DshJsonFile (Join-Path $Root 'ifieo-pre.json') $pre

    $info = Get-OfficialInstallInfo
    $infoFound = $false
    if ($info -ne $null -and $info.ContainsKey('found')) { $infoFound = $info['found'] }
    $ramBytes = [int64](Get-WmiObject Win32_ComputerSystem).TotalPhysicalMemory
    Save-StepResult $Root 'precheck-official-installer' ($bad.Count -eq 0) ("bad=" + $bad.Count + " kexdllExists=True ifeoInstPre=" + $instRootPre + " ifeoOffExePre=" + $offRootPre + " officialAlreadyInstalled=" + $infoFound + " ramGiB=" + [Math]::Round($ramBytes / 1GB, 1)) @{
        bad = $bad; installerIfeoRootPreExisted = $instRootPre; officialExeIfeoRootPreExisted = $offRootPre
        officialDesktopLnkPreExisted = $deskPre; officialAlreadyInstalled = $infoFound; ramBytes = $ramBytes
    }
}

function Do-install-official {
    if (-not (Test-Path -LiteralPath $OfficialInstaller -PathType Leaf)) { Save-StepResult $Root 'install-official' $false 'official installer file missing' $null; return }

    $attempts = @()
    $chosen = $null
    $info = Get-OfficialInstallInfo
    $already = $false
    if ($info -ne $null -and $info['found'] -and $info['exePath'] -and (Test-Path -LiteralPath $info['exePath'])) {
        $already = $true
        $chosen = @{ spoof = -1; ok = $true; skippedInstall = $true; installDir = $info['installLocation']; exePath = $info['exePath'] }
        $attempts += $chosen
    }

    if (-not $already) {
        foreach ($cand in @(@([int]$InstallerSpoof, 0), @(5, 0), @(0, 0), @(4, 1))) {
            $sp = [int]$cand[0]
            $strong = [int]$cand[1]
            $ifInfo = Set-VxkexIfeo $OfficialInstaller ([int]$sp) ([int]$strong)
            $r = Invoke-CoProc $OfficialInstaller '/S' $Root @() 900000 $true
            $deadline = (Get-Date).AddSeconds(120)
            while ((Get-Date) -lt $deadline) {
                $info = Get-OfficialInstallInfo
                if ($info -and $info['found'] -and $info['exePath'] -and (Test-Path -LiteralPath $info['exePath'])) { break }
                Start-Sleep -Seconds 2
            }
            Start-Sleep -Seconds 2
            $info = Get-OfficialInstallInfo
            $found = $false
            if ($info -and $info['found']) { $found = $info['found'] }
            $exeThere = $false
            if ($found -and $info['exePath']) { $exeThere = (Test-Path -LiteralPath $info['exePath'] -PathType Leaf) }
            $okTry = ($r.exitCode -eq 0 -and -not $r.timedOut -and $found -and $exeThere)
            $at = @{
                spoof = $sp; strongSpoof = $strong; rc = $r.exitCode; timedOut = $r.timedOut; ok = $okTry
                installDir = $(if ($found) { $info['installLocation'] } else { '' })
                verifierFlagsHex = $ifInfo['verifierFlagsHex']; vFlagsOk = $ifInfo['vFlagsOk']
            }
            $attempts += $at
            if ($okTry -and $ifInfo['vFlagsOk']) { $chosen = $at; break }
        }
    }

    $ok = ($chosen -ne $null -and $chosen['ok'] -eq $true)
    if ($ok) {
        $locLeaf = Split-Path ([string]$chosen['installDir']) -Leaf
        if ($locLeaf -eq 'DeepSeek-Harness-win7') {
            $ok = $false
        }
        $unKeyName = $info['uninstallKeyName']
        $loc = @{
            installDir = $info['installLocation']; officialExePath = $info['exePath']
            uninstallKeyName = $unKeyName; uninstallKeyRel = $info['uninstallKeyRel']
            installRegRel = ('Software\' + $unKeyName)
            knownOfficialInstallRegRel = ('Software\' + $script:OfficialKnownGuid)
            installDisplayVersion = $info['displayVersion']
            skippedInstall = $already; attempts = $attempts
        }
        Write-DshJsonFile (Join-Path $Root 'official-locations.json') $loc
    }
    Save-StepResult $Root 'install-official' $ok ("officialInstalled=" + $ok + " skippedInstall=" + $already + " attempts=" + $attempts.Count + " installDir=" + $(if ($chosen -ne $null) { $chosen['installDir'] } else { '' })) @{ attempts = $attempts; version = $(if ($ok) { $info['displayVersion'] } else { '' }) }
}

function Set-ShortcutTarget($lnkPath, $targetExe, $workDir) {
    $ws = New-Object -ComObject WScript.Shell
    $sc = $ws.CreateShortcut($lnkPath)
    $sc.TargetPath = $targetExe
    $sc.WorkingDirectory = $workDir
    $sc.IconLocation = ($targetExe + ',0')
    $sc.Save()
}

function Do-adapt-vxkex-and-test-official {
    $locFile = Join-Path $Root 'official-locations.json'
    if (-not (Test-Path -LiteralPath $locFile)) { Save-StepResult $Root 'adapt-vxkex-and-test-official' $false 'official-locations.json missing' $null; return }
    $loc = Read-DshJsonFile $locFile
    $officialExe = [string]$loc['officialExePath']
    $officialDir = [string]$loc['installDir']
    if (-not (Test-Path -LiteralPath $officialExe -PathType Leaf)) { Save-StepResult $Root 'adapt-vxkex-and-test-official' $false ('official exe missing: ' + $officialExe) $null; return }

    $preFile = Join-Path $Root 'ifieo-pre.json'
    $pre = Read-DshJsonFile $preFile
    $desktopLnk = $script:OfficialDesktopLnk
    $lnkCreatedByUs = (-not (Test-Path -LiteralPath $desktopLnk))

    # VxKex shortcut adaptation per KexShlEx ckxshlex.c: resolve .lnk target .exe and apply VxKex IFEO config to it;
    # also ensure desktop shortcut points to official installed exe with proper working dir/icon.
    Set-ShortcutTarget $desktopLnk $officialExe $officialDir
    $desktopTargetSha = Sha256FileHex $desktopLnk
    $foundTargetLnk = Get-ShortcutByTarget $officialExe

    $spoofPairs = @(@(4, 0), @(4, 1), @(5, 0), @(5, 1), @(0, 0))
    $attempts = @()
    $workingSpoof = $null
    $workingStrong = $null
    $chosenAttempt = $null

    foreach ($pair in $spoofPairs) {
        $sp = [int]$pair[0]
        $strong = [int]$pair[1]
        $ifInfo = Set-VxkexIfeo $officialExe ([int]$sp) ([int]$strong)
        $apps = @(@{ name = 'official'; appDir = $officialDir; exeName = 'DeepSeek Harness.exe'; shortcutPath = $desktopLnk; expectKind = 'official-vxkex' })
        $argsObj = @{ tag = ('official-spoof-' + [string]$sp + '-strong-' + [string]$strong); sampleSeconds = 26; apps = $apps }
        $r = Invoke-GuiSampleTask $argsObj
        Start-Sleep -Seconds 3
        if (@(Get-ProcsUnderDir $officialDir).Count -gt 0) { Kill-CoDir $officialDir; Start-Sleep -Seconds 3 }

        $j = $r['result']
        $appsOut = @()
        $appOk = $false
        if ($j -ne $null -and $j['apps']) {
            $appsOut = @($j['apps'])
            if ($appsOut.Count -gt 0) { $appOk = ($appsOut[0]['ok'] -eq $true) }
        }
        $vxPaths = @()
        $wins = @()
        if ($appsOut.Count -gt 0) { $vxPaths = @($appsOut[0]['vxKexModules']); $wins = @($appsOut[0]['windowsSeen']) }
        $oneOk = ($r['ok'] -and $appOk -and $ifInfo['vFlagsOk'])
        $at = @{
            spoof = $sp; strongSpoof = $strong; ok = $oneOk; vxKexModuleCount = $vxPaths.Count; vxKexModules = $vxPaths
            windowsCount = $wins.Count; windowsSeen = $wins
            screenshot1 = $(if ($j) { $j['screenshot1'] } else { '' })
            screenshot2 = $(if ($j) { $j['screenshot2'] } else { '' })
            ifeoSubRel = $ifInfo['subRel']; vFlagsOk = $ifInfo['vFlagsOk']
        }
        $attempts += $at
        if ($oneOk) { $workingSpoof = $sp; $workingStrong = $strong; $chosenAttempt = $at; break }
    }

    $dshCmd = Get-RegValueData 'Software\Classes\dsh\shell\open\command' ''
    $dshMatchesOfficial = ($dshCmd -and $dshCmd.Contains($officialExe))
    # Also find which AppData directory official populated during its run.
    $offAppDataExpected = Join-Path $env:APPDATA '@deepseek-ai\dsh-desktop'
    $offAppDataAlt = Join-Path $env:APPDATA 'DeepSeek Harness'

    $ok = ($workingSpoof -ne $null -and $dshMatchesOfficial)
    if ($workingSpoof -ne $null) {
        $adapt = @{
            workingSpoof = $workingSpoof; workingStrongSpoof = $workingStrong; officialExePath = $officialExe; officialDir = $officialDir
            desktopShortcutPath = $desktopLnk; desktopShortcutTargetSha = $desktopTargetSha
            lnkCreatedByUs = $lnkCreatedByUs; foundShortcutByTarget = $foundTargetLnk
            officialIfeoRel = (Get-IfeoRel 'DeepSeek Harness.exe')
            officialIfeoSubRel = (Join-Path (Get-IfeoRel 'DeepSeek Harness.exe') (Get-VxKexSubName $officialExe))
            dshCommandAfterOfficial = $dshCmd; dshMatchesOfficial = $dshMatchesOfficial
            expectedAppDataPrimary = $offAppDataExpected; expectedAppDataAlt = $offAppDataAlt
            chosenAttempt = $chosenAttempt
        }
        Write-DshJsonFile (Join-Path $Root 'official-adapt.json') $adapt
    }
    Save-StepResult $Root 'adapt-vxkex-and-test-official' $ok ("officialVxKexWindowOk=" + ($workingSpoof -ne $null) + " workingSpoof=" + $workingSpoof + " workingStrongSpoof=" + $workingStrong + " dshPointsToOfficial=" + $dshMatchesOfficial + " dshCmd=" + $dshCmd + " lnkCreatedByUs=" + $lnkCreatedByUs) @{
        attempts = $attempts; dshCmd = $dshCmd; desktopShortcutPath = $desktopLnk; expectedAppDataPrimary = $offAppDataExpected; expectedAppDataAlt = $offAppDataAlt
        officialUserDataExpectedExists = (Test-Path -LiteralPath $offAppDataExpected); officialUserDataAltExists = (Test-Path -LiteralPath $offAppDataAlt)
        officialHomeExists = (Test-Path -LiteralPath (Join-Path $env:USERPROFILE '.dsh'))
    }
}

if (-not $Step) { Write-Output 'missing -Step'; exit 2 }
try {
    switch ($Step) {
        'precheck-official-installer' { Do-precheck-official-installer }
        'install-official' { Do-install-official }
        'adapt-vxkex-and-test-official' { Do-adapt-vxkex-and-test-official }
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
