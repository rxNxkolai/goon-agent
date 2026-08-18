# Reproducible pinned vendor of OpenClaw into vance-core/vendor/openclaw.
# Pin: cde21de82854a7136ab020d04cd11399a6bca555  (see vendor/openclaw/VENDOR.md)
#
#   powershell -ExecutionPolicy Bypass -File scripts\vendor-openclaw.ps1

$ErrorActionPreference = "Stop"
$pin = "cde21de82854a7136ab020d04cd11399a6bca555"
$dest = Join-Path $PSScriptRoot "..\vendor\openclaw"
$repo = "https://github.com/openclaw/openclaw.git"

if (Test-Path (Join-Path $dest ".git")) {
    Write-Host "vendor/openclaw exists — fetching + checking out pin..." -ForegroundColor Cyan
    git -C $dest fetch --depth 1 origin $pin
    git -C $dest checkout $pin
} else {
    Write-Host "Cloning OpenClaw @ $pin ..." -ForegroundColor Cyan
    git clone --filter=blob:none $repo $dest
    git -C $dest checkout $pin
}

Write-Host "Verifying pin..." -ForegroundColor Cyan
$head = git -C $dest rev-parse HEAD
if ($head.Trim() -ne $pin) { throw "Pin mismatch: got $head expected $pin" }

Write-Host "Installing (pnpm)..." -ForegroundColor Cyan
Push-Location $dest
try {
    corepack enable 2>$null
    pnpm install --frozen-lockfile
    node scripts/build-all.mjs
    if (Test-Path "ui") { pnpm ui:build }
} finally { Pop-Location }

Write-Host "Vendored OpenClaw @ $pin -> $dest" -ForegroundColor Green
