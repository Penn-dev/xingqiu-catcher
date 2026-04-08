$workspace = Split-Path -Parent $PSScriptRoot
$patterns = @(
  'vite\bin\vite.js',
  'server/main.ts'
)

$processes = Get-CimInstance Win32_Process |
  Where-Object {
    $commandLine = $_.CommandLine
    $_.Name -eq 'node.exe' -and
    $commandLine -and
    $commandLine.Contains($workspace) -and
    ($patterns | Where-Object { $commandLine.Contains($_) }).Count -gt 0
  }

foreach ($process in $processes) {
  if ($process.ProcessId -ne $PID) {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
  }
}

foreach ($port in 5174, 8787) {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique |
    Where-Object { $_ -and $_ -ne $PID } |
    ForEach-Object {
      Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue
    }
}
