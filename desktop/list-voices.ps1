# list-voices.ps1: print installed SAPI voices, one per line: "name|culture".
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  foreach ($v in $synth.GetInstalledVoices()) {
    if ($v.Enabled) { [Console]::Out.WriteLine($v.VoiceInfo.Name + '|' + $v.VoiceInfo.Culture.Name) }
  }
} finally {
  $synth.Dispose()
}
