# Regenerates the demo's audio bed into ../public/audio/.
#
# Tension (drone / riser / boom) is SYNTHESIZED with ffmpeg, so it is
# 100% license-free and reproducible. The "Faah" meme hit is downloaded from
# myinstants — it is an UNLICENSED meme sound (Taileons), used only in the
# -faah social cut; the clean cut (AladeenDemoClean) omits it. The mp3 is never
# committed (public/audio/ is git-ignored); this script re-fetches it on demand.
#
# Requires: ffmpeg on PATH. Run:  powershell -File remotion/scripts/build-audio.ps1
$ErrorActionPreference = 'Stop'
$a = Join-Path $PSScriptRoot '..\public\audio'
New-Item -ItemType Directory -Force $a | Out-Null

# 1) dissonant sub-drone (tritone 58/82 Hz)
ffmpeg -y -f lavfi -i "sine=frequency=58:duration=12" -f lavfi -i "sine=frequency=82:duration=12" -filter_complex "[0][1]amix=inputs=2:normalize=0,tremolo=f=5:d=0.25,afade=t=in:d=1.5,afade=t=out:st=10.5:d=1.5,volume=0.5" "$a/drone.wav"

# 2) pink-noise riser
ffmpeg -y -f lavfi -i "anoisesrc=color=pink:duration=3.6:amplitude=0.8" -af "highpass=f=200,volume='pow(t/3.6,2.5)':eval=frame,afade=t=out:st=3.5:d=0.1" "$a/riser.wav"

# 3) cinematic sub-boom
ffmpeg -y -f lavfi -i "sine=frequency=50:duration=2" -f lavfi -i "sine=frequency=75:duration=2" -filter_complex "[0][1]amix=inputs=2:normalize=0,volume='min(1,t/0.02)*exp(-2.4*t)':eval=frame,alimiter=limit=0.9" "$a/boom.wav"


# 4) keyboard clacks (~22 mechanical key-ticks, irregular cadence) under the typed commands
$ck=@(); $cl=@(); $kt=0.05; $ki=0
while($kt -lt 1.5){ $kms=[int]($kt*1000)
  $ck += ("anoisesrc=color=white:d=0.06:amplitude=0.9,highpass=f=1100,volume='exp(-80*t)':eval=frame[c{0}];[c{0}]adelay={1}[cd{0}]" -f $ki,$kms)
  $cl += "[cd$ki]"; $kt += 0.058 + 0.022*($ki%3); $ki++ }
$kfilter = ($ck -join ';') + ';' + ($cl -join '') + ("amix=inputs={0}:normalize=0,alimiter=limit=0.9,aformat=channel_layouts=stereo[out]" -f $cl.Count)
Set-Content -Path "$a/keys.filter" -Value $kfilter -Encoding ascii -NoNewline
ffmpeg -y -filter_complex_script "$a/keys.filter" -map "[out]" -t 1.7 "$a/keys.wav"
Remove-Item "$a/keys.filter" -ErrorAction SilentlyContinue

# 4b) official/clean-cut UI sounds: ting (success bell) + error (problem buzz)
Set-Content -Path "$a/ting.filter" -Value "aevalsrc=exprs='(sin(2*PI*1318.5*t)+0.5*sin(2*PI*1976*t)+0.3*sin(2*PI*2637*t))*min(1,t/0.002)*exp(-5*t)':s=44100:d=0.7,aecho=0.9:0.4:60:0.25,volume=2.6,alimiter=limit=0.95,aformat=channel_layouts=stereo[out]" -Encoding ascii -NoNewline
ffmpeg -y -filter_complex_script "$a/ting.filter" -map "[out]" -t 0.75 "$a/ting.wav"
Set-Content -Path "$a/error.filter" -Value "aevalsrc=exprs='(sin(2*PI*233*t)+0.7*sin(2*PI*220*t)+0.4*sin(2*PI*466*t)+0.25*sin(2*PI*699*t))*min(1,t/0.002)*exp(-9*t)':s=44100:d=0.25[e0];aevalsrc=exprs='(sin(2*PI*175*t)+0.7*sin(2*PI*165*t)+0.4*sin(2*PI*350*t)+0.25*sin(2*PI*525*t))*min(1,t/0.002)*exp(-7*t)':s=44100:d=0.4[e1];[e1]adelay=150[e1d];[e0][e1d]amix=inputs=2:normalize=0,lowpass=f=3000,volume=0.95,aformat=channel_layouts=stereo[out]" -Encoding ascii -NoNewline
ffmpeg -y -filter_complex_script "$a/error.filter" -map "[out]" -t 0.6 "$a/error.wav"
Remove-Item "$a/ting.filter","$a/error.filter" -ErrorAction SilentlyContinue

# 5) the "Faah" meme hit (social cut only; unlicensed meme audio — do not redistribute)
$ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
try {
  $page = Invoke-WebRequest -Uri "https://www.myinstants.com/en/instant/faaah-63455/" -UserAgent $ua -UseBasicParsing
  $m = [regex]::Match($page.Content, '/media/sounds/[^"'']+\.mp3')
  if ($m.Success) {
    Invoke-WebRequest -Uri ("https://www.myinstants.com" + $m.Value) -UserAgent $ua -OutFile "$a/faah.mp3" -UseBasicParsing
  } else { Write-Warning "Faah mp3 URL not found; the -faah cut will be silent on the hits." }
} catch { Write-Warning "Faah download failed ($($_.Exception.Message)); render the clean cut, or supply public/audio/faah.mp3 manually." }

# 6) (social cut only) sourced trap beat — COPYRIGHTED SoundCloud track. Not committed,
#    NOT for the official/clean cut. Edit the URL / start offset, or delete this block for
#    a fully license-clean build. Uses the standalone yt-dlp.exe (temp-downloaded).
$beatUrl = 'https://soundcloud.com/samraiblade/fahh-samrai_v3'; $beatStart = 43.4  # lands the track's first FAAH on the video's drop
$yt = (Get-Command yt-dlp -ErrorAction SilentlyContinue).Source
if (-not $yt) {
  $yt = Join-Path $env:TEMP 'yt-dlp.exe'
  if (-not (Test-Path $yt)) { try { Invoke-WebRequest -Uri 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile $yt -UseBasicParsing } catch {} }
}
if (Test-Path $yt) {
  try {
    $beatFull = Join-Path $env:TEMP 'aladeen-demo-beat-full.mp3'
    $beatTemplate = Join-Path $env:TEMP 'aladeen-demo-beat-full.%(ext)s'
    & $yt -x --audio-format mp3 --audio-quality 0 --no-playlist -o $beatTemplate $beatUrl
    if (Test-Path $beatFull) {
      ffmpeg -y -ss $beatStart -t 56 -i $beatFull -af "afade=t=in:d=0.04,afade=t=out:st=54.5:d=1.5" "$a/beat.mp3"
      Remove-Item $beatFull -ErrorAction SilentlyContinue
    }
  } catch { Write-Warning "Beat download failed; the social cut will have no beat. $($_.Exception.Message)" }
}

Write-Host "audio rebuilt into $a"
