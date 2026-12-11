# ---------------------------------------------------------------------------
# clipboard-watcher.ps1
# Écoute le presse-papiers Windows sans vérification permanente : Windows prévient
# ce script à chaque copie (message WM_CLIPBOARDUPDATE). Le script ne lit jamais le
# contenu texte ou image : il indique seulement à main.js qu'une copie a eu lieu,
# si elle est marquée confidentielle, et la liste des fichiers copiés.
# Il indique aussi le nom du processus propriétaire de la copie (application d'origine),
# pour que main.js ignore les applications exclues (gestionnaires de mots de passe…).
# Sorties (une ligne) : "ready", "change <n> private <app>", "change <n> ok <app> [fichiers en base64]"
# <app> = nom du processus sans « .exe » (caractères [A-Za-z0-9._-]), ou « - » si inconnu.
# Entrées : "files <base64>" (recopier des fichiers), "quit".
# Rien n'est écrit ailleurs que dans le canal privé vers main.js.
# ---------------------------------------------------------------------------
$ErrorActionPreference = 'Stop'

Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @"
using System;
using System.Text;
using System.Threading;
using System.Collections.Specialized;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public class ClipWatch : Form {
    [DllImport("user32.dll")] static extern bool AddClipboardFormatListener(IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] static extern bool IsClipboardFormatAvailable(uint format);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
    [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr handle);
    [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr handle);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern uint DragQueryFile(IntPtr drop, uint index, StringBuilder file, uint size);
    [DllImport("user32.dll")] static extern IntPtr GetClipboardOwner();
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);

    const int WM_CLIPBOARDUPDATE = 0x031D;
    const uint CF_HDROP = 15;
    readonly uint exclude, history, cloud, ignore;

    public ClipWatch() {
        // Indicateurs de confidentialité posés par les gestionnaires de mots de passe.
        exclude = RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing");
        history = RegisterClipboardFormat("CanIncludeInClipboardHistory");
        cloud = RegisterClipboardFormat("CanUploadToCloudClipboard");
        ignore = RegisterClipboardFormat("Clipboard Viewer Ignore");
        IntPtr handle = Handle; // crée la fenêtre invisible sans l'afficher
        AddClipboardFormatListener(handle);
    }

    static void Send(string line) { lock (Console.Out) { Console.Out.WriteLine(line); Console.Out.Flush(); } }

    bool Open() {
        for (int attempt = 0; attempt < 10; attempt++) {
            if (OpenClipboard(Handle)) return true;
            Thread.Sleep(20);
        }
        return false;
    }

    // Vrai si le format indique 0 (« ne pas inclure dans l'historique / le cloud »).
    bool Refused(uint format) {
        if (!IsClipboardFormatAvailable(format) || !Open()) return false;
        try {
            IntPtr data = GetClipboardData(format);
            if (data == IntPtr.Zero) return false;
            IntPtr pointer = GlobalLock(data);
            if (pointer == IntPtr.Zero) return false;
            try { return Marshal.ReadInt32(pointer) == 0; } finally { GlobalUnlock(data); }
        } finally { CloseClipboard(); }
    }

    // Application d'origine : propriétaire du presse-papiers, sinon fenêtre au premier plan.
    static string Source() {
        try {
            IntPtr window = GetClipboardOwner();
            if (window == IntPtr.Zero) window = GetForegroundWindow();
            if (window == IntPtr.Zero) return "-";
            uint id;
            GetWindowThreadProcessId(window, out id);
            if (id == 0) return "-";
            string name = System.Diagnostics.Process.GetProcessById((int)id).ProcessName;
            StringBuilder safe = new StringBuilder();
            foreach (char c in name) if (char.IsLetterOrDigit(c) || c == '.' || c == '_' || c == '-') safe.Append(c);
            return safe.Length > 0 && safe.Length <= 64 ? safe.ToString() : "-";
        } catch { return "-"; }
    }

    string Files() {
        if (!IsClipboardFormatAvailable(CF_HDROP) || !Open()) return "";
        try {
            IntPtr drop = GetClipboardData(CF_HDROP);
            if (drop == IntPtr.Zero) return "";
            uint count = DragQueryFile(drop, 0xFFFFFFFF, null, 0);
            StringBuilder all = new StringBuilder();
            for (uint index = 0; index < count && index < 500; index++) {
                uint length = DragQueryFile(drop, index, null, 0);
                StringBuilder file = new StringBuilder((int)length + 1);
                DragQueryFile(drop, index, file, length + 1);
                if (all.Length > 0) all.Append('\n');
                all.Append(file.ToString());
            }
            return Convert.ToBase64String(Encoding.UTF8.GetBytes(all.ToString()));
        } finally { CloseClipboard(); }
    }

    protected override void WndProc(ref Message message) {
        if (message.Msg == WM_CLIPBOARDUPDATE) {
            try {
                uint sequence = GetClipboardSequenceNumber();
                string source = Source();
                if (IsClipboardFormatAvailable(exclude) || IsClipboardFormatAvailable(ignore) || Refused(history) || Refused(cloud)) {
                    Send("change " + sequence + " private " + source);
                } else {
                    string files = Files();
                    Send("change " + sequence + " ok " + source + (files.Length > 0 ? " " + files : ""));
                }
            } catch { Send("change 0 error"); }
        }
        base.WndProc(ref message);
    }

    public void SetFiles(string encoded) {
        string[] files = Encoding.UTF8.GetString(Convert.FromBase64String(encoded)).Split('\n');
        StringCollection list = new StringCollection();
        list.AddRange(files);
        Clipboard.SetFileDropList(list);
    }

    public static void Run() {
        ClipWatch watcher = new ClipWatch();
        Thread input = new Thread(() => {
            while (true) {
                string line = Console.In.ReadLine();
                if (line == null || line.Trim() == "quit") Environment.Exit(0); // main.js fermé
                string[] parts = line.Trim().Split(' ');
                if (parts.Length == 2 && parts[0] == "files") {
                    watcher.BeginInvoke(new Action(() => {
                        try { watcher.SetFiles(parts[1]); } catch { Send("error files"); }
                    }));
                }
            }
        });
        input.IsBackground = true;
        input.Start();
        Send("ready");
        Application.Run();
    }
}
"@

[ClipWatch]::Run()
