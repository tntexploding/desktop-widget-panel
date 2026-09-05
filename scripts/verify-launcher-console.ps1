param([Parameter(Mandatory = $true)][string]$CaseFile)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class LauncherConsoleProbe {
    [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
    [DllImport("kernel32.dll")] public static extern uint GetConsoleProcessList([Out] uint[] ids, uint length);
}
'@
$case = Get-Content -LiteralPath $CaseFile -Raw -Encoding UTF8 | ConvertFrom-Json
Set-Location -LiteralPath $case.root
$env:DESKTOP_CONSOLE_CONFIG = Join-Path $case.profile 'personal-config.json'
$env:DESKTOP_CONSOLE_BRIEF_WRITE_TOKEN = ''
$env:VITE_DEV_SERVER_URL = ''
$env:ELECTRON_RUN_AS_NODE = ''
$env:NODE_OPTIONS = ''
# The launcher must supply the opt-out itself, even when absent in the caller.
$env:ELECTRON_NO_ATTACH_CONSOLE = ''
$consoleHosts = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $PID" |
    Where-Object { $_.Name -in @('conhost.exe', 'OpenConsole.exe') } |
    Select-Object -ExpandProperty ProcessId)
$marker = @{
    pid = $PID
    console = [LauncherConsoleProbe]::GetConsoleWindow().ToInt64()
    consoleHosts = $consoleHosts
    exitCode = $null
}
try {
    $arguments = @('-UserDataDirectory', $case.profile)
    if ($case.hidden -and $case.action -eq 'start') { $arguments += '-Hidden' }
    if ($case.kind -eq 'npm') {
        & npm.cmd $case.action -- @arguments
    } elseif ($case.action -eq 'start') {
        & (Join-Path $case.root 'Start-DesktopConsole.cmd') @arguments
    } else {
        & (Join-Path $case.root 'Stop-DesktopConsole.cmd') @arguments
    }
    $marker.exitCode = $LASTEXITCODE
    if ($case.action -eq 'start' -and $marker.exitCode -eq 0) {
        $sessionPath = Join-Path $case.profile 'runtime-session.json'
        $deadline = [DateTime]::UtcNow.AddSeconds(10)
        while (-not (Test-Path -LiteralPath $sessionPath)) {
            if ([DateTime]::UtcNow -ge $deadline) { throw 'No app session marker' }
            Start-Sleep -Milliseconds 100
        }
        $session = Get-Content -LiteralPath $sessionPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $marker.appPid = $session.pid
        Start-Sleep -Milliseconds 1500
        $clients = New-Object uint32[] 256
        $count = [LauncherConsoleProbe]::GetConsoleProcessList($clients, $clients.Length)
        if ($count -eq 0 -or $count -gt $clients.Length) { throw 'Cannot inspect the real console process list' }
        $marker.consoleClients = @($clients[0..($count - 1)])
    }
} catch {
    $marker.error = $_.Exception.Message
    $marker.exitCode = 1
}
[IO.File]::WriteAllText($case.marker, ($marker | ConvertTo-Json))
exit $marker.exitCode
