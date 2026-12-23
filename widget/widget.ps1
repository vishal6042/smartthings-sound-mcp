# A small desktop widget for the speaker. It runs bridge.mjs, which uses the same tools and limits as the MCP server.
#   -Install   puts a shortcut on the desktop and starts the widget from it
#   The other options let test-widget/widget.ps1 run a separate copy with a stand-in speaker.
# Keep this file ASCII: Windows PowerShell misreads other characters.
[Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSReviewUnusedParameter', 'Bridge', Justification = 'Start-Bridge uses it')]
param(
  [switch]$Install,
  [string]$Bridge = (Join-Path $PSScriptRoot 'bridge.mjs'),
  [string]$StateFile = (Join-Path $PSScriptRoot 'state.json'),
  [string]$Name = 'Speaker widget'
)
$ErrorActionPreference = 'Stop'
$Root = Split-Path $PSScriptRoot
$LinkName = 'Speaker widget.lnk'

function New-WidgetShortcut($Folder) {
  $path = Join-Path $Folder $LinkName
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
  # conhost --headless runs PowerShell without a console window.
  $link.TargetPath = "$env:SystemRoot\System32\conhost.exe"
  $link.Arguments = "--headless powershell.exe -NoProfile -Sta -ExecutionPolicy RemoteSigned -File `"$PSCommandPath`""
  $link.WorkingDirectory = $Root
  $link.IconLocation = "$env:SystemRoot\System32\mmsys.cpl,0"
  $link.Description = 'Speaker controls on the desktop'
  $link.Save()
  $path
}

if ($Install) {
  $path = New-WidgetShortcut ([Environment]::GetFolderPath('Desktop'))
  Start-Process explorer.exe "`"$path`""
  "Created $path and started the widget."
  exit
}

# Only one widget. Starting it again brings the running one to the front.
$showSignal = New-Object System.Threading.EventWaitHandle $false, 'AutoReset', "Local\$Name show"
$first = $false
$single = New-Object System.Threading.Mutex $true, "Local\$Name", ([ref]$first)
if (-not $first) { [void]$showSignal.Set(); exit }

Add-Type -AssemblyName PresentationFramework, System.Windows.Forms, System.Drawing
Add-Type -Namespace Speaker -Name Native -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string name);
[DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int index);
[DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr h, int index, int value);
[DllImport("user32.dll")] public static extern IntPtr SetWindowLongPtr(IntPtr h, int index, IntPtr value);
'@

$window = [Windows.Markup.XamlReader]::Parse([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'widget.xaml')))
$window.Title = $Name
$ui = @{}
foreach ($id in [regex]::Matches([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'widget.xaml')), '<(?:Border|Grid|ColumnDefinition|StackPanel|Button|ToggleButton|Slider|TextBlock|Ellipse|MenuItem) x:Name="(\w+)"') | ForEach-Object { $_.Groups[1].Value }) {
  $found = $window.FindName($id)
  if ($found) { $ui[$id] = $found }
}

# ---- Saved state: place, pin, and the settings last sent (the speaker can't report those)
$sent = @{}
$saved = $null
try { $saved = [IO.File]::ReadAllText($StateFile) | ConvertFrom-Json } catch { Write-Verbose "No saved state: $_" }
if ($saved.sent) { foreach ($p in $saved.sent.PSObject.Properties) { $sent[$p.Name] = $p.Value } }

function Save-State {
  $state = [ordered]@{
    left = $window.Left; top = $window.Top; onTop = $window.Topmost
    expanded = $ui.Settings.Visibility -eq 'Visible'; sent = $sent
  }
  try { [IO.File]::WriteAllText($StateFile, (ConvertTo-Json -Depth 4 $state)) } catch { Write-Verbose "State not saved: $_" }
}

