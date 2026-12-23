# Runs INSIDE interactive Session 1 via Scheduled Task (/IT).
# Launches apps via their desktop .lnk shortcuts, tiles their windows side-by-side, samples health and
# loaded VxKex vs win7fixups modules, captures two full-screen screenshots, cleans only newly started PIDs,
# then writes <Root>\results\gui-sample-<tag>.json. PowerShell 2.0 / pure ASCII.
param([string]$Root = '', [string]$ArgsFile = '')

$script:CoRoot = $Root
. (Join-Path $Root 'coexist_common.ps1')

$WinPosCs = @"
using System;
using System.Runtime.InteropServices;
public static class CoWinPos {
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
}
"@

Add-Type -TypeDefinition $WinPosCs -ReferencedAssemblies @('System.dll') -ErrorAction SilentlyContinue
Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue

function Take-CoShot($path) {
    try {
        $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($bounds.X, $bounds.Y, 0, 0, $bmp.Size)
        $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
        $g.Dispose()
        $bmp.Dispose()
        return (Test-Path -LiteralPath $path)
    } catch { return $false }
}

function Get-KitModulePaths($procId) {
    $kit = @()
    try {
        $p = Get-Process -Id ([int]$procId) -ErrorAction Stop
        foreach ($m in $p.Modules) {
            try {
                $fn = [string]$m.FileName
                if ($fn -match '(?i)\\win7fixups\.dll$') { $kit += $fn }
            } catch {}
        }
        $p.Dispose()
    } catch {}
    return @($kit | Select-Object -Unique)
}

function Measure-App($app) {
    $appDir = [string]$app['appDir']
    $exeName = [string]$app['exeName']
    $procs = @(Get-ProcsUnderDir $appDir $exeName)
    $mains = @($procs | Where-Object { $_.CommandLine -notmatch '--type=' })
    $renderers = @($procs | Where-Object { $_.CommandLine -match '--type=renderer' })
    $pidsInt = @($procs | ForEach-Object { [int]$_.ProcessId })
    $wins = @()
    if ($pidsInt.Count -gt 0) { $wins = @([DshHpNs.DshHp]::WindowsOf([int[]]$pidsInt)) }
    $vx = @()
    $kit = @()
    if ($mains.Count -gt 0) {
        $mpid = [int]$mains[0].ProcessId
        $vx = @(Get-VxKexModulePathsFromPid $mpid)
        $kit = @(Get-KitModulePaths $mpid)
    }
    $hwndList = @()
    foreach ($w in $wins) {
        $parts = $w.Split('|')
        if ($parts.Count -ge 3) { $hwndList += [int64]$parts[2] }
    }
    return @{ mainCount = $mains.Count; rendererCount = $renderers.Count; procsCount = $procs.Count; windows = $wins; hwnds = $hwndList; vxKex = $vx; kit = $kit }
}

function Tile-Windows($metricsByName, $apps, $count) {
    try {
        Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
        $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
        $totalW = $area.Width
        $perW = [int]($totalW / [Math]::Max(1, $count))
        $idx = 0
        foreach ($app in $apps) {
            $nm = [string]$app['name']
            $m = $metricsByName[$nm]
            if ($m -ne $null -and $m.hwnds.Count -gt 0) {
                $x = $area.X + ($idx * $perW)
                $y = $area.Y
                foreach ($h in $m.hwnds) {
                    [void][CoWinPos]::ShowWindowAsync([IntPtr]$h, 9)
                    [void][CoWinPos]::SetWindowPos([IntPtr]$h, [IntPtr]::Zero, $x, $y, $perW, $area.Height, 0x0040)
                }
            }
            $idx += 1
        }
    } catch {}
}

$outDir = Join-Path $Root 'out'
$resDir = Join-Path $Root 'results'
if (-not (Test-Path -LiteralPath $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }
if (-not (Test-Path -LiteralPath $resDir)) { New-Item -ItemType Directory -Path $resDir -Force | Out-Null }

$argsObj = Read-DshJsonFile $ArgsFile
$tag = [string]$argsObj['tag']
$apps = @($argsObj['apps'])
$sampleSec = 30
if ($argsObj['sampleSeconds']) { $sampleSec = [int]$argsObj['sampleSeconds'] }
$loops = [int][Math]::Floor($sampleSec / 2.0)
if ($loops -lt 3) { $loops = 3 }
$shot1Path = Join-Path $outDir ($tag + '-shot-1.png')
$shot2Path = Join-Path $outDir ($tag + '-shot-2.png')
foreach ($f in @($shot1Path, $shot2Path)) { if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue } }

$prePids = @{}
foreach ($app in $apps) {
    $nm = [string]$app['name']
    $pre = @()
    foreach ($w in @(Get-ProcsUnderDir ([string]$app['appDir']))) { $pre += [int]$w.ProcessId }
    $prePids[$nm] = $pre
}

$agg = @{}
foreach ($app in $apps) {
    $nm = [string]$app['name']
    $agg[$nm] = @{
        lastMain = 0; lastRenderers = 0; lastWindows = 0; maxRenderers = 0; maxWindows = 0
        windowsSeen = @{}; vxKexSeen = $false; vxKexPaths = @{}; kitSeen = $false; kitPaths = @{}
        aliveSamples = 0; vxKexSeenInMainSample = $false; samples = @()
    }
}

$launchErrors = @()
$shot1Ok = $false
$shot2Ok = $false

