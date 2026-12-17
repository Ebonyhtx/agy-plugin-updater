[CmdletBinding()]
param(
  [switch]$CheckOnly,
  [switch]$LaunchDetached,
  [switch]$RunUpdate,
  [switch]$All,
  [switch]$NoRestart,
  [switch]$Refresh,
  [int]$CountdownSeconds = 5,
  [switch]$Json
)

$ErrorActionPreference = "Stop"
try {
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $OutputEncoding = $utf8NoBom
  [Console]::OutputEncoding = $utf8NoBom
} catch {}

$UserHome = $env:USERPROFILE
$GeminiDir = Join-Path $UserHome ".gemini"
$ConfigDir = Join-Path $GeminiDir "config"
$ConfigJsonPath = Join-Path $ConfigDir "config.json"
$PluginsDir = Join-Path $ConfigDir "plugins"
$AppCacheMpDir = Join-Path $GeminiDir "antigravity\cache\marketplaces"
$CliCacheMpDir = Join-Path $GeminiDir "antigravity-cli\cache\marketplaces"
$StateDir = Join-Path $GeminiDir "cache\plugin-updater"
$UserConfigPath = Join-Path $StateDir "config.json"
$LogPath = Join-Path $StateDir "last-run.log"

$script:LogLines = New-Object 'System.Collections.Generic.List[string]'
$script:DetectedAntigravityExe = $null

function Write-Log {
  param(
    [string]$Message,
    [ValidateSet("INFO", "WARN", "ERROR", "SUCCESS")]
    [string]$Level = "INFO"
  )
  $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  $line = "[$ts] [$Level] $Message"
  $script:LogLines.Add($line) | Out-Null
  if (-not $Json) {
    $color = switch ($Level) {
      "WARN"    { "Yellow" }
      "ERROR"   { "Red" }
      "SUCCESS" { "Green" }
      default   { "Gray" }
    }
    try {
      Write-Host $line -ForegroundColor $color
    } catch {
      Write-Output $line
    }
  }
}

function Save-RunLog {
  try {
    New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
    $utf8Bom = New-Object System.Text.UTF8Encoding($true)
    [System.IO.File]::WriteAllLines($LogPath, $script:LogLines.ToArray(), $utf8Bom)
  } catch {}
}

function Format-RedactedUrl {
  param([string]$Url)
  if ([string]::IsNullOrWhiteSpace($Url)) { return "" }
  return ($Url -replace '://[^/@]+@', '://***@')
}

function Read-JsonSafe {
  param([string]$Path)
  if ([string]::IsNullOrWhiteSpace($Path) -or -not (Test-Path -LiteralPath $Path)) { return $null }
  try {
    $raw = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 -ErrorAction Stop
    if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
    return ($raw.TrimStart([char]0xFEFF) | ConvertFrom-Json -ErrorAction Stop)
  } catch {
    return $null
  }
}

function Get-AgyFastUpdateState {
  $cacheDir = if (-not [string]::IsNullOrWhiteSpace($env:AGY_FAST_CACHE_DIR)) {
    $env:AGY_FAST_CACHE_DIR.Trim()
  } else {
    Join-Path (Join-Path $GeminiDir "cache") "agy-fast"
  }
  return Read-JsonSafe -Path (Join-Path $cacheDir "update-state.json")
}

function ConvertTo-NormalizedSha {
  param([object]$Value)
  if ($null -eq $Value) { return "" }
  $text = ([string]$Value).Trim().ToLowerInvariant()
  if ($text -match '^[0-9a-f]{40}$') { return $text }
  return ""
}

function Get-ShortSha {
  param([string]$Sha)
  if ([string]::IsNullOrWhiteSpace($Sha)) { return "" }
  return $Sha.Substring(0, [Math]::Min(12, $Sha.Length))
}

function Test-SafeIdentifier {
  param([string]$Value)
  if ([string]::IsNullOrWhiteSpace($Value)) { return $false }
  if ($Value -eq "." -or $Value -eq "..") { return $false }
  return ($Value -match '^[a-zA-Z0-9._-]+$')
}

