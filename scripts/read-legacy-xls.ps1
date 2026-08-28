param(
    [Parameter(Mandatory = $true)]
    [string]$Path,

    [Parameter(Mandatory = $false)]
    [string]$SheetName = ""
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    throw "Workbook not found: $Path"
}

$connectionString = 'Provider=Microsoft.ACE.OLEDB.16.0;Data Source=' + $Path + ';Extended Properties="Excel 8.0;HDR=No;IMEX=1;ReadOnly=True";Mode=Read;'
$connection = New-Object System.Data.OleDb.OleDbConnection($connectionString)

try {
    $connection.Open()
    $schema = $connection.GetOleDbSchemaTable([System.Data.OleDb.OleDbSchemaGuid]::Tables, $null)
    $availableSheets = @(
        $schema.Rows |
            Where-Object { $_.TABLE_TYPE -eq 'TABLE' -and $_.TABLE_NAME -match '\$$' } |
            ForEach-Object { [string]$_.TABLE_NAME }
    )

    if ($availableSheets.Count -eq 0) {
        throw "No worksheet found in workbook"
    }

    $selectedSheet = $null
    if (-not [string]::IsNullOrWhiteSpace($SheetName)) {
        $expected = $SheetName.TrimEnd('$') + '$'
        $selectedSheet = $availableSheets | Where-Object { $_.Trim("'") -eq $expected } | Select-Object -First 1
        if (-not $selectedSheet) {
            throw "Worksheet not found: $SheetName"
        }
    } else {
        $selectedSheet = $availableSheets[0]
    }

    $command = $connection.CreateCommand()
    $command.CommandText = "SELECT * FROM [$selectedSheet]"
    $adapter = New-Object System.Data.OleDb.OleDbDataAdapter($command)
    $table = New-Object System.Data.DataTable
    [void]$adapter.Fill($table)

    $rows = @()
    foreach ($dataRow in $table.Rows) {
        $values = @()
        foreach ($value in $dataRow.ItemArray) {
            if ($value -is [DBNull]) {
                $values += ""
            } else {
                $values += [string]$value
            }
        }
        $rows += ,$values
    }

    [ordered]@{
        sheet = $selectedSheet.Trim("'").TrimEnd('$')
        rows = $rows
    } | ConvertTo-Json -Compress -Depth 8
} finally {
    if ($connection.State -ne [System.Data.ConnectionState]::Closed) {
        $connection.Close()
    }
    $connection.Dispose()
}
