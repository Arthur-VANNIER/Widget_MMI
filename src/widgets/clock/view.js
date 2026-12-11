import { el } from '../../renderer/components/dom.js';
import { zoneCity, zoneOffset, offsetLabel, dayShift } from '../../shared/clock.js';

/*
 * Horloge : heure locale (secondes en option) et jusqu'à quatre autres fuseaux, réglés dans
 * Paramètres › Widgets. Les réglages sont relus à chaque battement : l'application et la
 * fenêtre de bureau suivent un changement sans remontage. Battement calé sur la seconde
 * (ou sur la minute sans secondes), suspendu quand la fenêtre est cachée.
 */
const two = (number) => String(number).padStart(2, '0');
const DAY = { [-1]: 'hier', 0: '', 1: 'demain' };

export function mountClock(container, { api, getSettings }) {
  let timer = null;
  container.classList.add('clock-card');

  const hours = el('span', { className: 'clock-hm' });
  const seconds = el('span', { className: 'clock-s' });
  const time = el('time', { className: 'clock-time tabular' }, [hours, seconds]);
  const date = el('p', { className: 'clock-date' });
  const zones = el('ul', { className: 'clock-zones', 'aria-label': 'Autres fuseaux horaires' });
  container.append(el('div', { className: 'clock-local' }, [time, date]), zones);

  const dateFormat = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const zoneTime = new Map(); // fuseau → formateur, créé une seule fois

  function paintZones(list, now) {
    const localOffset = -now.getTimezoneOffset();
    zones.replaceChildren(...list.map((zone) => {
      if (!zoneTime.has(zone)) zoneTime.set(zone, new Intl.DateTimeFormat('fr-FR', { timeZone: zone, hour: '2-digit', minute: '2-digit' }));
      const shift = DAY[dayShift(zone, now)];
      const offset = offsetLabel(zoneOffset(zone, now) - localOffset);
      const detail = shift ? `${shift}, ${offset}` : offset;
      const clock = zoneTime.get(zone).format(now);
      return el('li', { className: 'clock-zone', 'aria-label': `${zoneCity(zone)} : ${clock}, ${detail}` }, [
        el('span', { className: 'clock-zone-name' }, [el('strong', { text: zoneCity(zone) }), el('span', { text: detail })]),
        el('span', { className: 'clock-zone-time tabular', text: clock }),
      ]);
    }));
  }

  function tick() {
    clearTimeout(timer);
    if (document.hidden) return;
    const settings = getSettings();
    const now = new Date();
    hours.textContent = `${two(now.getHours())}:${two(now.getMinutes())}`;
    seconds.textContent = settings.clockSeconds ? `:${two(now.getSeconds())}` : '';
    time.dateTime = now.toISOString();
    date.textContent = dateFormat.format(now);
    paintZones(settings.clockZones || [], now);
    container.classList.toggle('has-zones', Boolean(settings.clockZones?.length));
    // Prochain battement au début de la seconde (ou de la minute) suivante.
    const wait = settings.clockSeconds ? 1000 - now.getMilliseconds() : 60000 - (now.getSeconds() * 1000 + now.getMilliseconds());
    timer = setTimeout(tick, wait + 5);
  }

  // Réglage changé ailleurs : redessin immédiat, après la mise à jour de getSettings().
  const unsubscribe = api.onSettingsChanged(() => setTimeout(tick));
  document.addEventListener('visibilitychange', tick);
  tick();
  return () => { clearTimeout(timer); unsubscribe(); document.removeEventListener('visibilitychange', tick); };
}
