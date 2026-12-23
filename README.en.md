# widget_MMI

[Version française](README.md)

widget_MMI gathers Windows widgets in one window you arrange freely: a Focus timer, a calendar, notes, clipboard history, a task list, a clock, an app launcher and more. Any widget can also sit on its own on the Windows desktop. Everything runs on your computer, with no account and no Internet (only the optional Spotify widget connects to Spotify).

The interface is in French.

![First launch: Focus, Calendar and Countdown](docs/captures/premier-lancement.png)

## Widgets

| Widget | What it does |
|---|---|
| Focus | Work timer with short and long breaks |
| Calendar | Month view, events of the day, Windows reminders |
| Countdown | Time left before each deadline, urgent tasks first |
| Quick notes | Write right away; the draft is kept; finished notes can be sorted |
| Clipboard | Last 5 copies for 24 hours; likely passwords and keys are skipped |
| Task list | Tasks and multi-level subtasks, graph view, undo after deleting |
| Clock | `hh:mm:ss` on flipping plates, local time or a city you choose |
| App launcher | The apps you add, opened in one click |
| Control center | Master and per-app volume, screen brightness, shortcuts to Windows Settings |
| Performance | CPU, memory, GPU, disks, network |
| Statistics | Focus sessions and finished notes per day (numbers only) |
| Spotify | Track playing and playback controls (setup required, see below) |

On first launch only Focus, Calendar and Countdown are shown. **Ajouter un widget** (Add a widget) opens the full list.

| Task list | Clock | Launcher |
|---|---|---|
| ![Task list with subtasks](docs/captures/taches.png) | ![Flip clock](docs/captures/horloge.png) | ![Launcher with one app added](docs/captures/lanceur.png) |

## Install

Requirements: Windows 10 or 11, 64-bit. No administrator rights.

1. Download `widget_MMI-Setup.exe` from the [Releases](../../releases/latest) page.
2. Optionally check its SHA-256 hash, given in the release notes: `Get-FileHash .\widget_MMI-Setup.exe -Algorithm SHA256` in PowerShell.
3. Run it. The installer is not code-signed, so Windows SmartScreen shows "Windows protected your PC". Click **More info**, then **Run anyway**.
4. Pick the install folder (default `%LOCALAPPDATA%\Programs\widget_MMI`). Shortcuts are added to the Start menu and the desktop.

To uninstall: Windows Settings › Apps › widget_MMI › Uninstall. Your data is kept (see below to delete it).

## Use

- Drag a card by its top bar; resize it from the bottom-right corner. Cards never overlap and snap to a 12-pixel grid. **Ranger** (Tidy) removes empty gaps (Ctrl+Z to undo).
- The **"…"** menu on a card places it on the Windows desktop (behind other windows), locks it or hides it.
- **Task list**: drop a task on the middle of another one to nest it, near an edge to reorder (keyboard: Alt + arrows). The button below the list opens the **graph view**: one box per task, one arrow to each subtask.
- **Enregistrer + tâche** (Save + task), in the event window, also creates a linked task: ticking it marks the event as done.
- The gear opens the settings: light or dark theme, accent color, visible widgets, modes (saved layouts), shortcuts, notifications, start with Windows (off by default).
- Closing the window keeps the app running next to the Windows clock; **Quitter** (Quit) in the tray menu stops it.

Global keyboard shortcuts (can be changed):

| Shortcut | Action |
|---|---|
| Ctrl+Alt+W | Show or hide all widgets |
| Ctrl+Alt+N | New quick note |
| Ctrl+Alt+V | Show the clipboard |
| Ctrl+Alt+M | Next mode |
| Ctrl+Alt+P | Focus: start or pause |

## Data and privacy

Everything is saved in `%APPDATA%\widget_MMI\`:

| File | Content |
|---|---|
| `settings.json` | Settings and layout |
| `events.json`, `calendar.json` | Events, calendar widget state, reminders already sent |
| `notes.json`, `tasks.json` | Notes and tasks |
| `apps.json` | Apps added to the launcher |
| `stats.json` | Numbers per day (Focus sessions, finished notes) |
| `clipboard.dat` | Clipboard history, encrypted by Windows, cleared after 24 hours |
| `spotify-token.dat`, `spotify-cache/` | Encrypted Spotify sign-in and album covers |
| `runtime/`, `logs/`, `crashes/` | Electron technical files |

- No telemetry, no ads, no account.
- The clipboard skips copies that look like passwords, keys, card numbers or IBANs, and copies made in password managers. This detection cannot catch every secret.
- Network: only the Spotify widget, to `accounts.spotify.com`, `api.spotify.com` and `i.scdn.co`, plus a local server on `127.0.0.1:8888` while signing in. The app's pages have no Internet access.

**Delete everything**: quit the app (tray menu › Quitter), uninstall it, then delete the `%APPDATA%\widget_MMI` folder (type `%APPDATA%` in the File Explorer address bar).

## Spotify

Spotify limits each app in development mode to 5 users added by hand, and requires its owner to have Premium. widget_MMI therefore ships no Spotify client ID: to use this widget, create your own (free) Spotify app.

1. On [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard), create an app with the redirect URI `http://127.0.0.1:8888/callback` and tick "Web API".
2. Paste its **Client ID** in widget_MMI › Paramètres › Spotify.
3. Show the Spotify widget, then **Se connecter à Spotify** (Sign in).

Sign-in uses PKCE: no password or secret is stored, and the token is encrypted by Windows. Playback controls need a Premium account. Spotify is a trademark of Spotify AB; widget_MMI is not affiliated with Spotify.

## Known limits

- Windows only (Windows APIs called through PowerShell).
- Brightness: built-in laptop screens only.
- Wi-Fi, Bluetooth and airplane mode open in Windows Settings: switching them directly would need administrator rights.
- CPU and GPU temperatures are not shown (Windows does not expose them reliably).
- If another app already uses a global shortcut, the settings say so; pick another one.

## Development

Requirements: Node.js 22 or later, npm, Windows.

```powershell
npm ci
npm start               # run from source
npm run check           # syntax check
npm test                # logic tests
npm run test:first-run  # first launch on a blank profile
npm run dist            # build dist\widget_MMI-Setup.exe
```

npm 11 blocks unapproved install scripts: `package.json` allows Electron's (`allowScripts`), which downloads its runtime.

The Electron scenarios (`test:windows`, `test:placement`, `test:phase2` to `test:phase9`, `test:calendar`) use the isolated profile `data\test-profile` (variable `WIDGET_WINDOWS_TEST=1`) and never touch `%APPDATA%\widget_MMI`. `test:phase5` uses the real mouse and clipboard: run it while signed in, without touching the keyboard or mouse.

Architecture: Electron 45, HTML, CSS and JavaScript with no framework. The main process (`src/main`, `src/services`) owns all data and sends it to windows over IPC; pages are isolated (`contextIsolation`, `sandbox`, strict CSP) and go through the limited API in `src/main/preload.cjs`.

## License and credits

Code under the [MIT](LICENSE) license, © 2026 Arthur VANNIER. Fonts, Spotify logo and other third-party items: see [CREDITS.md](CREDITS.md).
