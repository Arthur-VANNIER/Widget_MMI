import { WIDGETS } from '../shared/widgets.js';
import { EXCLUDED_APP_PATTERN, EXCLUDED_APPS_MAX } from '../shared/settings.js';
import { SPOTIFY_CLIENT_ID_PATTERN, SPOTIFY_REDIRECT_URI } from '../shared/spotify.js';
import { SHORTCUT_ACTIONS, displayAccelerator, acceleratorFromEvent, normalizeAccelerator } from '../shared/shortcuts.js';
import { MODES_MAX, MODE_NAME_MAX } from '../shared/modes.js';
import { REMINDER_OFFSETS_MAX, isValidOffset, formatOffset } from '../shared/reminders.js';
import { el } from './components/dom.js';
import { icon } from './components/icons.js';
import { ACCENT_COLORS as COLORS } from '../shared/colors.js';
import { CLOCK_ZONES_MAX, findZone, zoneCity } from '../shared/clock.js';

const TABS = [
  ['appearance', 'Apparence', 'sun'],
  ['widgets', 'Widgets', 'grid'],
  ['modes', 'Modes', 'layers'],
  ['shortcuts', 'Raccourcis', 'keyboard'],
  ['notifications', 'Notifications', 'bell'],
  ['privacy', 'Confidentialité', 'shield'],
  ['spotify', 'Spotify', 'music'],
];
const CONFIRM_DELAY = 4000;

// Ligne « titre + explication + interrupteur ».
const toggleRow = (title, detail, input, iconName = null) => el('label', { className: 'widget-toggle-row' }, [
  ...(iconName ? [el('span', { className: 'widget-icon' }, [icon(iconName)])] : []),
  el('span', { className: 'widget-toggle-label' }, [el('strong', { text: title }), ...(detail ? [el('span', { text: detail })] : [])]),
  input,
]);
const switchInput = (label, onchange) => {
  const input = el('input', { type: 'checkbox', role: 'switch', className: 'switch', 'aria-label': label });
  input.addEventListener('change', () => onchange(input.checked));
  return input;
};

// Bouton à confirmer par un second clic (suppression, remise à zéro).
function confirmButton(label, confirmLabel, action, className = 'button small danger') {
  let timer = null;
  const button = el('button', { type: 'button', className, text: label });
  const reset = () => { clearTimeout(timer); timer = null; button.textContent = label; button.classList.remove('is-confirming'); };
  button.addEventListener('click', () => {
    if (!timer) { button.textContent = confirmLabel; button.classList.add('is-confirming'); timer = setTimeout(reset, CONFIRM_DELAY); return; }
    reset();
    action();
  });
  button.addEventListener('blur', reset);
  return button;
}

