import { el } from '../../renderer/components/dom.js';
import { icon } from '../../renderer/components/icons.js';

/*
 * Lanceur d'applications : les applications ajoutées par l'utilisateur (liste vide au départ).
 * « Ajouter » choisit un .exe ; « Indiquer… » corrige l'emplacement d'une application déplacée ;
 * le bouton de retrait demande un second clic pour confirmer. La liste est gardée dans apps.json,
 * partagée avec l'éditeur d'événements.
 */
export function mountLauncher(container, { api, reportError }) {
  let disposed = false;
  let statusTimer = null;
  let armed = null;
  let armTimer = null;
  container.classList.add('launcher-card');
  const grid = el('ul', { className: 'launcher-grid', 'aria-label': 'Applications', 'aria-busy': 'true' });
  const status = el('p', { className: 'launcher-status', role: 'status', text: 'Recherche des applications…' });
  container.append(grid, status);

  const say = (text, clear = true) => {
    clearTimeout(statusTimer);
    status.textContent = text;
    if (clear) statusTimer = setTimeout(() => { status.textContent = ''; }, 3000);
  };

  const logo = (app) => app.icon
    ? el('img', { className: 'launcher-icon', src: app.icon, alt: '', draggable: false })
    : el('span', { className: 'launcher-icon is-letter', 'aria-hidden': 'true', text: app.name.charAt(0) });

  async function launch(app, button) {
    button.disabled = true;
    say(`Ouverture de ${app.name}…`, false);
    try {
      const result = await api.launchLauncherApp(app.id);
      if (disposed) return;
      if (result.ok) say(`${app.name} ouvert.`);
      else if (result.notFound) { say(`${app.name} est introuvable. Indiquez son emplacement.`, false); refresh(true); }
      else say(`${app.name} ne s’est pas ouvert.`, false);
    } catch { if (!disposed) say(`${app.name} ne s’est pas ouvert.`, false); }
    finally { button.disabled = false; }
  }

  async function pick(app) {
    try {
      const apps = await api.pickLauncherApp(app.id);
      if (apps && !disposed) { draw(apps); say(apps.find((item) => item.id === app.id)?.found ? `${app.name} est prêt.` : `${app.name} reste introuvable.`); }
    } catch { if (!disposed) reportError(`Impossible d’enregistrer l’emplacement de ${app.name}.`); }
  }

  async function add() {
    try {
      const apps = await api.addLauncherApp();
      if (apps && !disposed) { draw(apps); say('Application ajoutée.'); }
    } catch (error) { if (!disposed) reportError(error?.message?.includes('au plus') ? 'Nombre maximal d’applications atteint.' : 'Impossible d’ajouter l’application.'); }
  }

  // Premier clic : le bouton passe en « Confirmer » pendant 3 secondes. Second clic : retrait.
  async function remove(app, button) {
    if (armed !== app.id) {
      armed = app.id;
      button.classList.add('is-armed');
      button.setAttribute('aria-label', `Confirmer le retrait de ${app.name}`);
      button.title = 'Cliquer encore pour retirer';
      clearTimeout(armTimer);
      armTimer = setTimeout(() => { armed = null; if (!disposed) refresh(true); }, 3000);
      return;
    }
    armed = null;
    clearTimeout(armTimer);
    try {
      const apps = await api.removeLauncherApp(app.id);
      if (!disposed) { draw(apps); say(`${app.name} retiré du Lanceur.`); }
    } catch { if (!disposed) reportError(`Impossible de retirer ${app.name}.`); }
  }

  const removeButton = (app) => {
    const button = el('button', { type: 'button', className: 'launcher-remove', title: `Retirer ${app.name}`, 'aria-label': `Retirer ${app.name}` }, [icon('close')]);
    button.addEventListener('click', () => remove(app, button));
    return button;
  };

  function draw(apps) {
    grid.setAttribute('aria-busy', 'false');
    const items = apps.map((app) => {
      if (app.found) {
        const button = el('button', { type: 'button', className: 'launcher-app', title: `Ouvrir ${app.name}` }, [logo(app), el('span', { className: 'launcher-name', text: app.name })]);
        button.addEventListener('click', () => launch(app, button));
        return el('li', {}, [button, removeButton(app)]);
      }
      return el('li', {}, [
        el('div', { className: 'launcher-app is-missing' }, [
          logo(app), el('span', { className: 'launcher-name', text: app.name }),
          el('button', { type: 'button', className: 'button small quiet', text: 'Indiquer…', 'aria-label': `Indiquer où se trouve ${app.name}`, onclick: () => pick(app) }),
        ]),
        removeButton(app),
      ]);
    });
    const addButton = el('button', { type: 'button', className: 'launcher-app is-add', title: 'Ajouter une application (.exe)' }, [
      el('span', { className: 'launcher-icon is-letter', 'aria-hidden': 'true' }, [icon('plus')]),
      el('span', { className: 'launcher-name', text: 'Ajouter' }),
    ]);
    addButton.addEventListener('click', add);
    grid.replaceChildren(...items, el('li', {}, [addButton]));
    if (!apps.length) say('Ajoutez les applications que vous ouvrez souvent.', false);
  }

  async function refresh(quiet = false) {
    try {
      const apps = await api.listLauncherApps();
      if (disposed) return;
      draw(apps);
      if (!quiet && apps.length) say('', false);
    } catch { if (!disposed) say('Impossible de lister les applications.', false); }
  }

  // Liste modifiée ailleurs (autre Lanceur affiché, éditeur d'événements).
  const unsubscribe = api.onAppsChanged((apps) => { if (!disposed && Array.isArray(apps) && !armed) draw(apps); });
  refresh();
  return () => { disposed = true; clearTimeout(statusTimer); clearTimeout(armTimer); unsubscribe(); };
}
