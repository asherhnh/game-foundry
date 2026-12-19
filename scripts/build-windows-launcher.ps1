param(
  [string]$OutputPath = ""
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$source = Join-Path $PSScriptRoot "launcher\GameFoundryLauncher.cs"
$compiler = Join-Path $env:SystemRoot "Microsoft.NET\Framework64\v4.0.30319\csc.exe"

if (-not (Test-Path -LiteralPath $compiler)) {
  throw "C# compiler was not found: $compiler"
}
if (-not $OutputPath) {
  $OutputPath = Join-Path $projectRoot "Game Foundry.exe"
}

& $compiler /nologo /target:winexe /optimize+ /reference:System.Windows.Forms.dll "/out:$OutputPath" $source
if ($LASTEXITCODE -ne 0) {
  throw "Launcher compilation failed."
}
Write-Host "Launcher built: $OutputPath"
