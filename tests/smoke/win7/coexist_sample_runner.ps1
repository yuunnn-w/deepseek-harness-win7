# Runs INSIDE interactive Session 1 via Scheduled Task (/IT).
# Launches apps: official via launcherExe (VxKex's own VxKexLdr.exe, as VxKex's open_vxkex context menu does)
# passing its desktop .lnk path so .lnk Arguments apply; our Win7 app directly via Start-Process on its
# desktop .lnk (no launcher, no VxKex). Tiles windows side-by-side, samples health, loaded VxKex vs
# win7fixups modules across GUI main processes, and pixel-diff ratio vs pre-launch desktop per app tile
# (rejects transparent/unpainted frames where desktop shows through). PowerShell 2.0 / pure ASCII.
param([string]$Root = '', [string]$ArgsFile = '')

$script:CoRoot = $Root
. (Join-Path $Root 'coexist_common.ps1')

$WinPosCs = @"
using System;
using System.Drawing;
using System.Runtime.InteropServices;
public static class CoWinPos {
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
    public struct POINT { public int X; public int Y; }
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);
    public static double ClientDiffRatio(long hwndLong, string aPath, string bPath, int pad) {
        IntPtr hWnd = (IntPtr)hwndLong;
        RECT rc = new RECT();
        if (!GetClientRect(hWnd, out rc)) return 0;
        POINT pt = new POINT(); pt.X = 0; pt.Y = 0;
        if (!ClientToScreen(hWnd, ref pt)) return 0;
        int cw = rc.Right - rc.Left, ch = rc.Bottom - rc.Top;
        int x0 = pt.X + pad, y0 = pt.Y + pad, w = cw - (2 * pad), h = ch - (2 * pad);
        if (w < 20 || h < 20) return 0;
        using (Bitmap a = new Bitmap(aPath)) using (Bitmap b = new Bitmap(bPath)) {
            int changed = 0, total = 0;
            int maxX = Math.Min(x0 + w, Math.Min(a.Width, b.Width) - 1), maxY = Math.Min(y0 + h, Math.Min(a.Height, b.Height) - 1);
            for (int y = Math.Max(0, y0); y < maxY; y += 4) {
                for (int x = Math.Max(0, x0); x < maxX; x += 4) {
                    Color ca = a.GetPixel(x, y), cb = b.GetPixel(x, y);
                    int d = Math.Abs(ca.R - cb.R) + Math.Abs(ca.G - cb.G) + Math.Abs(ca.B - cb.B);
                    if (d > 36) changed++;
                    total++;
                }
            }
            return total == 0 ? 0 : (double)changed / (double)total;
        }
    }
}
"@

Add-Type -TypeDefinition $WinPosCs -ReferencedAssemblies @('System.dll', 'System.Drawing.dll') -ErrorAction SilentlyContinue
Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue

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
    $mains = @($procs | Where-Object { $_.CommandLine -notmatch '--type=' -and $_.CommandLine -notmatch '--expose-internals' })
    $renderers = @($procs | Where-Object { $_.CommandLine -match '--type=renderer' })
    $pidsInt = @($procs | ForEach-Object { [int]$_.ProcessId })
    $wins = @()
    if ($pidsInt.Count -gt 0) { $wins = @([DshHpNs.DshHp]::WindowsOf([int[]]$pidsInt)) }
    $vx = @()
    $kit = @()
    foreach ($m in $mains) {
        $mpid = [int]$m.ProcessId
        foreach ($v in @(Get-VxKexModulePathsFromPid $mpid)) { $vx += $v }
        foreach ($k in @(Get-KitModulePaths $mpid)) { $kit += $k }
    }
    $hwndList = @()
    foreach ($w in $wins) {
        $parts = $w.Split('|')
        if ($parts.Count -ge 3) { $hwndList += [int64]$parts[$parts.Count - 1] }
    }
    return @{ mainCount = $mains.Count; rendererCount = $renderers.Count; procsCount = $procs.Count; windows = $wins; hwnds = $hwndList; vxKex = @($vx | Select-Object -Unique); kit = @($kit | Select-Object -Unique) }
}

