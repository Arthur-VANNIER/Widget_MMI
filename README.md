# widget_MMI

[English version](README.en.md)

widget_MMI regroupe des widgets pour Windows dans une fenêtre que vous organisez librement : minuteur Focus, calendrier, notes, presse-papiers, liste de tâches, horloge, lanceur d'applications et plus. Chaque widget peut aussi être posé seul sur le bureau Windows. Tout fonctionne sur votre ordinateur, sans compte ni Internet (seul le widget Spotify, facultatif, se connecte à Spotify).

![Premier lancement : Focus, Calendrier et Compte à rebours](docs/captures/premier-lancement.png)

## Widgets

| Widget | Rôle |
|---|---|
| Focus | Minuteur de concentration avec pauses courtes et longues |
| Calendrier | Vue du mois, événements du jour, rappels Windows |
| Compte à rebours | Temps restant avant chaque échéance, tâches urgentes en tête |
| Notes rapides | Rédaction immédiate, brouillon gardé, notes terminées triables |
| Presse-papiers | Les 5 dernières copies pendant 24 h ; mots de passe et clés probables écartés |
| Liste de tâches | Tâches et sous-tâches sur plusieurs niveaux, vue graphique, annulation d'une suppression |
| Horloge | Heure `hh:mm:ss` en plaques qui basculent, locale ou d'une ville au choix |
| Lanceur d'applications | Les applications que vous ajoutez, ouvertes en un clic |
| Centre de contrôle | Volume général et par application, luminosité, raccourcis vers les Paramètres Windows |
| Performances | Processeur, mémoire, carte graphique, disques, réseau |
| Statistiques | Sessions Focus et notes terminées, par jour (nombres seulement) |
| Spotify | Morceau en cours et commandes de lecture (configuration nécessaire, voir plus bas) |

Au premier lancement, seuls Focus, Calendrier et Compte à rebours sont affichés. **Ajouter un widget** ouvre la liste complète.

| Liste de tâches | Horloge | Lanceur |
|---|---|---|
| ![Liste de tâches avec sous-tâches](docs/captures/taches.png) | ![Horloge à plaques](docs/captures/horloge.png) | ![Lanceur avec une application ajoutée](docs/captures/lanceur.png) |

## Installation

Configuration requise : Windows 10 ou 11, 64 bits. Aucun droit administrateur.

1. Téléchargez `widget_MMI-Setup.exe` depuis la page [Releases](../../releases/latest).
2. Vérifiez si vous le souhaitez son empreinte SHA-256, indiquée dans la Release : `Get-FileHash .\widget_MMI-Setup.exe -Algorithm SHA256` dans PowerShell.
3. Lancez le fichier. L'installateur n'est pas signé numériquement : Windows SmartScreen affiche « Windows a protégé votre ordinateur ». Cliquez sur **Informations complémentaires**, puis **Exécuter quand même**.
4. Choisissez le dossier d'installation (par défaut `%LOCALAPPDATA%\Programs\widget_MMI`). Des raccourcis sont créés dans le menu Démarrer et sur le bureau.

Pour désinstaller : Paramètres Windows › Applications › widget_MMI › Désinstaller. Vos données sont conservées (voir plus bas pour les supprimer).

## Utilisation

- La barre d'une carte sert à la déplacer ; le coin inférieur droit change sa taille. Les cartes ne se chevauchent jamais et s'alignent sur une trame de 12 pixels. **Ranger** retire les espaces vides (Ctrl+Z pour annuler).
- Le menu **« … »** d'une carte permet de la poser sur le bureau Windows (derrière les autres fenêtres), de la verrouiller ou de la masquer.
- **Liste de tâches** : glissez une tâche au milieu d'une autre pour la ranger dessous, près d'un bord pour changer l'ordre (au clavier : Alt + flèches). Le bouton en bas de la liste ouvre la **vue graphique** : une boîte par tâche, une flèche vers chaque sous-tâche.
- **Enregistrer + tâche**, dans la fenêtre Événement, crée aussi une tâche liée : la cocher marque l'événement comme fait.
- L'engrenage ouvre les paramètres : thème clair ou sombre, couleur d'accentuation, widgets affichés, modes (dispositions enregistrées), raccourcis, notifications, démarrage avec Windows (désactivé par défaut).
- Fermer la fenêtre laisse l'application active près de l'horloge Windows ; **Quitter** dans le menu de l'icône l'arrête.

Raccourcis clavier globaux (modifiables) :

