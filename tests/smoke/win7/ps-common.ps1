# Shared helpers for bare Windows 7 SP1 (PowerShell 2.0 compatible, .NET 2.0/3.5/4.x compatible).
# Loaded via dot-sourcing from probe.ps1 and gui_launch.ps1.
Add-Type -AssemblyName System.Web.Extensions

$script:DshHpCs = @"
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

namespace DshHpNs
{
    public class ProcBox
    {
        public Process P;
        public StringBuilder Out = new StringBuilder();
        public StringBuilder Err = new StringBuilder();
    }

    public static class DshHp
    {
        private static Hashtable boxes = Hashtable.Synchronized(new Hashtable());

        public static int Start(string exe, string args, string workDir, string[] envPairs, bool redirect)
        {
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = exe;
            psi.Arguments = args ?? "";
            psi.WorkingDirectory = (workDir != null && workDir.Length > 0) ? workDir : @"C:\Windows\System32";
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            if (envPairs != null)
            {
                psi.EnvironmentVariables.Clear();
                for (int i = 0; i < envPairs.Length; i++)
                {
                    string pair = envPairs[i];
                    int eq = pair.IndexOf('=');
                    if (eq > 0) psi.EnvironmentVariables[pair.Substring(0, eq)] = pair.Substring(eq + 1);
                }
            }
            ProcBox box = new ProcBox();
            if (redirect)
            {
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
            }
            Process p = new Process();
            p.StartInfo = psi;
            box.P = p;
            if (redirect)
            {
                p.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (e.Data != null) lock (box.Out) box.Out.AppendLine(e.Data);
                };
                p.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (e.Data != null) lock (box.Err) box.Err.AppendLine(e.Data);
                };
            }
            p.Start();
            if (redirect) { p.BeginOutputReadLine(); p.BeginErrorReadLine(); }
            boxes[p.Id] = box;
            return p.Id;
        }

        public static string[] Peek(int pid)
        {
            ProcBox box = (ProcBox)boxes[pid];
            if (box == null) return new string[] { "1", "no-box", "", "" };
            string o, e;
            lock (box.Out) o = box.Out.ToString();
            lock (box.Err) e = box.Err.ToString();
            bool exited = box.P.HasExited;
            return new string[] { exited ? "1" : "0", exited ? box.P.ExitCode.ToString() : "", o, e };
        }

        public static string[] Finish(int pid, int timeoutMs)
        {
            ProcBox box = (ProcBox)boxes[pid];
            if (box == null) return new string[] { "1", "-999", "", "missing process box" };
            Process p = box.P;
            bool ok = p.WaitForExit(timeoutMs);
            bool timedOut = !ok;
            if (!ok)
            {
                try
                {
                    ProcessStartInfo kpsi = new ProcessStartInfo("taskkill.exe", "/PID " + pid + " /T /F");
                    kpsi.UseShellExecute = false;
                    kpsi.CreateNoWindow = true;
                    Process kp = Process.Start(kpsi);
                    kp.WaitForExit(10000);
                    kp.Dispose();
                }
                catch { }
                p.WaitForExit(10000);
            }
            else
            {
                try { p.WaitForExit(); } catch { }
            }
            string o, e;
            lock (box.Out) o = box.Out.ToString();
            lock (box.Err) e = box.Err.ToString();
            int code = -999;
            try { code = p.ExitCode; } catch { }
            p.Dispose();
            boxes.Remove(pid);
            return new string[] { timedOut ? "1" : "0", code.ToString(), o, e };
        }

        public static string[] ModulesOf(int pid)
        {
            List<string> list = new List<string>();
            try
            {
                Process p = Process.GetProcessById(pid);
                foreach (ProcessModule m in p.Modules)
                {
                    try { list.Add(m.FileName); } catch { }
                }
                p.Dispose();
            }
            catch { }
            return list.ToArray();
        }

        public static bool Responding(int pid)
        {
            try { Process p = Process.GetProcessById(pid); bool r = p.Responding; p.Dispose(); return r; }
            catch { return false; }
        }

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lparam);
        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lparam);

        public static string[] WindowsOf(int[] pids)
        {
            List<string> wanted = new List<string>();
            foreach (int p in pids) wanted.Add(p.ToString());
            List<string> found = new List<string>();
            EnumWindows(delegate(IntPtr hWnd, IntPtr lparam)
            {
                if (!IsWindowVisible(hWnd)) return true;
                uint wp = 0;
                GetWindowThreadProcessId(hWnd, out wp);
                if (wanted.Contains(wp.ToString()))
                {
                    StringBuilder t = new StringBuilder(512);
                    StringBuilder c = new StringBuilder(256);
                    GetWindowText(hWnd, t, 512);
                    GetClassName(hWnd, c, 256);
                    found.Add(c.ToString() + "|" + t.ToString() + "|" + hWnd.ToInt64().ToString());
                }
                return true;
            }, IntPtr.Zero);
            return found.ToArray();
        }
    }
}
"@

