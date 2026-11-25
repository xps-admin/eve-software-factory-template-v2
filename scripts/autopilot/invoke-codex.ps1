$ErrorActionPreference = 'Stop'
$codexArguments = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
if ($codexArguments.Count -lt 1 -or ($codexArguments | Where-Object { $_ -isnot [string] })) {
    throw 'CODEX_ARGUMENTS_INVALID'
}
$taskIdPattern = '^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$'
$readOnly = (
    ($codexArguments.Count -eq 1 -and $codexArguments[0] -eq '--version') -or
    ($codexArguments.Count -eq 2 -and ($codexArguments -join ' ') -eq 'login status') -or
    ($codexArguments.Count -eq 5 -and ($codexArguments -join ' ') -eq 'cloud list --json --limit 20') -or
    ($codexArguments.Count -eq 3 -and $codexArguments[0] -eq 'cloud' -and $codexArguments[1] -eq 'status' -and $codexArguments[2] -match $taskIdPattern) -or
    ($codexArguments.Count -eq 5 -and $codexArguments[0] -eq 'cloud' -and $codexArguments[1] -eq 'diff' -and $codexArguments[2] -match $taskIdPattern -and $codexArguments[3] -eq '--attempt' -and $codexArguments[4] -eq '1')
)
$submit = (
    $codexArguments.Count -eq 9 -and
    $codexArguments[0] -eq 'cloud' -and $codexArguments[1] -eq 'exec' -and
    $codexArguments[2] -eq '--env' -and $codexArguments[3] -match $taskIdPattern -and
    $codexArguments[4] -eq '--branch' -and $codexArguments[5] -eq 'main' -and
    $codexArguments[6] -eq '--attempts' -and $codexArguments[7] -eq '1' -and
    $codexArguments[8].StartsWith('Mission: ') -and $codexArguments[8].Length -le 32000
)
if (-not ($readOnly -or $submit)) {
    throw 'UNSUPPORTED_CODEX_COMMAND'
}
$codexCommand = Get-Command codex -CommandType ExternalScript -ErrorAction Stop
if (-not $codexCommand.Source.EndsWith('.ps1', [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'VERIFIED_CODEX_POWERSHELL_SHIM_REQUIRED'
}
& $codexCommand.Source @codexArguments
exit $LASTEXITCODE
