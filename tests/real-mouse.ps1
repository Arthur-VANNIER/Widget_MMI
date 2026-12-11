# Test helper: real Windows mouse drag (physical pixels), used by tests/phase5-windows.js.
# Usage: real-mouse.ps1 <hwnd> <x1> <y1> <x2> <y2>
# Safety: the target window is brought to the top, then the window under the start point
# must be <hwnd>; otherwise nothing is clicked (exit code 3), so no other application can
# receive the click. The cursor position is restored at the end. ASCII comments on purpose.
param([long]$hwnd, [int]$x1, [int]$y1, [int]$x2, [int]$y2)
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class RealMouse {
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L; public int T; public int R; public int B; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
}
"@
[RealMouse]::SetProcessDPIAware() | Out-Null
$target = [IntPtr]::new($hwnd)
# HWND_TOPMOST, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE
[RealMouse]::SetWindowPos($target, [IntPtr]::new(-1), 0, 0, 0, 0, 0x0013) | Out-Null
Start-Sleep -Milliseconds 200
$start = New-Object RealMouse+POINT
$start.X = $x1; $start.Y = $y1
$under = [RealMouse]::GetAncestor([RealMouse]::WindowFromPoint($start), 2)
if ($under -ne $target) {
    $r = New-Object RealMouse+RECT; [RealMouse]::GetWindowRect($target, [ref]$r) | Out-Null
    $ex = [RealMouse]::GetWindowLong($target, -20)
    [Console]::Error.WriteLine("other window under the cursor ($under, expected $target rect $($r.L),$($r.T),$($r.R),$($r.B) exstyle $ex at $x1,$y1): nothing clicked"); exit 3
}
$saved = New-Object RealMouse+POINT
[RealMouse]::GetCursorPos([ref]$saved) | Out-Null
[RealMouse]::SetCursorPos($x1, $y1) | Out-Null
Start-Sleep -Milliseconds 120
[RealMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)   # left down
Start-Sleep -Milliseconds 120
$steps = 12
for ($i = 1; $i -le $steps; $i++) {
    [RealMouse]::SetCursorPos([int]($x1 + ($x2 - $x1) * $i / $steps), [int]($y1 + ($y2 - $y1) * $i / $steps)) | Out-Null
    Start-Sleep -Milliseconds 25
}
Start-Sleep -Milliseconds 150
[RealMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)   # left up
Start-Sleep -Milliseconds 150
[RealMouse]::SetCursorPos($saved.X, $saved.Y) | Out-Null
# HWND_NOTOPMOST
[RealMouse]::SetWindowPos($target, [IntPtr]::new(-2), 0, 0, 0, 0, 0x0013) | Out-Null
