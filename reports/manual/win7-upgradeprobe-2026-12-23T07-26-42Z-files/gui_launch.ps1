# Runs INSIDE interactive Session 1 via a one-shot Scheduled Task (started by probe.ps1 'gui' step).
# Launches DeepSeek Harness Win7.exe with clean PATH and isolated profile dirs, samples process/window
# health, records module origins and screenshots, writes gui-result.json, then cleans up its GUI tree.
param([string]$Root = 'D:\Code\deepseek-harness-win7-test', [string]$InstallDir = '')

. (Join-Path $Root 'ps-common.ps1')

if (-not $InstallDir) { $InstallDir = Join-Path $Root 'app' }
$outDir = Join-Path $Root 'out'
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }
$resFile = Join-Path $outDir 'gui-result.json'
foreach ($f in @($resFile, (Join-Path $outDir 'gui-shot-1.png'), (Join-Path $outDir 'gui-shot-2.png'))) {
    if (Test-Path $f) { Remove-Item $f -Force -ErrorAction SilentlyContinue }
}

function Take-GuiShot($path) {
    try {
        Add-Type -AssemblyName System.Drawing -ErrorAction Stop
        Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
        $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($bounds.X, $bounds.Y, 0, 0, $bmp.Size)
        $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
        $g.Dispose()
        $bmp.Dispose()
        return $true
    } catch { return $false }
}

function Get-InstallProcs($inst) {
    $prefix = $inst.TrimEnd('\') + '\'
    $list = @()
    $all = Get-WmiObject Win32_Process -Filter "Name = 'DeepSeek Harness Win7.exe'" -ErrorAction SilentlyContinue
    foreach ($w in $all) {
        if ($w.ExecutablePath -and $w.ExecutablePath.ToLowerInvariant().StartsWith($prefix.ToLowerInvariant())) { $list += $w }
    }
    return $list
}

$mainExe = Join-Path $InstallDir 'DeepSeek Harness Win7.exe'
$ok = $false
$samples = @()
$windowsSeen = @()
$modulesChecked = $false
$ucrtInfo = $null
$kitPathFound = ''
$kexFound = @()
$stderrSnapshot = ''
$stdoutSnapshot = ''
$screens = @()
$pidMain = 0

try {
    $envExtra = @(
        ('DSH_HOME=' + $Root + '\gui-dsh-home'),
        ('DSH_WIN7_HOME=' + $Root + '\gui-dsh-home'),
        ('DSH_WIN7_RESOURCES=' + (Join-Path $InstallDir 'resources'))
    )
    $cleanEnv = Env-Clean $Root '' $envExtra
    $pidMain = [DshHpNs.DshHp]::Start($mainExe, '--enable-logging', $Root, $cleanEnv, $true)

    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Seconds 2
        $procs = @(Get-InstallProcs $InstallDir)
        $renderers = @($procs | Where-Object { $_.CommandLine -match '--type=renderer' })
        $gpu = @($procs | Where-Object { $_.CommandLine -match '--type=gpu-process' })
        $pidsInt = @($procs | ForEach-Object { [int]$_.ProcessId })
        $wins = @()
        if ($pidsInt.Count -gt 0) { $wins = @([DshHpNs.DshHp]::WindowsOf([int[]]$pidsInt)) }
        foreach ($w in $wins) { if ($windowsSeen -notcontains $w) { $windowsSeen += $w } }
        $responding = $true
        foreach ($pi in $pidsInt) { if (-not [DshHpNs.DshHp]::Responding([int]$pi)) { $responding = $false } }

        $samples += @{ t = ($i * 2); procs = $procs.Count; renderers = $renderers.Count; gpu = $gpu.Count; visibleWins = $wins.Count; responding = $responding }

        if ($i -eq 9 -and $pidMain -gt 0) {
            $mods = @([DshHpNs.DshHp]::ModulesOf([int]$pidMain))
            $kexFound = @(Find-KexModules $mods)
            $ucrtInfo = Test-UcrtFromDir $mods $InstallDir
            $kitMods = @($mods | Where-Object { $_ -like '*\win7fixups.dll' })
            if ($kitMods.Count -gt 0) { $kitPathFound = $kitMods[0] }
            $modulesChecked = $true
        }
        if ($i -eq 11) {
            $p1 = Join-Path $outDir 'gui-shot-1.png'
            if (Take-GuiShot $p1) { $screens += $p1 }
        }
        if ($i -eq 18) {
            $p2 = Join-Path $outDir 'gui-shot-2.png'
            if (Take-GuiShot $p2) { $screens += $p2 }
        }
    }

    $pk = [DshHpNs.DshHp]::Peek([int]$pidMain)
    $stdoutSnapshot = $pk[2]
    $stderrSnapshot = $pk[3]

    $procs = @(Get-InstallProcs $InstallDir)
    $renderers = @($procs | Where-Object { $_.CommandLine -match '--type=renderer' })
    $mainAlive = ($procs.Count -gt 0)
    $maxRenderers = 0
    foreach ($s in $samples) { if ([int]$s.renderers -gt $maxRenderers) { $maxRenderers = [int]$s.renderers } }
    $instLow = ($InstallDir.TrimEnd('\') + '\').ToLowerInvariant()
    $kitOk = $kitPathFound -and $kitPathFound.ToLowerInvariant().StartsWith($instLow)
    $ucrtOk = ($ucrtInfo -ne $null -and $ucrtInfo.bad.Count -eq 0)

    $ok = ($mainAlive -and $maxRenderers -gt 0 -and $windowsSeen.Count -gt 0 -and $kitOk -and $ucrtOk -and $kexFound.Count -eq 0)

    $errLines = @()
    if ($stderrSnapshot) {
        foreach ($line in ($stderrSnapshot -split "`n")) {
            if ($line -match '(?i)error|fail|crash|fatal|listening|host connected|ready|dsh') { $errLines += $line.Trim() }
            if ($errLines.Count -ge 60) { break }
        }
    }
    $extra = @{
        mainPid = $pidMain
        mainAliveAtEnd = $mainAlive
        processCountAtEnd = $procs.Count
        maxRenderers = $maxRenderers
        windows = $windowsSeen
        kitModule = $kitPathFound
        ucrt = $ucrtInfo
        kexModules = $kexFound
        screenshots = $screens
        samples = $samples
        stderrHighlights = $errLines
        stderrTail = $(if ($stderrSnapshot) { $stderrSnapshot.Substring([Math]::Max(0, $stderrSnapshot.Length - 3000)) } else { '' })
        stdoutTail = $(if ($stdoutSnapshot) { $stdoutSnapshot.Substring([Math]::Max(0, $stdoutSnapshot.Length - 1500)) } else { '' })
    }
    Write-DshJsonFile $resFile @{ ok = $ok; detail = ("mainAlive=" + $mainAlive + " maxRenderers=" + $maxRenderers + " visibleWindows=" + $windowsSeen.Count + " kitOk=" + $kitOk + " ucrtOk=" + $ucrtOk); extra = $extra }
} catch {
    Write-DshJsonFile $resFile @{ ok = $false; detail = ('GUI script exception: ' + $_.Exception.Message); extra = @{ samples = $samples } }
} finally {
    foreach ($w in @(Get-InstallProcs $InstallDir)) {
        try {
            $r = [DshHpNs.DshHp]::Start('C:\Windows\System32\taskkill.exe', ('/PID ' + [string]$w.ProcessId + ' /T /F'), $Root, $null, $false)
            [DshHpNs.DshHp]::Finish([int]$r, 15000) | Out-Null
        } catch {}
    }
}