try {
    foreach ($app in $apps) {
        try {
            Start-Process -FilePath ([string]$app['shortcutPath'])
        } catch {
            $launchErrors += ([string]$app['name'] + ' launch error: ' + $_.Exception.Message)
        }
        Start-Sleep -Seconds 3
    }

    for ($i = 0; $i -lt $loops; $i++) {
        Start-Sleep -Seconds 2
        $metrics = @{}
        foreach ($app in $apps) {
            $nm = [string]$app['name']
            $m = Measure-App $app
            $metrics[$nm] = $m
            $a = $agg[$nm]
            $a['lastMain'] = $m.mainCount
            $a['lastRenderers'] = $m.rendererCount
            $a['lastWindows'] = $m.windows.Count
            if ($m.rendererCount -gt $a['maxRenderers']) { $a['maxRenderers'] = $m.rendererCount }
            if ($m.windows.Count -gt $a['maxWindows']) { $a['maxWindows'] = $m.windows.Count }
            if ($m.mainCount -gt 0) { $a['aliveSamples'] += 1 }
            foreach ($w in $m.windows) { $a['windowsSeen'][$w] = $true }
            if ($m.vxKex.Count -gt 0) {
                $a['vxKexSeen'] = $true
                foreach ($p in $m.vxKex) { $a['vxKexPaths'][$p] = $true }
            }
            foreach ($p in $m.kit) { $a['kitSeen'] = $true; $a['kitPaths'][$p] = $true }
            $a['samples'] += @{ i = $i; main = $m.mainCount; rend = $m.rendererCount; wins = $m.windows.Count; vx = $m.vxKex.Count; kit = $m.kit.Count }
        }
        if ($i -eq [int][Math]::Floor($loops / 2) -or $i -eq ($loops - 1)) {
            Tile-Windows $metrics $apps $apps.Count
            Start-Sleep -Seconds 1
            if ($i -eq [int][Math]::Floor($loops / 2)) { $shot1Ok = (Take-CoShot $shot1Path) }
            if ($i -eq ($loops - 1)) { $shot2Ok = (Take-CoShot $shot2Path) }
        }
    }
} catch {
    $launchErrors += ('runner exception: ' + $_.Exception.Message)
} finally {
    # Clean only PIDs not present before this runner started, scoped to each app's install dir.
    foreach ($app in $apps) {
        $nm = [string]$app['name']
        $appDir = [string]$app['appDir']
        $cur = @(Get-ProcsUnderDir $appDir)
        foreach ($w in $cur) {
            $procId = [int]$w.ProcessId
            if ($prePids[$nm] -notcontains $procId) {
                try { [void][DshHpNs.DshHp]::Start('C:\Windows\System32\taskkill.exe', ('/PID ' + [string]$procId + ' /T /F'), $Root, $null, $false) } catch {}
            }
        }
    }
    Start-Sleep -Seconds 3
}

$appsOut = @()
$allOk = ($shot1Ok -and $shot2Ok -and $launchErrors.Count -eq 0)
foreach ($app in $apps) {
    $nm = [string]$app['name']
    $a = $agg[$nm]
    $kitFromOwn = $false
    $kitPathsArr = @($a['kitPaths'].Keys)
    $appDirLow = ([string]$app['appDir']).ToLowerInvariant()
    foreach ($kp in $kitPathsArr) { if ($kp.ToLowerInvariant().StartsWith($appDirLow + '\')) { $kitFromOwn = $true } }
    $vxArr = @($a['vxKexPaths'].Keys)
    $kind = [string]$app['expectKind']
    $oneOk = $false
    if ($kind -eq 'official-vxkex') {
        $oneOk = ($a['lastMain'] -gt 0 -and $a['vxKexSeen'] -and $a['windowsSeen'].Count -gt 0 -and $a['maxRenderers'] -gt 0)
    } elseif ($kind -eq 'win7-no-vxkex') {
        $oneOk = ($a['lastMain'] -gt 0 -and $a['maxRenderers'] -gt 0 -and $a['windowsSeen'].Count -gt 0 -and $kitFromOwn -and -not $a['vxKexSeen'])
    } else {
        $oneOk = ($a['lastMain'] -gt 0)
    }
    if (-not $oneOk) { $allOk = $false }
    $appsOut += @{
        name = $nm; expectKind = $kind; ok = $oneOk
        lastMain = $a['lastMain']; lastRenderers = $a['lastRenderers']; maxRenderers = $a['maxRenderers']
        lastWindows = $a['lastWindows']; maxWindows = $a['maxWindows']; uniqueWindows = $a['windowsSeen'].Count
        windowsSeen = @($a['windowsSeen'].Keys)
        vxKexSeen = $a['vxKexSeen']; vxKexModules = $vxArr
        kitSeen = $a['kitSeen']; kitFromOwnDir = $kitFromOwn; kitModules = $kitPathsArr
        aliveSamples = $a['aliveSamples']; sampleCount = $a['samples'].Count
    }
}

$result = @{
    ok = $allOk; tag = $tag; screenshot1 = $shot1Path; screenshot2 = $shot2Path
    shot1Ok = $shot1Ok; shot2Ok = $shot2Ok; launchErrors = $launchErrors; apps = $appsOut
}
Write-DshJsonFile (Join-Path $resDir ('gui-sample-' + $tag + '.json')) $result
if ($allOk) { exit 0 } else { exit 1 }
