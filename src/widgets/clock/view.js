import { el } from '../../renderer/components/dom.js';
import { CLOCK_CITIES, cityOf, clockText } from '../../shared/clock.js';

/*
 * Horloge (v1.0.1) : hh:mm:ss sur des plaques de panneau de gare (« flip flap »), un seul fuseau,
 * choisi dans la liste des plus grandes villes de chaque fuseau (menu sous l'heure, ou Paramètres).
 *
 * Chaque chiffre = 4 morceaux. Fixes : moitié haute (nouveau chiffre) et moitié basse (ancien
 * chiffre jusqu'à la fin de la bascule). Mobiles : la plaque haute (ancien chiffre) tombe vers
 * l'avant, puis la plaque basse (nouveau chiffre) se rabat. Seuls les chiffres qui changent bougent.
 * Battement calé sur la seconde, suspendu quand la fenêtre est cachée.
 */
const FLIP_MS = 520; // durée totale d'une bascule (voir clock.css)
const motionOff = () => document.documentElement.dataset.motion === 'off';

function plate() {
  const half = (className) => el('div', { className: `clock-half ${className}` }, [el('i', {}, [el('b')])]);
  const node = el('div', { className: 'clock-plate' }, [half('top'), half('bottom'), half('top clock-flap'), half('bottom clock-flap')]);
  const [top, bottom, flapTop, flapBottom] = node.querySelectorAll('b');
  return { node, top, bottom, flapTop, flapBottom, value: '', timer: 0 };
}

export function mountClock(container, { api, getSettings, updateSettings }) {
  let timer = null;
  container.classList.add('clock-card');

  const plates = Array.from({ length: 6 }, plate);
  const separator = () => el('span', { className: 'clock-separator', 'aria-hidden': 'true', text: ':' });
  const face = el('div', { className: 'clock-face tabular', 'aria-hidden': 'true' }, [
    plates[0].node, plates[1].node, separator(), plates[2].node, plates[3].node, separator(), plates[4].node, plates[5].node,
  ]);
  // Texte lu par les lecteurs d'écran (les plaques sont décoratives), mis à jour chaque minute.
  const spoken = el('p', { className: 'sr-only', 'aria-live': 'off' });
  const date = el('p', { className: 'clock-date' });
  const select = el('select', { className: 'clock-city', 'aria-label': 'Fuseau horaire de l’horloge' });
  container.append(face, spoken, el('div', { className: 'clock-meta' }, [date, select]));

  // Menu des villes : heure locale, puis la liste ; un fuseau repris d'une ancienne version y est ajouté.
  function fillSelect(zone) {
    const options = [{ zone: '', city: 'Heure locale' }, ...CLOCK_CITIES];
    if (zone && !options.some((item) => item.zone === zone)) options.push({ zone, city: cityOf(zone) });
    select.replaceChildren(...options.map((item) => el('option', { value: item.zone, text: item.city })));
    select.value = zone;
  }
  select.addEventListener('change', async () => {
    const clockZone = select.value;
    // Application : réglage partagé ; fenêtre de bureau : enregistrement direct (même résultat).
    if (updateSettings) updateSettings({ clockZone });
    else await api.saveSettings({ ...getSettings(), clockZone });
    tick();
  });

  function flip(item, next) {
    const old = item.value || next;
    item.top.textContent = next;
    item.flapBottom.textContent = next;
    item.bottom.textContent = old;
    item.flapTop.textContent = old;
    item.value = next;
    clearTimeout(item.timer);
    if (motionOff() || old === next) { item.bottom.textContent = next; return; }
    item.node.classList.remove('is-flipping');
    void item.node.offsetWidth; // relance l'animation même si la classe était déjà là
    item.node.classList.add('is-flipping');
    item.timer = setTimeout(() => { item.bottom.textContent = next; item.node.classList.remove('is-flipping'); }, FLIP_MS);
  }

  let lastZone = null;
  function tick() {
    clearTimeout(timer);
    if (document.hidden) return;
    const zone = getSettings().clockZone || '';
    if (zone !== lastZone) { fillSelect(zone); lastZone = zone; }
    const now = new Date();
    const { digits, day } = clockText(zone, now);
    plates.forEach((item, index) => { if (item.value !== digits[index]) flip(item, digits[index]); });
    date.textContent = day;
    const spokenText = `${cityOf(zone)} : ${digits.slice(0, 2)} h ${digits.slice(2, 4)}`;
    if (spoken.textContent !== spokenText) spoken.textContent = spokenText;
    timer = setTimeout(tick, 1000 - now.getMilliseconds() + 5);
  }

  // Réglage changé ailleurs (Paramètres, autre fenêtre) : redessin après la mise à jour de getSettings().
  const unsubscribe = api.onSettingsChanged(() => setTimeout(tick));
  document.addEventListener('visibilitychange', tick);
  tick();
  return () => {
    clearTimeout(timer);
    for (const item of plates) clearTimeout(item.timer);
    unsubscribe();
    document.removeEventListener('visibilitychange', tick);
  };
}