| Raccourci | Action |
|---|---|
| Ctrl+Alt+W | Afficher ou masquer tous les widgets |
| Ctrl+Alt+N | Nouvelle note rapide |
| Ctrl+Alt+V | Afficher le presse-papiers |
| Ctrl+Alt+M | Mode suivant |
| Ctrl+Alt+P | Focus : démarrer ou mettre en pause |

## Données et confidentialité

Tout est enregistré dans `%APPDATA%\widget_MMI\` :

| Fichier | Contenu |
|---|---|
| `settings.json` | Réglages et disposition |
| `events.json`, `calendar.json` | Événements, état des widgets Calendrier et rappels envoyés |
| `notes.json`, `tasks.json` | Notes et tâches |
| `apps.json` | Applications ajoutées au Lanceur |
| `stats.json` | Nombres par jour (sessions Focus, notes terminées) |
| `clipboard.dat` | Historique du presse-papiers, chiffré par Windows, effacé après 24 h |
| `spotify-token.dat`, `spotify-cache/` | Connexion Spotify chiffrée et pochettes |
| `runtime/`, `logs/`, `crashes/` | Fichiers techniques d'Electron |

- Aucune télémétrie, aucune publicité, aucun compte.
- Le presse-papiers écarte les copies qui ressemblent à des mots de passe, clés ou numéros de carte, ainsi que celles des gestionnaires de mots de passe. Cette détection ne peut pas reconnaître 100 % des secrets.
- Connexions réseau : uniquement le widget Spotify, vers `accounts.spotify.com`, `api.spotify.com` et `i.scdn.co`, plus un serveur local `127.0.0.1:8888` ouvert pendant la connexion. Les pages de l'application n'ont aucun accès à Internet.

**Tout supprimer** : quittez l'application (menu de l'icône › Quitter), désinstallez-la, puis supprimez le dossier `%APPDATA%\widget_MMI` (tapez `%APPDATA%` dans la barre d'adresse de l'Explorateur).

## Spotify

Spotify limite chaque application en mode développement à 5 utilisateurs déclarés à la main, et exige que son propriétaire soit abonné Premium. widget_MMI ne fournit donc aucun identifiant Spotify : pour utiliser ce widget, créez votre propre application Spotify (gratuit).

1. Sur [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard), créez une application avec l'URI de redirection `http://127.0.0.1:8888/callback` et cochez « Web API ».
2. Copiez son **Client ID** dans widget_MMI › Paramètres › Spotify.
3. Affichez le widget Spotify, puis **Se connecter à Spotify**.

La connexion utilise PKCE : aucun mot de passe ni secret n'est stocké ; le jeton est chiffré par Windows. Les commandes de lecture demandent un compte Premium. Spotify est une marque de Spotify AB ; widget_MMI n'est pas affilié à Spotify.

## Limites connues

- Windows uniquement (API Windows appelées par PowerShell).
- Luminosité : écran intégré d'un portable seulement.
- Wi-Fi, Bluetooth et mode avion s'ouvrent dans les Paramètres Windows : les basculer directement demanderait des droits administrateur.
- Les températures du processeur et de la carte graphique ne sont pas affichées (Windows ne les fournit pas de façon fiable).
- Si une autre application utilise déjà un raccourci global, le réglage le signale ; choisissez-en un autre.

## Développement

Prérequis : Node.js 22 ou plus récent, npm, Windows.

```powershell
npm ci
npm start               # lance l'application depuis les sources
npm run check           # vérifie la syntaxe
npm test                # tests de logique
npm run test:first-run  # premier lancement sur un profil vierge
npm run dist            # construit dist\widget_MMI-Setup.exe
```

npm 11 bloque les scripts d'installation non approuvés : `package.json` autorise celui d'Electron (`allowScripts`), qui télécharge son moteur.

Les scénarios Electron (`test:windows`, `test:placement`, `test:phase2` à `test:phase9`, `test:calendar`, `test:v101`) utilisent le profil isolé `data\test-profile` (variable `WIDGET_WINDOWS_TEST=1`) et ne touchent jamais `%APPDATA%\widget_MMI`. `test:phase5` utilise la vraie souris et le vrai presse-papiers : lancez-le session ouverte, sans toucher au clavier ni à la souris.

Architecture : Electron 45, HTML, CSS et JavaScript sans framework. Le processus principal (`src/main`, `src/services`) possède toutes les données et les diffuse aux fenêtres par IPC ; les pages sont isolées (`contextIsolation`, `sandbox`, CSP stricte) et passent par l'API limitée de `src/main/preload.cjs`.

## Licence et crédits

Code sous licence [MIT](LICENSE), © 2026 Arthur VANNIER. Polices, logo Spotify et autres éléments tiers : voir [CREDITS.md](CREDITS.md).
