import { el } from '../../renderer/components/dom.js';

const bytes = (value) => {
  if (!Number.isFinite(value)) return null;
  const units = ['o', 'Ko', 'Mo', 'Go', 'To'];
  let amount = value;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) { amount /= 1024; index++; }
  return `${amount >= 10 ? amount.toFixed(0) : amount.toFixed(1)} ${units[index]}`;
};

function bar(percent) {
  // Échelle graduée de l'instrument : remplissage par `transform`, sans transition (la section est redessinée).
  const fill = el('div', { className: 'meter-fill' });
  fill.style.transform = `scaleX(${Math.max(0, Math.min(100, percent)) / 100})`;
  return el('div', { className: 'meter system-bar', 'aria-hidden': 'true' }, [fill]);
}

function metric(label, value, percent = null) {
  if (value === null || value === undefined) return null;
  const row = el('div', { className: 'system-metric' }, [el('span', { text: label }), el('strong', { text: String(value) })]);
  if (Number.isFinite(percent)) row.append(bar(percent));
  return row;
}

function sparkline(values) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'system-sparkline');
  svg.setAttribute('viewBox', '0 0 100 24');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  line.setAttribute('points', values.map((value, index) => `${index * 100 / 29},${23 - value * .22}`).join(' '));
  svg.append(line);
  return svg;
}

// Une section complète (titre, mesures, courbe) ou, en mode compact, une seule ligne :
// nom, valeur principale et barre. Le mode compact s'active quand la hauteur manque.
function section(compact, { title, rows, graph = null, summary }) {
  const available = rows.filter(Boolean);
  if (!available.length) return null;
  if (compact) {
    const row = el('div', { className: 'system-row', role: 'group', 'aria-label': `${title} : ${summary.value}` }, [
      el('span', { className: 'system-row-name', text: title, title }),
      el('strong', { text: summary.value }),
    ]);
    if (Number.isFinite(summary.percent)) row.append(bar(summary.percent));
    return row;
  }
  const node = el('section', { className: 'system-section' }, [el('h3', { text: title }), ...available]);
  if (graph && graph.length > 1) node.append(sparkline(graph));
  return node;
}

function sections(sample, categories, history) {
  const list = [];
  if (categories.cpu) list.push({ title: 'Processeur', graph: history,
    summary: { value: sample.cpu.usage === null ? '…' : `${sample.cpu.usage} %`, percent: sample.cpu.usage },
    rows: [
      metric('Utilisation', sample.cpu.usage === null ? null : `${sample.cpu.usage} %`, sample.cpu.usage),
      metric('Fréquence', sample.cpu.mhz ? `${(sample.cpu.mhz / 1000).toFixed(2)} GHz` : null),
    ] });
  if (categories.ram) list.push({ title: 'Mémoire vive',
    summary: { value: `${sample.ram.percent} %`, percent: sample.ram.percent },
    rows: [
      metric('Utilisation', `${sample.ram.percent} %`, sample.ram.percent),
      metric('Utilisée / totale', `${bytes(sample.ram.used)} / ${bytes(sample.ram.total)}`),
    ] });
  if (categories.gpu) for (const gpu of sample.gpu) list.push({ title: gpu.name,
    summary: { value: `${gpu.usage} %`, percent: gpu.usage },
    rows: [
      metric('Utilisation', `${gpu.usage} %`, gpu.usage),
      metric('Mémoire vidéo', gpu.usedMemory !== null ? `${bytes(gpu.usedMemory)}${gpu.totalMemory ? ' / ' + bytes(gpu.totalMemory) : ''}` : null),
    ] });
  if (categories.storage) for (const disk of sample.storage) list.push({ title: 'Stockage ' + disk.name,
    summary: { value: `${disk.percent} %`, percent: disk.percent },
    rows: [
      metric('Utilisation', `${disk.percent} %`, disk.percent),
      metric('Utilisé / disponible', `${bytes(disk.used)} / ${bytes(disk.free)}`),
      metric('Lecture', Number.isFinite(disk.read) ? `${bytes(disk.read)}/s` : null),
      metric('Écriture', Number.isFinite(disk.write) ? `${bytes(disk.write)}/s` : null),
    ] });
  if (categories.network) for (const adapter of sample.network) list.push({ title: 'Réseau · ' + adapter.name,
    summary: { value: `↓ ${bytes(adapter.down)}/s  ↑ ${bytes(adapter.up)}/s` },
    rows: [
      metric('Descendant', `${bytes(adapter.down)}/s`),
      metric('Montant', `${bytes(adapter.up)}/s`),
    ] });
  return list;
}

export function mountSystem(container, { api, getSettings, reportError, desktop = false }) {
  let disposed = false;
  let subscribed = false;
  let latest = null;
  let frame = 0;
  const history = [];
  const content = el('div', { className: 'system-content' }, [el('p', { className: 'system-wait', text: 'Lecture des performances…' })]);
  container.classList.add('system-card');
  container.append(content);

  // Affiche la version complète, puis passe en compact si elle déborde.
  // Les deux essais ont lieu dans la même tâche : aucun clignotement, aucune boucle.
  function render() {
    if (disposed || !latest) return;
    const list = sections(latest, getSettings().systemCategories, history);
    container.classList.remove('is-compact');
    content.replaceChildren(...list.map((item) => section(false, item)).filter(Boolean));
    if (!content.childElementCount) {
      content.append(el('p', { className: 'system-wait', text: 'Aucune mesure disponible pour les catégories choisies.' }));
      return;
    }
    if (container.scrollHeight > container.clientHeight + 1) {
      container.classList.add('is-compact');
      content.replaceChildren(...list.map((item) => section(true, item)).filter(Boolean));
    }
  }

  function draw(sample) {
    if (disposed || !sample) return;
    latest = sample;
    if (sample.cpu.usage !== null) {
      history.push(sample.cpu.usage);
      if (history.length > 30) history.shift();
    }
    render();
  }

  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(render);
  });
  observer.observe(container);

  async function visibility() {
    if (disposed) return;
    if (document.hidden && !desktop && subscribed) {
      subscribed = false;
      await api.unsubscribeMonitor();
    } else if ((desktop || !document.hidden) && !subscribed) {
      subscribed = true;
      try { await api.subscribeMonitor(); }
      catch { reportError('Impossible de lire les performances du PC.'); }
    }
    if ((desktop || !document.hidden) && latest) render();
  }
  const unsubscribe = api.onMonitorData(draw);
  document.addEventListener('visibilitychange', visibility);
  visibility();
  return () => {
    disposed = true;
    cancelAnimationFrame(frame);
    observer.disconnect();
    document.removeEventListener('visibilitychange', visibility);
    unsubscribe();
    if (subscribed) api.unsubscribeMonitor();
  };
}