# ---- Talking to the bridge
$proc = $null
$reading = $null
$pending = @{}
$nextId = 0
$question = 0
$cancelled = $false   # true when the person just said no, so they needn't be told
$limit = 100
$known = @{ volume = $null; muted = $false; app = $null; playing = $false }
$volumeSentAt = [datetime]::MinValue
$refreshedAt = [datetime]::MinValue
$pressedAt = [datetime]::MinValue   # when Refresh was last pressed
$setting = $false   # true while the code, not the person, changes a control
$dirty = @{}
$quitting = $false
$statusFailed = $false
$signInProblem = ''   # why the last sign-in failed

function Start-Bridge {
  $info = New-Object Diagnostics.ProcessStartInfo 'node', "`"$Bridge`""
  $info.WorkingDirectory = $Root
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardInput = $true
  $info.RedirectStandardOutput = $true
  $info.StandardOutputEncoding = New-Object Text.UTF8Encoding $false
  try { $script:proc = [Diagnostics.Process]::Start($info) }
  catch {
    $script:proc = $null
    Show-Notice "Couldn't start Node.js. Install version 20 or later, then refresh."
    return $false
  }
  $script:reading = $proc.StandardOutput.ReadLineAsync()
  $true
}

function Send-Line($Message) {
  $bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -Compress -Depth 5 $Message) + "`n")
  $stream = $proc.StandardInput.BaseStream
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Flush()
}

# Runs a tool. $Then gets the result and $Context when it arrives.
function Invoke-Tool($Tool, $Arguments, $Then, $Context) {
  if (-not $proc -and -not (Start-Bridge)) { return }
  $script:nextId++
  $pending[$nextId] = @{ Tool = $Tool; Then = $Then; Context = $Context }
  try { Send-Line @{ id = $nextId; tool = $Tool; args = $Arguments } } catch { $pending.Remove($nextId) }
}

function Test-Pending($Tool) { [bool]($pending.Values | Where-Object { $_.Tool -eq $Tool }) }

function Receive-Lines {
  while ($reading -and $reading.IsCompleted) {
    $line = if ($reading.IsFaulted) { $null } else { $reading.Result }
    if ($null -eq $line) {
      # The bridge ended. The next refresh or click starts it again.
      $script:reading = $null; $script:proc = $null
      $pending.Clear(); Close-Question
      Set-Dot '#FF6B6B'
      if ($ui.Notice.Visibility -ne 'Visible') { Show-Notice 'The speaker connection stopped. Press the refresh button at the top.' }
      return
    }
    $script:reading = $proc.StandardOutput.ReadLineAsync()
    $m = $line | ConvertFrom-Json
    if ($m.ask) { Show-Question $m }
    elseif ($pending.ContainsKey([int]$m.id)) {
      $job = $pending[[int]$m.id]
      $pending.Remove([int]$m.id)
      & $job.Then $m $job.Context
    }
  }
}

# ---- Notices and questions
function Set-Dot($Color) { $ui.Dot.Fill = [Windows.Media.BrushConverter]::new().ConvertFromString($Color) }

function Show-Notice($Text) {
  if ($question) { return }   # never replace a question that waits for an answer
  $needsLogin = $Text -match '\btoken\b|sign.in'
  $signingIn = $needsLogin -and (Test-Pending 'signin')
  $ui.NoticeText.Text = if ($signingIn) { 'Sign in on the page that opens in your browser, with the Samsung account your speaker is on. The first time, it can take a minute to open.' }
  elseif ($needsLogin -and $signInProblem) { $signInProblem }
  elseif ($needsLogin) { 'SmartThings needs you to sign in. You do this once, and the login then renews itself.' }
  else { $Text }
  $ui.NoticeText.ToolTip = $Text
  $ui.TokenHelp.Visibility = if ($needsLogin -and -not $signingIn) { 'Visible' } else { 'Collapsed' }
  $ui.Question.Visibility = 'Collapsed'
  $ui.Notice.Visibility = 'Visible'
}

function Hide-Notice { if (-not $question) { $ui.Notice.Visibility = 'Collapsed' } }

