# Real-official (VxKex-adapted) vs Win7 (self-contained, no VxKex) coexistence matrix on Windows 7 PS 2.0.
# Pure ASCII. Invoked one -Step at a time over SSH by tools/win7/coexistprobe.mjs.
param(
    [string]$Step = '',
    [string]$Root = 'D:\Code\deepseek-harness-win7-test\coexist-probe',
    [string]$OfficialInstaller = '',
    [string]$NewWin7Installer = '',
    [string]$OldWin7Installer = '',
    [string]$BaseUrl = 'http://192.168.0.112:8080/v1',
    [string]$Model = 'qwen3.8-flash-next-iq3_s',
    [string]$ApiKey = 'local-dummy'
)

$script:CoRoot = $Root
. (Join-Path $Root 'coexist_common.ps1')

foreach ($d in @('tmp', 'home', 'appdata', 'localappdata', 'out', 'in', 'results')) {
    $p = Join-Path $Root $d
    if (-not (Test-Path -LiteralPath $p)) { New-Item -ItemType Directory -Path $p -Force | Out-Null }
}

$script:RealUserProfile = $env:USERPROFILE
$script:RealAppData = $env:APPDATA
$script:RealLocalAppData = $env:LOCALAPPDATA
$script:Win7DefaultDir = Join-Path $script:RealLocalAppData 'Programs\DeepSeek-Harness-win7'
$script:Win7ExeName = 'DeepSeek Harness Win7.exe'
$script:OfficialExeName = 'DeepSeek Harness.exe'
$script:Win7Guid = 'e0f68cf3-0f6d-54ca-ae26-44167b38c760'
$script:Win7RegRel = 'Software\' + $script:Win7Guid
$script:Win7UnRel = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\' + $script:Win7Guid
$script:Win7ProtoRel = 'Software\Classes\dsh-win7'
$script:Win7OwnerRel = 'Software\DeepSeekHarnessWin7\Command'
$script:OfficialOwnerRel = 'Software\DeepSeekHarness\Command'
$script:Win7UserDataDir = Join-Path $script:RealAppData 'DeepSeek Harness Win7'
$script:Win7UpdaterDir = Join-Path $script:RealLocalAppData 'DeepSeek-Harness-win7-updater'

function Load-Loc { return (Read-DshJsonFile (Join-Path $Root 'official-locations.json')) }
function Load-Adapt { return (Read-DshJsonFile (Join-Path $Root 'official-adapt.json')) }

function Get-Win7InstalledDirsOwned {
    $f = Join-Path $Root 'coexist-owned.json'
    if (-not (Test-Path -LiteralPath $f)) { return ,@() }
    $j = Read-DshJsonFile $f
    return ,@($j['installedDirs'])
}

function Add-Win7OwnedDir($dir) {
    $f = Join-Path $Root 'coexist-owned.json'
    $dirs = @()
    if (Test-Path -LiteralPath $f) { $dirs = @((Read-DshJsonFile $f)['installedDirs']) }
    if ($dirs -notcontains $dir) { $dirs = @($dirs + $dir) }
    Write-DshJsonFile $f @{ installedDirs = $dirs }
}

function Remove-Win7OwnedDirRecord($dir) {
    $f = Join-Path $Root 'coexist-owned.json'
    $dirs = @()
    if (Test-Path -LiteralPath $f) { $dirs = @((Read-DshJsonFile $f)['installedDirs']) }
    $kept = @($dirs | Where-Object { [string]$_ -ne [string]$dir })
    Write-DshJsonFile $f @{ installedDirs = $kept }
}

function Uninstall-Win7Dir($dir) {
    $un = Join-Path $dir 'Uninstall DeepSeek Harness Win7.exe'
    $exe = Join-Path $dir $script:Win7ExeName
    Kill-CoDir $dir
    Start-Sleep -Seconds 1
    if (-not (Test-Path -LiteralPath $un)) {
        if (-not (Test-Path -LiteralPath $exe)) { return @{ ok = $true; alreadyGone = $true } }
        return @{ ok = $false; detail = ('uninstaller missing while main exe present: ' + $dir) }
    }
    $r = Invoke-CoProc $un '/S' $Root @() 180000 $true
    $deadline = (Get-Date).AddSeconds(120)
    while ((Get-Date) -lt $deadline) {
        if (-not (Test-Path -LiteralPath $exe)) { break }
        Start-Sleep -Milliseconds 500
    }
    Start-Sleep -Seconds 4
    $ok = ($r.exitCode -eq 0 -and -not (Test-Path -LiteralPath $exe))
    return @{ ok = $ok; rc = $r.exitCode; exeGone = (-not (Test-Path -LiteralPath $exe)); dirLeft = (Test-Path -LiteralPath $dir) }
}

function Get-OfficialHomeDir { return (Join-Path $script:RealUserProfile '.dsh') }
function Get-OfficialUserDataPrimary { return (Join-Path $script:RealAppData '@deepseek-ai\dsh-desktop') }
function Get-OfficialUserDataAlt { return (Join-Path $script:RealAppData 'DeepSeek Harness') }

function Get-OfficialRuntimeDigests {
    $d = @{}
    $d['officialHome'] = (Get-DirDigest (Get-OfficialHomeDir))
    $d['officialUserDataPrimary'] = (Get-DirDigest (Get-OfficialUserDataPrimary))
    $d['officialUserDataAlt'] = (Get-DirDigest (Get-OfficialUserDataAlt))
    return $d
}

