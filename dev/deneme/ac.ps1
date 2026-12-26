# TerDesk'i deneme verisiyle ve 9337 hata ayıklama kapısıyla açar. Önce: npm --prefix ui run dev
$r = Split-Path (Split-Path $PSScriptRoot)
New-Item -ItemType Directory -Force "$r\dev\.veri" | Out-Null
$env:TERDESK_DATA_DIR = "$r\dev\.veri"
$env:TERDESK_KNOWN_HOSTS = "$r\dev\.veri\known_hosts"
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9337 --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding'
& "$r\src-tauri\target\debug\terdesk.exe"
