# Updates the code after a new copy / git pull, rebuilds and restarts both services (ADMINISTRATOR PowerShell).
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
Push-Location $root
npm ci
npm run build --workspace=backend
npm run build --workspace=console
Push-Location backend; node "$root\node_modules\ts-node\dist\bin.js" src\db\migrate.ts; Pop-Location
Pop-Location
Restart-Service iMenu25-Backend; Restart-Service iMenu25-Console
Write-Host 'Restarted.'
