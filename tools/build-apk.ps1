# Build the Android APK.
#
# Android's C++ build tools fail on long paths with spaces (like this OneDrive
# folder), so this copies the project to a short folder, builds there, and
# copies the finished APK back into ./dist-android.
#
#   powershell -ExecutionPolicy Bypass -File tools\build-apk.ps1

param(
  [string]$BuildDir = 'C:\dev\holofan',
  [string]$Sdk = 'C:\Android\SDK',
  [string]$Jdk = 'C:\Program Files\Java\jdk-17'
)
$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $PSScriptRoot

Write-Host "Copying project to $BuildDir ..."
New-Item -ItemType Directory -Force $BuildDir | Out-Null
# /MIR keeps the copy in sync; build outputs and installed packages stay out of it.
robocopy $src $BuildDir /MIR /NFL /NDL /NJH /NJS /NP `
  /XD node_modules .git dist-web dist-android .expo `
      "$src\android\build" "$src\android\app\build" "$src\android\.gradle" "$src\android\app\.cxx" `
      "$BuildDir\node_modules" "$BuildDir\android\build" "$BuildDir\android\app\build" "$BuildDir\android\.gradle" "$BuildDir\android\app\.cxx" | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE)" }

Push-Location $BuildDir
try {
  if (-not (Test-Path node_modules) -or ((Get-Item package-lock.json).LastWriteTime -gt (Get-Item node_modules).LastWriteTime)) {
    Write-Host 'Installing packages ...'
    npm ci --no-audit --no-fund
    if ($LASTEXITCODE) { throw 'npm ci failed' }
  }
  Set-Content -Path android\local.properties -Value ("sdk.dir=" + ($Sdk -replace '\\', '/')) -Encoding ascii
  $env:ANDROID_HOME = $Sdk
  $env:JAVA_HOME = $Jdk
  Write-Host 'Building APK (the first build takes a long time) ...'
  Push-Location android
  .\gradlew.bat assembleRelease
  if ($LASTEXITCODE) { throw 'Gradle build failed' }
  Pop-Location
  $apk = Join-Path $BuildDir 'android\app\build\outputs\apk\release\app-release.apk'
  New-Item -ItemType Directory -Force (Join-Path $src 'dist-android') | Out-Null
  Copy-Item $apk (Join-Path $src 'dist-android\HoloFanControl.apk') -Force
  Write-Host "APK: $(Join-Path $src 'dist-android\HoloFanControl.apk')"
}
finally {
  Pop-Location
}