function Get-OfficialStaticSnapshots {
    $off = Get-OfficialInstallInfo
    $s = @{}
    $s['protoHkcu'] = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) 'Software\Classes\dsh')
    $s['protoHklm'] = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::LocalMachine) 'Software\Classes\dsh')
    $s['legacyOwner'] = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) $script:OfficialOwnerRel)
    if ($off['found']) {
        $s['uninstallKey'] = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) ([string]$off['uninstallKeyRel']))
        $s['installReg'] = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) ('Software\' + [string]$off['uninstallKeyName']))
        $s['knownInstallReg'] = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::CurrentUser) 'Software\7808434f-469e-5eba-848e-edf64d3b94ce')
    }
    $s['officialExeIfeo'] = (Get-RegValuesRecursive ([Microsoft.Win32.Registry]::LocalMachine) (Get-IfeoRel 'DeepSeek Harness.exe'))
    return $s
}

function Get-OfficialFileHashes {
    $off = Get-OfficialInstallInfo
    $h = @{}
    if ($off['found']) {
        $h['mainExe'] = (Sha256FileHex ([string]$off['exePath']))
        $h['appAsar'] = (Sha256FileHex (Join-Path ([string]$off['installLocation']) 'resources\app.asar'))
        $h['mainExePath'] = [string]$off['exePath']
    }
    $adaptFile = Join-Path $Root 'official-adapt.json'
    if (Test-Path -LiteralPath $adaptFile) {
        $adp = Read-DshJsonFile $adaptFile
        $h['desktopShortcutPath'] = [string]$adp['desktopShortcutPath']
        $h['desktopShortcut'] = (Sha256FileHex ([string]$adp['desktopShortcutPath']))
    }
    return $h
}

function Compare-OfficialStatic {
    $base = Read-DshJsonFile (Join-Path $Root 'official-active-baseline.json')
    $mismatches = New-Object System.Collections.ArrayList
    $nowS = Get-OfficialStaticSnapshots
    $baseS = $base['regSnapshots']
    foreach ($k in @($nowS.Keys)) {
        if (-not $baseS.ContainsKey($k)) { continue }
        if (-not (Test-ListSame $nowS[$k] $baseS[$k])) { [void]$mismatches.Add('reg changed: ' + $k) }
    }
    $nowH = Get-OfficialFileHashes
    $baseH = $base['fileHashes']
    foreach ($k in @('mainExe', 'appAsar', 'desktopShortcut')) {
        if ($nowH[$k] -ne $baseH[$k]) { [void]$mismatches.Add('file hash changed: ' + $k) }
    }
    if (-not (Test-UserPathSame (Get-UserPathInfo) $base['userPathInfo'])) { [void]$mismatches.Add('user Path changed') }
    return @{ ok = ($mismatches.Count -eq 0); mismatches = $mismatches.ToArray() }
}

function Compare-OfficialFull {
    $base = Read-DshJsonFile (Join-Path $Root 'official-active-baseline.json')
    $cmp = Compare-OfficialStatic
    $mismatches = New-Object System.Collections.ArrayList
    foreach ($m in @($cmp['mismatches'])) { [void]$mismatches.Add($m) }
    $nowD = Get-OfficialRuntimeDigests
    $baseD = $base['runtimeDigests']
    foreach ($k in @($nowD.Keys)) {
        if (-not (Test-ListSame $nowD[$k] $baseD[$k])) { [void]$mismatches.Add('runtime dir digest changed: ' + $k) }
    }
    return @{ ok = ($mismatches.Count -eq 0); mismatches = $mismatches.ToArray() }
}

function Test-OurIfeoClean($win7Dir) {
    $ifRel = Get-IfeoRel $script:Win7ExeName
    if (-not (Test-KeyExists $ifRel 'LocalMachine')) { return $true }
    $vals = @(Get-RegValuesRecursive ([Microsoft.Win32.Registry]::LocalMachine) $ifRel)
    foreach ($v in $vals) { if ($v.Contains('DeepSeek Harness Win7.exe')) { return $false } }
    return $true
}

function Write-OfficialBaselineFile($existingOrig) {
    $off = Get-OfficialInstallInfo
    $offDir = [string]$off['installLocation']
    $protoDshCmd = Get-RegValueData 'Software\Classes\dsh\shell\open\command' ''
    $b = @{
        capturedAt = (Get-Date).ToString('o')
        officialDir = $offDir; officialExe = [string]$off['exePath']
        runtimeDigests = (Get-OfficialRuntimeDigests)
        regSnapshots = (Get-OfficialStaticSnapshots)
        fileHashes = (Get-OfficialFileHashes)
        protoDshCommand = $protoDshCmd
    }
    if ($existingOrig -ne $null) {
        $b['userPathInfo'] = $existingOrig['userPathInfo']
        $b['userDshHomeEnv'] = $existingOrig['userDshHomeEnv']
        $b['userAgentsHomeEnv'] = $existingOrig['userAgentsHomeEnv']
        $b['win7UserDataPreExisted'] = $existingOrig['win7UserDataPreExisted']
        $b['win7UserDataDigest'] = $existingOrig['win7UserDataDigest']
        $b['win7RealHomePreExisted'] = $existingOrig['win7RealHomePreExisted']
        $b['win7RealHomeDigest'] = $existingOrig['win7RealHomeDigest']
    } else {
        $b['userPathInfo'] = (Get-UserPathInfo)
        $b['userDshHomeEnv'] = (Get-UserPathInfo 'DSH_HOME')
        $b['userAgentsHomeEnv'] = (Get-UserPathInfo 'DSH_AGENTS_HOME')
        $b['win7UserDataPreExisted'] = (Test-Path -LiteralPath $script:Win7UserDataDir)
        $b['win7UserDataDigest'] = (Get-DirDigest $script:Win7UserDataDir)
        $b['win7RealHomePreExisted'] = (Test-Path -LiteralPath (Join-Path $script:RealUserProfile '.dsh-win7'))
        $b['win7RealHomeDigest'] = (Get-DirDigest (Join-Path $script:RealUserProfile '.dsh-win7'))
    }
    Write-DshJsonFile (Join-Path $Root 'official-active-baseline.json') $b
    return $b
}

