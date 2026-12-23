# Lists or controls what is playing on this PC, using Windows' own media controls. Prints JSON.
param(
  [Parameter(Mandatory)][ValidateSet('list', 'play', 'pause', 'next', 'previous')][string]$Action,
  [string]$App
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$Manager = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$Properties = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]

function Wait-Operation($Operation, $Type) {
  $task = $asTask.MakeGenericMethod($Type).Invoke($null, @($Operation))
  if (-not $task.Wait(5000)) { throw 'Windows did not answer in time.' }
  $task.Result
}
function Get-Info($Session) {
  $title = ''
  try { $title = [string](Wait-Operation ($Session.TryGetMediaPropertiesAsync()) $Properties).Title } catch { Write-Verbose "No title: $_" }
  [ordered]@{ app = $Session.SourceAppUserModelId; status = "$($Session.GetPlaybackInfo().PlaybackStatus)"; title = $title }
}

$sessions = @((Wait-Operation ($Manager::RequestAsync()) $Manager).GetSessions())
if ($Action -eq 'list') {
  ConvertTo-Json -Compress -InputObject @($sessions | ForEach-Object { Get-Info $_ })
  exit
}

$session = $sessions | Where-Object { $_.SourceAppUserModelId -eq $App } | Select-Object -First 1
if (-not $session) { throw "$App is no longer playing." }
$before = Get-Info $session
function Send-Action {
  $operation = switch ($Action) {
    'play' { $session.TryPlayAsync() }
    'pause' { $session.TryPauseAsync() }
    'next' { $session.TrySkipNextAsync() }
    'previous' { $session.TrySkipPreviousAsync() }
  }
  Wait-Operation $operation ([bool])
}
function Test-Done {
  $now = Get-Info $session
  switch ($Action) {
    'play' { $now.status -eq 'Playing' }
    'pause' { $now.status -eq 'Paused' }
    default { $now.title -and $now.title -ne $before.title }
  }
}
# Waits for the real result, not just for the request to be accepted.
function Wait-Done {
  for ($i = 0; $i -lt 12; $i++) {
    if (Test-Done) { return $true }
    Start-Sleep -Milliseconds 250
  }
  $false
}

$confirmed = (Send-Action) -and (Wait-Done)
$resent = $false
if ($confirmed -and $Action -eq 'pause') {
  # Music has been seen restarting by itself about a second after a pause.
  # The pause must hold for 2 seconds. It is sent again only once, so it never fights a person for long.
  for ($held = 0; $held -lt 8; $held++) {
    Start-Sleep -Milliseconds 250
    if (Test-Done) { continue }
    if ($resent) { break }
    $resent = $true
    if (-not ((Send-Action) -and (Wait-Done))) { break }
    $held = -1
  }
  $confirmed = $held -ge 8
}
ConvertTo-Json -Compress -InputObject ([ordered]@{ confirmed = [bool]$confirmed; resent = $resent; now = (Get-Info $session) })