Add-Type -TypeDefinition $script:DshHpCs -ReferencedAssemblies @('System.dll') -ErrorAction Stop

$script:DshJsonLeafSer = New-Object System.Web.Script.Serialization.JavaScriptSerializer

function ConvertTo-DshJsonValue($v) {
    if ($null -eq $v) { return 'null' }
    if ($v -is [string] -or $v -is [char]) { return $script:DshJsonLeafSer.Serialize([string]$v) }
    if ($v -is [bool]) { if ($v) { return 'true' } else { return 'false' } }
    if ($v -is [DateTime]) { return $script:DshJsonLeafSer.Serialize($v.ToString('o')) }
    if ($v -is [ValueType]) { return $v.ToString([System.Globalization.CultureInfo]::InvariantCulture) }
    if ($v -is [System.Collections.IDictionary]) {
        $parts = New-Object System.Collections.ArrayList
        foreach ($k in $v.Keys) {
            $keyJson = $script:DshJsonLeafSer.Serialize([string]$k)
            $valJson = ConvertTo-DshJsonValue $v[$k]
            [void]$parts.Add($keyJson + ':' + $valJson)
        }
        return '{' + ($parts -join ',') + '}'
    }
    if ($v -is [System.Collections.IEnumerable]) {
        $items = New-Object System.Collections.ArrayList
        foreach ($item in $v) { [void]$items.Add((ConvertTo-DshJsonValue $item)) }
        return '[' + ($items -join ',') + ']'
    }
    return $script:DshJsonLeafSer.Serialize([string]$v)
}

function ConvertTo-DshJson($obj) {
    return (ConvertTo-DshJsonValue $obj)
}

function Read-DshJsonFile($path) {
    $ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
    $ser.MaxJsonLength = 10485760
    $txt = [System.IO.File]::ReadAllText($path, (New-Object System.Text.UTF8Encoding($false)))
    return $ser.DeserializeObject($txt)
}

function Write-DshJsonFile($path, $obj) {
    $enc = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($path, (ConvertTo-DshJson $obj), $enc)
}

function Q($s) { return '"' + $s + '"' }

function Env-Clean($root, $pathExtra, $extraPairs) {
    $p = 'C:\Windows\System32;C:\Windows'
    if ($pathExtra -and $pathExtra.Length -gt 0) { $p = $pathExtra + ';' + $p }
    $pairs = @(
        ('PATH=' + $p),
        'SystemRoot=C:\Windows',
        'windir=C:\Windows',
        'SystemDrive=C:',
        'COMSPEC=C:\Windows\System32\cmd.exe',
        'PATHEXT=.COM;.EXE;.BAT;.CMD',
        'ProgramFiles=C:\Program Files',
        'ProgramFiles(x86)=C:\Program Files (x86)',
        'CommonProgramFiles=C:\Program Files\Common Files',
        ('TEMP=' + $root + '\tmp'),
        ('TMP=' + $root + '\tmp'),
        ('USERPROFILE=' + $root + '\home'),
        ('HOME=' + $root + '\home'),
        ('APPDATA=' + $root + '\appdata'),
        ('LOCALAPPDATA=' + $root + '\localappdata')
    )
    if ($extraPairs) { $pairs = $pairs + $extraPairs }
    return $pairs
}

function Find-KexModules($mods) {
    $bad = @()
    foreach ($m in $mods) {
        if ($m -match '(?i)kexdll|verifier\.dll|vfbasics|kxcryp|kexbase|pykex|kxgui') { $bad += $m }
    }
    return $bad
}

function Test-UcrtFromDir($mods, $dirPrefix) {
    $ucrt = @()
    foreach ($m in $mods) { if ($m -match '(?i)\\ucrtbase\.dll$') { $ucrt += $m } }
    $bad = @()
    $prefix = $dirPrefix.TrimEnd('\') + '\'
    foreach ($u in $ucrt) { if (-not $u.ToLowerInvariant().StartsWith($prefix.ToLowerInvariant())) { $bad += $u } }
    return @{ count = $ucrt.Count; bad = $bad; all = $ucrt }
}

function Save-StepResult($root, $name, $ok, $detail, $extra) {
    $dir = Join-Path $root 'results'
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $obj = @{ name = $name; ok = [bool]$ok; detail = $detail; time = (Get-Date).ToString('o') }
    if ($extra) { $obj.extra = $extra }
    Write-DshJsonFile (Join-Path $dir ($name + '.json')) $obj
    $mark = 'FAIL'; if ($ok) { $mark = 'PASS' }
    Write-Output ('DSH_STEP_RESULT ' + $name + ' ' + $mark + ' ' + $detail)
}
