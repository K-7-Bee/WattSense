# WattSense 3.0 offline precompute. Runs the whole pipeline once on the CSV in headless Chrome/Edge
# (no Node or Python needed) and writes the saved artifacts the web app loads:
#   data/manifest.json (+ .js)   results/<name>.json (+ .js wrappers so the app also works from file://)
# Usage: powershell -ExecutionPolicy Bypass -File wattsense-3\tools\precompute.ps1 [-Csv data\energydata_complete.csv] [-Trees 100] [-Quick] [-OutRoot <folder>]
param([string]$Csv = '', [int]$Trees = 0, [switch]$Quick, [string]$OutRoot = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
if (-not $Csv) { $Csv = Join-Path $root 'data\energydata_complete.csv' }
if (-not $OutRoot) { $OutRoot = $root }
$Csv = (Resolve-Path $Csv).Path
$browser = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") |
  Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw 'Chrome or Edge is needed.' }
$gen = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
$page = ([Uri](Join-Path $PSScriptRoot 'precompute.html')).AbsoluteUri
$url = $page + '?csv=' + [Uri]::EscapeDataString(([Uri]$Csv).AbsoluteUri) + '&gen=' + [Uri]::EscapeDataString($gen)
if ($Trees -gt 0) { $url += "&trees=$Trees" }
if ($Quick) { $url += '&quick=1' }
$profile = Join-Path ([IO.Path]::GetTempPath()) ('ws3-pre-' + [guid]::NewGuid())
$cargs = @('--headless=new', '--disable-gpu', '--no-first-run', "--user-data-dir=$profile", '--allow-file-access-from-files',
  '--virtual-time-budget=3600000', '--dump-dom', $url)
Write-Output "Running pipeline on $Csv (this trains every model once; it can take several minutes)..."
$sw = [Diagnostics.Stopwatch]::StartNew()
$ErrorActionPreference = 'Continue'
$dom = & $browser @cargs 2>$null | Out-String
$ErrorActionPreference = 'Stop'
$sw.Stop()
Remove-Item -Recurse -Force $profile -ErrorAction SilentlyContinue
$m = [regex]::Match($dom, '<pre id="precompute-out" hidden="">(.*?)</pre>', 'Singleline')
if (-not $m.Success) { throw 'The pipeline did not finish (no output in the page).' }
$json = [Net.WebUtility]::HtmlDecode($m.Groups[1].Value)
Add-Type -AssemblyName System.Web.Extensions
$ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$ser.MaxJsonLength = [int]::MaxValue
$res = $ser.DeserializeObject($json)
if (-not $res['ok']) { throw ('Pipeline error: ' + $res['error']) }
$utf8 = New-Object Text.UTF8Encoding($false)
$dataDir = Join-Path $OutRoot 'data'; $resDir = Join-Path $OutRoot 'results'
New-Item -ItemType Directory -Force $dataDir, $resDir | Out-Null
$wall = [math]::Round($sw.Elapsed.TotalSeconds, 1)
foreach ($name in $res['files'].Keys) {
  $text = $res['files'][$name]
  if ($name -eq 'manifest') {
    $text = $text.Replace('"wallClockSec":null', '"wallClockSec":' + $wall.ToString([Globalization.CultureInfo]::InvariantCulture))
    $dir = $dataDir
  } else { $dir = $resDir }
  [IO.File]::WriteAllText((Join-Path $dir "$name.json"), $text, $utf8)
  [IO.File]::WriteAllText((Join-Path $dir "$name.js"), "WS_ARTIFACT('$name', $text);`n", $utf8)
  '{0,-22} {1,10:N0} bytes' -f $name, $text.Length
}
Write-Output "Done in $wall s. Artifacts generated at $gen."
