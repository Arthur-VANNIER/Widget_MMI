/*
 * Menu de l'icône près de l'horloge. Fonction pure : reçoit l'état et les actions,
 * renvoie le modèle passé à Menu.buildFromTemplate (testable sans Electron).
 */
export function trayTemplate(state, actions) {
  const withKey = (label, id) => label + (state.shortcutLabel(id) ? '\t' + state.shortcutLabel(id) : '');
  // Modes : un clic charge le mode ; le mode actif est coché.
  const modeItems = state.modes.length
    ? state.modes.map((mode) => ({ label: mode.name.replace(/&/g, '&&'), type: 'radio', checked: mode.id === state.activeMode, click: () => actions.applyMode(mode.id) }))
    : [{ label: 'Aucun mode enregistré', enabled: false }];
  return [
    { label: 'Ouvrir widget_MMI', click: actions.openMain },
    { label: withKey('Nouvelle note rapide', 'notes'), click: actions.quickNote },
    { label: withKey('Afficher le presse-papiers', 'clipboard'), click: actions.showClipboard },
    { label: 'Modes', submenu: modeItems },
    { type: 'separator' },
    // Actions reprises du menu de l'ancienne application Calendrier.
    { label: 'Nouvel événement', click: actions.newEvent },
    { label: 'Tous les événements', click: actions.openBoard },
    { label: 'Afficher sur le bureau : Calendrier', type: 'checkbox', checked: state.calendar, click: (entry) => actions.showCalendar('calendar', entry.checked) },
    { label: 'Afficher sur le bureau : Compte à rebours', type: 'checkbox', checked: state.countdown, click: (entry) => actions.showCalendar('countdown', entry.checked) },
    { label: 'Verrouiller Calendrier et Compte à rebours', type: 'checkbox', checked: state.calendarLocked, click: (entry) => actions.lockCalendar(entry.checked) },
    { label: 'Remettre Calendrier et Compte à rebours en haut à droite', click: actions.resetCalendar },
    { type: 'separator' },
    { label: 'Mettre en pause la surveillance du presse-papiers', type: 'checkbox', checked: state.clipboardPaused, click: (entry) => actions.pauseClipboard(entry.checked) },
    { type: 'separator' },
    { label: 'Quitter', click: actions.quit },
  ];
}

// Date du jour au format AAAA-MM-JJ (heure locale).
export function todayIso(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
