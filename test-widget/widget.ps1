# Opens a separate copy of the desktop widget with a stand-in speaker and uses its controls. Needs a Windows desktop.
#   -Report   also writes the results to this file, for scripts/report.mjs
param([string]$Report)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Namespace Test -Name Native -MemberDefinition '[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string name);'
$UIA = [Windows.Automation.AutomationElement]
$title = "Speaker widget test $PID"
$dir = Join-Path ([IO.Path]::GetTempPath()) "speaker-widget-test-$PID"
[void](New-Item -ItemType Directory $dir)
$env:FAKE_DIR = $dir
$sentLog = Join-Path $dir 'sent.log'
$stateFile = Join-Path $dir 'state.json'
$errors = Join-Path $dir 'errors.txt'
$failed = 0
$failures = @()
$results = @()
function Add-Result($Name, $Result, $Ms, $Message) { $script:results += [ordered]@{ file = 'widget.ps1'; name = $Name; ms = [int]$Ms; result = $Result; error = $Message } }

function Get-Window { $h = [Test.Native]::FindWindow([NullString]::Value, $title); if ($h -ne [IntPtr]::Zero) { $UIA::FromHandle($h) } }
function Get-Control($Id) { (Get-Window).FindFirst('Descendants', (New-Object Windows.Automation.PropertyCondition $UIA::AutomationIdProperty, $Id)) }
function Get-Label($Id) { $c = Get-Control $Id; if ($c) { $c.Current.Name } }
function Test-Shown($Id) { $c = Get-Control $Id; $c -and -not $c.Current.IsOffscreen }
function Get-Height { (Get-Window).Current.BoundingRectangle.Height }
function Invoke-Button($Id) { (Get-Control $Id).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() }
function Switch-Button($Id) { (Get-Control $Id).GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle() }
function Set-Slider($Id, $Value) { (Get-Control $Id).GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern).SetValue($Value) }
function Get-Curve { (1..7 | ForEach-Object { (Get-Control "Band$_").GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern).Current.Value }) -join ' ' }
function Test-Sent($Line) { (Test-Path $sentLog) -and @(Get-Content $sentLog) -contains $Line }

# Passes as soon as the check is true, and fails if that takes too long.
function Assert-Soon($What, [scriptblock]$Check, $Seconds = 15) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  while ($watch.Elapsed.TotalSeconds -lt $Seconds) {
    try { if (& $Check) { Add-Result $What 'passed' $watch.ElapsedMilliseconds; "ok    $What ($([int]$watch.ElapsedMilliseconds) ms)"; return } } catch { Write-Verbose "Not yet: $_" }
    Start-Sleep -Milliseconds 50
  }
  $script:failed++
  $script:failures += $What
  Add-Result $What 'failed' $watch.ElapsedMilliseconds "Not true within $Seconds seconds"
  "FAIL  $What"
}

