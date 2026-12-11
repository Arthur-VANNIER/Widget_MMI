Titre de la Release : widget_MMI 1.0.0
Tag : v1.0.0

---

Première version publique de widget_MMI : des widgets pour Windows (Focus, Calendrier, Compte à rebours, Notes, Presse-papiers, Liste de tâches, Horloge, Lanceur, Centre de contrôle, Performances, Statistiques, Spotify), dans une fenêtre que vous organisez ou posés seuls sur le bureau. Tout fonctionne sur votre ordinateur, sans compte ni Internet.

**Installation**

1. Téléchargez `widget_MMI-Setup.exe` ci-dessous (Windows 10 ou 11, 64 bits, sans droits administrateur).
2. L'installateur n'est pas signé : à l'avertissement SmartScreen, cliquez sur **Informations complémentaires**, puis **Exécuter quand même**.

**Empreinte SHA-256** de `widget_MMI-Setup.exe` :

```
2b262a2e1d43c12d16616ce9c2d6f9d64ef2d862623456d06a14cc5304b978ea
```

Vérification dans PowerShell : `Get-FileHash .\widget_MMI-Setup.exe -Algorithm SHA256`

**Limites**

- Interface en français, Windows uniquement.
- Le widget Spotify demande votre propre application Spotify (Client ID) : voir le README.
- Luminosité : écran intégré d'un portable seulement. Wi-Fi et Bluetooth s'ouvrent dans les Paramètres Windows.
- Les données restent dans `%APPDATA%\widget_MMI` après la désinstallation ; supprimez ce dossier pour tout effacer.

---

First public release of widget_MMI: Windows widgets (Focus, Calendar, Countdown, Notes, Clipboard, Task list, Clock, Launcher, Control center, Performance, Statistics, Spotify) in one window you arrange, or placed on their own on the desktop. Everything runs on your computer, with no account and no Internet.

**Install**: download `widget_MMI-Setup.exe` below (Windows 10 or 11, 64-bit, no admin rights). The installer is not signed: when SmartScreen warns you, click **More info**, then **Run anyway**.

**SHA-256**: `2b262a2e1d43c12d16616ce9c2d6f9d64ef2d862623456d06a14cc5304b978ea`

**Limits**: French interface, Windows only. The Spotify widget needs your own Spotify app (client ID), see the README. Brightness works on built-in laptop screens only. Data stays in `%APPDATA%\widget_MMI` after uninstalling; delete that folder to erase everything.