function Show-Question($Message) {
  $script:question = 0
  Show-Notice $Message.message
  $ui.TokenHelp.Visibility = 'Collapsed'
  $ui.Question.Visibility = 'Visible'
  $script:question = $Message.ask
}

function Close-Question {
  if (-not $question) { return }
  $script:question = 0
  Hide-Notice
}

function Send-Answer($Approve) {
  $ask = $question
  $script:cancelled = -not $Approve
  Close-Question
  if ($ask) { Send-Line @{ ask = $ask; approve = $Approve } }
}

# ---- Showing what is known
function Set-Slider($Slider, $Value) {
  $script:setting = $true
  $Slider.Value = $Value
  $script:setting = $false
}

function Set-Checked($Button, $Value) {
  $script:setting = $true
  $Button.IsChecked = $Value
  $script:setting = $false
}

function Show-VolumeColor {
  $color = if ($known.muted) { 'Muted' } elseif ($ui.Volume.Value -gt $limit) { 'Loud' } else { 'Accent' }
  $ui.Volume.Foreground = $window.FindResource($color)
}

function Show-Volume {
  $ui.VolumeText.Text = [string][int]$ui.Volume.Value
  Show-VolumeColor
}

function Show-Limit {
  $ui.LimitMark.Visibility = if ($limit -lt 100) { 'Visible' } else { 'Collapsed' }
  $ui.BelowLimit.Width = New-Object Windows.GridLength $limit, 'Star'
  $ui.AboveLimit.Width = New-Object Windows.GridLength (100 - $limit), 'Star'
}

function Show-Mute {
  $ui.Mute.Content = [string][char]$(if ($known.muted) { 0xE74F } else { 0xE767 })
  $ui.Mute.ToolTip = if ($known.muted) { 'Unmute' } else { 'Mute' }
  Show-VolumeColor
}

function Show-Media($Sessions) {
  $s = @($Sessions | Where-Object { $_.status -eq 'Playing' }) + @($Sessions | Where-Object { $_.status -eq 'Paused' }) | Select-Object -First 1
  $known.app = $s.app
  $known.playing = $s.status -eq 'Playing'
  $ui.Track.Text = if (-not $s) { 'Nothing playing on this PC' } elseif ($s.title) { $s.title } else { $s.app }
  $ui.Track.Foreground = $window.FindResource($(if ($s) { 'Ink' } else { 'Quiet' }))
  $ui.Track.FontWeight = if ($s) { 'SemiBold' } else { 'Normal' }
  $ui.Track.ToolTip = if ($s) { $ui.Track.Text } else { 'Music sent from a phone must be controlled on the phone.' }
  $ui.Play.Content = [string][char]$(if ($known.playing) { 0xE769 } else { 0xE768 })
  $ui.Play.ToolTip = if ($known.playing) { 'Pause' } else { 'Play' }
  foreach ($b in 'Play', 'Next', 'Previous') { $ui[$b].IsEnabled = [bool]$s }
}

$tones = @{ Bass = 'set_bass'; Treble = 'set_treble' }
$switches = @{ SpaceFit = 'set_spacefit'; AutoVolume = 'set_auto_volume'; Voice = 'set_voice_amplifier'; Enhancement = 'set_voice_enhancement'; Night = 'set_night_mode' }
$modes = @{ ModeAdaptive = 'adaptive'; ModeStandard = 'standard'; ModeMusic = 'music' }
$presets = @{ PresetNormal = 'normal'; PresetPop = 'pop'; PresetJazz = 'jazz'; PresetClassic = 'classic' }
$bands = 1..7 | ForEach-Object { "Band$_" }
# The levels behind each preset, as the Samsung Sound app shows them for a Music Studio 5
$curves = @{
  normal  = 0, 0, 0, 0, 0, 0, 0
  pop     = 0, -3, 3, 1, -5, 0, 0
  jazz    = 0, 0, 2, 4, 0, 0, 0
  classic = 2, 0, 0, 5, 0, 1, 0
}