function Resolve-PluginChildDir {
  param([string]$PluginName)
  if (-not (Test-SafeIdentifier $PluginName)) { return $null }
  $baseFull = [System.IO.Path]::GetFullPath($PluginsDir).TrimEnd('\') + '\'
  $candFull = [System.IO.Path]::GetFullPath((Join-Path $PluginsDir $PluginName))
  if (-not $candFull.StartsWith($baseFull, [System.StringComparison]::OrdinalIgnoreCase)) {
    return $null
  }
  return $candFull
}

function Initialize-ProxyEnv {
  $userCfg = Read-JsonSafe -Path $UserConfigPath
  if (-not [string]::IsNullOrWhiteSpace($env:HTTP_PROXY) -or -not [string]::IsNullOrWhiteSpace($env:HTTPS_PROXY)) {
    if ([string]::IsNullOrWhiteSpace($env:NO_PROXY)) {
      $env:NO_PROXY = "localhost,127.0.0.1,::1"
    }
    return
  }

  $proxyUrl = $null
  if ($userCfg -and $userCfg.proxyUrl) {
    $proxyUrl = [string]$userCfg.proxyUrl
  }

  if ([string]::IsNullOrWhiteSpace($proxyUrl)) {
    try {
      $inet = Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings" -ErrorAction SilentlyContinue
      if ($inet -and $inet.ProxyEnable -eq 1 -and -not [string]::IsNullOrWhiteSpace($inet.ProxyServer)) {
        $raw = [string]$inet.ProxyServer
        if ($raw -match "https=([^;]+)") {
          $proxyUrl = $matches[1]
        } elseif ($raw -match "http=([^;]+)") {
          $proxyUrl = $matches[1]
        } elseif ($raw -notmatch "=") {
          $proxyUrl = $raw
        }
      }
    } catch {}
  }

  if (-not [string]::IsNullOrWhiteSpace($proxyUrl)) {
    $proxyUrl = $proxyUrl.Trim()
    if ($proxyUrl -notmatch "^[a-zA-Z]+://") {
      $proxyUrl = "http://$proxyUrl"
    }
    $env:HTTP_PROXY = $proxyUrl
    $env:HTTPS_PROXY = $proxyUrl
    $env:ALL_PROXY = $proxyUrl
    if ([string]::IsNullOrWhiteSpace($env:NO_PROXY)) {
      $env:NO_PROXY = "localhost,127.0.0.1,::1"
    }
  }
}

function Find-AgyExe {
  if (-not [string]::IsNullOrWhiteSpace($env:AGY_CLI_PATH) -and (Test-Path -LiteralPath $env:AGY_CLI_PATH)) {
    return $env:AGY_CLI_PATH
  }
  $cmd = Get-Command agy.exe -ErrorAction SilentlyContinue
  if ($cmd -and (Test-Path -LiteralPath $cmd.Source)) {
    return $cmd.Source
  }
  $cands = @(
    (Join-Path $env:LOCALAPPDATA "Programs\Antigravity\resources\bin\agy.exe"),
    (Join-Path $env:LOCALAPPDATA "Programs\antigravity\resources\bin\agy.exe"),
    (Join-Path $env:LOCALAPPDATA "magpie-agy-cli\agy.exe"),
    (Join-Path $GeminiDir "antigravity\bin\agy.exe"),
    "C:\Program Files\Antigravity\resources\bin\agy.exe"
  )
  foreach ($c in $cands) {
    if (Test-Path -LiteralPath $c) { return $c }
  }
  return $null
}

function Get-RunningAntigravityExePath {
  try {
    $procs = Get-CimInstance Win32_Process -Filter "Name = 'Antigravity.exe'" -ErrorAction SilentlyContinue
    foreach ($p in $procs) {
      if ($p.ExecutablePath -and (Test-Path -LiteralPath $p.ExecutablePath)) {
        if (-not $p.CommandLine -or ($p.CommandLine -notmatch '--type=')) {
          return $p.ExecutablePath
        }
      }
    }
    foreach ($p in $procs) {
      if ($p.ExecutablePath -and (Test-Path -LiteralPath $p.ExecutablePath)) {
        return $p.ExecutablePath
      }
    }
  } catch {}
  return $null
}

function Find-AntigravityLaunchTarget {
  $userCfg = Read-JsonSafe -Path $UserConfigPath
  $customCmd = if (-not [string]::IsNullOrWhiteSpace($env:AGY_PLUGIN_UPDATER_LAUNCH_CMD)) {
    $env:AGY_PLUGIN_UPDATER_LAUNCH_CMD.Trim()
  } elseif ($userCfg -and $userCfg.launchCommand) {
    ([string]$userCfg.launchCommand).Trim()
  } else {
    $null
  }

  if ($customCmd -and (Test-Path -LiteralPath $customCmd)) {
    $ext = [System.IO.Path]::GetExtension($customCmd).ToLowerInvariant()
    if ($ext -eq ".vbs") {
      return @{ Kind = "vbs"; Path = $customCmd }
    }
    return @{ Kind = "exe"; Path = $customCmd }
  }

  if ($script:DetectedAntigravityExe -and (Test-Path -LiteralPath $script:DetectedAntigravityExe)) {
    return @{ Kind = "exe"; Path = $script:DetectedAntigravityExe }
  }

  $exeCands = @(
    (Join-Path $env:LOCALAPPDATA "Programs\antigravity\Antigravity.exe"),
    (Join-Path $env:LOCALAPPDATA "Programs\Antigravity\Antigravity.exe"),
    "C:\Program Files\Antigravity\Antigravity.exe",
    "C:\Program Files\Google\Antigravity\Antigravity.exe"
  )
  foreach ($e in $exeCands) {
    if (Test-Path -LiteralPath $e) {
      return @{ Kind = "exe"; Path = $e }
    }
  }
  return $null
}

function Sync-MarketplaceCatalog {
  param(
    [string]$AgyExe,
    [string[]]$Marketplaces
  )
  if (-not $AgyExe -or -not $Marketplaces -or $Marketplaces.Count -eq 0) { return }
  foreach ($mp in ($Marketplaces | Select-Object -Unique)) {
    if (-not (Test-SafeIdentifier $mp)) { continue }
    try {
      $prevEap = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      try {
        $null = & $AgyExe plugin install "__refresh_check__@$mp" 2>&1
      } finally {
        $ErrorActionPreference = $prevEap
      }
    } catch {}
  }
}

function Get-BestMarketplaceCatalog {
  param([string]$Marketplace)
  if (-not (Test-SafeIdentifier $Marketplace)) { return $null }
  $candidates = @(
    (Join-Path $CliCacheMpDir $Marketplace),
    (Join-Path $AppCacheMpDir $Marketplace)
  )
  $bestCatalog = $null
  $bestTime = [DateTime]::MinValue

  foreach ($dir in $candidates) {
    $mpJsonPath = Join-Path $dir "marketplace.json"
    if (-not (Test-Path -LiteralPath $mpJsonPath)) { continue }
    $meta = Read-JsonSafe -Path (Join-Path $dir "meta.json")
    $ts = (Get-Item -LiteralPath $mpJsonPath).LastWriteTimeUtc
    if ($meta -and $meta.lastModified) {
      try {
        $parsed = [DateTime]::Parse([string]$meta.lastModified).ToUniversalTime()
        if ($parsed -gt $ts) { $ts = $parsed }
      } catch {}
    }
    if ($ts -ge $bestTime) {
      $data = Read-JsonSafe -Path $mpJsonPath
      if ($data -and $data.plugins) {
        $bestCatalog = $data
        $bestTime = $ts
      }
    }
  }
  return $bestCatalog
}

function Get-PluginUpdateInventory {
  param(
    [string]$AgyExe,
    [switch]$DoRefresh
  )
  $cfg = Read-JsonSafe -Path $ConfigJsonPath
  $marketplaceItems = New-Object 'System.Collections.Generic.List[object]'
  $marketplaces = New-Object 'System.Collections.Generic.List[string]'
  $handledNames = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

  if ($cfg -and $cfg.plugins) {
    foreach ($prop in $cfg.plugins.PSObject.Properties) {
      $name = $prop.Name
      if (-not (Test-SafeIdentifier $name)) { continue }
      $entry = $prop.Value
      if ($entry -and $entry.installedFrom -and $entry.installedFrom.marketplace) {
        $mp = [string]$entry.installedFrom.marketplace
        if (-not (Test-SafeIdentifier $mp)) { continue }
        $pluginDir = Resolve-PluginChildDir $name
        if ($pluginDir -and (Test-Path -LiteralPath $pluginDir)) {
          $null = $handledNames.Add($name)
          $marketplaces.Add($mp) | Out-Null
          $manifest = Read-JsonSafe -Path (Join-Path $pluginDir "plugin.json")
          $diskVer = if ($manifest -and $manifest.version) { [string]$manifest.version } else { $null }
          $cfgVer = if ($entry.installedFrom.version) { [string]$entry.installedFrom.version } else { $null }
          $wasDisabled = ($null -ne $entry.enabled) -and ($entry.enabled -eq $false)
          $marketplaceItems.Add([PSCustomObject]@{
            Name        = $name
            Kind        = "marketplace"
            Marketplace = $mp
            ConfigVer   = $cfgVer
            DiskVer     = $diskVer
            LatestVer   = $null
            WasDisabled = $wasDisabled
            NeedsUpdate = $false
            Status      = "unknown"
          }) | Out-Null
        }
      }
    }
  }

  if ($DoRefresh -and $marketplaces.Count -gt 0) {
    Sync-MarketplaceCatalog -AgyExe $AgyExe -Marketplaces ($marketplaces.ToArray())
  }

  $catalogMap = @{}
  foreach ($mp in ($marketplaces | Select-Object -Unique)) {
    $cat = Get-BestMarketplaceCatalog -Marketplace $mp
    if ($cat -and $cat.plugins) {
      $verLookup = @{}
      foreach ($p in $cat.plugins) {
        if ($p.name) {
          $verLookup[[string]$p.name] = [string]$p.version
        }
      }
      $catalogMap[$mp] = $verLookup
    }
  }

  foreach ($item in $marketplaceItems) {
    $verLookup = $catalogMap[$item.Marketplace]
    if ($verLookup -and $verLookup.ContainsKey($item.Name)) {
      $item.LatestVer = $verLookup[$item.Name]
      $needs = ($item.DiskVer -ne $item.LatestVer) -or ($item.ConfigVer -ne $item.LatestVer)
      $item.NeedsUpdate = [bool]$needs
      $item.Status = if ($needs) { "update-available" } else { "up-to-date" }
    } else {
      $item.Status = "catalog-missing"
    }
  }

  # Check agy-fast if installed
  $agyFastDir = Resolve-PluginChildDir "agy-fast"
  $agyFastItem = $null
  if ($agyFastDir -and (Test-Path -LiteralPath (Join-Path $agyFastDir "scripts\install.mjs"))) {
    $null = $handledNames.Add("agy-fast")
    $agyFastUpdater = Join-Path $agyFastDir "dist\updater.mjs"
    $manifest = Read-JsonSafe -Path (Join-Path $agyFastDir "plugin.json")
    $curVer = if ($manifest -and $manifest.version) { [string]$manifest.version } else { $null }
    $latestVer = $curVer
    $needs = $false
    $status = "up-to-date"
    $note = $null
    $targetCommit = ""
    if ((Get-Command node -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath $agyFastUpdater)) {
      try {
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
          $rawOut = (& node $agyFastUpdater --plugin-dir $agyFastDir --check --json 2>$null | Out-String).Trim()
        } finally {
          $ErrorActionPreference = $prevEap
        }
        if ($rawOut) {
          $parsed = $rawOut | ConvertFrom-Json -ErrorAction SilentlyContinue
          if ($parsed) {
            if ($parsed.latestVersion) { $latestVer = [string]$parsed.latestVersion }
            if ($parsed.commitSha) { $targetCommit = ConvertTo-NormalizedSha $parsed.commitSha }
            if ($parsed.status -eq "available") {
              $needs = $true
              $status = "update-available"

              # Guard against an upstream release tag that points at a commit we
              # already have installed (e.g. v0.4.0 mis-tagged on the v0.3.5
              # commit). Updating would clone the same code and loop forever.
              $targetRef = if ($parsed.latestRef) { ([string]$parsed.latestRef).Trim() } else { $latestVer }
              $state = Get-AgyFastUpdateState
              $installedCommit = if ($state) { ConvertTo-NormalizedSha $state.lastAppliedCommit } else { "" }
              $aliasTag = $null
              if ($targetCommit -and $state -and $state.knownTagCommits) {
                foreach ($prop in $state.knownTagCommits.PSObject.Properties) {
                  if ($prop.Name -eq $targetRef) { continue }
                  if ((ConvertTo-NormalizedSha $prop.Value) -eq $targetCommit) {
                    $aliasTag = [string]$prop.Name
                    break
                  }
                }
              }
              $aliasVersion = if ($aliasTag) { $aliasTag -replace '^[vV]', '' } else { "" }
              $sameAsInstalled = ($targetCommit -and $installedCommit -and ($targetCommit -eq $installedCommit))
              $aliasMatchesInstalled = ($aliasVersion -and $curVer -and ($aliasVersion -eq $curVer))
              if ($sameAsInstalled -or $aliasMatchesInstalled) {
                $needs = $false
                $status = "stale-tag"
                $note = "Tag $targetRef points at commit $(Get-ShortSha $targetCommit), which is already installed as v$curVer; no newer code to install."
              }
            } elseif ($parsed.status -eq "error") {
              $status = "check-error"
              if ($parsed.message) { $note = [string]$parsed.message } elseif ($parsed.error) { $note = [string]$parsed.error }
            }
          }
        }
      } catch {
        $status = "check-error"
        $note = [string]$_.Exception.Message
      }
    }
    $agyFastItem = [PSCustomObject]@{
      Name         = "agy-fast"
      Kind         = "agy-fast"
      Marketplace  = "github:INK-Q/agy-fast"
      ConfigVer    = $curVer
      DiskVer      = $curVer
      LatestVer    = $latestVer
      WasDisabled  = $false
      NeedsUpdate  = $needs
      Status       = $status
      Note         = $note
      TargetCommit = $targetCommit
    }
  }

  # Check generic Git-cloned custom plugins under ~/.gemini/config/plugins/<name>/.git (excluding plugin-updater)
  $gitItems = New-Object 'System.Collections.Generic.List[object]'
  $hasGit = [bool](Get-Command git -ErrorAction SilentlyContinue)
  if ($hasGit -and (Test-Path -LiteralPath $PluginsDir)) {
    foreach ($dirInfo in (Get-ChildItem -LiteralPath $PluginsDir -Directory -ErrorAction SilentlyContinue)) {
      $pName = $dirInfo.Name
      if ($pName -ieq "plugin-updater") { continue }
      if ($handledNames.Contains($pName)) { continue }
      if (-not (Test-SafeIdentifier $pName)) { continue }
      $gitDir = Join-Path $dirInfo.FullName ".git"
      if (-not (Test-Path -LiteralPath $gitDir)) { continue }

      $manifest = Read-JsonSafe -Path (Join-Path $dirInfo.FullName "plugin.json")
      $diskVer = if ($manifest -and $manifest.version) { [string]$manifest.version } else { $null }
      $remoteUrl = "git:local"
      $needs = $false
      $status = "up-to-date"
      $latestVer = $diskVer

      $prevEap = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      try {
        $origRemote = (& git -C $dirInfo.FullName remote get-url origin 2>$null | Out-String).Trim()
        if ($origRemote) { $remoteUrl = "git:" + (Format-RedactedUrl $origRemote) }

        $dirty = (& git -C $dirInfo.FullName status --porcelain 2>$null | Out-String).Trim()
        if (-not [string]::IsNullOrWhiteSpace($dirty)) {
          $status = "dirty-skipped"
        } else {
          if ($DoRefresh) {
            $null = & git -C $dirInfo.FullName fetch --quiet 2>$null
          }
          $shortHead = (& git -C $dirInfo.FullName rev-parse --short HEAD 2>$null | Out-String).Trim()
          $upstream = (& git -C $dirInfo.FullName rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>$null | Out-String).Trim()
          if (-not $diskVer -and $shortHead) { $diskVer = $shortHead }
          $latestVer = $diskVer

          if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($upstream)) {
            $behindRaw = (& git -C $dirInfo.FullName rev-list --count "HEAD..$upstream" 2>$null | Out-String).Trim()
            $behind = 0
            if ([int]::TryParse($behindRaw, [ref]$behind) -and $behind -gt 0) {
              $shortUp = (& git -C $dirInfo.FullName rev-parse --short $upstream 2>$null | Out-String).Trim()
              $needs = $true
              $status = "update-available"
              $latestVer = if ($shortUp) { "$shortUp (+$behind)" } else { "+$behind commits" }
            }
          }
        }
      } finally {
        $ErrorActionPreference = $prevEap
      }

      $gitItems.Add([PSCustomObject]@{
        Name        = $pName
        Kind        = "git"
        Marketplace = $remoteUrl
        ConfigVer   = $diskVer
        DiskVer     = $diskVer
        LatestVer   = $latestVer
        WasDisabled = $false
        NeedsUpdate = $needs
        Status      = $status
      }) | Out-Null
    }
  }

  $allItems = New-Object 'System.Collections.Generic.List[object]'
  foreach ($m in $marketplaceItems) { $allItems.Add($m) | Out-Null }
  if ($agyFastItem) { $allItems.Add($agyFastItem) | Out-Null }
  foreach ($g in $gitItems) { $allItems.Add($g) | Out-Null }
  return $allItems.ToArray()
}

