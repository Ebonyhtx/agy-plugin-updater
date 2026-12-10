# Antigravity Plugin Updater installer for Windows PowerShell
# Local usage:
#   .\install.ps1
#   .\install.ps1 doctor
#   .\install.ps1 uninstall
# Remote usage:
#   irm https://raw.githubusercontent.com/Ebonyhtx/agy-plugin-updater/main/install.ps1 | iex

param(
  [ValidateSet("install", "uninstall", "doctor")]
  [string]$Action = "install",
  [string]$RepoUrl = ""
)

$ErrorActionPreference = "Stop"
try {
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $OutputEncoding = $utf8NoBom
  [Console]::OutputEncoding = $utf8NoBom
} catch {}

$PluginName = "plugin-updater"
$DefaultRepoUrl = "https://github.com/Ebonyhtx/agy-plugin-updater.git"
$TargetDir = Join-Path $env:USERPROFILE (Join-Path ".gemini" (Join-Path "config" (Join-Path "plugins" $PluginName)))

$RuntimeFiles = @(
  "plugin.json",
  "mcp_config.json",
  "README.md",
  "LICENSE",
  "assets\logo.svg",
  "dist\mcp-server.mjs",
  "dist\app.html",
  "scripts\update-plugins.ps1",
  "skills\update-plugins\SKILL.md"
)

function Find-AgyCli {
  if (-not [string]::IsNullOrWhiteSpace($env:AGY_CLI_PATH) -and (Test-Path -LiteralPath $env:AGY_CLI_PATH)) {
    return $env:AGY_CLI_PATH
  }
  $cmd = Get-Command agy.exe -ErrorAction SilentlyContinue
  if ($cmd -and (Test-Path -LiteralPath $cmd.Source)) { return $cmd.Source }
  foreach ($c in @(
    (Join-Path $env:LOCALAPPDATA "Programs\Antigravity\resources\bin\agy.exe"),
    (Join-Path $env:LOCALAPPDATA "Programs\antigravity\resources\bin\agy.exe"),
    (Join-Path $env:LOCALAPPDATA "magpie-agy-cli\agy.exe"),
    (Join-Path $env:USERPROFILE ".gemini\antigravity\bin\agy.exe")
  )) {
    if (Test-Path -LiteralPath $c) { return $c }
  }
  return $null
}

function Test-LocalRepo {
  param([string]$Root)
  if ([string]::IsNullOrWhiteSpace($Root)) { return $false }
  $manifest = Join-Path $Root "plugin.json"
  $mcpBuilt = Join-Path $Root "dist\mcp-server.mjs"
  $appBuilt = Join-Path $Root "dist\app.html"
  if (-not (Test-Path -LiteralPath $manifest) -or -not (Test-Path -LiteralPath $mcpBuilt) -or -not (Test-Path -LiteralPath $appBuilt)) {
    return $false
  }
  try {
    $json = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    return ($json.name -eq $PluginName)
  } catch {
    return $false
  }
}

function Invoke-Doctor {
  Write-Host "Checking $PluginName at $TargetDir ..."
  $missing = @()
  foreach ($rel in $RuntimeFiles) {
    $full = Join-Path $TargetDir $rel
    if (-not (Test-Path -LiteralPath $full)) { $missing += $rel }
  }
  if ($missing.Count -gt 0) {
    throw "Missing installed runtime files: $($missing -join ', ')"
  }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Warning "Node.js >= 20 not found in PATH (Antigravity bundled Node will still run stdio MCP servers)."
  } else {
    Write-Host ("  - Node.js : " + ((& node -v) | Out-String).Trim())
  }
  $agy = Find-AgyCli
  if ($agy) {
    Write-Host "  - agy CLI : $agy"
    & $agy plugin validate --strict $TargetDir
    if ($LASTEXITCODE -ne 0) {
      throw "agy plugin validate --strict failed with exit code $LASTEXITCODE"
    }
  } else {
    Write-Warning "agy.exe not found; skipped 'agy plugin validate --strict'."
  }
  $psExe = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  $checkJson = & $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $TargetDir "scripts\update-plugins.ps1") -CheckOnly -Json
  if ($LASTEXITCODE -ne 0) {
    throw "update-plugins.ps1 -CheckOnly failed with exit code $LASTEXITCODE"
  }
  $parsed = $checkJson | ConvertFrom-Json
  Write-Host "  - Check   : OK ($(@($parsed).Count) plugin(s) scanned)"
}

