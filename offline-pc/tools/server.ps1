# Fānyì 73 offline starter for Windows. Serves the app from this CD or folder on this PC only
# (http://localhost:7373), then opens it in Chrome or Edge. Needs no internet and installs nothing.
# Close this window to stop Fānyì 73.
$ErrorActionPreference = 'Stop'
$Port = 7373
$Root = Join-Path (Split-Path -Parent $PSScriptRoot) 'site'
$Url  = "http://localhost:$Port/fanyi-73/"
$Types = @{ '.html'='text/html; charset=utf-8'; '.js'='text/javascript'; '.mjs'='text/javascript'; '.json'='application/json';
  '.wasm'='application/wasm'; '.webmanifest'='application/manifest+json'; '.png'='image/png'; '.css'='text/css';
  '.wav'='audio/wav'; '.txt'='text/plain; charset=utf-8'; '.gz'='application/gzip'; '.svg'='image/svg+xml' }

function Open-App {
  $candidates = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LocalAppData\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe")
  foreach ($b in $candidates) { if ($b -and (Test-Path $b)) { Start-Process $b "--app=$Url"; return } }
  Start-Process $Url   # default browser
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try { $listener.Start() } catch {
  # Already running (for example started twice): just open it.
  Write-Host "Fanyi 73 is already running. Opening it..."; Open-App; Start-Sleep 3; exit
}
Write-Host ""
Write-Host "  Fanyi 73 is running at $Url"
Write-Host "  Keep this window open while you use it. Close it to stop."
Write-Host ""
if ($env:FANYI_NO_BROWSER -ne '1') { Open-App }

# This computer's own fixed id, for the product code (the app turns it into a Request ID; it never leaves this PC).
$MachineId = ''
try { $MachineId = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Cryptography' -Name MachineGuid).MachineGuid } catch {}
if (-not $MachineId) { try { $MachineId = (Get-CimInstance Win32_ComputerSystemProduct).UUID } catch {} }
$PcIdJson = [System.Text.Encoding]::UTF8.GetBytes('{"id":"' + ($MachineId -replace '[^0-9A-Za-z-]', '') + '"}')

$rootFull = [System.IO.Path]::GetFullPath($Root)
while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $res = $ctx.Response
  try {
    $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
    if ($path -eq '/' -or $path -eq '/fanyi-73') { $res.Redirect($Url); $res.Close(); continue }
    if ($path -eq '/__pcid') { $res.ContentType = 'application/json'; $res.Headers.Add('Cache-Control', 'no-store'); $res.ContentLength64 = $PcIdJson.Length; $res.OutputStream.Write($PcIdJson, 0, $PcIdJson.Length); $res.Close(); continue }
    $rel = $path.TrimStart('/').Replace('/', '\')
    $file = [System.IO.Path]::GetFullPath((Join-Path $rootFull $rel))
    if (-not $file.StartsWith($rootFull, [StringComparison]::OrdinalIgnoreCase)) { $res.StatusCode = 403; $res.Close(); continue }
    if (Test-Path $file -PathType Container) { $file = Join-Path $file 'index.html' }
    if (-not (Test-Path $file -PathType Leaf)) { $res.StatusCode = 404; $res.Close(); continue }
    $ext = [System.IO.Path]::GetExtension($file).ToLower()
    $res.ContentType = if ($Types.ContainsKey($ext)) { $Types[$ext] } else { 'application/octet-stream' }
    $res.Headers.Add('Cache-Control', 'no-cache')
    $fs = [System.IO.File]::OpenRead($file)
    try { $res.ContentLength64 = $fs.Length; $fs.CopyTo($res.OutputStream) } finally { $fs.Close() }
    $res.Close()
  } catch { try { $res.Abort() } catch {} }
}