function Start-DetachedUpdater {
  # Always use inbox Windows PowerShell (Store AppExecutionAlias WindowsApps\pwsh.exe causes WMI ReturnValue=8).
  $shellExe = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  if (-not (Test-Path -LiteralPath $shellExe)) {
    $shellExe = (Get-Command powershell.exe -ErrorAction SilentlyContinue).Source
  }
  if (-not $shellExe) {
    throw "Windows PowerShell executable not found."
  }

  $argParts = New-Object 'System.Collections.Generic.List[string]'
  $argParts.Add("-NoProfile") | Out-Null
  $argParts.Add("-ExecutionPolicy") | Out-Null
  $argParts.Add("Bypass") | Out-Null
  $argParts.Add("-File") | Out-Null
  $argParts.Add('"' + $PSCommandPath + '"') | Out-Null
  $argParts.Add("-RunUpdate") | Out-Null
  $argParts.Add("-CountdownSeconds") | Out-Null
  $argParts.Add([string]$CountdownSeconds) | Out-Null
  if ($All) { $argParts.Add("-All") | Out-Null }
  if ($NoRestart) { $argParts.Add("-NoRestart") | Out-Null }

  $cmdLine = '"' + $shellExe + '" ' + ($argParts -join " ")
  $startup = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]1 } -ClientOnly
  $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine               = $cmdLine
    ProcessStartupInformation = $startup
  }

  if ($res.ReturnValue -ne 0) {
    throw "Win32_Process.Create failed with ReturnValue=$($res.ReturnValue)"
  }
  return $res.ProcessId
}

