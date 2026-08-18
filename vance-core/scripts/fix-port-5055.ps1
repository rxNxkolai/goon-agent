# Deterministic fix for the :5055 Hyper-V / WinError-10013 reservation.
# Excludes 5055 from the OS dynamic port range so a process can always
# bind it. Requires an elevated (Administrator) PowerShell. Not auto-run.
#
#   Right-click PowerShell -> Run as Administrator, then:
#   powershell -ExecutionPolicy Bypass -File scripts\fix-port-5055.ps1

Write-Host "Current TCP excluded port ranges:" -ForegroundColor Cyan
netsh int ipv4 show excludedportrange protocol=tcp

Write-Host "`nReserving TCP port 5055 (persistent)..." -ForegroundColor Cyan
netsh int ipv4 add excludedportrange protocol=tcp startport=5055 numberofports=1 store=persistent

Write-Host "`nDone. Verify 5055 now appears in the excluded range above." -ForegroundColor Green
Write-Host "If 'The process cannot access the file' appears, stop the holder first:" -ForegroundColor Yellow
Write-Host "  Get-NetTCPConnection -LocalPort 5055 | Select-Object OwningProcess" -ForegroundColor Yellow
