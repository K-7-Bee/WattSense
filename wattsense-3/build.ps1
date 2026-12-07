# Builds the WattSense 3.0 web app into the repository root as index.html (one HTML file; the saved
# results are loaded at run time from data/ and results/). Usage: powershell -ExecutionPolicy Bypass -File wattsense-3\build.ps1
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$root = Split-Path $here -Parent
$ew2 = Join-Path $root 'energy-watchdog-2\src'
$utf8 = New-Object Text.UTF8Encoding($false)
function Read-Src([string]$p) { [IO.File]::ReadAllText($p, $utf8) }
$scripts = @(
  (Join-Path $ew2 'engine-core.js'), (Join-Path $ew2 'engine-analysis.js'), (Join-Path $ew2 'engine-energy.js'), (Join-Path $ew2 'sample.js'), (Join-Path $ew2 'tests.js'),
  (Join-Path $here 'src\pipeline-core.js'), (Join-Path $here 'src\pipeline-run.js'), (Join-Path $here 'src\tests3.js'),
  (Join-Path $here 'src\app\app-core.js'), (Join-Path $here 'src\app\app-consumer.js'), (Join-Path $here 'src\app\app-research.js'), (Join-Path $here 'src\app\app-hardware.js')
)
$js = ($scripts | ForEach-Object { "/* ---- $([IO.Path]::GetFileName($_)) ---- */`n" + (Read-Src $_) }) -join "`n"
if ($js -match '</script') { throw 'A source file contains a literal </script> tag.' }
$css = Read-Src (Join-Path $here 'src\app\style.css')
$body = Read-Src (Join-Path $here 'src\app\body.html')
$html = @"
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WattSense 3.0</title>
<meta name="description" content="WattSense 3.0: predict, detect and optimize household appliance energy with saved, reproducible results on the UCI Appliances Energy Prediction dataset.">
<meta name="theme-color" content="#0F172A">
<style>
$css
</style>
</head>
<body>
$body
<script>
$js
</script>
<script>WS.boot().then(WS.headless);</script>
</body>
</html>
"@
$out = Join-Path $root 'index.html'
[IO.File]::WriteAllText($out, $html, $utf8)
'{0} written ({1:N0} bytes)' -f $out, (Get-Item $out).Length