function Stop-AntigravityCleanly {
  $script:DetectedAntigravityExe = Get-RunningAntigravityExePath
  Write-Log "Closing Antigravity to release plugin directory locks..." "INFO"
  $guiProcs = Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero }
  foreach ($p in $guiProcs) {
    try { $null = $p.CloseMainWindow() } catch {}
  }

  $deadline = (Get-Date).AddSeconds(6)
  while ((Get-Date) -lt $deadline) {
    $alive = @(Get-Process -Name "Antigravity", "language_server" -ErrorAction SilentlyContinue)
    if ($alive.Count -eq 0) { break }
    Start-Sleep -Milliseconds 400
  }

  $remaining = @(Get-Process -Name "Antigravity", "language_server" -ErrorAction SilentlyContinue)
  if ($remaining.Count -gt 0) {
    Write-Log "Stopping $($remaining.Count) remaining Antigravity process(es)..." "WARN"
    foreach ($p in $remaining) {
      try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch {}
    }
  }

  $childDeadline = (Get-Date).AddSeconds(5)
  while ((Get-Date) -lt $childDeadline) {
    $children = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
      $_.ProcessId -ne $PID -and $_.CommandLine -and ($_.CommandLine -notlike "*plugin-updater*") -and (
        $_.CommandLine -like "*\.gemini\config\plugins\*" -or
        $_.CommandLine -like "*\.gemini\antigravity\lib\node_modules\sidecar_sdk*"
      )
    })
    if ($children.Count -eq 0) { break }
    Start-Sleep -Milliseconds 400
  }

  $leftChildren = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.ProcessId -ne $PID -and $_.CommandLine -and ($_.CommandLine -notlike "*plugin-updater*") -and (
      $_.CommandLine -like "*\.gemini\config\plugins\*" -or
      $_.CommandLine -like "*\.gemini\antigravity\lib\node_modules\sidecar_sdk*"
    )
  })
  foreach ($c in $leftChildren) {
    try { Stop-Process -Id $c.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
  }

  Start-Sleep -Milliseconds 1500
}

