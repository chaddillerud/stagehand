# CI-gated deployment of the exact clean develop commit. No database/volume operations.
[CmdletBinding()]
param([switch]$SkipBrowser)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $App = 'stagehand-dillerud'
    $Commit = (git rev-parse HEAD).Trim()
    if ($LASTEXITCODE -ne 0 -or $Commit -notmatch '^[a-f0-9]{40}$') { throw 'Cannot identify commit.' }
    if ((git branch --show-current) -ne 'develop') { throw 'Deploy from develop.' }
    if (git status --porcelain --untracked-files=no) { throw 'Uncommitted tracked changes.' }
    $Version = (Get-Content 'frontend/src/buildInfo.json' -Raw | ConvertFrom-Json).version
    $Account = gh api user --jq '.login'
    if ($LASTEXITCODE -ne 0 -or $Account -ne 'chaddillerud') { throw 'Select personal GitHub account with gh auth switch --hostname github.com --user chaddillerud.' }
    git -c credential.helper= -c 'credential.helper=!gh auth git-credential' fetch origin develop
    if ($LASTEXITCODE -ne 0 -or (git rev-parse origin/develop) -ne $Commit) { throw 'Local and remote develop must match.' }
    $Run = $null
    for ($i=0; $i -lt 120; $i++) {
        $Runs = gh run list --commit $Commit --branch develop --workflow stagehand-validation.yml --limit 1 --json databaseId,status,conclusion,headSha
        if ($LASTEXITCODE -ne 0) { throw 'Unable to read CI status.' }
        $Run = @($Runs | ConvertFrom-Json)[0]
        if ($Run -and $Run.status -eq 'completed') { break }
        Write-Host "Awaiting CI for $($Commit.Substring(0,7))..."
        Start-Sleep -Seconds 10
    }
    if (-not $Run -or $Run.status -ne 'completed' -or $Run.headSha -ne $Commit) { throw 'CI incomplete or commit mismatch.' }
    if ($Run.conclusion -ne 'success') {
        gh run view $Run.databaseId --log-failed
        throw 'CI failed. Deployment blocked.'
    }
    if ((git rev-parse HEAD) -ne $Commit -or (git status --porcelain --untracked-files=no)) { throw 'Source changed while awaiting CI.' }
    # Preserve full previous image for rollback.
    $Log = Join-Path $HOME "stagehand-v$Version-predeployment.txt"
    fly status --app $App | Tee-Object $Log
    if ($LASTEXITCODE -ne 0) { throw 'Unable to capture previous deployment.' }
    Write-Host "Deploying Stagehand v$Version / $Commit"
    # Build from the committed source only; unrelated untracked files cannot enter the image.
    $Scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('stagehand-build-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $Scratch | Out-Null
    try {
        $Archive = Join-Path $Scratch 'source.zip'
        git archive --format=zip --output=$Archive $Commit
        if ($LASTEXITCODE -ne 0) { throw 'Source archive failed.' }
        $Source = Join-Path $Scratch 'source'
        Expand-Archive -LiteralPath $Archive -DestinationPath $Source
        Push-Location $Source
        try {
            fly deploy --config fly.stagehand.toml --app $App --remote-only --build-arg "STAGEHAND_BUILD_SHA=$Commit"
            if ($LASTEXITCODE -ne 0) { throw 'Fly deployment failed.' }
        } finally { Pop-Location }
    } finally {
        for ($attempt = 1; $attempt -le 5; $attempt++) {
            try {
                if (Test-Path -LiteralPath $Scratch) {
                    Remove-Item -LiteralPath $Scratch -Recurse -Force -ErrorAction Stop
                }
                break
            } catch {
                if ($attempt -lt 5) {
                    Start-Sleep -Seconds 2
                } else {
                    Write-Warning "Temporary build directory could not be removed: $Scratch"
                    Write-Warning "Continuing with deployment verification."
                }
            }
        }
    }
    fly status --app $App
    if ($LASTEXITCODE -ne 0) { throw 'Fly status failed.' }
    fly checks list --app $App
    if ($LASTEXITCODE -ne 0) { throw 'Fly check listing failed.' }
    $Health = Invoke-RestMethod "https://$App.fly.dev/healthz"
    if ($Health.status -ne 'ok') { throw 'Health check failed.' }
    Write-Host 'Authenticate with your Stagehand login (not GitHub) to verify the running build.'
    $Credential = Get-Credential -Message 'Stagehand application login'
    $Identity = Invoke-RestMethod "https://$App.fly.dev/api/version" -Authentication Basic -Credential $Credential
    if ($Identity.version -ne $Version -or $Identity.commit -ne $Commit) {
        throw "Running build does not match expected v$Version / $Commit. Actual: $($Identity | ConvertTo-Json -Compress)"
    }
    Write-Host "VERIFIED: Stagehand v$Version / $($Commit.Substring(0,7))" -ForegroundColor Green
    if (-not $SkipBrowser) { Start-Process "https://$App.fly.dev/" }
} finally { Pop-Location }
