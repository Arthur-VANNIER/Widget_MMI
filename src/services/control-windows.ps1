# Centre de contrôle : volume général, volume par application et luminosité de l'écran.
# Script persistant lancé par src/services/control.js. Une commande par ligne sur l'entrée,
# une réponse JSON par ligne sur la sortie. Aucun droit administrateur, rien n'est écrit sur le disque.
#   state                    -> état complet
#   master <0..1>            -> volume général          mute <0|1>       -> muet général
#   app <pid> <0..1>         -> volume d'une application appmute <pid> <0|1>
#   brightness <0..100>      -> luminosité de l'écran intégré (portable)
#   quit
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace WidgetWindows {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int mask, out IntPtr devices);
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
  }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object result);
  }
  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
    [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
    [PreserveSig] int GetChannelCount(out uint count);
    [PreserveSig] int SetMasterVolumeLevel(float level, ref Guid context);
    [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid context);
    [PreserveSig] int GetMasterVolumeLevel(out float level);
    [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
    [PreserveSig] int SetChannelVolumeLevel(uint channel, float level, ref Guid context);
    [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
    [PreserveSig] int GetChannelVolumeLevel(uint channel, out float level);
    [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
  }
  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 {
    [PreserveSig] int GetAudioSessionControl(IntPtr group, int flags, out IntPtr control);
    [PreserveSig] int GetSimpleAudioVolume(IntPtr group, int flags, out IntPtr volume);
    [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessions);
  }
  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int GetSession(int index, out IAudioSessionControl2 session);
  }
  [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    [PreserveSig] int GetState(out int state);
    [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string name, ref Guid context);
    [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string path);
    [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid context);
    [PreserveSig] int GetGroupingParam(out Guid group);
    [PreserveSig] int SetGroupingParam(ref Guid group, ref Guid context);
    [PreserveSig] int RegisterAudioSessionNotification(IntPtr notify);
    [PreserveSig] int UnregisterAudioSessionNotification(IntPtr notify);
    [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetProcessId(out uint pid);
    [PreserveSig] int IsSystemSoundsSession();
    [PreserveSig] int SetDuckingPreference([MarshalAs(UnmanagedType.Bool)] bool optOut);
  }
  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISimpleAudioVolume {
    [PreserveSig] int SetMasterVolume(float level, ref Guid context);
    [PreserveSig] int GetMasterVolume(out float level);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
  }

  public class Session { public uint Pid; public string Name; public float Volume; public bool Muted; public bool System; }

  public static class Audio {
    static Guid none = Guid.Empty;
    static IMMDevice Device() {
      var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
      IMMDevice device;
      Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out device)); // sortie, multimédia
      return device;
    }
    static T Activate<T>(string iid) {
      Guid guid = new Guid(iid);
      object result;
      Marshal.ThrowExceptionForHR(Device().Activate(ref guid, 23, IntPtr.Zero, out result));
      return (T)result;
    }
    static IAudioEndpointVolume Endpoint() { return Activate<IAudioEndpointVolume>("5CDF2C82-841E-4546-9722-0CF74078229A"); }
    public static float GetMaster() { float level; Endpoint().GetMasterVolumeLevelScalar(out level); return level; }
    public static bool GetMute() { bool mute; Endpoint().GetMute(out mute); return mute; }
    public static void SetMaster(float level) { Endpoint().SetMasterVolumeLevelScalar(level, ref none); }
    public static void SetMute(bool mute) { Endpoint().SetMute(mute, ref none); }

    // Sessions actives ou en veille (les sessions expirées sont ignorées), une entrée par processus.
    static List<KeyValuePair<IAudioSessionControl2, uint>> Controls() {
      var list = new List<KeyValuePair<IAudioSessionControl2, uint>>();
      var manager = Activate<IAudioSessionManager2>("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");
      IAudioSessionEnumerator sessions;
      Marshal.ThrowExceptionForHR(manager.GetSessionEnumerator(out sessions));
      int count; sessions.GetCount(out count);
      for (int i = 0; i < count; i++) {
        IAudioSessionControl2 control; sessions.GetSession(i, out control);
        int state; control.GetState(out state);
        if (state == 2) continue;
        uint pid; control.GetProcessId(out pid);
        list.Add(new KeyValuePair<IAudioSessionControl2, uint>(control, pid));
      }
      return list;
    }
    static string NameOf(uint pid, IAudioSessionControl2 control) {
      if (control.IsSystemSoundsSession() == 0) return "Sons système";
      try {
        var process = Process.GetProcessById((int)pid);
        try {
          string description = process.MainModule.FileVersionInfo.FileDescription;
          if (!String.IsNullOrWhiteSpace(description)) return description.Trim();
        } catch { }
        return process.ProcessName;
      } catch { return "Application " + pid; }
    }
    public static List<Session> Sessions() {
      var result = new List<Session>();
      var seen = new HashSet<uint>();
      foreach (var item in Controls()) {
        if (!seen.Add(item.Value)) continue;
        var volume = (ISimpleAudioVolume)item.Key;
        float level; bool mute;
        volume.GetMasterVolume(out level); volume.GetMute(out mute);
        result.Add(new Session { Pid = item.Value, Name = NameOf(item.Value, item.Key), Volume = level, Muted = mute, System = item.Key.IsSystemSoundsSession() == 0 });
      }
      return result;
    }
    // Toutes les sessions d'un même processus reçoivent le réglage.
    public static void SetApp(uint pid, float level) {
      foreach (var item in Controls()) if (item.Value == pid) ((ISimpleAudioVolume)item.Key).SetMasterVolume(level, ref none);
    }
    public static void SetAppMute(uint pid, bool mute) {
      foreach (var item in Controls()) if (item.Value == pid) ((ISimpleAudioVolume)item.Key).SetMute(mute, ref none);
    }
  }
}
'@

function Get-Brightness {
  try {
    $value = Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1
    if ($null -eq $value) { return $null }
    return [int]$value.CurrentBrightness
  } catch { return $null }
}

function Write-State {
  $audio = $null
  try {
    $apps = @([WidgetWindows.Audio]::Sessions() | ForEach-Object {
      @{ pid = $_.Pid; name = $_.Name; volume = [Math]::Round($_.Volume, 3); muted = $_.Muted; system = $_.System }
    })
    $audio = @{ volume = [Math]::Round([WidgetWindows.Audio]::GetMaster(), 3); muted = [WidgetWindows.Audio]::GetMute(); apps = $apps }
  } catch { $audio = $null }
  $state = @{ audio = $audio; brightness = (Get-Brightness) }
  [Console]::Out.WriteLine(($state | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
}

$invariant = [Globalization.CultureInfo]::InvariantCulture
[Console]::Out.WriteLine('ready')
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line -or $line -eq 'quit') { break }
  $parts = $line.Trim() -split '\s+'
  try {
    switch ($parts[0]) {
      'master' { [WidgetWindows.Audio]::SetMaster([float]::Parse($parts[1], $invariant)) }
      'mute' { [WidgetWindows.Audio]::SetMute($parts[1] -eq '1') }
      'app' { [WidgetWindows.Audio]::SetApp([uint32]$parts[1], [float]::Parse($parts[2], $invariant)) }
      'appmute' { [WidgetWindows.Audio]::SetAppMute([uint32]$parts[1], $parts[2] -eq '1') }
      'brightness' {
        $methods = Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods | Select-Object -First 1
        if ($methods) { Invoke-CimMethod -InputObject $methods -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte][int]$parts[1] } | Out-Null }
      }
    }
  } catch { }
  Write-State
}