function Start-AntigravityApp {
  $target = Find-AntigravityLaunchTarget
  if (-not $target) {
    Write-Log "Antigravity executable not found; please launch Antigravity manually." "WARN"
    return
  }
  Write-Log "Relaunching Antigravity ($($target.Path))..." "INFO"
  if ($target.Kind -eq "vbs") {
    Start-Process -FilePath "$env:SystemRoot\System32\wscript.exe" -ArgumentList ('"' + $target.Path + '"')
    return
  }

  $ext = [System.IO.Path]::GetExtension($target.Path).ToLowerInvariant()
  if ($ext -ne ".exe") {
    Start-Process -FilePath $target.Path
    return
  }

  # Launch via WMI instead of Start-Process so Antigravity does NOT inherit this
  # updater's console. When it inherits the console, the blue updater window
  # stays open as long as Antigravity runs, and closing that window also closes
  # Antigravity.
  $cmdLine = '"' + $target.Path + '"'
  $workDir = [System.IO.Path]::GetDirectoryName($target.Path)
  try {
    $startup = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]1 } -ClientOnly
    $createArgs = @{
      CommandLine               = $cmdLine
      ProcessStartupInformation = $startup
    }
    if ($workDir) { $createArgs.CurrentDirectory = $workDir }
    $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments $createArgs
    if ($res -and $res.ReturnValue -eq 0) {
      return
    }
    Write-Log "Detached relaunch via WMI failed (ReturnValue=$($res.ReturnValue)); falling back to Start-Process." "WARN"
  } catch {
    Write-Log "Detached relaunch via WMI failed: $($_.Exception.Message); falling back to Start-Process." "WARN"
  }
  Start-Process -FilePath $target.Path
}