if ($Action -eq "uninstall") {
  if (Test-Path -LiteralPath $TargetDir) {
    Remove-Item -LiteralPath $TargetDir -Recurse -Force
    Write-Host "Removed $TargetDir"
  } else {
    Write-Host "$PluginName is not installed at $TargetDir"
  }
  return
}

if ($Action -eq "doctor") {
  Invoke-Doctor
  return
}

$srcRoot = $PSScriptRoot
$tempClone = $null
try {
  if (-not (Test-LocalRepo $srcRoot)) {
    $effectiveRepo = if (-not [string]::IsNullOrWhiteSpace($RepoUrl)) { $RepoUrl.Trim() } elseif (-not [string]::IsNullOrWhiteSpace($env:AGY_PLUGIN_UPDATER_REPO)) { $env:AGY_PLUGIN_UPDATER_REPO.Trim() } else { $DefaultRepoUrl }
    if ($effectiveRepo.StartsWith("-")) {
      throw "Invalid repository URL."
    }
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
      throw "git is required to clone $effectiveRepo."
    }
    $tempClone = Join-Path ([System.IO.Path]::GetTempPath()) ("agy-plugin-updater-" + [System.Guid]::NewGuid().ToString("N"))
    & git clone --depth 1 -- $effectiveRepo $tempClone
    if ($LASTEXITCODE -ne 0) { throw "git clone failed with exit code $LASTEXITCODE" }
    $srcRoot = $tempClone
  }

  foreach ($rel in $RuntimeFiles) {
    $srcFile = Join-Path $srcRoot $rel
    if (-not (Test-Path -LiteralPath $srcFile)) {
      throw "Required file missing in source repo: $rel (run 'npm run build' if dist/ is missing)."
    }
  }

  $staging = "$TargetDir.staging-" + [System.Guid]::NewGuid().ToString("N").Substring(0, 8)
  New-Item -ItemType Directory -Path $staging -Force | Out-Null
  try {
    foreach ($rel in $RuntimeFiles) {
      $srcFile = Join-Path $srcRoot $rel
      $dstFile = Join-Path $staging $rel
      New-Item -ItemType Directory -Path ([System.IO.Path]::GetDirectoryName($dstFile)) -Force | Out-Null
      Copy-Item -LiteralPath $srcFile -Destination $dstFile -Force
    }
    $replacedWholeDir = $false
    if (Test-Path -LiteralPath $TargetDir) {
      try {
        Remove-Item -LiteralPath $TargetDir -Recurse -Force -ErrorAction Stop
        Move-Item -LiteralPath $staging -Destination $TargetDir -Force -ErrorAction Stop
        $replacedWholeDir = $true
      } catch {
        # Fallback to in-place file replacement if a running Antigravity process holds a directory handle.
        foreach ($rel in $RuntimeFiles) {
          $srcFile = Join-Path $staging $rel
          $dstFile = Join-Path $TargetDir $rel
          New-Item -ItemType Directory -Path ([System.IO.Path]::GetDirectoryName($dstFile)) -Force | Out-Null
          Copy-Item -LiteralPath $srcFile -Destination $dstFile -Force
        }
        Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
        Write-Warning "Updated runtime files in-place at $TargetDir (directory handle in use; restart MCP server or reload window if needed)."
        $replacedWholeDir = $true
      }
    }
    if (-not $replacedWholeDir) {
      Move-Item -LiteralPath $staging -Destination $TargetDir -Force
    }
  } catch {
    if (Test-Path -LiteralPath $staging) {
      Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
    }
    throw
  }

  Write-Host "Installed $PluginName to $TargetDir"
  $agy = Find-AgyCli
  if ($agy) {
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
      $null = & $agy plugin enable $PluginName 2>&1
    } finally {
      $ErrorActionPreference = $prevEap
    }
  }
  Invoke-Doctor
  Write-Host ""
  Write-Host "Done! Open Antigravity -> Plugins -> Plugin Updater (or Customizations -> Installed -> Plugin Updater)."
} finally {
  if ($tempClone -and (Test-Path -LiteralPath $tempClone)) {
    Remove-Item -LiteralPath $tempClone -Recurse -Force -ErrorAction SilentlyContinue
  }
}