function Invoke-CoModelCase($caseKey, $sentDsh, $sentAgents, $win7Home, $expHome, $userProfileDir, $childDshHomeValue) {
    $token = 'DSH_COEX_' + $caseKey.ToUpperInvariant().Replace('-', '_') + '_OK'
    $scDir = Join-Path $Root ('modelcase-' + $caseKey)
    New-Item -ItemType Directory -Path $scDir -Force | Out-Null
    $profDir = $userProfileDir
    New-Item -ItemType Directory -Path $profDir -Force | Out-Null
    $argsObj = @{}
    $argsObj['patchFile'] = (Join-Path $Root 'in\local-qwen.patch.yml'); $argsObj['apiKey'] = $ApiKey; $argsObj['baseUrl'] = $BaseUrl
    $argsObj['promptText'] = ('Reply with exactly this token and nothing else: ' + $token); $argsObj['expectedToken'] = $token
    $argsObj['expectedHomeDir'] = $expHome; $argsObj['userProfileDir'] = $profDir
    $argsObj['appDataDir'] = (Join-Path $scDir 'appdata'); $argsObj['localAppDataDir'] = (Join-Path $scDir 'localappdata')
    $argsObj['workDir'] = (Join-Path $scDir 'work'); $argsObj['officialDshHomeDir'] = $sentDsh; $argsObj['officialAgentsHomeDir'] = $sentAgents
    $argsObj['dshWin7HomeOverride'] = [string]$win7Home; $argsObj['dshWin7AgentsOverride'] = ''
    $argsObj['childDshHomeValue'] = [string]$childDshHomeValue; $argsObj['expectWin7DefaultNotCreated'] = $false
    $argsFile = Join-Path $scDir 'args.json'
    $outJson = Join-Path $scDir 'result.json'
    Write-DshJsonFile $argsFile $argsObj
    $mainExe = Join-Path $script:Win7DefaultDir $script:Win7ExeName
    $driver = Join-Path $Root 'upgrade_probe_driver.cjs'
    $argLine = (Q $driver) + ' ' + (Q $script:Win7DefaultDir) + ' ' + (Q $argsFile) + ' ' + (Q $outJson) + ' model'
    $r = Invoke-CoProc $mainExe $argLine $scDir @('ELECTRON_RUN_AS_NODE=1') 300000 $false
    $j = $null
    if (Test-Path -LiteralPath $outJson) { $j = Read-DshJsonFile $outJson }
    $ok = ($r.exitCode -eq 0 -and $j -ne $null -and $j['ok'] -eq $true)
    $checks = $null; $hf = -1; $sample = ''; $errTail = $r.stderr
    if ($j) { $checks = $j['checks']; $hf = $j['homeFileCount']; $sample = $j['stdoutSample']; $errTail = $j['stderrTail'] }
    return @{ ok = $ok; checks = $checks; homeFiles = $hf; stdoutSample = $sample; stderrTail = $errTail }
}

# ---------------- Steps ----------------

function Do-official-active-baseline {
    $off = Get-OfficialInstallInfo
    if (-not $off['found'] -or -not (Test-Path -LiteralPath ([string]$off['exePath']))) {
        Save-StepResult $Root 'official-active-baseline' $false 'official DeepSeek Harness not found installed' $null
        return
    }
    $offDir = [string]$off['installLocation']
    $qDeadline = (Get-Date).AddSeconds(30)
    while (@(Get-ProcsUnderDir $offDir).Count -gt 0 -and (Get-Date) -lt $qDeadline) { Kill-CoDir $offDir; Start-Sleep -Seconds 2 }
    Start-Sleep -Seconds 3
    $offProcsGone = (@(Get-ProcsUnderDir $offDir).Count -eq 0)
    $dshCmd = Get-RegValueData 'Software\Classes\dsh\shell\open\command' ''
    $offExe = [string]$off['exePath']
    $dshOk = ($dshCmd -and $dshCmd.ToLowerInvariant().Contains($offExe.ToLowerInvariant()))

    $b = Write-OfficialBaselineFile $null
    $cmp = Compare-OfficialFull
    $ok = ($dshOk -and $cmp['ok'] -and $offProcsGone -and @(Get-ProcsUnderDir $offDir).Count -eq 0)
    Save-StepResult $Root 'official-active-baseline' $ok ("officialBaselineReady=" + $ok + " dshPointsToOfficial=" + $dshOk + " offProcsGone=" + $offProcsGone + " officialDir=" + $offDir + " homeDigestEntries=" + @($b['runtimeDigests']['officialHome']).Count) @{
        dshCmd = $dshCmd; officialDir = $offDir; officialVersion = $off['displayVersion']; offProcsGone = $offProcsGone
        officialUserDataPrimaryExists = (Test-Path -LiteralPath (Get-OfficialUserDataPrimary))
        officialUserDataAltExists = (Test-Path -LiteralPath (Get-OfficialUserDataAlt))
        officialHomeExists = (Test-Path -LiteralPath (Get-OfficialHomeDir))
        mismatches = $cmp['mismatches']
    }
}

