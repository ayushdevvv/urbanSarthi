$ErrorActionPreference = 'Stop'

$deviceId = Read-Host 'Device ID (must match the Authority registration, e.g. US_BUS_001)'
if ($deviceId -notmatch '^[A-Za-z0-9_.-]{3,80}$') {
    throw 'Device ID must be 3-80 characters: letters, numbers, underscore, dot or dash.'
}

$securePassword = Read-Host 'Unique setup Wi-Fi password for this device (minimum 12 characters)' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try { $apPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
if ($apPassword -notmatch '^[A-Za-z0-9!@#$%_-]{12,63}$') { throw 'Use 12-63 characters from letters, numbers, ! @ # $ % _ - (this is embedded in a C++ string literal).' }

$apiBase = Read-Host 'HTTPS API base (e.g. https://api.example.com/api/v1/mobile-intelligence)'
if ($apiBase -notmatch '^https://[^/]+/api/v1/mobile-intelligence/?$') {
    throw 'API base must be HTTPS and end with /api/v1/mobile-intelligence.'
}
$apiBase = $apiBase.TrimEnd('/')

$example = Join-Path $PSScriptRoot 'secrets.example.h'
$targetDir = Join-Path $PSScriptRoot 'src'
$target = Join-Path $targetDir 'secrets.h'
if (-not (Test-Path $example)) { throw "Missing template: $example" }
New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
$content = Get-Content -Raw -Path $example
$content = [regex]::Replace($content, '(?m)^#define US_DEVICE_ID ".*"$', ('#define US_DEVICE_ID "' + $deviceId + '"'))
$content = [regex]::Replace($content, '(?m)^#define US_SETUP_AP_PASSWORD ".*"$', ('#define US_SETUP_AP_PASSWORD "' + $apPassword + '"'))
$content = [regex]::Replace($content, '(?m)^#define US_API_BASE_URL ".*"$', ('#define US_API_BASE_URL "' + $apiBase + '"'))
[IO.File]::WriteAllText($target, $content, [Text.UTF8Encoding]::new($false))
Write-Host "Created $target" -ForegroundColor Green
Write-Host 'The file contains a per-device setup password and is ignored by Git. Do not commit it.' -ForegroundColor Yellow
Write-Host 'Next: pio run -d hardware, then pio run -d hardware -t upload.'
