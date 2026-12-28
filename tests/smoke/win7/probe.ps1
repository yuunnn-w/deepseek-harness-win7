# Main real-machine Windows 7 verification driver (uploaded to <Root>\probe.ps1 and run over SSH).
# PowerShell 2.0 compatible; pure ASCII so console codepages never corrupt it.
# Usage:
#   powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File probe.ps1 -Step all -Root D:\Code\deepseek-harness-win7-test
#   or -Step <name> / -StepList "kit-smoke,node,python" to run a subset.
param(
    [string]$Step = 'all',
    [string]$StepList = '',
    [string]$Root = 'D:\Code\deepseek-harness-win7-test',
    [string]$InstallerPath = ''
)

. (Join-Path $Root 'ps-common.ps1')

foreach ($d in @('tmp', 'home', 'appdata', 'localappdata', 'out', 'in', 'results')) {
    $p = Join-Path $Root $d
    if (-not (Test-Path $p)) { New-Item -ItemType Directory -Path $p -Force | Out-Null }
}

$script:InstallDir = Join-Path $Root 'app'
$script:AnyFail = $false

function Invoke-RunWait($exe, $argLine, $workDir, $pathExtra, $extraEnv, $timeoutMs) {
    $env = Env-Clean $Root $pathExtra $extraEnv
    $cpid = [DshHpNs.DshHp]::Start($exe, $argLine, $workDir, $env, $true)
    $r = [DshHpNs.DshHp]::Finish([int]$cpid, [int]$timeoutMs)
    return @{ timedOut = ($r[0] -eq '1'); exitCode = [int]$r[1]; stdout = $r[2]; stderr = $r[3]; pid = $cpid }
}