# Like the Samsung Sound app: the equalizer in Standard, bass and treble in the other modes.
function Show-Tones($Mode) {
  $ui.Equalizer.Visibility = if ($Mode -eq 'standard') { 'Visible' } else { 'Collapsed' }
  $ui.Tones.Visibility = if ($Mode -eq 'standard') { 'Collapsed' } else { 'Visible' }
}

# Dimmed while the levels aren't known
function Show-Curve($Levels) {
  for ($i = 0; $i -lt 7; $i++) {
    Set-Slider $ui[$bands[$i]] $(if ($Levels) { $Levels[$i] } else { 0 })
    $ui[$bands[$i]].Opacity = if ($Levels) { 1 } else { 0.45 }
  }
}

# What was last sent is a preset's name or seven levels.
function Show-Equalizer {
  if ((Test-Pending 'set_equalizer') -or ($bands | Where-Object { $dirty[$_] })) { return }
  $curve = $sent['set_equalizer']
  foreach ($n in $presets.Keys) { Set-Checked $ui[$n] ($curve -is [string] -and $curve -eq $presets[$n]) }
  Show-Curve $(if ($curve -is [string]) { $curves[$curve] } else { $curve })
}

function Show-Settings {
  foreach ($n in $tones.Keys) {
    if ($dirty[$n] -or (Test-Pending $tones[$n])) { continue }
    $value = $sent[$tones[$n]]
    Set-Slider $ui[$n] ([double]$value)
    $ui["${n}Text"].Text = if ($null -eq $value) { '?' } else { [string]$value }
    $ui[$n].Opacity = if ($null -eq $value) { 0.45 } else { 1 }
  }
  foreach ($n in $switches.Keys) {
    if (Test-Pending $switches[$n]) { continue }
    $value = $sent[$switches[$n]]
    Set-Checked $ui[$n] ($value -eq $true)
    $ui[$n].Tag = if ($null -eq $value) { '?' } elseif ($value) { 'On' } else { 'Off' }
    $name = [Windows.Automation.AutomationProperties]::GetName($ui[$n])
    # The speaker can't report these, so this never claims more than what was sent.
    $state = if ($null -eq $value) { 'not set here yet' } elseif ($value) { 'on, as last set here' } else { 'off, as last set here' }
    $ui[$n].ToolTip = "${name}: $state`n$([Windows.Automation.AutomationProperties]::GetHelpText($ui[$n]))"
  }
  if (-not (Test-Pending 'set_sound_mode')) {
    foreach ($n in $modes.Keys) { Set-Checked $ui[$n] ($sent['set_sound_mode'] -eq $modes[$n]) }
    Show-Tones $sent['set_sound_mode']
  }
  Show-Equalizer
}

# ---- Actions
$onMedia = { param($r) if (-not $r.error) { Show-Media ($r.text | ConvertFrom-Json) } }

$onStatus = {
  param($r)
  if ($r.error) {
    Set-Dot '#FF6B6B'
    $script:statusFailed = $true
    Show-Notice $r.text
    # Playback needs no login, so it keeps working.
    Invoke-Tool 'media' @{} $onMedia
    return
  }
  $s = $r.text | ConvertFrom-Json
  $ui.Refresh.ToolTip = "Gets volume, mute, power, input and what is playing`nLast checked at $([datetime]::Now.ToString('T'))"
  $ui.SpeakerName.Text = $s.name
  $ui.Dot.ToolTip = "Power: $($s.power)   Input: $($s.input)$(if ($s.connection -eq 'offline') { '   Offline' })"
  Set-Dot $(if ($s.power -eq 'off' -or $s.connection -eq 'offline') { '#707689' } else { '#6CCB5F' })
  $script:limit = $s.volumeLimit
  Show-Limit
  $busy = $dirty.Volume -or (Test-Pending 'set_volume') -or ([datetime]::Now - $volumeSentAt).TotalSeconds -lt 6
  if ($null -ne $s.volume -and -not $busy) {
    $known.volume = [int]$s.volume
    Set-Slider $ui.Volume $s.volume
    Show-Volume
  }
  $ui.Volume.IsEnabled = $s.offers -contains 'audioVolume'
  $ui.Mute.IsEnabled = $s.offers -contains 'audioMute'
  if ($s.mute -and -not (Test-Pending 'set_mute')) { $known.muted = $s.mute -eq 'muted'; Show-Mute }
  if ($s.playingOnThisPC -isnot [string] -and -not (Test-Pending 'control_playback')) { Show-Media $s.playingOnThisPC }
  # Clears only a notice this check can disprove, not one about something else that failed.
  if ($statusFailed -or $ui.TokenHelp.Visibility -eq 'Visible') { Hide-Notice }
  $script:statusFailed = $false
}

