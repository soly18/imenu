<#
  Installs the iMenu25 backend (port 3001) and the supplier console (port 4000) as Windows services.
  Run once in an ADMINISTRATOR PowerShell, from the folder where the project was copied (e.g. C:\imenu25):
      powershell -ExecutionPolicy Bypass -File tools\windows\install-services.ps1
  Needs: Node.js 20 (node.exe in PATH), MySQL/MariaDB, and nssm.exe (https://nssm.cc, put it next to this script or in PATH).
  It does NOT touch IIS or any other site on the machine. Update later with: tools\windows\update-services.ps1
#>
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$nssm = if (Test-Path "$PSScriptRoot\nssm.exe") { "$PSScriptRoot\nssm.exe" } else { (Get-Command nssm.exe).Source }
$node = (Get-Command node.exe).Source
foreach ($f in 'backend\.env', 'console\.env') { if (-not (Test-Path "$root\$f")) { throw "Missing $root\$f - copy the .env.example next to it and fill it in first." } }

Push-Location $root
npm ci
npm run build --workspace=backend
npm run build --workspace=console
Pop-Location
New-Item -ItemType Directory -Force "$root\logs" | Out-Null

function Install-Svc($name, $display, $dir, $entry) {
  if (& $nssm status $name 2>$null) { & $nssm stop $name confirm | Out-Null; & $nssm remove $name confirm | Out-Null }
  & $nssm install $name $node $entry
  & $nssm set $name AppDirectory $dir
  & $nssm set $name DisplayName $display
  & $nssm set $name Start SERVICE_AUTO_START
  & $nssm set $name AppExit Default Restart
  & $nssm set $name AppRestartDelay 5000
  & $nssm set $name AppStdout "$root\logs\$name.log"
  & $nssm set $name AppStderr "$root\logs\$name.err.log"
  & $nssm set $name AppRotateFiles 1
  & $nssm set $name AppRotateBytes 5000000
  & $nssm start $name
}
# one-time database setup / upgrade for the POS (creates the tables; safe to run again)
Push-Location "$root\backend"; & $node "$root\node_modules\ts-node\dist\bin.js" src\db\migrate.ts; Pop-Location

Install-Svc 'iMenu25-Backend' 'iMenu25 backend (POS API)' "$root\backend" "$root\backend\dist\backend\src\index.js"
Install-Svc 'iMenu25-Console' 'iMenu25 supplier console' "$root\console" "$root\console\dist\index.js"
Write-Host "Done. Backend: http://localhost:3001/api/ping   Console: http://localhost:4000"