function Invoke-UpdateWorkflow {
  try {
    $Host.UI.RawUI.WindowTitle = "Antigravity Plugin Updater"
  } catch {}

  Initialize-ProxyEnv
  $agyExe = Find-AgyExe
  if (-not $agyExe) {
    Write-Log "agy.exe not found (check PATH or set AGY_CLI_PATH)." "ERROR"
    Save-RunLog
    if (-not $NoRestart) { Read-Host "Press Enter to close" | Out-Null }
    exit 1
  }

  Write-Log "Using CLI: $agyExe" "INFO"
  if ($env:HTTP_PROXY) {
    Write-Log "Proxy enabled: $(Format-RedactedUrl $env:HTTP_PROXY)" "INFO"
  } else {
    Write-Log "No proxy detected; connecting directly." "INFO"
  }

  Write-Log "Refreshing plugin catalogs and checking versions..." "INFO"
  $inventory = Get-PluginUpdateInventory -AgyExe $agyExe -DoRefresh
  $targets = if ($All) {
    @($inventory | Where-Object { $_.Status -ne "dirty-skipped" })
  } else {
    @($inventory | Where-Object { $_.NeedsUpdate })
  }

  if ($targets.Count -eq 0) {
    Write-Log "All managed plugins are already up to date. No restart needed." "SUCCESS"
    Save-RunLog
    Start-Sleep -Seconds 2
    return
  }

  Write-Log "Queued $($targets.Count) plugin(s) for update:" "INFO"
  foreach ($t in $targets) {
    $fromVer = if ($t.DiskVer) { $t.DiskVer } else { "unknown" }
    $toVer = if ($t.LatestVer) { $t.LatestVer } else { "latest" }
    Write-Log "  - $($t.Name): $fromVer -> $toVer ($($t.Marketplace))" "INFO"
  }

  $runningAntigravity = @(Get-Process -Name "Antigravity", "language_server" -ErrorAction SilentlyContinue)
  if ($runningAntigravity.Count -gt 0) {
    $script:DetectedAntigravityExe = Get-RunningAntigravityExePath
    if ($CountdownSeconds -gt 0) {
      Write-Log "Closing Antigravity in $CountdownSeconds seconds (press Ctrl+C to cancel)..." "WARN"
      for ($s = $CountdownSeconds; $s -ge 1; $s--) {
        Write-Host ("  Countdown: $s ...") -ForegroundColor Yellow
        Start-Sleep -Seconds 1
      }
    }
    Stop-AntigravityCleanly
  }

  $succeeded = 0
  $failed = 0

  foreach ($t in $targets) {
    if ($t.Kind -eq "agy-fast") {
      $agyFastDirPath = Resolve-PluginChildDir "agy-fast"
      $installMjs = Join-Path $PluginsDir "agy-fast\scripts\install.mjs"
      $manifestBefore = if ($agyFastDirPath) { Read-JsonSafe -Path (Join-Path $agyFastDirPath "plugin.json") } else { $null }
      $beforeVer = if ($manifestBefore -and $manifestBefore.version) { [string]$manifestBefore.version } elseif ($t.DiskVer) { [string]$t.DiskVer } else { $null }
      $stateBefore = Get-AgyFastUpdateState
      $beforeCommit = if ($stateBefore) { ConvertTo-NormalizedSha $stateBefore.lastAppliedCommit } else { "" }
      $expectedVer = if ($t.LatestVer) { (([string]$t.LatestVer).Trim()) -replace '^[vV]', '' } else { "" }
      $expectedCommit = if ($t.TargetCommit) { ConvertTo-NormalizedSha $t.TargetCommit } else { "" }
      Write-Log "Updating agy-fast..." "INFO"
      $prevEap = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      try {
        $out = (& node $installMjs update 2>&1 | Out-String).Trim()
        $exitCode = $LASTEXITCODE
      } finally {
        $ErrorActionPreference = $prevEap
      }
      if ($exitCode -ne 0) {
        Write-Log "agy-fast update failed (exit=$exitCode): $out" "ERROR"
        $failed++
        continue
      }

      # Never trust exit code alone: verify the installed version/commit actually
      # moved to what the check promised. Prevents a mis-tagged upstream release
      # (tag pointing at an older commit) from being reported as success.
      $manifestAfter = if ($agyFastDirPath) { Read-JsonSafe -Path (Join-Path $agyFastDirPath "plugin.json") } else { $null }
      $afterVer = if ($manifestAfter -and $manifestAfter.version) { [string]$manifestAfter.version } else { $null }
      $stateAfter = Get-AgyFastUpdateState
      $afterCommit = if ($stateAfter) { ConvertTo-NormalizedSha $stateAfter.lastAppliedCommit } else { "" }
      $guardProblem = $null
      if (-not $afterVer) {
        $guardProblem = "could not read the installed plugin.json version after update"
      } elseif ($expectedVer -and ($afterVer -ne $expectedVer)) {
        $guardProblem = "expected v$expectedVer, but the installed version is v$afterVer"
        if ($beforeVer -and ($afterVer -eq $beforeVer)) { $guardProblem += " (unchanged)" }
      } elseif ($expectedCommit -and $afterCommit -and ($afterCommit -ne $expectedCommit)) {
        $guardProblem = "installed commit is $(Get-ShortSha $afterCommit), expected $(Get-ShortSha $expectedCommit)"
      } elseif ($t.NeedsUpdate -and $beforeVer -and ($afterVer -eq $beforeVer) -and (-not $beforeCommit -or -not $afterCommit -or ($beforeCommit -eq $afterCommit))) {
        $guardProblem = "installed version/commit did not change (still v$afterVer)"
      }

      if ($guardProblem) {
        Write-Log "agy-fast update verification failed: $guardProblem. Upstream tag may point to an older commit; treating this update as failed." "ERROR"
        if ($out) { Write-Log $out "WARN" }
        $failed++
      } else {
        if ($beforeVer -and $afterVer -and ($beforeVer -ne $afterVer)) {
          Write-Log "agy-fast updated successfully (v$beforeVer -> v$afterVer)." "SUCCESS"
        } else {
          Write-Log "agy-fast updated successfully." "SUCCESS"
        }
        if ($out) { Write-Log $out "INFO" }
        $succeeded++
      }
      continue
    }

    if ($t.Kind -eq "git") {
      $gitDirPath = Resolve-PluginChildDir $t.Name
      Write-Log "Updating git plugin $($t.Name) (git pull --ff-only)..." "INFO"
      $prevEap = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      try {
        $out = (& git -C $gitDirPath pull --ff-only 2>&1 | Out-String).Trim()
        $exitCode = $LASTEXITCODE
      } finally {
        $ErrorActionPreference = $prevEap
      }
      if ($exitCode -eq 0) {
        Write-Log "$($t.Name) updated via git pull --ff-only." "SUCCESS"
        if ($out) { Write-Log $out "INFO" }
        $succeeded++
      } else {
        Write-Log "$($t.Name) git pull failed (exit=$exitCode): $out" "ERROR"
        $failed++
      }
      continue
    }

    $spec = "$($t.Name)@$($t.Marketplace)"
    Write-Log "Updating $spec ..." "INFO"
    $ok = $false
    $lastOut = ""
    for ($attempt = 1; $attempt -le 3; $attempt++) {
      $prevEap = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      try {
        $lastOut = (& $agyExe plugin install $spec 2>&1 | Out-String).Trim()
        $exitCode = $LASTEXITCODE
      } finally {
        $ErrorActionPreference = $prevEap
      }
      if ($exitCode -eq 0) {
        $ok = $true
        break
      }
      Write-Log "Attempt $attempt failed for $spec (exit=$exitCode): $lastOut" "WARN"
      if ($attempt -lt 3) {
        Start-Sleep -Seconds 2
      }
    }

    if ($ok) {
      if ($t.WasDisabled) {
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try { $null = & $agyExe plugin disable $t.Name 2>&1 } finally { $ErrorActionPreference = $prevEap }
      }
      $pDir = Resolve-PluginChildDir $t.Name
      $newManifest = if ($pDir) { Read-JsonSafe -Path (Join-Path $pDir "plugin.json") } else { $null }
      $newVer = if ($newManifest -and $newManifest.version) { [string]$newManifest.version } else { "updated" }
      Write-Log "$($t.Name) updated to $newVer." "SUCCESS"
      $succeeded++
    } else {
      Write-Log "$($t.Name) failed to update: $lastOut" "ERROR"
      $failed++
    }
  }

  Write-Log "Summary: $succeeded succeeded, $failed failed." $(if ($failed -eq 0) { "SUCCESS" } else { "WARN" })
  Save-RunLog

  if (-not $NoRestart) {
    Start-AntigravityApp
  }

  if ($failed -gt 0) {
    Write-Host ""
    Read-Host "Some plugins failed to update. Inspect $LogPath and press Enter to close" | Out-Null
    exit 1
  }

  Start-Sleep -Seconds 4
}

