$node = "$env:LOCALAPPDATA\Programs\MSW Agent\resources\node\node.exe"
$cli = Join-Path $PSScriptRoot '..\..\src\cli.mjs' | Resolve-Path
$p = Start-Process -FilePath $node -ArgumentList "`"$cli`"",'start' -PassThru -WindowStyle Hidden
$state = "$env:USERPROFILE\.msw-agent-v2\msw-orca\supervisor.json"
$deadline = (Get-Date).AddSeconds(20)
while (-not (Test-Path $state) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 100 }
$sup = (Get-Content $state | ConvertFrom-Json).pid
Write-Output "bridge pid=$($p.Id) supervisor pid=$sup"
& taskkill.exe /pid $p.Id /t /f | Out-Null   # exactly what Orca does to an ACP agent
Start-Sleep -Milliseconds 500
if (Get-Process -Id $sup -ErrorAction SilentlyContinue) { "supervisor SURVIVED taskkill /t" } else { "supervisor KILLED by taskkill /t" }
