# Executed by bundled portable PowerShell 7.2.24 on target Win7:
#   pwsh.exe -NoLogo -NoProfile -NonInteractive -File pwsh_probe.ps1 <outDir> <installDir>
param([string]$OutDir, [string]$InstallDir)
$ErrorActionPreference = 'Stop'
try {
    [Console]::OutputEncoding = [System.Text.Encoding]::GetEncoding(65001)
    $OutputEncoding = [Console]::OutputEncoding
    $ver = $PSVersionTable.PSVersion.ToString()
    if ($ver -ne '7.2.24') { throw "unexpected pwsh version $ver" }
    $j = @{ a = 1; text = 'utf8-ok' } | ConvertTo-Json -Compress
    $self = (Get-Location).ProviderPath
    $mods = @([Diagnostics.Process]::GetCurrentProcess().Modules | ForEach-Object { $_.FileName })
    $ucrt = @($mods | Where-Object { $_ -like '*\ucrtbase.dll' })
    $instPrefix = $InstallDir.TrimEnd('\') + '\'
    foreach ($u in $ucrt) {
        if (-not $u.ToLowerInvariant().StartsWith($instPrefix.ToLowerInvariant())) {
            throw "ucrtbase loaded from outside install dir: $u"
        }
    }
    if ($ucrt.Count -eq 0) { throw 'ucrtbase.dll not found in loaded modules' }
    $kex = @($mods | Where-Object { $_ -match '(?i)kexdll|verifier\.dll|vfbasics|kxcryp|kexbase|pykex|kxgui' })
    if ($kex.Count -gt 0) { throw ("VxKex/verifier modules injected into bundled pwsh: " + ($kex -join ', ')) }
    $res = @{ ok = $true; version = $ver; pid = $PID; ucrt = $ucrt; kexModules = $kex; json = $j }
    [IO.File]::WriteAllText((Join-Path $OutDir 'pwsh-result.json'), ($res | ConvertTo-Json -Compress -Depth 4), (New-Object System.Text.UTF8Encoding($false)))
    Write-Output "PWSH_PROBE_OK $ver"
    exit 0
} catch {
    $res = @{ ok = $false; error = $_.Exception.Message }
    [IO.File]::WriteAllText((Join-Path $OutDir 'pwsh-result.json'), ($res | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding($false)))
    Write-Error $_.Exception.Message
    exit 1
}