function Update-Status {
  $script:refreshedAt = [datetime]::Now
  if (-not (Test-Pending 'get_speaker_status')) { Invoke-Tool 'get_speaker_status' @{} $onStatus }
}

$onVolume = {
  param($r, $level)
  Close-Question
  if ($r.error) {
    if ($null -ne $known.volume -and -not $dirty.Volume) { Set-Slider $ui.Volume $known.volume; Show-Volume }
    if (-not $cancelled) { Show-Notice $r.text }
  }
  else { $known.volume = $level; $script:volumeSentAt = [datetime]::Now }
  $script:cancelled = $false
}

# Keeps a setting only once the speaker's service has accepted it. Otherwise the old one is shown again.
$onSetting = {
  param($r, $context)
  if ($r.error) { Show-Notice $r.text } else { $sent[$context.Tool] = $context.Value; Save-State }
  Show-Settings
}

function Send-Setting($Tool, $Argument, $Value) {
  Hide-Notice
  Invoke-Tool $Tool @{ $Argument = $Value } $onSetting @{ Tool = $Tool; Value = $Value }
}

function Send-Curve {
  $levels = [int[]]($bands | ForEach-Object { $ui[$_].Value })
  if (-not ($levels -ne 0)) { Send-Setting 'set_equalizer' 'preset' 'normal' }
  else { Send-Setting 'set_equalizer' 'bands' $levels }
}

$onMute = {
  param($r, $muted)
  if ($r.error) { $known.muted = -not $muted; Show-Notice $r.text }
  Show-Mute
}

$onPlayback = {
  param($r)
  if ($r.error) { Show-Notice $r.text }
  Invoke-Tool 'media' @{} $onMedia
}

function Send-Playback($Action) {
  if (-not $known.app -or (Test-Pending 'control_playback')) { return }
  Hide-Notice
  foreach ($b in 'Play', 'Next', 'Previous') { $ui[$b].IsEnabled = $false }
  Invoke-Tool 'control_playback' @{ action = $Action; app = $known.app } $onPlayback
}

# Sliders are sent a moment after they stop moving, not at every step.
$sendTimer = New-Object Windows.Threading.DispatcherTimer
$sendTimer.Interval = [timespan]::FromMilliseconds(350)
$sendTimer.Add_Tick({
    if ([Windows.Input.Mouse]::LeftButton -eq 'Pressed') { return }
    $sendTimer.Stop()
    $curveMoved = $false
    foreach ($n in @($dirty.Keys)) {
      $dirty.Remove($n)
      if ($bands -contains $n) { $curveMoved = $true; continue }
      $value = [int]$ui[$n].Value
      if ($n -ne 'Volume') { if ($sent[$tones[$n]] -ne $value -or $null -eq $sent[$tones[$n]]) { Send-Setting $tones[$n] 'level' $value } }
      elseif ($value -ne $known.volume -or (Test-Pending 'set_volume')) {
        if ($question) { Send-Answer $false }
        Hide-Notice
        Invoke-Tool 'set_volume' @{ level = $value } $onVolume $value
      }
    }
    if ($curveMoved) { Send-Curve }
  })
