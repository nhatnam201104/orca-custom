# Shared helpers for the MSW Agent setup scripts. Dot-source this file.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:MswAgentDir = $PSScriptRoot
$script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path

function Write-Step([string]$Message) { Write-Host ""; Write-Host "==> $Message" -ForegroundColor Cyan }
function Write-Ok([string]$Message) { Write-Host "    OK  $Message" -ForegroundColor Green }
function Write-Warn([string]$Message) { Write-Host "    WARN $Message" -ForegroundColor Yellow }

function Get-ToolchainDir {
  if ($env:ORCA_MSW_TOOLCHAIN_DIR) { return $env:ORCA_MSW_TOOLCHAIN_DIR }
  return (Join-Path $env:LOCALAPPDATA 'orca-msw\toolchain')
}

function Get-MswResourcesDir {
  if ($env:MSW_AGENT_RESOURCES) { return $env:MSW_AGENT_RESOURCES }
  return (Join-Path $env:LOCALAPPDATA 'Programs\MSW Agent\resources')
}

# Collects every missing prerequisite so the user sees them all at once.
function Test-Prerequisites([switch]$ForInstaller) {
  $problems = New-Object System.Collections.Generic.List[string]

  $mswNode = Join-Path (Get-MswResourcesDir) 'node\node.exe'
  if (Test-Path -LiteralPath $mswNode) { Write-Ok "MSW Agent found at $(Get-MswResourcesDir)" }
  else { $problems.Add("MSW Agent is not installed (expected $mswNode). Install the MSW Agent desktop app.") }

  # Existence only: the token is never read or printed.
  $token = Join-Path $env:USERPROFILE '.msw-agent-v2\msw-token.txt'
  if ((Test-Path -LiteralPath $token) -and ((Get-Item -LiteralPath $token).Length -gt 0)) { Write-Ok 'MSW sign-in token present' }
  else { $problems.Add('Not signed in to MSW Agent (no token under %USERPROFILE%\.msw-agent-v2). Open the app and sign in once.') }

  if (Test-Python3) { Write-Ok 'Python 3 found' }
  else { $problems.Add('Python 3 was not found (needed by node-gyp). Install it from python.org and tick "Add to PATH"; the Microsoft Store stub does not count.') }

  $vs = Get-VisualStudioWithCpp
  if ($vs) { Write-Ok "Visual Studio C++ tools found ($vs)" }
  else { $problems.Add('Visual Studio C++ build tools were not found. Install "Desktop development with C++" (MSVC v143 + Windows SDK) from the Visual Studio Installer or Build Tools.') }

  if (Test-WindowsSdk) { Write-Ok 'Windows SDK found' }
  else { $problems.Add('Windows 10/11 SDK was not found. Add it to the C++ workload in the Visual Studio Installer.') }

  if ($ForInstaller) {
    if (Test-Cargo) { Write-Ok 'Rust (cargo) found' }
    else { $problems.Add('Rust was not found; `pnpm run build:win` compiles native/windows-cli-launcher with cargo. Install it from https://rustup.rs (not needed for `pnpm dev`).') }
  }
  return ,$problems.ToArray()
}

function Test-Python3 {
  foreach ($spec in @('py -3', 'python', 'python3')) {
    $candidate = $spec -split ' '
    $cmd = Get-Command $candidate[0] -ErrorAction SilentlyContinue
    if (-not $cmd -or $cmd.Source -like '*\WindowsApps\*') { continue }
    $verArgs = @($candidate | Select-Object -Skip 1) + "--version"
    try { $out = & $cmd.Source @verArgs 2>&1 | Out-String } catch { continue }
    if ($LASTEXITCODE -eq 0 -and $out -match 'Python 3\.') { return $true }
  }
  return $false
}

function Get-VisualStudioWithCpp {
  $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
  if (-not (Test-Path -LiteralPath $vswhere)) { return $null }
  $path = & $vswhere -latest -products '*' -requires 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64' -property installationPath 2>$null
  if ($LASTEXITCODE -eq 0 -and $path) { return ($path | Select-Object -First 1) }
  return $null
}

function Test-WindowsSdk {
  $kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\Include'
  if (-not (Test-Path -LiteralPath $kits)) { return $false }
  return [bool](Get-ChildItem -LiteralPath $kits -Directory -ErrorAction SilentlyContinue |
      Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'um\windows.h') } | Select-Object -First 1)
}

function Test-Cargo {
  if (Get-Command cargo -ErrorAction SilentlyContinue) { return $true }
  return (Test-Path -LiteralPath (Join-Path $env:USERPROFILE '.cargo\bin\cargo.exe'))
}

# Puts the bootstrapped toolchain first on PATH for this process only.
function Enter-Toolchain([string]$Dir) {
  $env:PATH = "$Dir\node;$Dir\bin;$env:PATH"
}

function Invoke-Checked([string]$What, [scriptblock]$Command) {
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$What failed with exit code $LASTEXITCODE." }
}
