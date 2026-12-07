# Quantum Rift Nova launcher: tiny static web server (no installs) + opens your browser.
# Browsers block module workers on file://, so the game needs to be served over http://localhost.
$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot 'game'
if (-not (Test-Path (Join-Path $root 'index.html'))) { Write-Host "Can't find game\index.html next to this launcher."; Read-Host 'Press Enter to close'; exit 1 }

$mime = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json'; '.png' = 'image/png'; '.jpg' = 'image/jpeg'
  '.svg' = 'image/svg+xml'; '.ico' = 'image/x-icon'; '.wav' = 'audio/wav'; '.mp3' = 'audio/mpeg'; '.ogg' = 'audio/ogg'
  '.wasm' = 'application/wasm'; '.txt' = 'text/plain'
}

$listener = $null
foreach ($port in 8737..8760) {
  try {
    $l = New-Object System.Net.HttpListener
    $l.Prefixes.Add("http://localhost:$port/")
    $l.Start()
    $listener = $l
    break
  } catch { }
}
if (-not $listener) { Write-Host 'No free port between 8737 and 8760.'; Read-Host 'Press Enter to close'; exit 1 }

$url = $listener.Prefixes | Select-Object -First 1
Write-Host ''
Write-Host '  QUANTUM RIFT NOVA' -ForegroundColor Yellow
Write-Host "  Running at $url"
Write-Host '  Keep this window open while you play. Close it to stop the game server.'
Write-Host ''
Start-Process $url

$rootFull = [System.IO.Path]::GetFullPath($root)
while ($listener.IsListening) {
  try { $ctx = $listener.GetContext() } catch { break }
  $res = $ctx.Response
  try {
    $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
    if ($path -eq '/') { $path = '/index.html' }
    $file = [System.IO.Path]::GetFullPath((Join-Path $rootFull $path.TrimStart('/')))
    if (-not $file.StartsWith($rootFull) -or -not (Test-Path $file -PathType Leaf)) {
      $res.StatusCode = 404
    } else {
      $ext = [System.IO.Path]::GetExtension($file).ToLower()
      $res.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
      $bytes = [System.IO.File]::ReadAllBytes($file)
      $res.ContentLength64 = $bytes.Length
      $res.OutputStream.Write($bytes, 0, $bytes.Length)
    }
  } catch { $res.StatusCode = 500 }
  finally { $res.OutputStream.Close() }
}