foreach ($n in @('Volume', 'Bass', 'Treble') + $bands) {
  $ui[$n].Uid = $n
  $touched = {
    param($s)
    if ($setting) { return }
    if ($s.Uid -eq 'Volume') { Show-Volume }
    elseif ($bands -contains $s.Uid) {
      foreach ($p in $presets.Keys) { Set-Checked $ui[$p] $false }
      foreach ($b in $bands) { $ui[$b].Opacity = 1 }
    }
    else { $ui["$($s.Uid)Text"].Text = [string][int]$s.Value; $s.Opacity = 1 }
    $dirty[$s.Uid] = $true
    $sendTimer.Stop(); $sendTimer.Start()
  }
  $ui[$n].Add_ValueChanged($touched)
  # Also counts a click that leaves the slider where it is, so an unknown level can be set to 0.
  $ui[$n].Add_PreviewMouseLeftButtonUp($touched)
  # A press anywhere on the slider picks up the grip, so it can be dragged on without letting go.
  [void]$ui[$n].ApplyTemplate()
  $ui[$n].Template.FindName('PART_Track', $ui[$n]).Thumb.Add_MouseEnter({
      param($s, $e)
      if ($e.LeftButton -ne 'Pressed' -or $e.MouseDevice.Captured) { return }
      $press = New-Object Windows.Input.MouseButtonEventArgs $e.MouseDevice, $e.Timestamp, 'Left'
      $press.RoutedEvent = [Windows.UIElement]::MouseLeftButtonDownEvent
      $s.RaiseEvent($press)
    })
  $ui[$n].Add_MouseWheel({ param($s, $e) $s.Value += [Math]::Sign($e.Delta); $e.Handled = $true })
}

$ui.Mute.Add_Click({
    if (Test-Pending 'set_mute') { return }
    Hide-Notice
    $muted = -not $known.muted
    $known.muted = $muted   # shown at once, and put back if it fails
    Show-Mute
    Invoke-Tool 'set_mute' @{ muted = $muted } $onMute $muted
  })
$ui.Play.Add_Click({ Send-Playback $(if ($known.playing) { 'pause' } else { 'play' }) })
$ui.Next.Add_Click({ Send-Playback 'next' })
$ui.Previous.Add_Click({ Send-Playback 'previous' })
# Checked and Unchecked, not Click: screen readers switch a button without clicking it.
$onSwitch = {
  param($s)
  if ($setting) { return }
  $tool = $switches[$s.Uid]
  if (Test-Pending $tool) { Set-Checked $s ($s.Tag -eq 'On'); return }
  $on = [bool]$s.IsChecked
  $s.Tag = if ($on) { 'On' } else { 'Off' }
  Send-Setting $tool 'on' $on
}
$onMode = {
  param($s)
  if ($setting) { return }
  foreach ($m in $modes.Keys) { Set-Checked $ui[$m] ($m -eq $s.Uid) }
  Show-Tones $modes[$s.Uid]
  Send-Setting 'set_sound_mode' 'mode' $modes[$s.Uid]
}
$onPreset = {
  param($s)
  if ($setting) { return }
  foreach ($p in $presets.Keys) { Set-Checked $ui[$p] ($p -eq $s.Uid) }
  foreach ($b in $bands) { $dirty.Remove($b) }   # the preset replaces a band that was just moved
  Show-Curve $curves[$presets[$s.Uid]]
  Send-Setting 'set_equalizer' 'preset' $presets[$s.Uid]
}
foreach ($n in $presets.Keys) { $ui[$n].Uid = $n; $ui[$n].Add_Checked($onPreset); $ui[$n].Add_Unchecked($onPreset) }
foreach ($n in $switches.Keys) { $ui[$n].Uid = $n; $ui[$n].Add_Checked($onSwitch); $ui[$n].Add_Unchecked($onSwitch) }
foreach ($n in $modes.Keys) { $ui[$n].Uid = $n; $ui[$n].Add_Checked($onMode); $ui[$n].Add_Unchecked($onMode) }
$ui.Yes.Add_Click({ Send-Answer $true })
$ui.No.Add_Click({ Send-Answer $false })
$onSignIn = {
  param($r)
  $script:signInProblem = if ($r.error) { $r.text } else { '' }
  if ($r.error) { Show-Notice $r.text }
  else { Hide-Notice; Update-Status }
}
$ui.SignIn.Add_Click({
    $script:signInProblem = ''
    Invoke-Tool 'signin' @{} $onSignIn
    if (Test-Pending 'signin') { Show-Notice 'sign in' }
  })