function Do-win7-install-default {
    $defDir = $script:Win7DefaultDir
    if (Test-Path -LiteralPath (Join-Path $defDir 'DeepSeek Harness Win7.exe')) {
        [void](Uninstall-Win7Dir $defDir)
    }
    $r = Invoke-CoProc $NewWin7Installer '/S' $Root @() 900000 $true
    Start-Sleep -Seconds 3
    $win7Exe = Join-Path $defDir $script:Win7ExeName
    $mainOk = (Test-Path -LiteralPath $win7Exe -PathType Leaf)
    if ($mainOk) { Add-Win7OwnedDir $defDir }
    $loc = Get-RegValueData $script:Win7RegRel 'InstallLocation'
    $locOk = ((Norm-Dir $loc) -eq (Norm-Dir $defDir))
    $shimsOk = ((Test-Path -LiteralPath (Join-Path $defDir 'dsh-win7.cmd')) -and (Test-Path -LiteralPath (Join-Path $defDir 'resources\runtime\cli\bin\dsh-win7.cmd')))
    $cmp = Compare-OfficialFull
    $ifOk = (Test-OurIfeoClean $defDir)
    $ok = ($r.exitCode -eq 0 -and -not $r.timedOut -and $mainOk -and $locOk -and $shimsOk -and $cmp['ok'] -and $ifOk)
    Save-StepResult $Root 'win7-install-default' $ok ("win7Installed=" + $mainOk + " rc=" + $r.exitCode + " locOk=" + $locOk + " shimsOk=" + $shimsOk + " officialFullUnchanged=" + $cmp['ok'] + " ourIfeoClean=" + $ifOk) @{
        mismatches = $cmp['mismatches']; defDir = $defDir; win7DesktopShortcut = (Get-ShortcutByTarget $win7Exe); stderr = $r.stderr
    }
}

function Do-coexist-env-and-model {
    $base = Read-DshJsonFile (Join-Path $Root 'official-active-baseline.json')
    $offHome = Get-OfficialHomeDir
    $simAgents = Join-Path $Root 'coexist-official-agents-sentinel'
    New-Item -ItemType Directory -Path $simAgents -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $simAgents 'KEEP.txt'), 'COEXIST-OFFICIAL-AGENTS-ENV-SENTINEL', [Text.Encoding]::UTF8)

    $sA = @{ ok = $false }; $sB = @{ ok = $false }; $verOk = $false; $verText = ''
    try {
        Set-UserPathInfo @{ exists = $true; value = $offHome; kind = 'ExpandString' } 'DSH_HOME'
        Set-UserPathInfo @{ exists = $true; value = $simAgents; kind = 'ExpandString' } 'DSH_AGENTS_HOME'
        $win7Cmd = Join-Path $script:Win7DefaultDir 'dsh-win7.cmd'
        $vr = Invoke-CoProc 'C:\Windows\System32\cmd.exe' ('/d /s /c ""' + $win7Cmd + '" --version"') $Root @('DSH_HOME=' + $offHome, 'DSH_AGENTS_HOME=' + $simAgents) 120000 $false
        $verText = $vr.stdout.Trim()
        $verOk = ($vr.exitCode -eq 0 -and $verText.Length -gt 0)

        $sA = Invoke-CoModelCase 'ambient-official' $offHome $simAgents '' (Join-Path $Root 'coexist-model-a-profile\.dsh-win7') (Join-Path $Root 'coexist-model-a-profile') ''
        $dedHome = Join-Path $Root 'coexist-dedicated-win7-home'
        $sB = Invoke-CoModelCase 'dedicated-override' $offHome $simAgents $dedHome $dedHome (Join-Path $Root 'coexist-model-b-profile') ''
    } finally {
        Set-UserPathInfo $base['userDshHomeEnv'] 'DSH_HOME'
        Set-UserPathInfo $base['userAgentsHomeEnv'] 'DSH_AGENTS_HOME'
    }
    $regRestored = ((Test-UserPathSame (Get-UserPathInfo 'DSH_HOME') $base['userDshHomeEnv']) -and (Test-UserPathSame (Get-UserPathInfo 'DSH_AGENTS_HOME') $base['userAgentsHomeEnv']))
    $cmp = Compare-OfficialFull
    $ok = ($verOk -and $sA['ok'] -and $sB['ok'] -and $regRestored -and $cmp['ok'])
    Save-StepResult $Root 'coexist-env-and-model' $ok ("dshWin7VersionOk=" + $verOk + " ambientOfficialDshIgnoredModelOk=" + $sA['ok'] + " dedicatedWin7HomeModelOk=" + $sB['ok'] + " envRestored=" + $regRestored + " officialFullUnchanged=" + $cmp['ok']) @{
        caseA = $sA; caseB = $sB; versionOut = $verText; mismatches = $cmp['mismatches']
    }
}