function Tile-Windows($metricsByName, $apps, $count) {
    try {
        $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
        $totalW = $area.Width
        $perW = [int]($totalW / [Math]::Max(1, $count))
        $idx = 0
        foreach ($app in $apps) {
            $nm = [string]$app['name']
            $x = $area.X + ($idx * $perW)
            $m = $metricsByName[$nm]
            if ($m -ne $null -and $m.hwnds.Count -gt 0) {
                $h = $m.hwnds[0]
                [void][CoWinPos]::ShowWindowAsync([IntPtr]$h, 9)
                [void][CoWinPos]::SetWindowPos([IntPtr]$h, [IntPtr]::Zero, $x, $area.Y, $perW, $area.Height, 0x0040)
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
$basePath = Join-Path $outDir ($tag + '-baseline.png')
$shot1Path = Join-Path $outDir ($tag + '-shot-1.png')
$shot2Path = Join-Path $outDir ($tag + '-shot-2.png')
foreach ($f in @($basePath, $shot1Path, $shot2Path)) { if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue } }
$baseOk = Take-CoShot $basePath

$agg = @{}
foreach ($app in $apps) {
    $nm = [string]$app['name']
    $agg[$nm] = @{
        lastMain = 0; lastRenderers = 0; lastWindows = 0; maxRenderers = 0; maxWindows = 0
        windowsSeen = @{}; vxKexSeen = $false; vxKexPaths = @{}; kitSeen = $false; kitPaths = @{}
        aliveSamples = 0; maxDiffRatio = 0.0; samples = @()
    }
}

$launchErrors = @()
$shot1Ok = $false
$shot2Ok = $false

try {
    foreach ($app in $apps) {
        try {
            $launcherExe = ''
            if ($app.ContainsKey('launcherExe') -and $app['launcherExe']) { $launcherExe = [string]$app['launcherExe'] }
            if ($launcherExe) {
                $lnkPath = [string]$app['shortcutPath']
                Start-Process -FilePath $launcherExe -ArgumentList ('"' + $lnkPath + '"') | Out-Null
            } else {
                Start-Process -FilePath ([string]$app['shortcutPath']) | Out-Null
            }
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
            $shotOkNow = $false; $curShot = ''
            if ($i -eq [int][Math]::Floor($loops / 2)) { $shot1Ok = (Take-CoShot $shot1Path); $shotOkNow = $shot1Ok; $curShot = $shot1Path }
            if ($i -eq ($loops - 1)) { $shot2Ok = (Take-CoShot $shot2Path); $shotOkNow = $shot2Ok; $curShot = $shot2Path }
            if ($baseOk -and $shotOkNow) {
                foreach ($app in $apps) {
                    $nm = [string]$app['name']
                    $mNow = $metrics[$nm]
                    foreach ($h in $mNow.hwnds) {
                        $d = [CoWinPos]::ClientDiffRatio([int64]$h, $basePath, $curShot, 12)
                        if ($d -gt $agg[$nm]['maxDiffRatio']) { $agg[$nm]['maxDiffRatio'] = $d }
                    }
                }
            }
        }
    }
} catch {
    $launchErrors += ('runner exception: ' + $_.Exception.Message)
} finally {
    # Clean all current processes under each app's dir (each app is expected to be started cleanly by this test).
    foreach ($app in $apps) {
        $appDir = [string]$app['appDir']
        foreach ($w in @(Get-ProcsUnderDir $appDir)) {
            try {
                $r = [DshHpNs.DshHp]::Start('C:\Windows\System32\taskkill.exe', ('/PID ' + [string]$w.ProcessId + ' /T /F'), $Root, $null, $false)
                [DshHpNs.DshHp]::Finish([int]$r, 15000) | Out-Null
            } catch {}
        }
    }
    Start-Sleep -Seconds 3
    foreach ($app in $apps) {
        $appDir = [string]$app['appDir']
        foreach ($w in @(Get-ProcsUnderDir $appDir)) {
            try { [void](Start-Process -FilePath 'C:\Windows\System32\taskkill.exe' -ArgumentList ('/PID ' + [string]$w.ProcessId + ' /T /F') -Wait -WindowStyle Hidden) } catch {}
        }
    }
    Start-Sleep -Seconds 2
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
        $oneOk = ($a['lastMain'] -gt 0 -and $a['vxKexSeen'] -and $a['windowsSeen'].Count -gt 0 -and $a['maxRenderers'] -gt 0 -and $a['maxDiffRatio'] -gt 0.3)
    } elseif ($kind -eq 'win7-no-vxkex') {
        $oneOk = ($a['lastMain'] -gt 0 -and $a['maxRenderers'] -gt 0 -and $a['windowsSeen'].Count -gt 0 -and $kitFromOwn -and -not $a['vxKexSeen'] -and $a['maxDiffRatio'] -gt 0.3)
    } else {
        $oneOk = ($a['lastMain'] -gt 0)
    }
    if (-not $oneOk) { $allOk = $false }
    $appsOut += @{
        name = $nm; expectKind = $kind; ok = $oneOk
        lastMain = $a['lastMain']; lastRenderers = $a['lastRenderers']; maxRenderers = $a['maxRenderers']
        lastWindows = $a['lastWindows']; maxWindows = $a['maxWindows']; uniqueWindows = $a['windowsSeen'].Count
        windowsSeen = @($a['windowsSeen'].Keys); maxDiffRatio = [Math]::Round([double]$a['maxDiffRatio'], 4)
        vxKexSeen = $a['vxKexSeen']; vxKexModules = $vxArr; vxKexModuleCount = $vxArr.Count
        kitSeen = $a['kitSeen']; kitFromOwnDir = $kitFromOwn; kitModules = $kitPathsArr
        aliveSamples = $a['aliveSamples']; sampleCount = $a['samples'].Count; samples = $a['samples']
    }
}

$result = @{
    ok = $allOk; tag = $tag; screenshot1 = $shot1Path; screenshot2 = $shot2Path
    shot1Ok = $shot1Ok; shot2Ok = $shot2Ok; launchErrors = $launchErrors; apps = $appsOut
}
Write-DshJsonFile (Join-Path $resDir ('gui-sample-' + $tag + '.json')) $result
if ($allOk) { exit 0 } else { exit 1 }