$ui.GetToken.Add_Click({ Start-Process 'https://account.smartthings.com/tokens' })
$ui.PasteToken.Add_Click({
    $token = [Windows.Clipboard]::GetText().Trim()
    if ($token -notmatch '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$') {
      $ui.NoticeText.Text = "The clipboard doesn't hold a SmartThings token. Copy the token, then choose Paste token."
      return
    }
    [IO.File]::WriteAllText((Join-Path $Root 'token.txt'), $token)
    # These buttons show only when SmartThings refuses the login, which would otherwise still be used first.
    Remove-Item (Join-Path $Root 'signin\data\login.json') -ErrorAction Ignore
    $ui.NoticeText.Text = 'Token saved. Checking...'
    Update-Status
  })

# ---- The window itself
function Get-WorkArea {
  $scale = 1
  $source = [Windows.PresentationSource]::FromVisual($window)
  if ($source) { $scale = $source.CompositionTarget.TransformToDevice.M11 }
  $point = New-Object Drawing.Point ([int](($window.Left + 20) * $scale)), ([int](($window.Top + 20) * $scale))
  $area = [Windows.Forms.Screen]::FromPoint($point).WorkingArea
  New-Object Windows.Rect ($area.X / $scale), ($area.Y / $scale), ($area.Width / $scale), ($area.Height / $scale)
}

function Show-Pin {
  $ui.Pin.Content = [string][char]$(if ($window.Topmost) { 0xE840 } else { 0xE718 })
  $ui.Pin.Foreground = $window.FindResource($(if ($window.Topmost) { 'AccentInk' } else { 'Quiet' }))
  $ui.Pin.ToolTip = if ($window.Topmost) { 'On top of other windows. Click to leave it on the desktop.' } else { 'Keep on top of other windows' }
}

function Set-Expanded($Open) {
  $ui.Settings.Visibility = if ($Open) { 'Visible' } else { 'Collapsed' }
  $ui.Expand.Foreground = $window.FindResource($(if ($Open) { 'AccentInk' } else { 'Quiet' }))
  $ui.Expand.ToolTip = if ($Open) { 'Hide sound settings' } else { 'Sound settings' }
}

$ui.Card.Add_MouseLeftButtonDown({ $window.DragMove(); Save-State })
$ui.Expand.Add_Click({ Set-Expanded ($ui.Settings.Visibility -ne 'Visible'); Save-State })
$ui.Pin.Add_Click({ $window.Topmost = -not $window.Topmost; Show-Pin; Save-State })
$ui.Close.Add_Click({ $window.Close() })
$ui.MenuClose.Add_Click({ $window.Close() })
$ui.MenuRefresh.Add_Click({ Update-Status })
$ui.Refresh.Add_Click({
    $script:pressedAt = [datetime]::Now
    $ui.Refresh.IsEnabled = $false
    $turn = New-Object Windows.Media.Animation.DoubleAnimation 0, 360, ([timespan]::FromMilliseconds(700))
    $ui.Refresh.RenderTransform.BeginAnimation([Windows.Media.RotateTransform]::AngleProperty, $turn)
    Update-Status
  })
$startupLink = Join-Path ([Environment]::GetFolderPath('Startup')) $LinkName
$ui.Card.Add_ContextMenuOpening({ $ui.MenuStartup.IsChecked = Test-Path $startupLink })
$ui.MenuStartup.Add_Click({
    if ($ui.MenuStartup.IsChecked) { [void](New-WidgetShortcut (Split-Path $startupLink)) }
    elseif (Test-Path $startupLink) { Remove-Item $startupLink }
  })