function Do-coexist-gui-side-by-side {
    $off = Get-OfficialInstallInfo
    $adp = Load-Adapt
    $offDir = [string]$off['installLocation']
    $win7Dir = $script:Win7DefaultDir
    $offLnk = [string]$adp['desktopShortcutPath']
    $win7Exe = Join-Path $win7Dir $script:Win7ExeName
    $win7Lnk = Get-ShortcutByTarget $win7Exe
    if (-not $win7Lnk) { $win7Lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'DeepSeek Harness Win7.lnk' }
    $vxLdr = 'C:\Program Files\VxKex\VxKexLdr.exe'

    # Phase 1: ours ALONE (direct .lnk launch, no launcher) while official is fully closed -> official hashes unchanged.
    $d1 = (Get-Date).AddSeconds(30)
    while (@(Get-ProcsUnderDir $offDir).Count -gt 0 -and (Get-Date) -lt $d1) { Kill-CoDir $offDir; Start-Sleep -Seconds 2 }
    $d2 = (Get-Date).AddSeconds(30)
    while (@(Get-ProcsUnderDir $win7Dir).Count -gt 0 -and (Get-Date) -lt $d2) { Kill-CoDir $win7Dir; Start-Sleep -Seconds 2 }
    Start-Sleep -Seconds 3
    $beforeOurSoloD = Get-OfficialRuntimeDigests
    $appsSolo = @(@{ name = 'win7-solo'; appDir = $win7Dir; exeName = $script:Win7ExeName; shortcutPath = $win7Lnk; expectKind = 'win7-no-vxkex' })
    $soloR = Invoke-GuiSampleTask @{ tag = 'win7-solo-coexist'; sampleSeconds = 24; apps = $appsSolo }
    Start-Sleep -Seconds 3
    $ds1 = (Get-Date).AddSeconds(25)
    while (@(Get-ProcsUnderDir $win7Dir).Count -gt 0 -and (Get-Date) -lt $ds1) { Kill-CoDir $win7Dir; Start-Sleep -Seconds 2 }
    Start-Sleep -Seconds 2
    $afterOurSoloD = Get-OfficialRuntimeDigests
    $soloOfficialUnchanged = $true
    foreach ($k in @($beforeOurSoloD.Keys)) { if (-not (Test-ListSame $beforeOurSoloD[$k] $afterOurSoloD[$k])) { $soloOfficialUnchanged = $false } }
    $soloCmp = Compare-OfficialStatic

    # Phase 2: BOTH launched via their desktop shortcuts simultaneously (official via VxKexLdr, ours directly via .lnk).
    $appsBoth = @(
        @{ name = 'official-vxkex'; appDir = $offDir; exeName = $script:OfficialExeName; shortcutPath = $offLnk; launcherExe = $vxLdr; expectKind = 'official-vxkex' },
        @{ name = 'win7-no-vxkex'; appDir = $win7Dir; exeName = $script:Win7ExeName; shortcutPath = $win7Lnk; expectKind = 'win7-no-vxkex' }
    )
    $bothR = Invoke-GuiSampleTask @{ tag = 'coexist-side-by-side'; sampleSeconds = 34; apps = $appsBoth }
    Start-Sleep -Seconds 3
    $d3 = (Get-Date).AddSeconds(30)
    while ((@(Get-ProcsUnderDir $win7Dir).Count -gt 0 -or @(Get-ProcsUnderDir $offDir).Count -gt 0) -and (Get-Date) -lt $d3) {
        Kill-CoDir $win7Dir; Kill-CoDir $offDir; Start-Sleep -Seconds 2
    }
    Start-Sleep -Seconds 3

    $dshCmd = Get-RegValueData 'Software\Classes\dsh\shell\open\command' ''
    $dswCmd = Get-RegValueData ($script:Win7ProtoRel + '\shell\open\command') ''
    $dshStillOfficial = ($dshCmd -and $dshCmd.ToLowerInvariant().Contains(([string]$off['exePath']).ToLowerInvariant()))
    $dswIsOurs = ($dswCmd -and $dswCmd.ToLowerInvariant().Contains($win7Exe.ToLowerInvariant()))
    $bothStaticCmp = Compare-OfficialStatic

    # Both GUIs closed now -> refresh baseline runtime digests and static hashes, keep original env/Path baselines.
    $baseBefore = Read-DshJsonFile (Join-Path $Root 'official-active-baseline.json')
    $bNew = Write-OfficialBaselineFile $baseBefore
    $postRefreshCmp = Compare-OfficialFull

    $sideApps = @()
    if ($bothR['result'] -ne $null -and $bothR['result']['apps']) {
        foreach ($a in @($bothR['result']['apps'])) {
            $sideApps += @{
                name = $a['name']; expectKind = $a['expectKind']; ok = $a['ok']
                lastMain = $a['lastMain']; maxRenderers = $a['maxRenderers']; uniqueWindows = $a['uniqueWindows']
                maxDiffRatio = $a['maxDiffRatio']; vxKexSeen = $a['vxKexSeen']; vxKexModuleCount = $a['vxKexModuleCount']
                kitFromOwnDir = $a['kitFromOwnDir']
            }
        }
    }

    $ok = ($soloR['ok'] -and $soloOfficialUnchanged -and $soloCmp['ok'] -and $bothR['ok'] -and $dshStillOfficial -and $dswIsOurs -and $bothStaticCmp['ok'] -and $postRefreshCmp['ok'])
    Save-StepResult $Root 'coexist-gui-side-by-side' $ok ("win7SoloOk=" + $soloR['ok'] + " win7SoloOfficialUntouched=" + $soloOfficialUnchanged + " bothSimultaneousOk=" + $bothR['ok'] + " dshOfficialUntouched=" + $dshStillOfficial + " dswIsOurs=" + $dswIsOurs + " staticOk=" + $bothStaticCmp['ok'] + " postRefreshOk=" + $postRefreshCmp['ok']) @{
        sideBySideApps = $sideApps
        soloMismatches = $soloCmp['mismatches']; bothStaticMismatches = $bothStaticCmp['mismatches']; postRefreshMismatches = $postRefreshCmp['mismatches']
        win7Lnk = $win7Lnk; offLnk = $offLnk; dshCmd = $dshCmd; dswCmd = $dswCmd
        soloShot1 = (Join-Path $Root 'out\win7-solo-coexist-shot-1.png'); soloShot2 = (Join-Path $Root 'out\win7-solo-coexist-shot-2.png')
        bothShot1 = (Join-Path $Root 'out\coexist-side-by-side-shot-1.png'); bothShot2 = (Join-Path $Root 'out\coexist-side-by-side-shot-2.png')
    }
}

