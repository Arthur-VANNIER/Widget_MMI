# ---------------------------------------------------------------------------
# desktop-helper.ps1
# Petit programme qui tourne en arrière-plan pendant que l'app est ouverte.
# Il attache les fenêtres des widgets au bureau Windows :
#   - la fenêtre devient la "propriété" du bureau (Progman), donc elle reste
#     visible quand tu fais Win+D / "Afficher le bureau" ;
#   - elle est renvoyée derrière tes autres fenêtres pour ne jamais gêner.
# main.js lui envoie des commandes ligne par ligne :  "pin <hwnd>" ou "bottom <hwnd>"
# ---------------------------------------------------------------------------
$ErrorActionPreference = 'Stop'

Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class DeskPin {
    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr FindWindow(string className, string windowName);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
    static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int index, IntPtr value);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongW")]
    static extern int SetWindowLong32(IntPtr hWnd, int index, int value);

    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);

    const int GWLP_HWNDPARENT = -8;
    static readonly IntPtr HWND_BOTTOM = new IntPtr(1);
    const uint SWP_NOSIZE = 0x0001, SWP_NOMOVE = 0x0002, SWP_NOACTIVATE = 0x0010;

    // Rend la fenêtre "propriété" du bureau puis l'envoie au fond.
    public static void Pin(IntPtr hWnd) {
        IntPtr progman = FindWindow("Progman", null);
        if (progman != IntPtr.Zero) {
            if (IntPtr.Size == 8) SetWindowLongPtr64(hWnd, GWLP_HWNDPARENT, progman);
            else SetWindowLong32(hWnd, GWLP_HWNDPARENT, progman.ToInt32());
        }
        Bottom(hWnd);
    }

    // Renvoie la fenêtre derrière toutes les autres (juste au-dessus du fond d'écran).
    public static void Bottom(IntPtr hWnd) {
        SetWindowPos(hWnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
    }
}
"@

[Console]::Out.WriteLine('ready')
[Console]::Out.Flush()

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { exit 0 }          # main.js s'est fermé
    $parts = $line.Trim().Split(' ')
    if ($parts[0] -eq 'quit') { exit 0 }
    if ($parts.Length -lt 2) { continue }
    try {
        $hwnd = [IntPtr]::new([Int64]$parts[1])
        if ($parts[0] -eq 'pin')    { [DeskPin]::Pin($hwnd) }
        if ($parts[0] -eq 'bottom') { [DeskPin]::Bottom($hwnd) }
    } catch {
        [Console]::Error.WriteLine($_.Exception.Message)
    }
}