# Entrypoint routing
Initialize-ProxyEnv

if ($CheckOnly) {
  $agyExe = Find-AgyExe
  $items = Get-PluginUpdateInventory -AgyExe $agyExe -DoRefresh:$Refresh
  if ($Json) {
    if (@($items).Count -eq 0) {
      "[]"
    } elseif (@($items).Count -eq 1) {
      "[" + ($items[0] | ConvertTo-Json -Depth 4) + "]"
    } else {
      $items | ConvertTo-Json -Depth 4
    }
  } else {
    $items | Select-Object Name, Kind, Marketplace, DiskVer, LatestVer, NeedsUpdate, Status | Format-Table -AutoSize | Out-String -Width 180
  }
  exit 0
}

if (-not $LaunchDetached -and -not $RunUpdate) {
  if ($env:ANTIGRAVITY_AGENT -eq "1") {
    $LaunchDetached = $true
  } else {
    $RunUpdate = $true
  }
}

if ($LaunchDetached) {
  $spawnPid = Start-DetachedUpdater
  if ($Json) {
    [PSCustomObject]@{ ok = $true; detachedPid = $spawnPid; logPath = $LogPath } | ConvertTo-Json
  } else {
    Write-Output "Detached updater launched (PID=$spawnPid). Log will be written to: $LogPath"
  }
  exit 0
}

if ($RunUpdate) {
  Invoke-UpdateWorkflow
}