function Do-coexist-upgrade-win7 {
    $defDir = $script:Win7DefaultDir
    $win7Exe = Join-Path $defDir $script:Win7ExeName
    # Remove current Win7 default install first so single registered Win7 InstallLocation is clean for real old->new upgrade.
    $uOldNew = Uninstall-Win7Dir $defDir
    Remove-Win7OwnedDirRecord $defDir

    $rOld = Invoke-CoProc $OldWin7Installer ('/S /D=' + $defDir) $Root @() 900000 $true
    Start-Sleep -Seconds 3
    $oldMainThere = Test-Path -LiteralPath $win7Exe
    if ($oldMainThere) { Add-Win7OwnedDir $defDir }
    $oldLoc = Get-RegValueData $script:Win7RegRel 'InstallLocation'
    $oldShimAbsent = -not (Test-Path -LiteralPath (Join-Path $defDir 'dsh-win7.cmd'))
    $oldAsarSha = Sha256FileHex (Join-Path $defDir 'resources\app.asar')

    $keepDir = Join-Path $Root 'coexist-upgrade-keep-home'
    New-Item -ItemType Directory -Path (Join-Path $keepDir 'profiles\p') -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $keepDir 'keep.txt'), 'COEXIST-UPGRADE-USER-MARKER-KEEP', [Text.Encoding]::UTF8)

    $rNew = $null
    $newAsarSha = $null
    if ($oldMainThere -and (Norm-Dir $oldLoc) -eq (Norm-Dir $defDir)) {
        $rNew = Invoke-CoProc $NewWin7Installer ('/S /D=' + $defDir) $Root @() 900000 $true
        Start-Sleep -Seconds 3
        $newAsarSha = Sha256FileHex (Join-Path $defDir 'resources\app.asar')
    }

    $keepOk = ((Test-Path -LiteralPath (Join-Path $keepDir 'keep.txt')) -and ([IO.File]::ReadAllText((Join-Path $keepDir 'keep.txt')) -eq 'COEXIST-UPGRADE-USER-MARKER-KEEP'))
    $newShimThere = Test-Path -LiteralPath (Join-Path $defDir 'dsh-win7.cmd')
    $locAfterNew = Get-RegValueData $script:Win7RegRel 'InstallLocation'
    $unKeysWin7 = 0
    $uBase = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Uninstall', $false)
    if ($uBase) {
        try { foreach ($sn in $uBase.GetSubKeyNames()) { if ($sn -eq $script:Win7Guid) { $unKeysWin7 += 1 } } } finally { $uBase.Close() }
    }
    $cmp = Compare-OfficialFull
    $newExit = -999
    if ($rNew -ne $null) { $newExit = $rNew.exitCode }
    $ok = ($uOldNew['ok'] -and $rOld.exitCode -eq 0 -and $oldMainThere -and $oldShimAbsent -and ($newExit -eq 0) -and $newShimThere -and ($newAsarSha -ne $oldAsarSha) -and $keepOk -and ((Norm-Dir $locAfterNew) -eq (Norm-Dir $defDir)) -and $unKeysWin7 -eq 1 -and $cmp['ok'])
    Save-StepResult $Root 'coexist-upgrade-win7' $ok ("preUninstallOk=" + $uOldNew['ok'] + " oldInstalled=" + $oldMainThere + " newUpgradeRc=" + $newExit + " asarChanged=" + ($newAsarSha -ne $oldAsarSha) + " newShim=" + $newShimThere + " keepOk=" + $keepOk + " win7UnKeys=" + $unKeysWin7 + " officialFullUnchanged=" + $cmp['ok']) @{
        mismatches = $cmp['mismatches']; oldStderr = $rOld.stderr; newStderr = $(if ($rNew -ne $null) { $rNew.stderr } else { 'new upgrade not attempted' })
    }
}

