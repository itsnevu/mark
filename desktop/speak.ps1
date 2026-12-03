# speak.ps1: read text from stdin and speak it once through the default audio device.
param([int]$Rate = 0, [int]$Volume = 80, [string]$Voice = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$text = [Console]::In.ReadToEnd().Trim()
if (-not $text) { exit 0 }
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  if ($Voice) {
    try { $synth.SelectVoice($Voice) } catch { [Console]::Error.WriteLine("voice not found: $Voice") }
  }
  $synth.Rate = [Math]::Max(-10, [Math]::Min(10, $Rate))
  $synth.Volume = [Math]::Max(0, [Math]::Min(100, $Volume))
  $synth.SetOutputToDefaultAudioDevice()
  $synth.Speak($text)
} finally {
  $synth.Dispose()
}
