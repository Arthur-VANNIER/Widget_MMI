import { WIDGETS, DESKTOP_WIDGETS } from './widgets.js';
import { SPOTIFY_DEFAULT_CLIENT_ID } from './spotify.js';
import { defaultShortcuts } from './shortcuts.js';

export const SETTINGS_VERSION = 9;
export const MOTION_CHOICES = Object.freeze(['auto', 'always', 'never']);
export const NOTIFICATION_KINDS = Object.freeze(['focusEnd', 'breakEnd', 'reminders']);

// Applications dont les copies ne sont jamais gardées (nom du processus Windows, sans « .exe »).
// Liste modifiable dans les paramètres.
export const DEFAULT_EXCLUDED_APPS = Object.freeze([
  'keepass', 'keepassxc', 'bitwarden', '1password', 'dashlane', 'enpass', 'nordpass',
  'lastpass', 'roboform', 'protonpass', 'keeperpasswordmanager', 'credentialuibroker',
]);
export const EXCLUDED_APP_PATTERN = /^[\w .()+-]{1,64}$/;
export const EXCLUDED_APPS_MAX = 50;

// Valeurs de secours pour afficher l'interface si le stockage est inaccessible.
export function defaultSettings() {
  return {
    version: SETTINGS_VERSION, theme: 'light', accent: '#f2c230', magnetism: true, focusMinutes: 25,
    // Transitions : « auto » suit le réglage Windows « Effets d'animation ».
    motion: 'auto',
    // Cycle Focus : pause courte après chaque session, pause longue toutes les 4 sessions.
    focusBreakMinutes: 5, focusLongBreakMinutes: 15,
    // Modes : aucun au départ ; l'utilisateur crée les siens. Le mode actif suit la disposition.
    modes: [], activeMode: null,
    shortcuts: defaultShortcuts(),
    notifications: Object.fromEntries(NOTIFICATION_KINDS.map((kind) => [kind, true])),
    // Rappels d'événements en minutes avant le début (aucun par défaut).
    reminderOffsets: [],
    // Client ID de l'application Spotify (identifiant public, pas un secret avec PKCE).
    spotifyClientId: SPOTIFY_DEFAULT_CLIENT_ID,
    // Surveillance du presse-papiers permanente : seule une pause volontaire (icône près de l'horloge) l'arrête.
    clipboardPaused: false,
    clipboardExcludedApps: [...DEFAULT_EXCLUDED_APPS],
    autoStart: false, // choix de l'utilisateur, jamais imposé
    systemCategories: { cpu: true, ram: true, gpu: true, storage: true, network: true },
    // Horloge : secondes affichées et fuseaux supplémentaires (noms IANA, 4 au plus).
    clockSeconds: true, clockZones: [],
    // v1.0.1 : un seul fuseau affiché ('' = heure locale). clockSeconds et clockZones sont gardés, plus utilisés.
    clockZone: '',
    widgets: Object.fromEntries(WIDGETS.map(({ id }) => [id, ['focus', 'calendar', 'countdown'].includes(id)])),
    layout: {
      // Tient dans la fenêtre d'ouverture (1120 px) : rien ne passe dessous au premier lancement.
      focus: { x: 0, y: 0, width: 612, height: 456, order: 0, locked: false },
      calendar: { x: 624, y: 0, width: 408, height: 612, order: 1, locked: false },
      countdown: { x: 0, y: 468, width: 612, height: 360, order: 2, locked: false },
      system: { x: 624, y: 624, width: 408, height: 396, order: 3, locked: false },
    },
    // Fenêtres de bureau : position choisie, taille et verrou indépendants des cartes de l'application.
    desktop: Object.fromEntries(DESKTOP_WIDGETS.map((id) => [id, { visible: false, bounds: null, locked: false }])),
  };
}