function Kill-UnderDir($dirPrefix) {
    $prefix = $dirPrefix.TrimEnd('\') + '\'
    $names = @('DeepSeek Harness Win7.exe', 'node.exe', 'python.exe', 'bash.exe', 'git.exe', 'pwsh.exe', 'dsoffice.exe')
    foreach ($n in $names) {
        $procs = Get-WmiObject Win32_Process -Filter ("Name = '" + $n + "'") -ErrorAction SilentlyContinue
        foreach ($w in $procs) {
            if ($w.ExecutablePath -and $w.ExecutablePath.ToLowerInvariant().StartsWith($prefix.ToLowerInvariant())) {
                $r = [DshHpNs.DshHp]::Start('C:\Windows\System32\taskkill.exe', ('/PID ' + [string]$w.ProcessId + ' /T /F'), $Root, $null, $false)
                [DshHpNs.DshHp]::Finish([int]$r, 15000) | Out-Null
            }
        }
    }
}

function Find-DirWithFile($baseDir, $dirName, $relFile, $depth) {
    if ($depth -gt 8 -or -not (Test-Path $baseDir)) { return $null }
    $direct = Join-Path $baseDir $dirName
    if ($relFile -and (Test-Path (Join-Path $direct $relFile))) { return $direct }
    if (-not $relFile -and (Test-Path $direct)) {
        $pkg = Join-Path $direct 'package.json'
        if (Test-Path $pkg) { return $direct }
    }
    $children = @(Get-ChildItem -LiteralPath $baseDir -ErrorAction SilentlyContinue | Where-Object { $_.PSIsContainer })
    foreach ($c in $children) {
        if ($c.Name -eq 'pwsh' -or $c.Name -eq '.pnpm') { continue }
        $hit = Find-DirWithFile $c.FullName $dirName $relFile ($depth + 1)
        if ($hit) { return $hit }
    }
    # One more pass looking through .pnpm/<pkg>/node_modules/... containers.
    $pnpmDir = Join-Path $baseDir '.pnpm'
    if (Test-Path $pnpmDir) {
        foreach ($p in @(Get-ChildItem -LiteralPath $pnpmDir -ErrorAction SilentlyContinue | Where-Object { $_.PSIsContainer })) {
            $nm = Join-Path $p.FullName 'node_modules'
            $hit2 = Find-DirWithFile $nm $dirName $relFile ($depth + 2)
            if ($hit2) { return $hit2 }
        }
    }
    return $null
}

function Do-preconditions {
    $os = Get-WmiObject Win32_OperatingSystem
    $ifeoBase = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Image File Execution Options'
    $watch = @('DeepSeek Harness Win7.exe', 'python.exe', 'node.exe', 'bash.exe', 'pwsh.exe', 'git.exe', 'dsoffice.exe')
    $ifeoHits = @()
    $filteredElsewhere = @()
    $instPrefix = $script:InstallDir.TrimEnd('\').ToLowerInvariant() + '\'
    foreach ($w in $watch) {
        $k = Join-Path $ifeoBase $w
        if (Test-Path $k) {
            $p = Get-ItemProperty -LiteralPath $k -ErrorAction SilentlyContinue
            $useFilter = ($p -and $p.UseFilter -eq 1)
            if ($p -and (-not $useFilter) -and ($p.Debugger -or $p.VerifierDlls)) {
                $ifeoHits += ($w + ': root Debugger=' + [string]$p.Debugger + ' VerifierDlls=' + [string]$p.VerifierDlls)
            }
            foreach ($sub in @(Get-ChildItem -LiteralPath $k -ErrorAction SilentlyContinue)) {
                $sp = Get-ItemProperty -LiteralPath $sub.PSPath -ErrorAction SilentlyContinue
                if ($sp -and ($sp.Debugger -or $sp.VerifierDlls -or $sp.GlobalFlag)) {
                    $fp = [string]$sp.FilterFullPath
                    $applies = $false
                    if (-not $fp) { $applies = $true }
                    elseif (($fp.TrimEnd('\')).ToLowerInvariant() + '\' -eq $instPrefix -or $fp.ToLowerInvariant().StartsWith($instPrefix)) { $applies = $true }
                    if ($applies) {
                        $ifeoHits += ($w + ' subkey ' + $sub.PSChildName + ' FilterFullPath=' + $fp + ' VerifierDlls=' + [string]$sp.VerifierDlls)
                    } else {
                        $filteredElsewhere += ($w + ' subkey ' + $sub.PSChildName + ' FilterFullPath=' + $fp + ' (outside test install dir)')
                    }
                }
            }
        }
    }
    $selfMods = @([DshHpNs.DshHp]::ModulesOf($PID))
    $selfKex = @(Find-KexModules $selfMods)
    $ok = ($os.Version -eq '6.1.7601' -and $os.ServicePackMajorVersion -eq 1 -and $ifeoHits.Count -eq 0 -and $selfKex.Count -eq 0)
    $detail = "OS=$($os.Version) SP=$($os.ServicePackMajorVersion) arch=$env:PROCESSOR_ARCHITECTURE ifeoHits=$($ifeoHits.Count) selfKex=$($selfKex.Count)"
    Save-StepResult $Root 'preconditions' $ok $detail @{ osVersion = $os.Version; sp = $os.ServicePackMajorVersion; ifeoHits = $ifeoHits; filteredIfeoOutsideInstall = $filteredElsewhere; selfKex = $selfKex }
}

function Do-install {
    $target = $script:InstallDir
    Kill-UnderDir $target
    if (Test-Path $target) {
        $un = Join-Path $target 'Uninstall DeepSeek Harness Win7.exe'
        if (Test-Path $un) {
            $p = Start-Process -FilePath $un -ArgumentList '/S' -PassThru -WindowStyle Hidden
            $p.WaitForExit(60000) | Out-Null
            $p.Dispose()
            Start-Sleep -Seconds 5
        }
        for ($i = 0; $i -lt 8 -and (Test-Path $target); $i++) {
            Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction SilentlyContinue
            if (Test-Path $target) { Start-Sleep -Milliseconds 750 }
        }
    }
    $installer = $InstallerPath
    if (-not $installer) { $installer = Join-Path $Root 'in\installer.exe' }
    if (-not (Test-Path $installer)) {
        Save-StepResult $Root 'install' $false ('installer not found: ' + $installer) $null
        return
    }
    $r = Invoke-RunWait $installer ('/S /D=' + $target) $Root '' @() 900000
    if ($r.timedOut -or $r.exitCode -ne 0) {
        Save-StepResult $Root 'install' $false ("installer exit=" + $r.exitCode + " timedOut=" + $r.timedOut) @{ stdout = $r.stdout; stderr = $r.stderr }
        return
    }
    $rel = @(
        'DeepSeek Harness Win7.exe',
        'win7fixups.dll',
        'dsh.cmd',
        'resources\app.asar',
        'resources\win7-kit\win7fixups.dll',
        'resources\win7-kit\ucrtbase.dll',
        'resources\win7-kit\msvcp140.dll',
        'resources\runtime\pwsh\pwsh.exe',
        'resources\runtime\pwsh\ucrtbase.dll',
        'resources\runtime\posix\usr\bin\bash.exe',
        'resources\runtime\posix\usr\bin\base64.exe',
        'resources\runtime\posix\usr\bin\sha256sum.exe',
        'resources\runtime\posix\usr\bin\win7fixups.dll',
        'resources\runtime\posix\cmd\git.exe',
        'resources\runtime\primary-runtime\dependencies\node\bin\node.exe',
        'resources\runtime\primary-runtime\dependencies\python\python.exe'
    )
    $missing = @()
    foreach ($f in $rel) { if (-not (Test-Path (Join-Path $target $f))) { $missing += $f } }

    $uninstKey = ''
    $uninstExe = Join-Path $target 'Uninstall DeepSeek Harness Win7.exe'
    $sub = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue
    foreach ($k in $sub) {
        $p = Get-ItemProperty -LiteralPath $k.PSPath -ErrorAction SilentlyContinue
        if ($p -and (($p.InstallLocation -and $p.InstallLocation.TrimEnd('\') -ieq $target) -or ($p.UninstallString -and $p.UninstallString -like ('*' + $target + '*')))) {
            $uninstKey = $k.Name
            if ($p.UninstallString -match '([A-Za-z]:\\[^"]+\.exe)') { $uninstExe = $Matches[1] }
        }
    }
    [IO.File]::WriteAllText((Join-Path $Root 'out\uninstaller-path.txt'), $uninstExe, [Text.Encoding]::ASCII)
    $regBase = $false
    if ($uninstKey -ne '') { $regBase = Test-Path ('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\' + (Split-Path $uninstKey -Leaf)) }
    $ok = ($missing.Count -eq 0 -and ($uninstKey -ne '' -or (Test-Path $uninstExe)))
    Save-StepResult $Root 'install' $ok ("missing=" + $missing.Count + " uninstallKey=" + $uninstKey) @{ missing = $missing; uninstaller = $uninstExe; uninstKey = $uninstKey; regSeen = $regBase }
}

function Do-kit-smoke {
    $kitDir = Join-Path $Root 'kit'
    $exe = Join-Path $kitDir 'kit-smoke.exe'
    $r1 = Invoke-RunWait $exe (Q $kitDir) $Root '' @() 120000
    $r2 = Invoke-RunWait $exe (Q $kitDir) $Root '' @('DSH_WIN7_KIT_EMULATE_ONLY=1') 120000
    $ok1 = (-not $r1.timedOut -and $r1.exitCode -eq 0 -and $r1.stdout -like '*PASS kit-smoke*')
    $ok2 = (-not $r2.timedOut -and $r2.exitCode -eq 0 -and $r2.stdout -like '*PASS kit-smoke*')
    Save-StepResult $Root 'kit-smoke' ($ok1 -and $ok2) ("delegation=" + $ok1 + " emulation=" + $ok2) @{ run1 = $r1; run2 = $r2 }
}

function Do-node {
    $install = $script:InstallDir
    $out = Join-Path $Root 'out'
    $scriptJs = Join-Path $Root 'node_probe.cjs'
    $nodeExe = Join-Path $install 'resources\runtime\primary-runtime\dependencies\node\bin\node.exe'
    $mainExe = Join-Path $install 'DeepSeek Harness Win7.exe'
    $extra = @()
    $koffiDir = Find-DirWithFile (Join-Path $install 'resources') 'koffi' 'index.js' 0
    if ($koffiDir) { $extra += ('DSH_KOFFI_DIR=' + $koffiDir) }

    $r1 = Invoke-RunWait $nodeExe ((Q $scriptJs) + ' ' + (Q $out) + ' ' + (Q $install)) $Root '' $extra 60000
    $r2 = Invoke-RunWait $mainExe ((Q $scriptJs) + ' ' + (Q $out) + ' ' + (Q $install)) $Root '' (@('ELECTRON_RUN_AS_NODE=1') + $extra) 60000
    $j1 = Read-DshJsonFile (Join-Path $out 'node-result.json')
    $j2 = Read-DshJsonFile (Join-Path $out 'electron-node-result.json')
    $ok = (-not $r1.timedOut -and $r1.exitCode -eq 0 -and $j1.ok -and -not $r2.timedOut -and $r2.exitCode -eq 0 -and $j2.ok)
    Save-StepResult $Root 'node' $ok ("node=" + $j1.ok + " electronNode=" + $j2.ok + " koffiDir=" + [string]$koffiDir) @{ nodeRun = $r1; electronRun = $r2; node = $j1; electron = $j2 }
}

function Do-python {
    $install = $script:InstallDir
    $out = Join-Path $Root 'out'
    foreach ($f in @('py-ready.flag', 'py-done.flag', 'py-result.json')) {
        $fp = Join-Path $out $f
        if (Test-Path $fp) { Remove-Item $fp -Force }
    }
    $pyExe = Join-Path $install 'resources\runtime\primary-runtime\dependencies\python\python.exe'
    $pyScript = Join-Path $Root 'py_probe.py'
    $kitDir = Join-Path $Root 'kit'
    $argStr = '-I -B ' + (Q $pyScript) + ' ' + (Q $out) + ' ' + (Q $kitDir) + ' ' + (Q $install)
    $env = Env-Clean $Root '' @()
    $cpid = [DshHpNs.DshHp]::Start($pyExe, $argStr, $Root, $env, $true)
    $deadline = (Get-Date).AddSeconds(120)
    while (-not (Test-Path (Join-Path $out 'py-ready.flag')) -and (Get-Date) -lt $deadline) {
        $pk = [DshHpNs.DshHp]::Peek([int]$cpid)
        if ($pk[0] -eq '1') { break }
        Start-Sleep -Milliseconds 200
    }
    $mods = @([DshHpNs.DshHp]::ModulesOf([int]$cpid))
    $ucrt = Test-UcrtFromDir $mods $install
    $kex = @(Find-KexModules $mods)
    $kitMods = @($mods | Where-Object { $_ -like '*\win7fixups.dll' })
    $fin = [DshHpNs.DshHp]::Finish([int]$cpid, 180000)
    $exitCode = [int]$fin[1]
    $j = $null
    if (Test-Path (Join-Path $out 'py-result.json')) { $j = Read-DshJsonFile (Join-Path $out 'py-result.json') }
    $instLow = ($install + '\').ToLowerInvariant()
    $kitOk = $false
    foreach ($km in $kitMods) { if ($km.ToLowerInvariant().StartsWith($instLow)) { $kitOk = $true } }
    $ok = ($fin[0] -ne '1' -and $exitCode -eq 0 -and $j -ne $null -and $kitOk -and $ucrt.count -gt 0 -and $ucrt.bad.Count -eq 0 -and $kex.Count -eq 0)
    Save-StepResult $Root 'python' $ok ("exit=" + $exitCode + " ucrtFromInstall=" + ($ucrt.bad.Count -eq 0 -and $ucrt.count -gt 0) + " kitLoaded=" + $kitOk) @{ py = $j; ucrt = $ucrt; kitModules = $kitMods; stdout = $fin[2]; stderr = $fin[3] }
}

function Do-pwsh {
    $install = $script:InstallDir
    $out = Join-Path $Root 'out'
    $fp = Join-Path $out 'pwsh-result.json'
    if (Test-Path $fp) { Remove-Item $fp -Force }
    $pwshExe = Join-Path $install 'resources\runtime\pwsh\pwsh.exe'
    $scriptPath = Join-Path $Root 'pwsh_probe.ps1'
    $r = Invoke-RunWait $pwshExe ('-NoLogo -NoProfile -NonInteractive -File ' + (Q $scriptPath) + ' ' + (Q $out) + ' ' + (Q $install)) $Root '' @() 90000
    $j = $null
    if (Test-Path $fp) { $j = Read-DshJsonFile $fp }
    $ok = (-not $r.timedOut -and $r.exitCode -eq 0 -and $j -ne $null -and $j.ok -eq $true)
    Save-StepResult $Root 'pwsh' $ok ("exit=" + $r.exitCode + " pwshOk=" + ($j -ne $null -and $j.ok)) @{ run = $r; pwsh = $j }
}

function Do-posix {
    $install = $script:InstallDir
    $posix = Join-Path $install 'resources\runtime\posix'
    $bash = Join-Path $posix 'usr\bin\bash.exe'
    $git = Join-Path $posix 'cmd\git.exe'
    $out = Join-Path $Root 'out'
    $rootFw = $Root -replace '\\', '/'

    $shBody = @"
export PATH=/usr/bin:/bin:/ucrt64/bin:/cmd:`$PATH
echo `$BASH_VERSION > "$rootFw/out/bash_ver.txt"
printf 'beta\nalpha\ngamma\n' > "$rootFw/tmp/posix_in.txt"
sort "$rootFw/tmp/posix_in.txt" | head -n 2 | tr '\n' ' ' > "$rootFw/out/posix_pipe.txt"
awk 'BEGIN{print 6*7}' > "$rootFw/out/awk_out.txt"
sed -n 's/alpha/ALPHA/p' "$rootFw/tmp/posix_in.txt" > "$rootFw/out/sed_out.txt"
grep -c 'gamma' "$rootFw/tmp/posix_in.txt" > "$rootFw/out/grep_out.txt"
git --version > "$rootFw/out/git_ver.txt"
base64 --version > "$rootFw/out/base64_ver.txt"
sha256sum --version > "$rootFw/out/sha256sum_ver.txt"
printf 'win7-posix' | base64 > "$rootFw/out/base64_out.txt"
printf 'win7-posix' | sha256sum | cut -d' ' -f1 > "$rootFw/out/sha256_out.txt"
"@
    $shPath = Join-Path $Root 'posix_probe.sh'
    [IO.File]::WriteAllText($shPath, ($shBody -replace "`r`n", "`n"), (New-Object System.Text.UTF8Encoding($false)))

    $rb = Invoke-RunWait $bash ('--noprofile --norc ' + (Q (($shPath -replace '\\', '/')))) $Root '' @() 60000
    $pipeTxt = ''; $bashVer = ''; $awkTxt = ''; $sedTxt = ''; $grepTxt = ''
    $base64Ver = ''; $sha256Ver = ''; $b64Txt = ''; $shaTxt = ''
    if (Test-Path "$out\bash_ver.txt") { $bashVer = ([IO.File]::ReadAllText("$out\bash_ver.txt")).Trim() }
    if (Test-Path "$out\posix_pipe.txt") { $pipeTxt = ([IO.File]::ReadAllText("$out\posix_pipe.txt")).Trim() }
    if (Test-Path "$out\awk_out.txt") { $awkTxt = ([IO.File]::ReadAllText("$out\awk_out.txt")).Trim() }
    if (Test-Path "$out\sed_out.txt") { $sedTxt = ([IO.File]::ReadAllText("$out\sed_out.txt")).Trim() }
    if (Test-Path "$out\grep_out.txt") { $grepTxt = ([IO.File]::ReadAllText("$out\grep_out.txt")).Trim() }
    if (Test-Path "$out\base64_ver.txt") { $base64Ver = ([IO.File]::ReadAllText("$out\base64_ver.txt")).Trim() }
    if (Test-Path "$out\sha256sum_ver.txt") { $sha256Ver = ([IO.File]::ReadAllText("$out\sha256sum_ver.txt")).Trim() }
    if (Test-Path "$out\base64_out.txt") { $b64Txt = ([IO.File]::ReadAllText("$out\base64_out.txt")).Trim() }
    if (Test-Path "$out\sha256_out.txt") { $shaTxt = ([IO.File]::ReadAllText("$out\sha256_out.txt")).Trim() }
    $bashOk = (-not $rb.timedOut -and $rb.exitCode -eq 0 -and $bashVer.StartsWith('5.3') -and $pipeTxt -eq 'alpha beta' -and $awkTxt -eq '42' -and $sedTxt -eq 'ALPHA' -and $grepTxt -eq '1' -and $base64Ver.StartsWith('base64 (GNU coreutils) 9.0') -and $sha256Ver.StartsWith('sha256sum (GNU coreutils) 9.0') -and $b64Txt -eq 'd2luNy1wb3NpeA==' -and $shaTxt -eq '43463375e710cb392172b2be2743d2e74bd3adf0b02d80bc70e9d30be3207a70')

    $repo = Join-Path $Root 'git-repo'
    if (Test-Path $repo) { Remove-Item $repo -Recurse -Force -ErrorAction SilentlyContinue }
    New-Item -ItemType Directory -Path $repo -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $repo 'a.txt'), "hello git`n")
    $posixPath = ($posix + '\usr\bin;' + $posix + '\mingw64\bin;' + $posix + '\cmd')
    $g1 = Invoke-RunWait $git (('init ' + (Q $repo))) $Root $posixPath @() 60000
    $g2 = Invoke-RunWait $git (('-C ' + (Q $repo) + ' add a.txt')) $Root $posixPath @() 60000
    $g3 = Invoke-RunWait $git (('-C ' + (Q $repo) + ' -c user.name=Probe -c user.email=probe@local commit -m init')) $Root $posixPath @() 60000
    $g4 = Invoke-RunWait $git (('-C ' + (Q $repo) + ' log --oneline -1')) $Root $posixPath @() 60000
    $gitOk = ($g1.exitCode -eq 0 -and $g2.exitCode -eq 0 -and $g3.exitCode -eq 0 -and $g4.exitCode -eq 0 -and $g4.stdout.Trim().Length -gt 3)

    Save-StepResult $Root 'posix' ($bashOk -and $gitOk) ("bash=" + $bashOk + " ver=" + $bashVer + " git=" + $gitOk + " base64=" + $base64Ver + " sha256sum=" + $sha256Ver) @{ bashRun = $rb; pipe = $pipeTxt; awk = $awkTxt; sed = $sedTxt; base64Ver = $base64Ver; sha256Ver = $sha256Ver; b64 = $b64Txt; sha = $shaTxt; gitInit = $g1; gitCommit = $g3; gitLog = $g4.stdout }
}

function Do-office {
    $install = $script:InstallDir
    $out = Join-Path $Root 'out'
    $nodeExe = Join-Path $install 'resources\runtime\primary-runtime\dependencies\node\bin\node.exe'
    $cliJs = $null
    $dirs = Get-ChildItem (Join-Path $install 'resources\app.asar.unpacked') -Recurse -Filter 'cli.js' -ErrorAction SilentlyContinue
    foreach ($d in $dirs) {
        if ($d.FullName -like '*libreoffice-kit\lib\cli.js') { $cliJs = $d.FullName; break }
    }
    if (-not $cliJs) {
        Save-StepResult $Root 'office' $false 'libreoffice-kit lib/cli.js not found in app.asar.unpacked' $null
        return
    }
    $cap = Invoke-RunWait $nodeExe ((Q $cliJs) + ' capabilities --json') $Root '' @() 120000
    $docx = Join-Path $Root 'in\sample.docx'
    $pdf = Join-Path $out 'sample.pdf'
    if (Test-Path $pdf) { Remove-Item $pdf -Force }
    if (-not (Test-Path $docx)) {
        Save-StepResult $Root 'office' $false 'sample.docx fixture missing (run python step first)' @{ cli = $cliJs; cap = $cap }
        return
    }
    $conv = Invoke-RunWait $nodeExe ((Q $cliJs) + ' convert --input ' + (Q $docx) + ' --output ' + (Q $pdf)) $Root '' @() 300000
    $pdfOk = $false
    $pdfBytes = 0
    if (Test-Path $pdf) {
        $b = [IO.File]::ReadAllBytes($pdf)
        $pdfBytes = $b.Length
        if ($b.Length -gt 1000 -and $b[0] -eq 0x25 -and $b[1] -eq 0x50 -and $b[2] -eq 0x44 -and $b[3] -eq 0x46) { $pdfOk = $true }
    }
    $ok = (-not $cap.timedOut -and $cap.exitCode -eq 0 -and -not $conv.timedOut -and $conv.exitCode -eq 0 -and $pdfOk)
    Save-StepResult $Root 'office' $ok ("capabilitiesExit=" + $cap.exitCode + " convertExit=" + $conv.exitCode + " pdfBytes=" + $pdfBytes) @{ cap = $cap; conv = $conv; cli = $cliJs }
}

function Do-terminal {
    $install = $script:InstallDir
    $out = Join-Path $Root 'out'
    $mainExe = Join-Path $install 'DeepSeek Harness Win7.exe'
    $scriptPath = Join-Path $Root 'terminal_probe.mjs'
    $fp = Join-Path $out 'terminal-result.json'
    if (Test-Path $fp) { Remove-Item $fp -Force }
    $r = Invoke-RunWait $mainExe ((Q $scriptPath) + ' ' + (Q $install) + ' ' + (Q (Join-Path $Root 'tmp')) + ' ' + (Q $out)) $Root '' @('ELECTRON_RUN_AS_NODE=1') 90000
    $j = $null
    if (Test-Path $fp) { $j = Read-DshJsonFile $fp }
    $ok = (-not $r.timedOut -and $r.exitCode -eq 0 -and $j -ne $null -and $j.ok -eq $true)
    Save-StepResult $Root 'terminal' $ok ("exit=" + $r.exitCode + " termOk=" + ($j -ne $null -and $j.ok)) @{ run = $r; terminal = $j }
}

function Do-sandbox0 {
    $install = $script:InstallDir
    $out = Join-Path $Root 'out'
    $mainExe = Join-Path $install 'DeepSeek Harness Win7.exe'
    $scriptPath = Join-Path $Root 'sandbox_probe.mjs'
    $fp = Join-Path $out 'sandbox-result.json'
    if (Test-Path $fp) { Remove-Item $fp -Force }
    $r = Invoke-RunWait $mainExe ((Q $scriptPath) + ' ' + (Q $install) + ' ' + (Q (Join-Path $Root 'sandbox-work')) + ' ' + (Q $out)) $Root '' @('ELECTRON_RUN_AS_NODE=1') 120000
    $j = $null
    if (Test-Path $fp) { $j = Read-DshJsonFile $fp }
    $ok = (-not $r.timedOut -and $r.exitCode -eq 0 -and $j -ne $null -and $j.ok -eq $true)
    Save-StepResult $Root 'sandbox0' $ok ("exit=" + $r.exitCode + " sandboxOk=" + ($j -ne $null -and $j.ok)) @{ run = $r; sandbox = $j }
}

function Do-cli {
    $install = $script:InstallDir
    $dshCmd = Join-Path $install 'dsh.cmd'
    $ifNotRoot = Join-Path $install 'resources\runtime\cli\bin\dsh.cmd'
    if (-not (Test-Path $dshCmd)) { $dshCmd = $ifNotRoot }
    $cmdExe = 'C:\Windows\System32\cmd.exe'
    $r1 = Invoke-RunWait $cmdExe ('/d /s /c ""' + $dshCmd + '" --version"') $Root '' @() 90000
    $r2 = Invoke-RunWait $cmdExe ('/d /s /c ""' + $dshCmd + '" web --help"') $Root '' @() 90000
    $helpOk = ($r2.stdout -match '--no-open' -and $r2.stdout -match '--port')
    $ok = (-not $r1.timedOut -and $r1.exitCode -eq 0 -and -not $r2.timedOut -and $r2.exitCode -eq 0 -and $helpOk)
    Save-StepResult $Root 'cli' $ok ("versionExit=" + $r1.exitCode + " webHelpExit=" + $r2.exitCode + " flagsFound=" + $helpOk) @{ versionOut = $r1.stdout; versionErr = $r1.stderr; webHelpOut = $r2.stdout; webHelpErr = $r2.stderr; dshCmd = $dshCmd }
}

function Do-web {
    $install = $script:InstallDir
    $dshCmd = Join-Path $install 'dsh.cmd'
    if (-not (Test-Path $dshCmd)) { $dshCmd = Join-Path $install 'resources\runtime\cli\bin\dsh.cmd' }
    $cmdExe = 'C:\Windows\System32\cmd.exe'

    $listener = New-Object System.Net.Sockets.TcpListener([Net.IPAddress]::Parse('127.0.0.1'), 0)
    $listener.Start()
    $port = $listener.LocalEndpoint.Port
    $listener.Stop()

    $extraEnv = @(
        ('DSH_HOME=' + $Root + '\web-dsh-home'),
        ('DSH_WIN7_HOME=' + $Root + '\web-dsh-home'),
        ('DSH_WIN7_RESOURCES=' + (Join-Path $install 'resources'))
    )
    $env = Env-Clean $Root '' $extraEnv
    $argStr = '/d /s /c ""' + $dshCmd + '" web --no-open --host 127.0.0.1 --port ' + [string]$port + '"'
    $cpid = [DshHpNs.DshHp]::Start($cmdExe, $argStr, $Root, $env, $true)

    $deadline = (Get-Date).AddSeconds(120)
    $cookieJar = New-Object System.Net.CookieContainer
    $urlFound = ''
    $htmlOk = $false
    $htmlSnippet = ''
    $httpCode = 0
    $lastOut = ''
    $lastErr = ''
    $lastHttpErr = ''
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 1500
        $pk = [DshHpNs.DshHp]::Peek([int]$cpid)
        $lastOut = $pk[2]
        $lastErr = $pk[3]
        if ($pk[0] -eq '1') { break }
        $m = [regex]::Match($lastOut, 'https?://127\.0\.0\.1:' + [string]$port + '[^\s"''<>]*')
        if ($m.Success) { $urlFound = $m.Value }
        $baseUrl = 'http://127.0.0.1:' + [string]$port + '/'
        $tryUrls = @()
        if ($urlFound) { $tryUrls += $urlFound }
        $tryUrls += $baseUrl
        foreach ($tryUrl in $tryUrls) {
            $req = $null
            $resp = $null
            try {
                $req = [System.Net.HttpWebRequest]::Create($tryUrl)
                $req.Proxy = $null
                $req.CookieContainer = $cookieJar
                $req.AllowAutoRedirect = $true
                $req.MaximumAutomaticRedirections = 5
                $req.Method = 'GET'
                $req.Timeout = 5000
                $req.ReadWriteTimeout = 5000
                $req.KeepAlive = $false
                $req.UserAgent = 'dsh-win7-hostprobe'
                $resp = $req.GetResponse()
                $httpCode = [int]$resp.StatusCode
                $stream = $resp.GetResponseStream()
                $ms = New-Object System.IO.MemoryStream
                $buf = New-Object byte[] 8192
                $sw = [Diagnostics.Stopwatch]::StartNew()
                while ($sw.ElapsedMilliseconds -lt 10000 -and $ms.Length -lt 2097152) {
                    $n = $stream.Read($buf, 0, $buf.Length)
                    if ($n -le 0) { break }
                    $ms.Write($buf, 0, $n)
                }
                $bytes = $ms.ToArray()
                $ms.Dispose()
                $stream.Close()
                $resp.Close()
                $html = [Text.Encoding]::UTF8.GetString($bytes)
                if ($html -and $html.Length -gt 50 -and ($html -match '(?i)<html|<!doctype|<div|id="root"|assets/')) {
                    $htmlOk = $true
                    $htmlSnippet = $html.Substring(0, [Math]::Min(240, $html.Length))
                    break
                }
                $lastHttpErr = 'unexpected status=' + [string]$httpCode + ' len=' + [string]$html.Length + ' snippet=' + $html.Substring(0, [Math]::Min(120, $html.Length))
            } catch [System.Net.WebException] {
                $we = $_.Exception
                $httpCode = -1
                $lastHttpErr = 'WebException status=' + [string]$we.Status + ' msg=' + $we.Message
                if ($we.Response -ne $null) {
                    try { $httpCode = [int]$we.Response.StatusCode; $we.Response.Close() } catch {}
                }
            } catch {
                $httpCode = -1
                $lastHttpErr = $_.Exception.ToString()
            }
            if ($lastHttpErr) { Start-Sleep -Milliseconds 300 }
        }
        if ($htmlOk) { break }
    }

    $procs = Get-WmiObject Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine -like ('*' + $Root + '\web-dsh-home*') }
    $procsFromInstall = @()
    foreach ($w in $procs) {
        if ($w.ExecutablePath -and $w.ExecutablePath.ToLowerInvariant().StartsWith(($install.ToLowerInvariant() + '\'))) { $procsFromInstall += $w.ProcessId }
    }
    # Also include main exe processes started with our isolated DSH_HOME (host spawns via node/electron paths).
    $hostProcs = Get-WmiObject Win32_Process -Filter "Name = 'DeepSeek Harness Win7.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.ToLowerInvariant().StartsWith(($install.ToLowerInvariant() + '\')) }
    $allPids = @($cpid) + @($procsFromInstall) + @($hostProcs | ForEach-Object { [int]$_.ProcessId }) | Select-Object -Unique

    foreach ($p in $allPids) {
        try { $r = [DshHpNs.DshHp]::Start('C:\Windows\System32\taskkill.exe', ('/PID ' + [string]$p + ' /T /F'), $Root, $null, $false); [DshHpNs.DshHp]::Finish([int]$r, 15000) | Out-Null } catch {}
    }
    # Final sweep for any lingering web-server processes bound to our test DSH_HOME.
    Start-Sleep -Seconds 2
    $left = Get-WmiObject Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine -like ('*' + $Root + '\web-dsh-home*') -and $_.Name -ne 'powershell.exe' -and $_.Name -ne 'WmiPrvSE.exe' }
    foreach ($w in $left) { try { Stop-Process -Id $w.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }

    $ok = ($htmlOk -and $allPids.Count -gt 0)
    Save-StepResult $Root 'web' $ok ("http=" + $httpCode + " htmlOk=" + $htmlOk + " urlSeen=" + $urlFound) @{ url = $urlFound; htmlSnippet = $htmlSnippet; httpErr = $lastHttpErr; stdout = $lastOut; stderr = $lastErr; pids = $allPids }
}

function Do-gui {
    $outDir = Join-Path $Root 'out'
    $resFile = Join-Path $outDir 'gui-result.json'
    if (Test-Path $resFile) { Remove-Item $resFile -Force }
    $taskName = 'DSHWin7HostProbeGui_' + [string](Get-Random -Minimum 1000 -Maximum 999999)
    $guiScript = Join-Path $Root 'gui_launch.ps1'
    $cmdFile = Join-Path $Root 'gui-task.cmd'
    $psFull = 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe'
    $cmdBody = '@echo off' + "`r`n" + '"' + $psFull + '" -NoLogo -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $guiScript + '" -Root "' + $Root + '"' + "`r`n"
    [IO.File]::WriteAllText($cmdFile, $cmdBody, [Text.Encoding]::ASCII)
    $st = (Get-Date).AddMinutes(5).ToString('HH:mm:ss')
    $cArgs = '/Create /TN ' + $taskName + ' /TR "' + $cmdFile + '" /SC ONCE /ST ' + $st + ' /IT /F'
    $c = Start-Process -FilePath 'C:\Windows\System32\schtasks.exe' -ArgumentList $cArgs -Wait -PassThru -WindowStyle Hidden
    $createExit = $c.ExitCode
    $runExit = -1
    if ($createExit -eq 0) {
        $r = Start-Process -FilePath 'C:\Windows\System32\schtasks.exe' -ArgumentList ('/Run /TN ' + $taskName) -Wait -PassThru -WindowStyle Hidden
        $runExit = $r.ExitCode
    }

    $deadline = (Get-Date).AddSeconds(180)
    while (-not (Test-Path $resFile) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
    $d = Start-Process -FilePath 'C:\Windows\System32\schtasks.exe' -ArgumentList ('/Delete /TN ' + $taskName + ' /F') -Wait -PassThru -WindowStyle Hidden

    $j = $null
    if (Test-Path $resFile) {
        Start-Sleep -Seconds 3
        $j = Read-DshJsonFile $resFile
    }
    $ok = ($createExit -eq 0 -and $runExit -eq 0 -and $j -ne $null -and $j.ok -eq $true)
    $detail = if ($j) { $j.detail } else { "no gui-result.json (createExit=$createExit runExit=$runExit)" }
    Save-StepResult $Root 'gui' $ok $detail @{ createExit = $createExit; runExit = $runExit; result = $j }
}

function Do-uninstall {
    $target = $script:InstallDir
    Kill-UnderDir $target
    Start-Sleep -Seconds 2
    $unFile = Join-Path $Root 'out\uninstaller-path.txt'
    $un = ''
    if (Test-Path $unFile) { $un = ([IO.File]::ReadAllText($unFile)).Trim() }
    if (-not $un -or -not (Test-Path $un)) { $un = Join-Path $target 'Uninstall DeepSeek Harness Win7.exe' }
    $uExit = -1
    $uTimedOut = $false
    if (Test-Path $un) {
        $r = Invoke-RunWait $un '/S' $Root '' @() 120000
        $uExit = [int]$r.exitCode
        $uTimedOut = [bool]$r.timedOut
    }
    $exe = Join-Path $target 'DeepSeek Harness Win7.exe'
    $deadline = (Get-Date).AddSeconds(120)
    $regLeft = @()
    $exeGone = $false
    while ((Get-Date) -lt $deadline) {
        $regLeft = @()
        $sub = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue
        foreach ($k in $sub) {
            $p = Get-ItemProperty -LiteralPath $k.PSPath -ErrorAction SilentlyContinue
            if ($p -and (($p.InstallLocation -and $p.InstallLocation -like ('*' + $target + '*')) -or ($p.UninstallString -and $p.UninstallString -like ('*' + $target + '*')))) { $regLeft += $k.Name }
        }
        $exeGone = -not (Test-Path $exe)
        if ($exeGone -and $regLeft.Count -eq 0) { break }
        Start-Sleep -Milliseconds 500
    }
    $protoLeft = Test-Path 'HKCU:\Software\Classes\dsh-win7'
    $targetLeft = Test-Path $target
    $ok = (-not $uTimedOut -and $uExit -eq 0 -and $exeGone -and $regLeft.Count -eq 0)
    Save-StepResult $Root 'uninstall' $ok ("uninstallExit=" + $uExit + " mainExeGone=" + $exeGone + " regLeft=" + $regLeft.Count + " protocolKeyLeft=" + $protoLeft + " targetDirLeft=" + $targetLeft) @{ uninstallExit = $uExit; exeGone = $exeGone; regLeft = $regLeft; protocolKeyLeft = $protoLeft; targetDirLeft = $targetLeft }
}

$ALL = @('preconditions', 'install', 'kit-smoke', 'node', 'python', 'pwsh', 'posix', 'office', 'terminal', 'sandbox0', 'cli', 'web', 'gui', 'uninstall')

$selected = @()
if ($StepList) {
    $selected = $StepList.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ }
} elseif ($Step -eq 'all') {
    $selected = $ALL
} else {
    $selected = @($Step)
}

foreach ($s in $selected) {
    if ($ALL -notcontains $s) { Write-Output ('DSH_STEP_RESULT ' + $s + ' FAIL unknown-step'); $script:AnyFail = $true; continue }
    $fnName = 'Do-' + $s
    try {
        & $fnName
    } catch {
        Save-StepResult $Root $s $false ('EXCEPTION: ' + $_.Exception.Message) @{ stack = [string]$_.Exception.ToString(); position = [string]$_.InvocationInfo.PositionMessage; line = [string]$_.InvocationInfo.Line }
    }
    $resPath = Join-Path $Root ('results\' + $s + '.json')
    if (Test-Path $resPath) {
        $rj = Read-DshJsonFile $resPath
        if (-not $rj.ok) { $script:AnyFail = $true }
    } else {
        $script:AnyFail = $true
    }
}

if ($script:AnyFail) { exit 1 } else { exit 0 }