function Do-coexist-uninstall-win7-verify-official {
    $base = Read-DshJsonFile (Join-Path $Root 'official-active-baseline.json')
    $dir = $script:Win7DefaultDir
    $u = Uninstall-Win7Dir $dir
    if ($u['ok']) { Remove-Win7OwnedDirRecord $dir }

    $protoGone = -not (Test-KeyExists $script:Win7ProtoRel)
    $regKeyGone = -not (Test-KeyExists $script:Win7RegRel)
    $unKeyGone = -not (Test-KeyExists $script:Win7UnRel)
    $wOwnerDir = Get-RegValueData $script:Win7OwnerRel 'Directory'
    $pathSameByUn = Test-UserPathSame (Get-UserPathInfo) $base['userPathInfo']
    if (-not $pathSameByUn) { Set-UserPathInfo $base['userPathInfo'] }
    $userDataClean = $true
    if (-not $base['win7UserDataPreExisted']) { $userDataClean = -not (Test-Path -LiteralPath $script:Win7UserDataDir) }
    else { $userDataClean = (Test-ListSame (Get-DirDigest $script:Win7UserDataDir) $base['win7UserDataDigest']) }
    $updaterCacheClean = -not (Test-Path -LiteralPath $script:Win7UpdaterDir)
    $regEnvSame = ((Test-UserPathSame (Get-UserPathInfo 'DSH_HOME') $base['userDshHomeEnv']) -and (Test-UserPathSame (Get-UserPathInfo 'DSH_AGENTS_HOME') $base['userAgentsHomeEnv']))

    $cmpAfterUninstall = Compare-OfficialFull

    # Now launch official via its desktop shortcut AFTER all our cleanup: official must still start under VxKex.
    $off = Get-OfficialInstallInfo
    $adp = Load-Adapt
    $apps = @(@{ name = 'official-after'; appDir = [string]$off['installLocation']; exeName = $script:OfficialExeName; shortcutPath = [string]$adp['desktopShortcutPath']; launcherExe = 'C:\Program Files\VxKex\VxKexLdr.exe'; expectKind = 'official-vxkex' })
    $afterR = Invoke-GuiSampleTask @{ tag = 'official-after-win7-uninstall'; sampleSeconds = 22; apps = $apps }
    Start-Sleep -Seconds 2
    if (@(Get-ProcsUnderDir ([string]$off['installLocation'])).Count -gt 0) { Kill-CoDir ([string]$off['installLocation']); Start-Sleep -Seconds 3 }

    $ok = ($u['ok'] -and $protoGone -and $regKeyGone -and $unKeyGone -and (-not $wOwnerDir) -and $pathSameByUn -and $userDataClean -and $updaterCacheClean -and $regEnvSame -and $cmpAfterUninstall['ok'] -and $afterR['ok'])
    Save-StepResult $Root 'coexist-uninstall-win7-verify-official' $ok ("win7UninstallOk=" + $u['ok'] + " win7KeysGone=" + ($protoGone -and $regKeyGone -and $unKeyGone) + " pathRestoredByUninstaller=" + $pathSameByUn + " userDataClean=" + $userDataClean + " updaterCacheClean=" + $updaterCacheClean + " officialFullUnchangedBeforeRelaunch=" + $cmpAfterUninstall['ok'] + " officialRelaunchAfterOurUninstallOk=" + $afterR['ok']) @{
        uninstall = $u; mismatches = $cmpAfterUninstall['mismatches']
        postUninstallOfficialShot1 = (Join-Path $Root 'out\official-after-win7-uninstall-shot-1.png')
        postUninstallOfficialShot2 = (Join-Path $Root 'out\official-after-win7-uninstall-shot-2.png')
    }
}

