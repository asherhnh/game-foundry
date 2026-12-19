param(
  [string]$OutputPath = ""
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$source = Join-Path $projectRoot "native\sandbox\FoundrySandboxHost.cs"
$compiler = Join-Path $env:SystemRoot "Microsoft.NET\Framework64\v4.0.30319\csc.exe"

if (-not (Test-Path -LiteralPath $compiler)) {
  throw "C# compiler was not found: $compiler"
}
if (-not $OutputPath) {
  $OutputPath = Join-Path $projectRoot "native\sandbox\FoundrySandboxHost.exe"
}

& $compiler /nologo /target:exe /optimize+ /reference:System.Security.dll "/out:$OutputPath" $source
if ($LASTEXITCODE -ne 0) {
  throw "Windows sandbox host compilation failed."
}
Write-Host "Sandbox host built: $OutputPath"
