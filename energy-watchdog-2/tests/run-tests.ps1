# Runs the validation suite in headless Chrome or Edge against the built single-file app.
# Usage: powershell -ExecutionPolicy Bypass -File energy-watchdog-2\tests\run-tests.ps1 [-E2ECsv path\to\energydata_complete.csv] [-Trees 100]
param([string]$E2ECsv = '', [int]$Trees = 100, [string]$Extra = '', [switch]$UI, [string]$Profile = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$app = Join-Path $root 'Energy Watchdog 2.0.html'
if (-not (Test-Path $app)) { throw "Build first: $app not found" }
$browser = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") |
  Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw 'Chrome or Edge is needed for headless tests.' }
$profile = if ($Profile) { $Profile } else { Join-Path ([IO.Path]::GetTempPath()) ('ew2-headless-' + [guid]::NewGuid()) }
$url = ([Uri]$app).AbsoluteUri
if ($E2ECsv) { $url += $(if ($UI) { '?ui=' } else { '?e2e=' }) + [Uri]::EscapeDataString(([Uri](Resolve-Path $E2ECsv).Path).AbsoluteUri) + "&trees=$Trees$Extra" } else { $url += '?selftest' }
$cargs = @('--headless=new', '--disable-gpu', '--no-first-run', "--user-data-dir=$profile", '--allow-file-access-from-files',
  '--virtual-time-budget=900000', '--run-all-compositor-stages-before-draw', '--dump-dom', $url)
$ErrorActionPreference = 'Continue'  # the browser logs harmless lines on stderr
$dom = & $browser @cargs 2>$null | Out-String
$ErrorActionPreference = 'Stop'
if (-not $Profile) { Remove-Item -Recurse -Force $profile -ErrorAction SilentlyContinue }
$m = [regex]::Match($dom, '<pre id="selftest-out" hidden="">(.*?)</pre>', 'Singleline')
if (-not $m.Success) { Write-Output 'No test output found (the page may not have finished).'; exit 2 }
$json = [Net.WebUtility]::HtmlDecode($m.Groups[1].Value)
if ($E2ECsv) { Write-Output $json; exit 0 }
$res = $json | ConvertFrom-Json
$fail = @($res | Where-Object { -not $_.pass })
foreach ($r in $res) { '{0,-5} [{1}] {2}{3}' -f ($(if ($r.pass) { 'pass' } else { 'FAIL' })), $r.group, $r.name, ($(if ($r.detail) { ' -- ' + $r.detail } else { '' })) }
"`n$($res.Count - $fail.Count) of $($res.Count) passed"
if ($fail.Count) { exit 1 }
