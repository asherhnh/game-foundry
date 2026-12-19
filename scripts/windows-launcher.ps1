param(
  [switch]$Stop,
  [switch]$NoBrowser,
  [switch]$AutoExitWithBrowser
)

trap {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show(
      $_.Exception.Message,
      "Game Foundry failed to start",
      [System.Windows.Forms.MessageBoxButtons]::OK,
      [System.Windows.Forms.MessageBoxIcon]::Error
    ) | Out-Null
  } catch {}
  exit 1
}

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$dataDir = Join-Path $projectRoot ".foundry"
$pidPath = Join-Path $dataDir "launcher.pid"
$url = "http://127.0.0.1:4317"

function Test-Foundry {
  try {
    $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

function Open-Foundry {
  if (-not $NoBrowser) {
    Start-Process $url
  }
}

if ($Stop) {
  if (Test-Path -LiteralPath $pidPath) {
    $savedPid = [int](Get-Content -LiteralPath $pidPath -Raw)
    $process = Get-Process -Id $savedPid -ErrorAction SilentlyContinue
    if ($process -and $process.ProcessName -eq "node") {
      Stop-Process -Id $savedPid
      Start-Sleep -Milliseconds 500
      Write-Host "Game Foundry stopped."
    } else {
      Write-Host "The launcher process is no longer running."
    }
    Remove-Item -LiteralPath $pidPath -Force -ErrorAction SilentlyContinue
  } else {
    Write-Host "No launcher-managed process is recorded."
  }
  exit 0
}

if (Test-Foundry) {
  Write-Host "Game Foundry is already running: $url"
  Open-Foundry
  exit 0
}

$nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $nodeCommand) {
  throw "Node.js was not found. Install Node.js 24+."
}

$pnpmCommand = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
if (-not $pnpmCommand) {
  $pnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
}
$useCorepack = $false
if (-not $pnpmCommand) {
  $corepackCommand = Get-Command corepack.cmd -ErrorAction SilentlyContinue
  if (-not $corepackCommand) {
    $corepackCandidate = Join-Path (Split-Path -Parent $nodeCommand.Source) "corepack.cmd"
    if (Test-Path -LiteralPath $corepackCandidate) {
      $corepackCommand = Get-Item -LiteralPath $corepackCandidate
    }
  }
  if (-not $corepackCommand) {
    throw "pnpm was not found and Corepack is unavailable. Install Node.js 24+ with Corepack."
  }
  $pnpmCommand = $corepackCommand
  $useCorepack = $true
}

Set-Location -LiteralPath $projectRoot
if (-not (Test-Path -LiteralPath (Join-Path $projectRoot "node_modules"))) {
  Write-Host "First launch: installing dependencies..."
  if ($useCorepack) {
    & $pnpmCommand.Source pnpm install --frozen-lockfile
  } else {
    & $pnpmCommand.Source install --frozen-lockfile
  }
  if ($LASTEXITCODE -ne 0) {
    throw "Dependency installation failed."
  }
}

Write-Host "Building Game Foundry..."
if ($useCorepack) {
  & $pnpmCommand.Source pnpm run build
} else {
  & $pnpmCommand.Source run build
}
if ($LASTEXITCODE -ne 0) {
  throw "Build failed. See the output above."
}

$listener = Get-NetTCPConnection -LocalPort 4317 -State Listen -ErrorAction SilentlyContinue
if ($listener) {
  throw "Port 4317 is occupied by another program."
}

New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
$logDir = Join-Path $dataDir "launcher"
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$stdout = Join-Path $logDir "server.out.log"
$stderr = Join-Path $logDir "server.err.log"
$serverArguments = @("dist/cli.js", "serve")
if ($AutoExitWithBrowser) {
  $serverArguments += "--auto-exit-with-browser"
}
$process = Start-Process -FilePath $nodeCommand.Source `
  -ArgumentList $serverArguments `
  -WorkingDirectory $projectRoot `
  -WindowStyle Hidden `
  -RedirectStandardOutput $stdout `
  -RedirectStandardError $stderr `
  -PassThru
Set-Content -LiteralPath $pidPath -Value $process.Id -Encoding ascii

$ready = $false
for ($attempt = 0; $attempt -lt 40; $attempt += 1) {
  Start-Sleep -Milliseconds 500
  if ($process.HasExited) {
    break
  }
  if (Test-Foundry) {
    $ready = $true
    break
  }
}
if (-not $ready) {
  if (-not $process.HasExited) {
    Stop-Process -Id $process.Id -ErrorAction SilentlyContinue
  }
  Remove-Item -LiteralPath $pidPath -Force -ErrorAction SilentlyContinue
  $detail = if (Test-Path -LiteralPath $stderr) { Get-Content -LiteralPath $stderr -Raw } else { "" }
  throw "Game Foundry failed to start. $detail"
}

Write-Host "Game Foundry started: $url"
Open-Foundry
