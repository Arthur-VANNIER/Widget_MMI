$ErrorActionPreference = 'SilentlyContinue'
$cpu = @(Get-CimInstance Win32_Processor | ForEach-Object {
  @{ name = $_.Name; mhz = $_.CurrentClockSpeed }
})
$network = @(Get-CimInstance Win32_PerfFormattedData_Tcpip_NetworkInterface | ForEach-Object {
  @{ name = $_.Name; down = $_.BytesReceivedPerSec; up = $_.BytesSentPerSec }
})
$disks = @(Get-CimInstance Win32_PerfFormattedData_PerfDisk_LogicalDisk | Where-Object { $_.Name -match '^[A-Z]:$' } | ForEach-Object {
  @{ name = $_.Name; read = $_.DiskReadBytesPerSec; write = $_.DiskWriteBytesPerSec }
})
$engines = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | Where-Object { $_.UtilizationPercentage -gt 0 } | ForEach-Object {
  @{ name = $_.Name; usage = $_.UtilizationPercentage }
})
$adapters = @(Get-CimInstance Win32_VideoController | ForEach-Object {
  @{ name = $_.Name; memory = $_.AdapterRAM }
})
$gpuMemory = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory | ForEach-Object {
  @{ name = $_.Name; used = $_.DedicatedUsage }
})
@{ cpu = $cpu; network = $network; disks = $disks; engines = $engines; adapters = $adapters; gpuMemory = $gpuMemory } | ConvertTo-Json -Compress -Depth 5
