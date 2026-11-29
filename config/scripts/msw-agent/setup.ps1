<#
.SYNOPSIS
  One-shot from-source setup for Orca + the MSW Agent bridge on Windows.

.DESCRIPTION
  1. checks prerequisites (MSW Agent + sign-in, Python 3, Visual Studio C++ and Windows SDK);
  2. bootstraps the pinned Node/Bun/pnpm into a per-user folder (bootstrap-toolchain.ps1);
  3. pnpm install (root and mobile, frozen lockfiles);
  4. installs the bridge dependency, installs the msw-acp shim pointing into this clone,
     and runs the self-check (msw-acp --version, bridge unit tests, msw-engine status).

  Use -ForInstaller to also require Rust (needed by `pnpm run build:win`, not by `pnpm dev`).
  Use -SkipPnpmInstall to redo only the bridge steps.
  Run-only machines that install the prebuilt installer should use setup-bridge.cmd instead.
#>
param(
  [switch]$ForInstaller,
  [switch]$SkipPnpmInstall,
  [string]$ToolchainDir
)

. (Join-Path $PSScriptRoot 'lib-common.ps1')
if (-not $ToolchainDir) { $ToolchainDir = Get-ToolchainDir }

Write-Step 'Checking prerequisites'
$problems = Test-Prerequisites -ForInstaller:$ForInstaller
if ($problems.Count -gt 0) {
  Write-Host ''
  Write-Host 'Missing prerequisites:' -ForegroundColor Red
  $problems | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
  Write-Host ''
  Write-Host 'Fix the items above and run setup again. Nothing was installed.' -ForegroundColor Red
  exit 1
}
if (-not $ForInstaller -and -not (Test-Cargo)) {
  Write-Warn 'Rust is not installed: fine for `pnpm dev`, but `pnpm run build:win` needs it (rerun with -ForInstaller to enforce).'
}

& (Join-Path $PSScriptRoot 'bootstrap-toolchain.ps1') -ToolchainDir $ToolchainDir
if ($LASTEXITCODE -ne 0 -and $null -ne $LASTEXITCODE) { throw 'Toolchain bootstrap failed.' }
Enter-Toolchain $ToolchainDir

Push-Location $script:RepoRoot
try {
  if (-not $SkipPnpmInstall) {
    Write-Step 'pnpm install (root)'
    Invoke-Checked 'pnpm install' { pnpm install --frozen-lockfile }
    Write-Step 'pnpm install (mobile)'
    Invoke-Checked 'pnpm -C mobile install' { pnpm -C mobile install --frozen-lockfile }
  }
} finally {
  Pop-Location
}

Write-Step 'Bridge dependencies, shim and self-check'
$mswNode = Join-Path (Get-MswResourcesDir) 'node\node.exe'
& $mswNode (Join-Path $PSScriptRoot 'bridge\scripts\setup-bridge.mjs') --tests
if ($LASTEXITCODE -ne 0) { throw 'Bridge setup failed.' }

Write-Host ''
Write-Host 'Setup complete.' -ForegroundColor Green
Write-Host "  Toolchain: $ToolchainDir  (activate in cmd: call `"$ToolchainDir\env.cmd`")"
Write-Host '  Run:   pnpm dev'
Write-Host '  Build: pnpm run build:win'
