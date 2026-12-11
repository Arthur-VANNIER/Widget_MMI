/*
 * Raccourcis clavier globaux : catalogue des actions, format des combinaisons et conflits.
 * Fonctions pures, partagées par le service (processus principal) et les paramètres (page).
 * Les combinaisons utilisent le format des « accelerators » d'Electron (ex. « Control+Alt+W »).
 */
export const SHORTCUT_ACTIONS = Object.freeze([
  { id: 'toggleAll', label: 'Afficher ou masquer tous les widgets', default: 'Control+Alt+W' },
  { id: 'notes', label: 'Nouvelle note rapide', default: 'Control+Alt+N' },
  { id: 'clipboard', label: 'Afficher le presse-papiers', default: 'Control+Alt+V' },
  { id: 'nextMode', label: 'Mode suivant', default: 'Control+Alt+M' },
  { id: 'focus', label: 'Focus : démarrer ou mettre en pause', default: 'Control+Alt+P' },
]);

export const defaultShortcuts = () => Object.fromEntries(SHORTCUT_ACTIONS.map(({ id, default: value }) => [id, value]));

const MODIFIERS = ['Control', 'Alt', 'Shift', 'Super'];
const KEY_PATTERN = /^(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|Insert|Delete)$/;

/*
 * Combinaison acceptée : au moins Ctrl ou Alt (ou Windows), puis une seule touche principale.
 * Une touche seule ou Maj+lettre volerait la frappe normale dans les autres applications.
 */
export function isValidAccelerator(value) {
  if (typeof value !== 'string' || value.length > 60) return false;
  const parts = value.split('+');
  const key = parts.pop();
  if (!KEY_PATTERN.test(key) || new Set(parts).size !== parts.length) return false;
  if (!parts.every((part) => MODIFIERS.includes(part))) return false;
  return parts.some((part) => part === 'Control' || part === 'Alt' || part === 'Super');
}

// Forme canonique (ordre fixe des touches de modification) : deux écritures d'une même combinaison sont égales.
export function normalizeAccelerator(value) {
  const parts = value.split('+');
  const key = parts.pop();
  return [...MODIFIERS.filter((modifier) => parts.includes(modifier)), key].join('+');
}

// Actions qui partagent la même combinaison (raccourcis désactivés ignorés).
export function shortcutConflicts(shortcuts) {
  const seen = new Map();
  const conflicts = new Set();
  for (const [id, value] of Object.entries(shortcuts)) {
    if (!value) continue;
    const key = normalizeAccelerator(value);
    if (seen.has(key)) { conflicts.add(id); conflicts.add(seen.get(key)); } else seen.set(key, id);
  }
  return [...conflicts];
}

const KEY_NAMES = { Control: 'Ctrl', Alt: 'Alt', Shift: 'Maj', Super: 'Windows', Space: 'Espace', Up: 'Haut', Down: 'Bas', Left: 'Gauche', Right: 'Droite', Delete: 'Suppr', Insert: 'Inser', Home: 'Début', End: 'Fin', PageUp: 'Pg. préc.', PageDown: 'Pg. suiv.' };
export const displayAccelerator = (value) => (value ? value.split('+').map((part) => KEY_NAMES[part] || part).join('+') : 'Désactivé');

/*
 * Traduit une touche pressée dans la page des paramètres en combinaison. `code` (position physique)
 * est utilisé pour les lettres et chiffres : sur un clavier AZERTY, Ctrl+Alt+2 donne « ~ » en `key`.
 * Renvoie null tant que la combinaison n'est pas complète.
 */
export function acceleratorFromEvent(event) {
  const special = { Space: 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete' };
  let key = null;
  if (/^Key[A-Z]$/.test(event.code)) key = event.code.slice(3);
  else if (/^Digit\d$/.test(event.code)) key = event.code.slice(5);
  else if (/^F\d{1,2}$/.test(event.code)) key = event.code;
  else key = special[event.code] || null;
  if (!key) return null;
  const parts = [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Super'].filter(Boolean);
  const value = [...parts, key].join('+');
  return isValidAccelerator(value) ? value : null;
}
