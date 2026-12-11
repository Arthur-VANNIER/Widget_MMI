// Un identifiant stable relie le catalogue, les réglages et la vue du widget.
// `detail` décrit le widget dans les paramètres ; `desktop` indique qu'il a sa propre fenêtre de bureau.
export const WIDGETS = Object.freeze([
  { id: 'focus', title: 'Focus', icon: 'focus', available: true, desktop: true, detail: 'Minuteur de concentration', minimum: { width: 390, height: 420 } },
  { id: 'calendar', title: 'Calendrier', icon: 'calendar', available: true, detail: 'Tâches du calendrier de bureau', minimum: { width: 400, height: 560 } },
  { id: 'countdown', title: 'Compte à rebours', icon: 'hourglass', available: true, detail: 'Tâches du calendrier de bureau', minimum: { width: 480, height: 320 } },
  { id: 'notes', title: 'Notes rapides', icon: 'note', available: true, desktop: true, detail: 'Notes enregistrées sur cet ordinateur', minimum: { width: 330, height: 300 } },
  { id: 'system', title: 'Performances', icon: 'activity', available: true, desktop: true, detail: 'Mesures locales du PC', minimum: { width: 350, height: 220 } },
  { id: 'launcher', title: 'Lanceur d’applications', icon: 'grid', available: true, desktop: true, detail: 'Figma, Affinity, Claude et Spotify', minimum: { width: 330, height: 200 } },
  { id: 'tasks', title: 'Liste de tâches', icon: 'check', available: true, desktop: true, detail: 'Tâches et sous-tâches, à part du Calendrier', minimum: { width: 330, height: 260 } },
  { id: 'clipboard', title: 'Presse-papiers', icon: 'clipboard', available: true, desktop: true, detail: 'Dernières copies, gardées 24 h', minimum: { width: 330, height: 300 } },
  { id: 'control', title: 'Centre de contrôle', icon: 'volume', available: true, desktop: true, detail: 'Volumes des applications, luminosité, Paramètres Windows', minimum: { width: 360, height: 300 } },
  { id: 'clock', title: 'Horloge', icon: 'clock', available: true, desktop: true, detail: 'Heure locale et autres fuseaux', minimum: { width: 330, height: 210 } },
  // Seul widget utilisant Internet (domaines Spotify uniquement, voir src/services/spotify.js).
  { id: 'spotify', title: 'Spotify', icon: 'music', available: true, desktop: true, detail: 'Lecture en cours sur vos appareils · utilise Internet', minimum: { width: 330, height: 210 } },
  { id: 'stats', title: 'Statistiques', icon: 'bars', available: true, desktop: true, detail: 'Sessions Focus et notes terminées', minimum: { width: 330, height: 210 } },
]);

// Widgets pouvant être affichés seuls sur le bureau Windows.
export const DESKTOP_WIDGETS = Object.freeze(WIDGETS.filter((widget) => widget.desktop).map((widget) => widget.id));