function Do-cleanup-coexist-staging {
    $notes = New-Object System.Collections.ArrayList
    $baseFile = Join-Path $Root 'official-active-baseline.json'
    $base = $null
    if (Test-Path -LiteralPath $baseFile) {
        $base = Read-DshJsonFile $baseFile
        try {
            Set-UserPathInfo $base['userDshHomeEnv'] 'DSH_HOME'
            Set-UserPathInfo $base['userAgentsHomeEnv'] 'DSH_AGENTS_HOME'
            Set-UserPathInfo $base['userPathInfo']
            [void]$notes.Add('user Path and DSH_HOME/DSH_AGENTS_HOME restored from baseline')
        } catch { [void]$notes.Add('env restore exception: ' + $_.Exception.Message) }
    }

    $dirsToClean = @((Get-Win7InstalledDirsOwned)) + @($script:Win7DefaultDir)
    $seen = @{}
    foreach ($d in $dirsToClean) {
        $dir = [string]$d
        if (-not $dir -or $seen.ContainsKey($dir)) { continue }
        $seen[$dir] = $true
        if ($dir -eq $script:Win7DefaultDir -or $dir.StartsWith($Root + '\')) {
            $u = Uninstall-Win7Dir $dir
            if (-not $u['ok']) { [void]$notes.Add('uninstall failed for ' + $dir) }
        }
    }

    # Remove orphaned Win7 registry keys/shortcuts (never official guid or dsh).
    $locLeft = Get-RegValueData $script:Win7RegRel 'InstallLocation'
    if (Test-KeyExists $script:Win7RegRel) { try { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($script:Win7RegRel) } catch {} }
    if (Test-KeyExists $script:Win7UnRel) { try { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($script:Win7UnRel) } catch {} }
    $dswCmd = Get-RegValueData ($script:Win7ProtoRel + '\shell\open\command') ''
    if ($dswCmd -and ($dswCmd.StartsWith($Root + '\') -or -not (Test-KeyExists $script:Win7RegRel))) {
        try { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($script:Win7ProtoRel) } catch {}
    }

    # Remove probe-created installer VxKex IFEO subkey (only ours), leaving official exe IFEO intact.
    $preFile = Join-Path $Root 'ifieo-pre.json'
    if (Test-Path -LiteralPath $preFile) {
        $pre = Read-DshJsonFile $preFile
        $instIfRel = [string]$pre['installerIfeoRootRel']
        $instSubRel = $instIfRel + '\' + [string]$pre['installerSubName']
        try {
            if (Test-KeyExists $instSubRel 'LocalMachine') { [Microsoft.Win32.Registry]::LocalMachine.DeleteSubKey($instSubRel) }
            if (-not $pre['installerIfeoRootPreExisted'] -and (Test-KeyExists $instIfRel 'LocalMachine')) {
                $rk = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey($instIfRel, $true)
                $subCount = 0
                $valCount = 0
                if ($rk) { try { $subCount = $rk.GetSubKeyNames().Count; $valCount = $rk.GetValueNames().Count } finally { $rk.Close() } }
                if ($subCount -eq 0) { [Microsoft.Win32.Registry]::LocalMachine.DeleteSubKey($instIfRel) }
            }
            [void]$notes.Add('installer VxKex IFEO probe entry removed; official exe IFEO left intact')
        } catch { [void]$notes.Add('installer IFEO cleanup note: ' + $_.Exception.Message) }
    }

    # Remove real user .dsh-win7 created by our GUI runs if absent before baseline.
    if ($base -ne $null -and (Test-Path -LiteralPath $baseFile)) {
        if (-not $base['win7RealHomePreExisted']) {
            $realWin7Home = Join-Path $script:RealUserProfile '.dsh-win7'
            if (Test-Path -LiteralPath $realWin7Home) {
                try { Remove-Item -LiteralPath $realWin7Home -Recurse -Force -ErrorAction SilentlyContinue } catch {}
            }
        }
        if (-not $base['win7UserDataPreExisted'] -and (Test-Path -LiteralPath $script:Win7UserDataDir)) {
            try { Remove-Item -LiteralPath $script:Win7UserDataDir -Recurse -Force -ErrorAction SilentlyContinue } catch {}
        }
    }

    $off = Get-OfficialInstallInfo
    $officialStillThere = ($off['found'] -and (Test-Path -LiteralPath ([string]$off['exePath'])))
    $offLnkOk = $false
    $adpFile = Join-Path $Root 'official-adapt.json'
    if (Test-Path -LiteralPath $adpFile) {
        $adp = Read-DshJsonFile $adpFile
        $offLnkOk = (Test-Path -LiteralPath ([string]$adp['desktopShortcutPath']))
    } else {
        $fallbackOffLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'DeepSeek Harness.lnk'
        if ($off['found'] -and (Test-Path -LiteralPath $fallbackOffLnk)) {
            $wsL = New-Object -ComObject WScript.Shell
            $tL = [string]$wsL.CreateShortcut($fallbackOffLnk).TargetPath
            if ($tL -eq [string]$off['exePath']) { $offLnkOk = $true }
        }
    }
    $win7DefaultClean = -not (Test-Path -LiteralPath (Join-Path $script:Win7DefaultDir $script:Win7ExeName))
    $win7RegLeft = (Test-KeyExists $script:Win7UnRel) -or (Test-KeyExists $script:Win7RegRel)
    $dshCmdStill = Get-RegValueData 'Software\Classes\dsh\shell\open\command' ''
    $offExeStill = [string]$off['exePath']
    $dshStillOfficial = ($dshCmdStill -and $offExeStill -and $dshCmdStill.ToLowerInvariant().Contains($offExeStill.ToLowerInvariant()))

    $officialIfeoKept = (Test-KeyExists (Get-IfeoRel 'DeepSeek Harness.exe') 'LocalMachine')
    $ok = ($officialStillThere -and $offLnkOk -and $officialIfeoKept -and $win7DefaultClean -and -not $win7RegLeft -and $dshStillOfficial)
    Save-StepResult $Root 'cleanup-coexist-staging' $ok ("officialLeftInstalled=" + $officialStillThere + " officialDesktopShortcutKept=" + $offLnkOk + " officialVxKexIfeoKept=" + (Test-KeyExists (Get-IfeoRel 'DeepSeek Harness.exe') 'LocalMachine') + " dshProtocolStillOfficial=" + $dshStillOfficial + " win7TestInstallRemoved=" + ($win7DefaultClean -and -not $win7RegLeft)) @{ notes = $notes.ToArray() }
}

if (-not $Step) { Write-Output 'missing -Step'; exit 2 }
try {
    switch ($Step) {
        'official-active-baseline' { Do-official-active-baseline }
        'win7-install-default' { Do-win7-install-default }
        'coexist-env-and-model' { Do-coexist-env-and-model }
        'coexist-gui-side-by-side' { Do-coexist-gui-side-by-side }
        'coexist-upgrade-win7' { Do-coexist-upgrade-win7 }
        'coexist-uninstall-win7-verify-official' { Do-coexist-uninstall-win7-verify-official }
        'cleanup-coexist-staging' { Do-cleanup-coexist-staging }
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
