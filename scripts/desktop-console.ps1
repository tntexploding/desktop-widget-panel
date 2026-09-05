param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('start', 'stop')]
    [string]$Action,

    [Parameter(Mandatory = $false)]
    [switch]$Hidden,

    [Parameter(Mandatory = $false)]
    [ValidateNotNullOrEmpty()]
    [string]$UserDataDirectory
)

$ErrorActionPreference = 'Stop'
$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$candidates = @(
    (Join-Path $projectRoot 'release\local-stable\win-unpacked\DesktopConsole.exe'),
    (Join-Path $projectRoot 'release\win-unpacked\DesktopConsole.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\DesktopConsole\DesktopConsole.exe')
)
$executable = $candidates |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
    Select-Object -First 1

if (-not $executable) {
    throw 'DesktopConsole executable was not found. Run npm run pack:stable or install the app first.'
}
$executable = [System.IO.Path]::GetFullPath($executable)

$commandArguments = @()
if ($UserDataDirectory) {
    if ($UserDataDirectory -notmatch '^[A-Za-z]:[\\/]') {
        throw 'UserDataDirectory must be an absolute local directory.'
    }
    $UserDataDirectory = [System.IO.Path]::GetFullPath($UserDataDirectory)
    if ($UserDataDirectory -eq [System.IO.Path]::GetPathRoot($UserDataDirectory)) {
        throw 'UserDataDirectory cannot be a drive root.'
    }
    $UserDataDirectory = $UserDataDirectory.TrimEnd('\', '/')
    $commandArguments += '--user-data-dir="' + $UserDataDirectory + '"'
}

function Get-DesktopConsoleMainProcess {
    # An isolated verification profile must not wait for a personal instance to exit.
    if ($UserDataDirectory) {
        $sessionPath = Join-Path $UserDataDirectory 'runtime-session.json'
        if (-not (Test-Path -LiteralPath $sessionPath -PathType Leaf)) {
            return @()
        }
        $session = Get-Content -LiteralPath $sessionPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if (-not $session.pid -or $session.pid -le 0) {
            return @()
        }
        $running = @(Get-Process -Id $session.pid -ErrorAction SilentlyContinue)
    } else {
        # Process paths remain readable where WMI/CIM queries are unavailable.
        $running = @(Get-Process -Name DesktopConsole -ErrorAction SilentlyContinue)
    }
    @($running | Where-Object {
        $processPath = $_.Path
        $processPath -and @($candidates | Where-Object {
            [string]::Equals($_, $processPath, [System.StringComparison]::OrdinalIgnoreCase)
        }).Count -gt 0
    })
}

function Start-DesktopConsoleProcess {
    param([hashtable]$Options)

    # Electron attaches to the parent console before main-process JS runs.
    # Start-Process alone is insufficient: closing that console kills the app.
    # Set this before creation, and restore the caller's process environment.
    $previousNoAttach = [Environment]::GetEnvironmentVariable('ELECTRON_NO_ATTACH_CONSOLE', 'Process')
    try {
        [Environment]::SetEnvironmentVariable('ELECTRON_NO_ATTACH_CONSOLE', '1', 'Process')
        Start-Process @Options
    } finally {
        [Environment]::SetEnvironmentVariable('ELECTRON_NO_ATTACH_CONSOLE', $previousNoAttach, 'Process')
    }
}

# The resident start path must not wait or inherit console streams.
$processOptions = @{
    FilePath = $executable
    WorkingDirectory = $projectRoot
    WindowStyle = 'Hidden'
    PassThru = $true
}

if ($Action -eq 'stop') {
    $processOptions.ArgumentList = @($commandArguments) + '--shutdown'
    $controlProcess = Start-DesktopConsoleProcess -Options $processOptions
    if (-not $controlProcess.WaitForExit(15000)) {
        throw 'The shutdown request did not finish within 15 seconds.'
    }

    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
        if (@(Get-DesktopConsoleMainProcess).Count -eq 0) {
            Write-Host 'DesktopConsole stopped cleanly.'
            $controlProcess.Dispose()
            exit 0
        }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)

    if ($controlProcess.ExitCode -ne 0) {
        throw "The shutdown helper failed with exit code $($controlProcess.ExitCode), and the main process is still running."
    }
    throw 'The shutdown request completed, but the main process is still running.'
}

if ($Hidden) {
    $commandArguments += '--hidden'
}
if ($commandArguments.Count -gt 0) {
    $processOptions.ArgumentList = $commandArguments
}
$startedProcess = Start-DesktopConsoleProcess -Options $processOptions
Write-Host "DesktopConsole launched independently (PID $($startedProcess.Id)). You can close this terminal."
$startedProcess.Dispose()
exit 0
