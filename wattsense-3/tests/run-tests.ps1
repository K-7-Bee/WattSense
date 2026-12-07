# WattSense 3.0 validation: runs the unit/e2e tests (?selftest) and the UI walk-through (?uitest)
# in headless Chrome/Edge against the built index.html and the saved artifacts, then writes
# results/validation-log.md. Usage: powershell -ExecutionPolicy Bypass -File wattsense-3\tests\run-tests.ps1 [-NoLog]
param([switch]$NoLog)
$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$app = Join-Path $root 'index.html'
$browser = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") |
  Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw 'Chrome or Edge is needed.' }
Add-Type -AssemblyName System.Web.Extensions
$ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer; $ser.MaxJsonLength = [int]::MaxValue
function Invoke-Page([string]$query) {
  $profile = Join-Path ([IO.Path]::GetTempPath()) ('ws3-test-' + [guid]::NewGuid())
  # --disable-features blocks no network: the page only loads local files. Offline readiness is part of the check.
  $cargs = @('--headless=new', '--disable-gpu', '--no-first-run', "--user-data-dir=$profile", '--allow-file-access-from-files',
    '--virtual-time-budget=600000', '--window-size=1280,900', '--dump-dom', (([Uri]$app).AbsoluteUri + $query))
  $ErrorActionPreference = 'Continue'
  $dom = & $browser @cargs 2>$null | Out-String
  $ErrorActionPreference = 'Stop'
  Remove-Item -Recurse -Force $profile -ErrorAction SilentlyContinue
  $m = [regex]::Match($dom, '<pre id="selftest-out" hidden="">(.*?)</pre>', 'Singleline')
  if (-not $m.Success) { return @(@{ suite = 'runner'; group = 'Runner'; name = "page $query finished"; pass = $false; detail = 'no output' }) }
  return $ser.DeserializeObject([Net.WebUtility]::HtmlDecode($m.Groups[1].Value))
}
$sw = [Diagnostics.Stopwatch]::StartNew()
$all = @(Invoke-Page '?selftest') + @(Invoke-Page '?uitest')
$sw.Stop()
$fail = @($all | Where-Object { -not $_['pass'] })
$lines = foreach ($r in $all) { '{0,-5} [{1} / {2}] {3}{4}' -f ($(if ($r['pass']) { 'pass' } else { 'FAIL' })), $r['suite'], $r['group'], $r['name'], ($(if ($r['detail']) { ' -- ' + $r['detail'] } else { '' })) }
$lines
"`n$($all.Count - $fail.Count) of $($all.Count) passed in $([math]::Round($sw.Elapsed.TotalSeconds,1)) s"
if (-not $NoLog) {
  $man = $ser.DeserializeObject([IO.File]::ReadAllText((Join-Path $root 'data\manifest.json')))
  $csvHash = (Get-FileHash (Join-Path $root 'data\energydata_complete.csv') -Algorithm SHA256).Hash.ToLower()
  $artRows = foreach ($k in $man['artifacts'].Keys) {
    $f = Join-Path $root "results\$k.json"
    $h = if (Test-Path $f) { (Get-FileHash $f -Algorithm SHA256).Hash.ToLower() } else { 'missing' }
    '| results/{0}.json | {1:N0} | {2} |' -f $k, $man['artifacts'][$k]['bytes'], $(if ($h -eq $man['artifacts'][$k]['sha256']) { 'matches manifest' } else { "MISMATCH ($h)" })
  }
  $log = @"
# WattSense 3.0 validation log

Run: $((Get-Date).ToUniversalTime().ToString('yyyy-MM-dd HH:mm:ss')) UTC, headless $([IO.Path]::GetFileNameWithoutExtension($browser)), page opened from file:// with no server and no network requests.

## Source and artifacts
- CSV: ``data/energydata_complete.csv``, SHA-256 ``$csvHash`` ($(if ($csvHash -eq $man['source']['sha256']) { 'matches the manifest' } else { 'DOES NOT match the manifest' })).
- Rows: raw $($man['rows']['raw']), valid $($man['rows']['valid']), excluded $($man['rows']['excluded']), expected $($man['rows']['expected']) (match: $($man['rows']['matchesExpected'])).
- Artifacts generated $($man['generatedAt']) by pipeline $($man['version']) in $($man['runtimeSec']['wallClockSec']) s (wall clock).

| File | Bytes | SHA-256 check (file on disk) |
|---|---:|---|
$($artRows -join "`n")

## Tests: $($all.Count - $fail.Count) of $($all.Count) passed
Suites: ``3.0`` pipeline and artifact tests, ``2.0`` engine tests (kept), ``ui`` walk-through of every page with the saved artifacts. These check the code and the artifacts' internal consistency. They do not validate any scientific finding.

``````
$($lines -join "`n")
``````
"@
  [IO.File]::WriteAllText((Join-Path $root 'results\validation-log.md'), $log, (New-Object Text.UTF8Encoding($false)))
  'Wrote results/validation-log.md'
}
if ($fail.Count) { exit 1 }