export function createSettingsPanel(dialog, getSettings, updateSettings) {
  const api = window.widgetsApi;
  const content = document.querySelector('#settings-content');
  const close = document.querySelector('#close-settings');
  close.append(icon('close'));
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right) dialog.close();
    }
  });

  /* ---------- Onglets ---------- */
  const tabList = el('div', { className: 'settings-tabs', role: 'tablist', 'aria-label': 'Rubriques des paramètres', 'aria-orientation': 'vertical' });
  const panels = new Map();
  const tabs = new Map();
  let current = 'appearance';
  for (const [id, title, symbol] of TABS) {
    const tab = el('button', { type: 'button', className: 'settings-tab', role: 'tab', id: `tab-${id}`, 'aria-controls': `panel-${id}`, 'aria-selected': 'false', tabIndex: -1, title,
      onclick: () => select(id) }, [icon(symbol), el('span', { text: title })]);
    tabs.set(id, tab);
    tabList.append(tab);
    panels.set(id, el('div', { className: 'settings-panel', role: 'tabpanel', id: `panel-${id}`, 'aria-labelledby': `tab-${id}`, hidden: true, tabIndex: 0 }));
  }
  tabList.addEventListener('keydown', (event) => {
    const ids = TABS.map(([id]) => id);
    const index = ids.indexOf(current);
    const target = { ArrowDown: index + 1, ArrowRight: index + 1, ArrowUp: index - 1, ArrowLeft: index - 1, Home: 0, End: ids.length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    select(ids[(target + ids.length) % ids.length], true);
  });
  function select(id, focusTab = false) {
    const changed = id !== current || panels.get(id).hidden;
    current = id;
    for (const [key, tab] of tabs) { tab.setAttribute('aria-selected', String(key === id)); tab.tabIndex = key === id ? 0 : -1; }
    for (const [key, panel] of panels) {
      panel.hidden = key !== id;
      if (key === id && changed) { panel.classList.remove('is-entering'); void panel.offsetWidth; panel.classList.add('is-entering'); }
    }
    scroller.scrollTop = 0;
    if (focusTab) tabs.get(id).focus();
    if (id === 'modes') loadModes();
    if (id === 'shortcuts') loadShortcuts();
    if (id === 'privacy') loadStats();
  }
  content.classList.remove('settings-content');
  content.classList.add('settings-body');
  const scroller = el('div', { className: 'settings-content' }, [...panels.values()]);
  content.append(tabList, scroller);

  /* ---------- Apparence ---------- */
  const themeButtons = [];
  const themeOptions = el('div', { className: 'theme-options', role: 'group', 'aria-label': 'Thème' });
  for (const [value, title, symbol] of [['light', 'Clair', 'sun'], ['dark', 'Sombre', 'moon']]) {
    const button = el('button', { type: 'button', className: 'theme-option', 'aria-pressed': 'false', onclick: () => change({ theme: value }) }, [icon(symbol), title]);
    themeButtons.push([value, button]);
    themeOptions.append(button);
  }
  const swatches = [];
  const palette = el('div', { className: 'palette', role: 'group', 'aria-label': 'Couleurs prédéfinies' });
  for (const [name, value] of COLORS) {
    const button = el('button', { type: 'button', className: 'swatch', 'aria-label': name, title: name, 'aria-pressed': 'false', onclick: () => change({ accent: value }) });
    button.style.setProperty('--swatch', value);
    swatches.push([value, button]);
    palette.append(button);
  }
  const picker = el('input', { type: 'color', className: 'color-picker', 'aria-label': 'Choisir une couleur personnalisée' });
  const hex = el('input', { type: 'text', className: 'hex-input', id: 'accent-hex', maxLength: 7, pattern: '#[0-9a-fA-F]{6}', 'aria-label': 'Code hexadécimal de la couleur', spellcheck: false });
  picker.addEventListener('input', () => change({ accent: picker.value }));
  hex.addEventListener('input', () => {
    const valid = /^#[0-9a-f]{6}$/i.test(hex.value);
    hex.setCustomValidity(valid ? '' : 'Saisissez une couleur au format #RRGGBB.');
    hex.setAttribute('aria-invalid', String(!valid));
    if (valid) change({ accent: hex.value.toLowerCase() });
  });
  hex.addEventListener('change', () => { if (!hex.checkValidity()) hex.reportValidity(); });
  const motionButtons = [];
  const motionOptions = el('div', { className: 'theme-options', id: 'motion-options', role: 'group', 'aria-label': 'Transitions' });
  for (const [value, title] of [['auto', 'Comme Windows'], ['always', 'Toujours'], ['never', 'Jamais']]) {
    const button = el('button', { type: 'button', className: 'theme-option', 'aria-pressed': 'false', onclick: () => change({ motion: value }) }, [title]);
    motionButtons.push([value, button]);
    motionOptions.append(button);
  }
  panels.get('appearance').append(
    el('section', { className: 'settings-section' }, [
      el('h3', { text: 'Thème' }), themeOptions,
      el('span', { className: 'field-label', text: 'Couleur d’accentuation' }), palette,
      el('div', { className: 'custom-color' }, [picker, hex, el('label', { htmlFor: 'accent-hex', text: 'Personnalisée' })]),
    ]),
    el('section', { className: 'settings-section' }, [
      el('h3', { text: 'Transitions' }),
      el('p', { className: 'settings-description', text: 'Fondus et déplacements courts (0,2 s au plus). « Comme Windows » suit le réglage Effets d’animation de Windows.' }),
      motionOptions,
    ]),
  );

  /* ---------- Widgets ---------- */
  const switches = new Map();
  const categorySwitches = new Map();
  const catalog = el('section', { className: 'settings-section', id: 'widget-catalog', tabIndex: -1 }, [
    el('h3', { text: 'Vos widgets' }),
    el('p', { className: 'settings-description', text: 'Masquer ici conserve le widget et ses données.' }),
  ]);
  for (const definition of WIDGETS) {
    const toggle = switchInput(definition.title, (checked) => change({ widgets: { ...getSettings().widgets, [definition.id]: checked } }));
    switches.set(definition.id, toggle);
    catalog.append(toggleRow(definition.title, definition.detail || 'À venir, aperçu uniquement', toggle, definition.icon));
  }
  const magnetism = switchInput('Magnétisme des widgets', (checked) => change({ magnetism: checked }));
  const metrics = el('section', { className: 'settings-section' }, [el('h3', { text: 'Performances affichées' })]);
  for (const [id, label] of [['cpu', 'Processeur'], ['ram', 'Mémoire vive'], ['gpu', 'Carte graphique'], ['storage', 'Stockage'], ['network', 'Réseau']]) {
    const toggle = switchInput(label, (checked) => change({ systemCategories: { ...getSettings().systemCategories, [id]: checked } }));
    categorySwitches.set(id, toggle);
    metrics.append(toggleRow(label, '', toggle));
  }
  const breakShort = el('input', { type: 'number', id: 'focus-break', min: 1, max: 30, step: 1, inputMode: 'numeric' });
  const breakLong = el('input', { type: 'number', id: 'focus-long-break', min: 5, max: 60, step: 1, inputMode: 'numeric' });
  const breakError = el('p', { className: 'settings-error', role: 'alert' });
  const saveBreaks = () => {
    const short = Number(breakShort.value);
    const long = Number(breakLong.value);
    if (!Number.isInteger(short) || short < 1 || short > 30) { breakError.textContent = 'Pause courte : de 1 à 30 minutes.'; return; }
    if (!Number.isInteger(long) || long < 5 || long > 60) { breakError.textContent = 'Pause longue : de 5 à 60 minutes.'; return; }
    breakError.textContent = '';
    const settings = getSettings();
    if (short !== settings.focusBreakMinutes || long !== settings.focusLongBreakMinutes) change({ focusBreakMinutes: short, focusLongBreakMinutes: long });
  };
  // Horloge : secondes et fuseaux (liste complète fournie par Intl, aucune donnée en ligne).
  const clockSeconds = switchInput('Afficher les secondes', (checked) => change({ clockSeconds: checked }));
  const allZones = Intl.supportedValuesOf('timeZone');
  const zoneInput = el('input', { type: 'text', className: 'text-input', id: 'clock-zone', 'aria-label': 'Ville ou fuseau à ajouter', placeholder: 'Tokyo, New York…', spellcheck: false, autocomplete: 'off' });
  zoneInput.setAttribute('list', 'clock-zone-list'); // propriété en lecture seule : attribut obligatoire
  const zoneOptions = el('datalist', { id: 'clock-zone-list' }, allZones.map((zone) => el('option', { value: zone.replaceAll('_', ' ') })));
  const zoneList = el('ul', { className: 'chip-list', 'aria-label': 'Fuseaux affichés' });
  const zoneError = el('p', { className: 'settings-error', role: 'alert' });
  const zoneAdd = el('button', { type: 'button', className: 'button small', onclick: addZone }, [icon('plus'), 'Ajouter']);
  function addZone() {
    const zone = findZone(zoneInput.value, allZones);
    const zones = getSettings().clockZones || [];
    if (!zone) { zoneError.textContent = 'Fuseau inconnu. Choisissez une ville de la liste, par exemple « Asia/Tokyo ».'; return; }
    if (zones.includes(zone)) { zoneError.textContent = `${zoneCity(zone)} est déjà affiché.`; return; }
    if (zones.length >= CLOCK_ZONES_MAX) { zoneError.textContent = `${CLOCK_ZONES_MAX} fuseaux au maximum.`; return; }
    zoneError.textContent = '';
    zoneInput.value = '';
    change({ clockZones: [...zones, zone] });
  }
  zoneInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); addZone(); } });
  function paintZones(zones) {
    zoneList.replaceChildren(...zones.map((zone) => el('li', {}, [
      el('span', { text: zoneCity(zone), title: zone }),
      el('button', { type: 'button', className: 'card-tool', title: 'Retirer', 'aria-label': `Retirer ${zoneCity(zone)}`,
        onclick: () => change({ clockZones: getSettings().clockZones.filter((item) => item !== zone) }) }, [icon('close')]),
    ])));
    if (!zones.length) zoneList.append(el('li', { className: 'is-empty', text: 'Heure locale seulement.' }));
    zoneAdd.disabled = zones.length >= CLOCK_ZONES_MAX;
  }
  const clockSection = el('section', { className: 'settings-section' }, [
    el('h3', { text: 'Horloge' }),
    toggleRow('Secondes', '', clockSeconds),
    el('p', { className: 'settings-description', text: `Autres fuseaux affichés sous l’heure locale (${CLOCK_ZONES_MAX} au plus). Heure d’été comprise.` }),
    zoneList,
    el('div', { className: 'number-row' }, [zoneInput, zoneOptions, zoneAdd]),
    zoneError,
  ]);
  breakShort.addEventListener('change', saveBreaks);
  breakLong.addEventListener('change', saveBreaks);
  panels.get('widgets').append(
    catalog,
    el('section', { className: 'settings-section' }, [el('h3', { text: 'Placement' }), toggleRow('Magnétisme', 'Alignement et repères pendant le déplacement', magnetism)]),
    el('section', { className: 'settings-section' }, [
      el('h3', { text: 'Pauses Focus' }),
      el('p', { className: 'settings-description', text: 'La pause démarre seule à la fin d’une session. Après quatre sessions, la pause est longue. La session suivante attend votre clic. Une nouvelle durée s’applique à la prochaine pause.' }),
      el('div', { className: 'number-row' }, [
        el('label', { className: 'number-field', htmlFor: 'focus-break' }, ['Pause courte', breakShort, 'min']),
        el('label', { className: 'number-field', htmlFor: 'focus-long-break' }, ['Pause longue', breakLong, 'min']),
      ]),
      breakError,
    ]),
    metrics,
    clockSection,
  );

  /* ---------- Modes ---------- */
  let modesState = { modes: [], activeMode: null };
  let renaming = null;
  const modeList = el('ul', { className: 'mode-list', 'aria-label': 'Modes enregistrés' });
  const modeName = el('input', { type: 'text', className: 'text-input', id: 'mode-name', maxLength: MODE_NAME_MAX, placeholder: 'Travail, Soirée…', spellcheck: false, autocomplete: 'off' });
  const modeAppearance = el('input', { type: 'checkbox', className: 'switch', role: 'switch', id: 'mode-appearance' });
  const modeError = el('p', { className: 'settings-error', role: 'alert' });
  const modeCreate = el('button', { type: 'button', className: 'button', onclick: createMode }, [icon('plus'), 'Enregistrer']);
  modeName.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); createMode(); } });
  async function run(promise, after = () => {}) {
    try {
      const result = await promise;
      if (!result?.ok) { modeError.textContent = result?.error || 'Action impossible.'; return null; }
      modeError.textContent = result.warning || '';
      modesState = { modes: result.modes, activeMode: result.activeMode };
      after(result);
      paintModes();
      return result;
    } catch { modeError.textContent = 'Action impossible. Réessayez.'; return null; }
  }
  async function createMode() {
    const result = await run(api.createMode(modeName.value, modeAppearance.checked));
    if (result) { modeName.value = ''; modeAppearance.checked = false; }
  }
  async function loadModes() {
    try { modesState = await api.getModes(); paintModes(); } catch { modeError.textContent = 'Impossible de lire les modes.'; }
  }
  function paintModes() {
    const { modes, activeMode } = modesState;
    modeCreate.disabled = modes.length >= MODES_MAX;
    const focusedId = document.activeElement?.closest?.('.mode-row')?.dataset.mode;
    modeList.replaceChildren(...modes.map((mode) => {
      const active = mode.id === activeMode;
      const row = el('li', { className: 'mode-row' + (active ? ' is-active' : '') });
      row.dataset.mode = mode.id;
      if (renaming === mode.id) {
        const input = el('input', { type: 'text', className: 'text-input', value: mode.name, maxLength: MODE_NAME_MAX, 'aria-label': `Nouveau nom pour ${mode.name}`, spellcheck: false });
        const save = () => run(api.renameMode(mode.id, input.value), () => { renaming = null; });
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') { event.preventDefault(); save(); }
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); renaming = null; paintModes(); }
        });
        row.append(input,
          el('button', { type: 'button', className: 'button small', text: 'Valider', onclick: save }),
          el('button', { type: 'button', className: 'button small quiet', text: 'Annuler', onclick: () => { renaming = null; paintModes(); } }));
        requestAnimationFrame(() => { input.focus(); input.select(); });
        return row;
      }
      const appearance = el('input', { type: 'checkbox', className: 'switch', role: 'switch', checked: Boolean(mode.appearance), 'aria-label': `Le mode ${mode.name} retient le thème et la couleur` });
      appearance.addEventListener('change', () => run(api.setModeAppearance(mode.id, appearance.checked)));
      const name = el('span', { className: 'mode-row-name', text: mode.name, title: mode.name });
      row.append(
        el('span', { className: 'mode-row-main' }, [name, el('span', { className: 'mode-row-state', text: active ? 'Actif, suit vos changements' : (mode.appearance ? `Thème ${mode.appearance.theme === 'dark' ? 'sombre' : 'clair'} retenu` : 'Disposition seule') })]),
        el('label', { className: 'mode-theme', title: 'Retenir le thème et la couleur actuels' }, [appearance, 'Thème']),
        active ? el('span', { className: 'mode-current', text: 'Chargé' })
          : el('button', { type: 'button', className: 'button small', text: 'Charger', onclick: () => run(api.applyMode(mode.id)) }),
        el('button', { type: 'button', className: 'card-tool', title: 'Renommer', 'aria-label': `Renommer ${mode.name}`, onclick: () => { renaming = mode.id; paintModes(); } }, [icon('edit')]),
        el('button', { type: 'button', className: 'card-tool', title: 'Dupliquer', 'aria-label': `Dupliquer ${mode.name}`, disabled: modes.length >= MODES_MAX, onclick: () => run(api.duplicateMode(mode.id)) }, [icon('duplicate')]),
        confirmButton('Supprimer', 'Confirmer', () => run(api.deleteMode(mode.id))),
      );
      return row;
    }));
    if (!modes.length) modeList.append(el('li', { className: 'mode-row is-empty', text: 'Aucun mode. Placez vos widgets, puis enregistrez la disposition ci-dessous.' }));
    if (focusedId) modeList.querySelector(`[data-mode="${CSS.escape(focusedId)}"] button, [data-mode="${CSS.escape(focusedId)}"] input`)?.focus({ preventScroll: true });
  }
  panels.get('modes').append(el('section', { className: 'settings-section' }, [
    el('h3', { text: 'Modes' }),
    el('p', { className: 'settings-description', text: 'Un mode retient les widgets affichés, leur place, et les widgets posés sur le bureau, Calendrier et Compte à rebours compris. Le mode chargé suit vos changements. Charger un mode ne touche ni aux notes, ni au minuteur, ni au presse-papiers.' }),
    modeList,
    modeError,
    el('label', { className: 'field-label', htmlFor: 'mode-name', text: 'Enregistrer la disposition actuelle comme mode' }),
    el('div', { className: 'mode-create' }, [modeName, modeCreate]),
    el('label', { className: 'widget-toggle-row mode-create-option', htmlFor: 'mode-appearance' }, [
      el('span', { className: 'widget-toggle-label' }, [el('strong', { text: 'Retenir aussi le thème et la couleur' }), el('span', { text: 'Sinon, le thème reste celui du moment.' })]), modeAppearance]),
    el('p', { className: 'settings-description', text: `Au plus ${MODES_MAX} modes. Changez de mode depuis l’en-tête, l’icône près de l’horloge ou le raccourci Mode suivant.` }),
  ]));
  api.onModesChanged((next) => { modesState = { modes: next.modes, activeMode: next.activeMode }; if (current === 'modes' && dialog.open && !renaming) paintModes(); });

  /* ---------- Raccourcis ---------- */
  let shortcutStatus = {};
  let recording = null;
  const shortcutError = el('p', { className: 'settings-error', role: 'alert' });
  const shortcutRows = new Map();
  for (const action of SHORTCUT_ACTIONS) {
    const key = el('button', { type: 'button', className: 'shortcut-key', 'aria-describedby': `shortcut-help` });
    const problem = el('span', { className: 'shortcut-error' });
    key.addEventListener('click', () => (recording === action.id ? stopRecording() : startRecording(action.id)));
    key.addEventListener('keydown', (event) => {
      if (recording !== action.id || event.key === 'Tab') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape' && !event.ctrlKey && !event.altKey) { stopRecording(); return; }
      const accelerator = acceleratorFromEvent(event);
      if (accelerator) setShortcut(action.id, accelerator);
    });
    key.addEventListener('blur', () => { if (recording === action.id) stopRecording(); });
    const off = el('button', { type: 'button', className: 'button small quiet', text: 'Désactiver', onclick: () => setShortcut(action.id, '') });
    const restore = el('button', { type: 'button', className: 'button small quiet', text: 'Par défaut', title: displayAccelerator(action.default), onclick: () => setShortcut(action.id, action.default) });
    shortcutRows.set(action.id, { key, problem, off, restore });
    panels.get('shortcuts').append(el('div', { className: 'shortcut-row' }, [
      el('span', { className: 'shortcut-label' }, [action.label, problem]), key, off, restore,
    ]));
  }
  panels.get('shortcuts').prepend(el('section', { className: 'settings-section shortcut-intro' }, [
    el('h3', { text: 'Raccourcis clavier' }),
    el('p', { className: 'settings-description', id: 'shortcut-help', text: 'Actifs dans toutes les applications, même fenêtre réduite. Cliquez sur une combinaison, puis pressez la nouvelle (Ctrl ou Alt obligatoire). Échap annule. Windows signale seulement ces combinaisons à l’application : aucune autre frappe n’est lue.' }),
  ]));
  panels.get('shortcuts').append(shortcutError);
  function startRecording(id) { recording = id; shortcutError.textContent = ''; paintShortcuts(); }
  function stopRecording() { recording = null; paintShortcuts(); }
  function setShortcut(id, value) {
    const shortcuts = { ...getSettings().shortcuts };
    if (value) {
      const other = SHORTCUT_ACTIONS.find((action) => action.id !== id && shortcuts[action.id] && normalizeAccelerator(shortcuts[action.id]) === normalizeAccelerator(value));
      if (other) { shortcutError.textContent = `${displayAccelerator(value)} sert déjà à « ${other.label} ». Changez d’abord ce raccourci.`; recording = null; paintShortcuts(); return; }
    }
    shortcutError.textContent = '';
    recording = null;
    shortcuts[id] = value ? normalizeAccelerator(value) : '';
    change({ shortcuts });
  }
  async function loadShortcuts() {
    try { shortcutStatus = await api.getShortcutStatus(); } catch { shortcutStatus = {}; }
    paintShortcuts();
  }
  function paintShortcuts() {
    const wanted = getSettings().shortcuts || {};
    for (const action of SHORTCUT_ACTIONS) {
      const { key, problem, off, restore } = shortcutRows.get(action.id);
      const value = wanted[action.id] || '';
      const state = shortcutStatus[action.id];
      const taken = state?.state === 'taken' && state.accelerator === value;
      key.textContent = recording === action.id ? 'Pressez la combinaison…' : displayAccelerator(value);
      key.classList.toggle('is-recording', recording === action.id);
      key.classList.toggle('is-off', !value && recording !== action.id);
      key.classList.toggle('is-taken', taken);
      key.setAttribute('aria-label', `${action.label} : ${recording === action.id ? 'en attente d’une combinaison' : displayAccelerator(value)}. Cliquer pour modifier.`);
      problem.textContent = taken ? state.message : '';
      off.disabled = !value;
      restore.disabled = value === action.default;
    }
  }
  api.onShortcutStatus((status) => { shortcutStatus = status; if (dialog.open) paintShortcuts(); });

  /* ---------- Notifications ---------- */
  const notificationSwitches = new Map();
  const notificationSection = el('section', { className: 'settings-section' }, [
    el('h3', { text: 'Notifications Windows' }),
    el('p', { className: 'settings-description', text: 'Avec le son de notification de Windows. Le mode Ne pas déranger de Windows est respecté. Cliquer sur une notification affiche le widget concerné. Une notification ne contient jamais le contenu du presse-papiers ni des notes.' }),
  ]);
  for (const [id, title, detail] of [
    ['focusEnd', 'Fin de session Focus', 'Annonce la pause qui commence.'],
    ['breakEnd', 'Fin de pause', 'La session suivante attend votre clic.'],
    ['reminders', 'Rappels du Calendrier', 'Selon les délais choisis ci-dessous.'],
  ]) {
    const toggle = switchInput(title, (checked) => change({ notifications: { ...getSettings().notifications, [id]: checked } }));
    notificationSwitches.set(id, toggle);
    notificationSection.append(toggleRow(title, detail, toggle));
  }
  const offsetList = el('ul', { className: 'chip-list', 'aria-label': 'Délais de rappel' });
  const offsetHours = el('input', { type: 'number', id: 'offset-hours', min: 0, max: 24, step: 1, value: 0, inputMode: 'numeric' });
  const offsetMinutes = el('input', { type: 'number', id: 'offset-minutes', min: 0, max: 59, step: 5, value: 15, inputMode: 'numeric' });
  const offsetError = el('p', { className: 'settings-error', role: 'alert' });
  const offsetAdd = el('button', { type: 'button', className: 'button small', onclick: addOffset }, [icon('plus'), 'Ajouter']);
  function addOffset() {
    const minutes = Number(offsetHours.value) * 60 + Number(offsetMinutes.value);
    const offsets = getSettings().reminderOffsets || [];
    if (minutes === 60) { offsetError.textContent = 'Le Calendrier prévient déjà 1 h avant : ce rappel serait en double.'; return; }
    if (!isValidOffset(minutes)) { offsetError.textContent = 'Choisissez un délai entre 1 minute et 24 heures.'; return; }
    if (offsets.includes(minutes)) { offsetError.textContent = `Le délai ${formatOffset(minutes)} est déjà dans la liste.`; return; }
    if (offsets.length >= REMINDER_OFFSETS_MAX) { offsetError.textContent = `${REMINDER_OFFSETS_MAX} délais au maximum.`; return; }
    offsetError.textContent = '';
    change({ reminderOffsets: [...offsets, minutes].sort((a, b) => a - b) });
  }
  function paintOffsets(offsets) {
    offsetList.replaceChildren(...offsets.map((minutes) => el('li', {}, [
      el('span', { text: `${formatOffset(minutes)} avant` }),
      el('button', { type: 'button', className: 'card-tool', title: 'Retirer', 'aria-label': `Retirer le rappel ${formatOffset(minutes)} avant`,
        onclick: () => change({ reminderOffsets: getSettings().reminderOffsets.filter((item) => item !== minutes) }) }, [icon('close')]),
    ])));
    if (!offsets.length) offsetList.append(el('li', { className: 'is-empty', text: 'Aucun rappel supplémentaire.' }));
    offsetAdd.disabled = offsets.length >= REMINDER_OFFSETS_MAX;
  }
  panels.get('notifications').append(notificationSection, el('section', { className: 'settings-section' }, [
    el('h3', { text: 'Rappels du Calendrier' }),
    el('p', { className: 'settings-description', text: 'Le Calendrier envoie déjà ses propres rappels : la veille à 18 h, le jour même à 8 h et 1 h avant. Ajoutez ici d’autres délais pour les événements avec une heure. Aucun rappel n’est envoyé pour un moment déjà passé.' }),
    offsetList,
    el('div', { className: 'number-row' }, [
      el('label', { className: 'number-field', htmlFor: 'offset-hours' }, [offsetHours, 'h']),
      el('label', { className: 'number-field', htmlFor: 'offset-minutes' }, [offsetMinutes, 'min avant']),
      offsetAdd,
    ]),
    offsetError,
  ]));

  /* ---------- Confidentialité et arrière-plan ---------- */
  const autoStart = switchInput('Démarrer avec Windows', (checked) => change({ autoStart: checked }));
  const appList = el('ul', { className: 'excluded-apps', 'aria-label': 'Applications exclues' });
  const appInput = el('input', { type: 'text', className: 'hex-input excluded-input', id: 'excluded-app', maxLength: 64, placeholder: 'keepass', spellcheck: false, 'aria-describedby': 'excluded-help' });
  const appError = el('p', { className: 'settings-error', role: 'alert' });
  const addApp = () => {
    const name = appInput.value.trim().toLowerCase().replace(/\.exe$/, '');
    const apps = getSettings().clipboardExcludedApps;
    if (!EXCLUDED_APP_PATTERN.test(name)) { appError.textContent = 'Saisissez le nom du programme, par exemple « keepass » ou « keepass.exe ».'; appInput.focus(); return; }
    if (apps.includes(name)) { appError.textContent = `« ${name} » est déjà dans la liste.`; return; }
    if (apps.length >= EXCLUDED_APPS_MAX) { appError.textContent = `${EXCLUDED_APPS_MAX} applications au maximum.`; return; }
    appError.textContent = '';
    appInput.value = '';
    change({ clipboardExcludedApps: [...apps, name] });
  };
  appInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); addApp(); } });
  const statsSummary = el('p', { className: 'settings-description stats-summary', role: 'status' });
  const statsError = el('p', { className: 'settings-error', role: 'alert' });
  const statsExport = el('button', { type: 'button', className: 'button small', text: 'Exporter en CSV', onclick: async () => {
    try {
      const result = await api.exportStats();
      statsError.textContent = result.ok ? '' : (result.canceled ? '' : result.error || 'Export impossible.');
      if (result.ok) statsSummary.textContent = 'Statistiques exportées.';
    } catch { statsError.textContent = 'Export impossible.'; }
  } });
  const statsReset = confirmButton('Effacer les statistiques', 'Confirmer l’effacement', async () => {
    try {
      const result = await api.resetStats();
      statsError.textContent = result.ok ? '' : result.error;
      loadStats();
    } catch { statsError.textContent = 'Impossible d’effacer les statistiques.'; }
  });
  async function loadStats() {
    try {
      const summary = await api.getStats();
      statsSummary.textContent = `Cette semaine : ${summary.focusWeek} session${summary.focusWeek > 1 ? 's' : ''} Focus, ${summary.notesWeek} note${summary.notesWeek > 1 ? 's' : ''} terminée${summary.notesWeek > 1 ? 's' : ''}.`;
      if (summary.warning) statsError.textContent = summary.warning;
    } catch { statsSummary.textContent = ''; }
  }
  panels.get('privacy').append(
    el('section', { className: 'settings-section' }, [
      el('h3', { text: 'Arrière-plan' }),
      toggleRow('Démarrer avec Windows', 'Icône près de l’horloge et widgets du bureau, sans ouvrir cette fenêtre', autoStart),
    ]),
    el('section', { className: 'settings-section' }, [
      el('h3', { text: 'Presse-papiers' }),
      el('label', { className: 'field-label', htmlFor: 'excluded-app', text: 'Applications exclues du presse-papiers' }),
      el('p', { className: 'settings-description', id: 'excluded-help', text: 'Les copies faites depuis ces programmes ne sont jamais gardées. Nom du programme Windows, sans « .exe ».' }),
      appList,
      el('div', { className: 'custom-color' }, [appInput, el('button', { type: 'button', className: 'button small', text: 'Ajouter', onclick: addApp })]),
      appError,
    ]),
    el('section', { className: 'settings-section' }, [
      el('h3', { text: 'Statistiques' }),
      el('p', { className: 'settings-description', text: 'Seuls des nombres sont gardés, par jour : sessions Focus terminées et notes terminées. Jamais le texte des notes ni du presse-papiers. Rien ne quitte cet ordinateur.' }),
      statsSummary,
      el('div', { className: 'button-row' }, [statsExport, statsReset]),
      statsError,
    ]),
  );
  api.onStatsChanged(() => { if (dialog.open && current === 'privacy') loadStats(); });

  /* ---------- Spotify ---------- */
  const spotifyId = el('input', { type: 'text', className: 'hex-input spotify-id', id: 'spotify-client-id', maxLength: 32, spellcheck: false, autocomplete: 'off', 'aria-describedby': 'spotify-help' });
  const spotifyError = el('p', { className: 'settings-error', role: 'alert' });
  const spotifyStatus = el('p', { className: 'spotify-settings-status', role: 'status' });
  const spotifyLogout = el('button', { type: 'button', className: 'button', text: 'Se déconnecter', onclick: async () => {
    try { await api.logoutSpotify(); } catch { spotifyError.textContent = 'Déconnexion impossible.'; }
  } });
  const saveClientId = () => {
    const value = spotifyId.value.trim().toLowerCase();
    if (value === getSettings().spotifyClientId) { spotifyError.textContent = ''; return; }
    if (value && !SPOTIFY_CLIENT_ID_PATTERN.test(value)) { spotifyError.textContent = 'Le Client ID compte 32 caractères (chiffres et lettres de a à f).'; return; }
    spotifyError.textContent = '';
    change({ spotifyClientId: value });
  };
  spotifyId.addEventListener('change', saveClientId);
  spotifyId.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); saveClientId(); } });
  const STATUS = { connected: 'Connecté à Spotify.', connecting: 'Connexion en cours dans le navigateur.', reconnect: 'Connexion à renouveler : utilisez le widget Spotify.', disconnected: 'Non connecté. La connexion se fait depuis le widget Spotify.' };
  function paintSpotify(state) {
    if (!state) return;
    spotifyStatus.textContent = STATUS[state.status] + (state.status === 'connected' && !state.persistent ? ' La connexion ne sera pas gardée après fermeture (chiffrement Windows indisponible).' : '');
    spotifyLogout.disabled = state.status === 'disconnected';
  }
  api.onSpotifyChanged(paintSpotify);
  panels.get('spotify').append(el('section', { className: 'settings-section' }, [
    el('h3', { text: 'Spotify' }),
    el('label', { className: 'field-label', htmlFor: 'spotify-client-id', text: 'Client ID de l’application Spotify' }),
    el('p', { className: 'settings-description', id: 'spotify-help', text: `Indiqué dans le tableau de bord développeur de Spotify. Adresse de redirection à y déclarer : ${SPOTIFY_REDIRECT_URI}. Modifier le Client ID déconnecte Spotify. Seul ce widget utilise Internet, et uniquement vers Spotify.` }),
    spotifyId,
    spotifyError,
    el('div', { className: 'spotify-settings-row' }, [spotifyStatus, spotifyLogout]),
    el('p', { className: 'settings-description', text: 'Se déconnecter efface la connexion enregistrée et les pochettes gardées sur cet ordinateur. Pour retirer aussi l’accès côté Spotify : compte Spotify, rubrique Applications.' }),
  ]));

  function paintApps(apps) {
    appList.replaceChildren(...apps.map((name) => el('li', {}, [
      el('span', { text: name }),
      el('button', { type: 'button', className: 'card-tool', title: 'Retirer ' + name, 'aria-label': 'Retirer ' + name + ' de la liste',
        onclick: () => change({ clipboardExcludedApps: getSettings().clipboardExcludedApps.filter((item) => item !== name) }) }, [icon('close')]),
    ])));
    if (!apps.length) appList.append(el('li', { className: 'is-empty', text: 'Aucune application exclue.' }));
  }

  function sync() {
    const settings = getSettings();
    for (const [value, button] of themeButtons) button.setAttribute('aria-pressed', String(settings.theme === value));
    for (const [value, button] of motionButtons) button.setAttribute('aria-pressed', String((settings.motion || 'auto') === value));
    for (const [value, button] of swatches) button.setAttribute('aria-pressed', String(settings.accent === value));
    for (const [id, toggle] of switches) toggle.checked = settings.widgets[id];
    for (const [id, toggle] of categorySwitches) toggle.checked = settings.systemCategories[id];
    for (const [id, toggle] of notificationSwitches) toggle.checked = settings.notifications?.[id] !== false;
    magnetism.checked = settings.magnetism;
    autoStart.checked = settings.autoStart;
    if (document.activeElement !== breakShort) breakShort.value = settings.focusBreakMinutes;
    if (document.activeElement !== breakLong) breakLong.value = settings.focusLongBreakMinutes;
    paintApps(settings.clipboardExcludedApps);
    paintOffsets(settings.reminderOffsets || []);
    clockSeconds.checked = settings.clockSeconds;
    paintZones(settings.clockZones || []);
    paintShortcuts();
    picker.value = settings.accent;
    hex.value = settings.accent;
    hex.setCustomValidity('');
    hex.setAttribute('aria-invalid', 'false');
    if (document.activeElement !== spotifyId) spotifyId.value = settings.spotifyClientId;
    api.getSpotify().then(paintSpotify).catch(() => {});
  }

  function change(patch) {
    updateSettings(patch);
    sync();
  }

  select('appearance');
  return {
    sync() { if (dialog.open) sync(); },
    open(showCatalog = false) {
      sync();
      if (!dialog.open) dialog.showModal();
      if (showCatalog) {
        select('widgets');
        catalog.scrollIntoView({ block: 'start' });
        catalog.focus({ preventScroll: true });
      } else select(current);
    },
    openTab(id) {
      sync();
      if (!dialog.open) dialog.showModal();
      select(id, true);
    },
  };
}
