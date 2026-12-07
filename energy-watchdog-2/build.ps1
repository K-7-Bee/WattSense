# Builds the single-file offline app "Energy Watchdog 2.0.html" from src/.
# Usage: powershell -ExecutionPolicy Bypass -File energy-watchdog-2\build.ps1
$ErrorActionPreference = 'Stop'
$src = Join-Path $PSScriptRoot 'src'
$out = Join-Path (Split-Path $PSScriptRoot -Parent) 'Energy Watchdog 2.0.html'
function Read-Src($name) { [IO.File]::ReadAllText((Join-Path $src $name), [Text.Encoding]::UTF8) }

$engine = 'engine-core.js', 'engine-analysis.js', 'engine-energy.js', 'sample.js', 'tests.js'
$app = 'app-core.js', 'app-predict.js', 'app-watch.js', 'app-optimizer.js', 'app-lab.js'

$sb = New-Object Text.StringBuilder
[void]$sb.Append("<!DOCTYPE html>`n<html lang=`"en`">`n<head>`n<meta charset=`"utf-8`">`n<meta name=`"viewport`" content=`"width=device-width, initial-scale=1`">`n")
[void]$sb.Append("<title>Energy Watchdog 2.0</title>`n<meta name=`"description`" content=`"Predictive household energy management on the UCI appliances dataset. Runs offline in the browser.`">`n")
[void]$sb.Append("<style>`n" + (Read-Src 'style.css') + "</style>`n</head>`n<body>`n")
[void]$sb.Append((Read-Src 'body.html'))
foreach ($f in $engine) { [void]$sb.Append("<script data-src=`"$f`">`n" + (Read-Src $f) + "</script>`n") }
foreach ($f in $app) { [void]$sb.Append("<script data-src=`"$f`">`n" + (Read-Src $f) + "</script>`n") }
[void]$sb.Append("<script>EW.boot(); EW.headless();</script>`n</body>`n</html>`n")

$html = $sb.ToString()
if (($html -split '</script>').Count - 1 -ne $engine.Count + $app.Count + 1) { throw 'A source file contains a literal </script> tag.' }
[IO.File]::WriteAllText($out, $html, (New-Object Text.UTF8Encoding $false))
"Built $out ($([math]::Round($html.Length / 1KB)) KB)"