[IO.File]::WriteAllText($stateFile, '{"left":100,"top":100,"expanded":true}')
$widget = Start-Process powershell.exe -PassThru -WindowStyle Hidden -RedirectStandardError $errors -ArgumentList (
  "-NoProfile -Sta -ExecutionPolicy RemoteSigned -File `"$PSScriptRoot\..\widget\widget.ps1`" -Bridge `"$PSScriptRoot\fake-bridge.mjs`" -StateFile `"$stateFile`" -Name `"$title`"")
[void]$widget.Handle   # keeps the exit code readable
try {
  Assert-Soon 'opens and shows the speaker' { (Get-Label 'SpeakerName') -eq 'Test Speaker' -and (Get-Label 'VolumeText') -eq '15' } 60   # the first start on a fresh PC is slow
  Assert-Soon 'shows what is playing' { (Get-Label 'Track') -eq 'Test song' }
  if ($failed) { throw 'The widget did not start.' }
  $height = Get-Height

  [IO.File]::WriteAllText((Join-Path $dir 'phone'), '18')
  Invoke-Button 'Refresh'
  Assert-Soon 'refresh gets a volume set on the phone' { (Get-Label 'VolumeText') -eq '18' } 5

  Set-Slider 'Volume' 22
  Assert-Soon 'sends the volume' { Test-Sent 'setVolume 22' }

  Set-Slider 'Volume' 60
  Assert-Soon 'asks above the limit' { (Get-Label 'NoticeText') -match 'limit is 40' }
  Invoke-Button 'No'
  Assert-Soon 'cancel puts the old volume back' { (Get-Label 'VolumeText') -eq '22' -and (Get-Height) -eq $height }
  Assert-Soon 'cancel sends nothing' { -not (Test-Sent 'setVolume 60') }

  Set-Slider 'Volume' 55
  Assert-Soon 'asks again' { (Get-Height) -gt $height }
  Assert-Soon 'nothing is sent before approval' { -not (Test-Sent 'setVolume 55') }
  Invoke-Button 'Yes'
  Assert-Soon 'allow sends it' { Test-Sent 'setVolume 55' }

  Invoke-Button 'Mute'
  Assert-Soon 'mutes' { Test-Sent 'mute' }
  Invoke-Button 'Play'
  Assert-Soon 'pauses' { Test-Sent 'pause' }
  Set-Slider 'Bass' 3
  Assert-Soon 'sets bass' { Test-Sent 'execute /sec/networkaudio/tone x.com.samsung.networkaudio.bass=3' }
  Set-Slider 'Treble' -2
  Assert-Soon 'sets treble' { Test-Sent 'execute /sec/networkaudio/tone x.com.samsung.networkaudio.treble=-2' }
  Switch-Button 'ModeStandard'
  Assert-Soon 'Standard shows the equalizer instead of bass and treble' { (Test-Shown 'Band1') -and -not (Test-Shown 'Bass') }
  Switch-Button 'PresetPop'
  Assert-Soon 'Pop shows its own levels' { (Get-Curve) -eq '0 -3 3 1 -5 0 0' }
  Switch-Button 'PresetClassic'
  Assert-Soon 'Classic shows its own levels' { (Get-Curve) -eq '2 0 0 5 0 1 0' }
  Switch-Button 'PresetNormal'
  Assert-Soon 'Normal is flat' { (Get-Curve) -eq '0 0 0 0 0 0 0' }
  Switch-Button 'PresetJazz'
  Assert-Soon 'sets a preset' { Test-Sent 'execute /sec/networkaudio/eq x.com.samsung.networkaudio.EQname=JAZZ=x.com.samsung.networkaudio.action=setEQmode' }
  Assert-Soon 'remembers the preset' { ([IO.File]::ReadAllText($stateFile) | ConvertFrom-Json).sent.set_equalizer -eq 'jazz' }
  Assert-Soon 'Jazz shows its own levels' { (Get-Curve) -eq '0 0 2 4 0 0 0' }
  Set-Slider 'Band7' 4
  Assert-Soon 'a moved band keeps the rest of the preset' { Test-Sent 'execute /sec/networkaudio/eq x.com.samsung.networkaudio.EQname=NONE=x.com.samsung.networkaudio.EQband=0,0,2,4,0,0,4=x.com.samsung.networkaudio.action=setEQvalue' }
  Assert-Soon 'remembers the curve' { "$(([IO.File]::ReadAllText($stateFile) | ConvertFrom-Json).sent.set_equalizer)" -eq '0 0 2 4 0 0 4' }
  Switch-Button 'ModeMusic'
  Assert-Soon 'sets the sound mode' { Test-Sent 'execute /sec/networkaudio/soundmode x.com.samsung.networkaudio.soundmode=music' }
  Assert-Soon 'Music shows bass and treble again' { (Test-Shown 'Bass') -and -not (Test-Shown 'Band1') }
  foreach ($s in @('Night', 'advancedaudio x.com.samsung.networkaudio.nightmode'), @('Voice', 'av/soundsetting activevoiceamplifier'), @('SpaceFit', 'av/soundsetting spacefitsound'), @('AutoVolume', 'av/soundsetting autovolume'), @('Enhancement', 'advancedaudio x.com.samsung.networkaudio.voiceamplifier')) {
    Switch-Button $s[0]
    Assert-Soon "turns $($s[0]) on" { Test-Sent "execute /sec/networkaudio/$($s[1])=1" }
  }
  Assert-Soon 'remembers what was sent' { ([IO.File]::ReadAllText($stateFile) | ConvertFrom-Json).sent.set_night_mode -eq $true }
  Switch-Button 'Night'
  Assert-Soon 'turns Night off again' { Test-Sent 'execute /sec/networkaudio/advancedaudio x.com.samsung.networkaudio.nightmode=0' }

  [IO.File]::WriteAllText((Join-Path $dir 'expired'), '')
  Set-Slider 'Volume' 20
  Assert-Soon 'asks to sign in when SmartThings refuses the login' { (Get-Label 'NoticeText') -match 'needs you to sign in' -and (Test-Shown 'SignIn') -and (Test-Shown 'PasteToken') }
  [IO.File]::WriteAllText((Join-Path $dir 'unfinished'), '')
  Invoke-Button 'SignIn'
  Assert-Soon 'says what to do while signing in' { (Get-Label 'NoticeText') -match 'page that opens in your browser' -and -not (Test-Shown 'SignIn') }
  Assert-Soon 'says why a sign-in failed, and offers it again' { (Get-Label 'NoticeText') -match "wasn't finished" -and (Test-Shown 'SignIn') }
  Invoke-Button 'SignIn'
  Assert-Soon 'works again after signing in' { -not (Test-Shown 'NoticeText') -and -not (Test-Path (Join-Path $dir 'expired')) }

  Invoke-Button 'Close'
  Assert-Soon 'closes' { $widget.HasExited -and $widget.ExitCode -eq 0 }
  Assert-Soon 'leaves no process behind' { -not (Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*fake-bridge.mjs*' }) }
}
catch { $failed++; $failures += "$_"; Add-Result 'runs to the end' 'failed' 0 "$_"; "FAIL  $_" }
finally {
  if ($failed) {
    $window = Get-Window
    $details = @("Failed: $($failures -join '; ')", "Widget running: $(-not $widget.HasExited), window: $([bool]$window), session: $((Get-Process -Id $PID).SessionId)")
    try { $details += "Speaker: $(Get-Label 'SpeakerName'), volume: $(Get-Label 'VolumeText'), notice: $(Get-Label 'NoticeText')" } catch { $details += "Reading it: $_" }
    # Get-Content also reads a file that the widget still writes to.
    if (Test-Path $errors) { $details += Get-Content $errors -Raw }
    $details
    # GitHub shows this on the run's page.
    if ($env:GITHUB_ACTIONS) { "::error title=Widget test::$(($details -join [char]10) -replace '%', '%25' -replace [char]13, '' -replace [char]10, '%0A')" }
  }
  if (-not $widget.HasExited) { Stop-Process -Id $widget.Id -Force }
  Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
}
if ($Report) { [IO.File]::WriteAllText($Report, (ConvertTo-Json -Depth 4 @{ where = 'Windows, widget'; tests = $results })) }
if ($failed) { "$failed failed"; exit 1 }
'The widget works.'
