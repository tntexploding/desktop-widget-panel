param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('start', 'stop')]
    [string]$Action,

    [Parameter(Mandatory = $false)]
    [switch]$Hidden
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

function Get-DesktopConsoleMainProcess {
    # Process paths remain readable on machines where WMI/CIM queries are unavailable.
    @(Get-Process -Name DesktopConsole -ErrorAction SilentlyContinue |
        Where-Object {
            $processPath = $_.Path
            $processPath -and @($candidates | Where-Object {
                [string]::Equals($_, $processPath, [System.StringComparison]::OrdinalIgnoreCase)
            }).Count -gt 0
        })
}

if ($Action -eq 'stop') {
    $controlProcess = Start-Process `
        -FilePath $executable `
        -ArgumentList '--shutdown' `
        -WindowStyle Hidden `
        -WorkingDirectory $projectRoot `
        -PassThru
    if (-not $controlProcess.WaitForExit(15000)) {
        throw 'The shutdown request did not finish within 15 seconds.'
    }

    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
        if (@(Get-DesktopConsoleMainProcess).Count -eq 0) {
            Write-Host 'DesktopConsole stopped cleanly.'
            exit 0
        }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)

    if ($controlProcess.ExitCode -ne 0) {
        throw "The shutdown helper failed with exit code $($controlProcess.ExitCode), and the main process is still running."
    }
    throw 'The shutdown request completed, but the main process is still running.'
}

$startArguments = @()
if ($Hidden) {
    $startArguments += '--hidden'
}

$startOptions = @{
    FilePath = $executable
    WorkingDirectory = $projectRoot
}
if ($startArguments.Count -gt 0) {
    Start-Process @startOptions -ArgumentList $startArguments
} else {
    Start-Process @startOptions
}
Write-Host 'DesktopConsole started. An existing instance will show its current panel.'
