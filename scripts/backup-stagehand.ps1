# Download to a disk independent of Fly.io. Optional user-scoped DPAPI credential for Task Scheduler.
[CmdletBinding()]
param([string]$Destination = (Join-Path $HOME 'Stagehand-Backups'), [string]$CredentialPath, [ValidateRange(1,365)][int]$Keep=14)
$ErrorActionPreference='Stop'
$App='https://stagehand-dillerud.fly.dev'
$Credential = if ($CredentialPath) { Import-Clixml -LiteralPath $CredentialPath } else { Get-Credential -Message 'Stagehand application login' }
if ($Credential -isnot [pscredential]) { throw 'Invalid Stagehand credential.' }
New-Item -ItemType Directory -Force -Path $Destination | Out-Null
$Stamp=[DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')
$Partial=Join-Path $Destination "stagehand-$Stamp.zip.partial"
$Final=Join-Path $Destination "stagehand-$Stamp.zip"
$Verify=Join-Path $PSScriptRoot '../backend/backup_archive.py'
try {
    Invoke-WebRequest "$App/api/backup/export" -Authentication Basic -Credential $Credential -OutFile $Partial -TimeoutSec 1800
    python $Verify verify $Partial
    if ($LASTEXITCODE -ne 0) { throw 'Archive verification failed; retention was not run.' }
    Move-Item -LiteralPath $Partial -Destination $Final
    Write-Host "Verified backup: $Final" -ForegroundColor Green
    # Retain only files created by this script, and only prune after a newly verified download.
    Get-ChildItem -LiteralPath $Destination -File | Where-Object { $_.Name -match '^stagehand-\d{8}-\d{6}-\d{3}\.zip$' } | Sort-Object Name -Descending | Select-Object -Skip $Keep | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }
} finally {
    if (Test-Path -LiteralPath $Partial) { Remove-Item -LiteralPath $Partial -Force -ErrorAction SilentlyContinue }
}