# Looking at the widget is a good moment to catch changes made on the phone.
$window.Add_MouseEnter({ if (([datetime]::Now - $refreshedAt).TotalSeconds -gt 10) { Update-Status } })

$window.Add_SizeChanged({
    $e = $args[1]
    if (-not $e.HeightChanged -or $e.PreviousSize.Height -eq 0) { return }
    # In the lower half of the screen it grows upwards, so it never runs off the bottom.
    $area = Get-WorkArea
    if ($window.Top + $e.PreviousSize.Height / 2 -gt $area.Top + $area.Height / 2) { $window.Top += $e.PreviousSize.Height - $e.NewSize.Height }
  })

$window.Add_SourceInitialized({
    # A tool window stays out of Alt+Tab.
    $handle = (New-Object Windows.Interop.WindowInteropHelper $window).Handle
    [void][Speaker.Native]::SetWindowLong($handle, -20, ([Speaker.Native]::GetWindowLong($handle, -20) -bor 0x80))
    # Belonging to the desktop keeps it visible after Win+D. Set here because WPF replaces an owner given earlier.
    [void][Speaker.Native]::SetWindowLongPtr($handle, -8, [Speaker.Native]::FindWindow('Progman', [NullString]::Value))
  })
$window.Add_ContentRendered({
    $area = Get-WorkArea
    $window.Left = [Math]::Max($area.Left, [Math]::Min($window.Left, $area.Right - $window.ActualWidth))
    $window.Top = [Math]::Max($area.Top, [Math]::Min($window.Top, $area.Bottom - $window.ActualHeight))
  })
$window.Add_Closing({ $script:quitting = $true; Save-State })
$window.Add_Closed({ $window.Dispatcher.InvokeShutdown() })
$window.Dispatcher.Add_UnhandledException({ $args[1].Handled = $true; Show-Notice "Widget error: $($args[1].Exception.Message)" })

$area = [Windows.SystemParameters]::WorkArea
$window.Left = if ($null -ne $saved.left) { $saved.left } else { $area.Right - $window.Width }
$window.Top = if ($null -ne $saved.top) { $saved.top } else { $area.Bottom - 126 }
$window.Topmost = $saved.onTop -eq $true
Set-Expanded ($saved.expanded -eq $true)
Show-Pin
Show-Settings

$tick = New-Object Windows.Threading.DispatcherTimer
$tick.Interval = [timespan]::FromMilliseconds(100)
$tick.Add_Tick({
    Receive-Lines
    if ($showSignal.WaitOne(0)) { [void]$window.Activate() }
    # SmartThings allows 10 status reads a minute. This takes 4, which leaves room for the check after each change.
    if (([datetime]::Now - $refreshedAt).TotalSeconds -gt 15) { Update-Status }
    # The same limit is why the refresh button rests for a moment after each press.
    if (-not $ui.Refresh.IsEnabled -and ([datetime]::Now - $pressedAt).TotalSeconds -gt 6) { $ui.Refresh.IsEnabled = $true }
  })
$tick.Start()
$window.Show()
[void]$window.Activate()
[Windows.Threading.Dispatcher]::Run()

if ($proc) { try { $proc.StandardInput.Close() } catch { Write-Verbose "Already closed: $_" } }
$single.ReleaseMutex()
$single.Dispose()
if (-not $quitting) {
  # Windows closes the widget when Explorer restarts. Come back once the desktop has.
  while ([Speaker.Native]::FindWindow('Progman', [NullString]::Value) -eq [IntPtr]::Zero) { Start-Sleep -Seconds 1 }
  Start-Sleep -Seconds 2
  Start-Process "$env:SystemRoot\System32\conhost.exe" "--headless powershell.exe -NoProfile -Sta -ExecutionPolicy RemoteSigned -File `"$PSCommandPath`""
}
