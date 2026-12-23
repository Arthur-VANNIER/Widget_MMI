import { WIDGETS } from '../shared/widgets.js';
import { mountFocus } from '../widgets/focus/view.js';
import { mountSystem } from '../widgets/system/view.js';
import { el } from './components/dom.js';
import { icon } from './components/icons.js';
import { attachLegacyBridge } from './legacy-bridge.js';
import { mountNotes } from '../widgets/notes/view.js';
import { mountClipboard } from '../widgets/clipboard/view.js';
import { mountSpotify } from '../widgets/spotify/view.js';
import { mountStats } from '../widgets/stats/view.js';
import { mountClock } from '../widgets/clock/view.js';
import { mountLauncher } from '../widgets/launcher/view.js';
import { mountTasks } from '../widgets/tasks/view.js';
import { mountControl } from '../widgets/control/view.js';
import { snapPosition, snapSize, alignmentGuides } from './snap.js';
import { constraints, boundedPosition, isValid, resizeRect, planMove, fitLayout, tidyLayout } from '../shared/placement.js';
import { motionAllowed } from './theme.js';

const views = new Map([['focus', mountFocus], ['system', mountSystem], ['notes', mountNotes], ['clipboard', mountClipboard], ['spotify', mountSpotify], ['stats', mountStats], ['clock', mountClock], ['launcher', mountLauncher], ['tasks', mountTasks], ['control', mountControl]]);
const legacyPages = {
  calendar: '../legacy/calendrier/calendrier.html',
  countdown: '../legacy/compte_a_rebours/compte_a_rebours.html',
};

function mountPlaceholder(container, definition) {
  container.classList.add('placeholder-card');
  container.append(el('p', { className: 'placeholder-message', text: `${definition.title} sera disponible plus tard.` }));
  return () => {};
}

// Entrée du menu « … » d'une carte : icône + libellé.
function toolButton(name, label, onClick) {
  return el('button', { type: 'button', className: 'card-menu-item', role: 'menuitem', 'aria-label': label, onclick: onClick }, [icon(name), el('span', { text: label })]);
}

export class WidgetManager {
  constructor(container, context) {
    this.container = container;
    this.context = context;
    this.disposers = new Map(); // widget → fonction de démontage
    this.bridges = new Map();
    this.locks = new Map(); // widget → application de l'état verrouillé
    this.cards = new Map();
    this.desktopButtons = new Map();
    this.settings = null;
    this.drag = null;
    // La zone prend la largeur visible : si elle change (fenêtre, barre de défilement), l'affichage s'adapte.
    this.width = 0;
    // Le report à l'image suivante évite la boucle « ResizeObserver loop » (la hauteur change ici).
    let frame = 0;
    new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (this.drag || !this.settings || this.container.clientWidth === this.width) return;
        this.applyDisplay(false);
        this.updateCanvasHeight();
      });
    }).observe(this.container);
  }

  updateTheme(theme, accent) { for (const bridge of this.bridges.values()) bridge.theme(theme, accent); }

  updateDesktopState(state) {
    for (const [id, button] of this.desktopButtons) {
      const visible = Boolean(state[id]);
      button.setAttribute('aria-pressed', String(visible));
      const label = visible ? 'Retirer du bureau' : 'Afficher sur le bureau';
      button.lastChild.textContent = label;
      button.setAttribute('aria-label', label + ' : ' + WIDGETS.find((item) => item.id === id).title);
    }
  }

  // Premier affichage : toutes les cartes, sans animation.
  render(settings) {
    this.dispose();
    this.settings = settings;
    this.container.replaceChildren();
    const active = WIDGETS.filter(({ id }) => settings.widgets[id]);
    for (const definition of active) this.addCard(definition);
    this.applyDisplay(false);
    this.updateCanvasHeight();
    this.updateDesktopState(this.context.desktopState);
  }

  /*
   * Mise à jour sans tout remonter : seules les cartes ajoutées ou retirées sont créées ou
   * détruites (fondu court), les cartes déplacées glissent vers leur nouvelle place.
   * Les autres widgets gardent leur état (saisie en cours, minuteur, défilement).
   */
  reconcile(settings, { animate = true } = {}) {
    this.drag?.cancel();
    this.settings = settings;
    const wanted = new Set(WIDGETS.filter(({ id }) => settings.widgets[id]).map(({ id }) => id));
    for (const id of [...this.cards.keys()]) if (!wanted.has(id)) this.removeCard(id, animate);
    for (const id of this.cards.keys()) this.locks.get(id)?.(Boolean(settings.layout[id]?.locked));
    const added = new Set();
    for (const definition of WIDGETS) {
      if (!wanted.has(definition.id) || this.cards.has(definition.id)) continue;
      this.addCard(definition);
      added.add(definition.id);
      if (animate) this.enter(this.cards.get(definition.id));
    }
    this.applyDisplay(animate, added);
    this.updateCanvasHeight();
    this.updateDesktopState(this.context.desktopState);
  }

  // Remonte le contenu d'un seul widget (ex. catégories de Performances modifiées).
  remount(id) {
    if (!this.cards.has(id)) return;
    const previous = this.cards.get(id);
    const next = previous.nextSibling;
    this.removeCard(id, false);
    this.addCard(WIDGETS.find((item) => item.id === id));
    this.container.insertBefore(this.cards.get(id), next);
  }

  enter(card) {
    if (!motionAllowed()) return;
    card.classList.add('is-entering');
    card.addEventListener('animationend', () => card.classList.remove('is-entering'), { once: true });
  }

  // Animation « FLIP » : la carte est déjà à sa place, elle part visuellement de l'ancienne.
  slide(card, from, to) {
    if (!motionAllowed() || (from.x === to.x && from.y === to.y)) return;
    card.classList.remove('is-moving');
    card.style.transform = `translate(${from.x - to.x}px, ${from.y - to.y}px)`;
    void card.offsetWidth;
    card.classList.add('is-moving');
    card.style.transform = '';
    const done = (event) => {
      if (event.target !== card) return;
      card.classList.remove('is-moving');
      card.removeEventListener('transitionend', done);
    };
    card.addEventListener('transitionend', done);
  }

  removeCard(id, animate) {
    const card = this.cards.get(id);
    this.disposers.get(id)?.();
    this.disposers.delete(id);
    this.bridges.delete(id);
    this.locks.delete(id);
    this.cards.delete(id);
    this.desktopButtons.delete(id);
    if (!card) return;
    if (!animate || !motionAllowed()) { card.remove(); return; }
    // La carte qui part n'est plus un widget géré : elle ne compte plus pour le placement.
    card.classList.replace('managed-card', 'leaving-card');
    card.removeAttribute('data-widget');
    card.setAttribute('aria-hidden', 'true');
    card.inert = true;
    card.addEventListener('animationend', () => card.remove(), { once: true });
    setTimeout(() => card.remove(), 400);
  }

  /*
   * Affiche la disposition enregistrée dans la largeur visible. Fenêtre trop étroite : les cartes
   * qui dépassent passent dessous (affichage seulement, voir fitLayout). Jamais de défilement horizontal.
   */
  applyDisplay(animate, skip = new Set()) {
    this.width = this.container.clientWidth;
    const items = [...this.cards.keys()].map((id) => {
      const { x, y, width, height } = this.settings.layout[id];
      return { id, x, y, width, height };
    });
    // Fenêtre pas encore mesurée (masquée au démarrage) : la disposition enregistrée telle quelle.
    const display = this.width >= 300 ? fitLayout(items, this.width) : Object.fromEntries(items.map(({ id, ...rect }) => [id, rect]));
    for (const [id, to] of Object.entries(display)) {
      const card = this.cards.get(id);
      const from = this.rect(id);
      if (from.x === to.x && from.y === to.y && from.width === to.width && from.height === to.height) continue;
      this.paint(card, to);
      if (animate && !skip.has(id)) this.slide(card, from, to);
    }
  }

  /*
   * Enregistre la disposition AFFICHÉE (avec `updates` par-dessus) : après un geste dans une
   * fenêtre étroite, ce que l'utilisateur voit devient la disposition enregistrée.
   */
  commit(updates) {
    const layout = { ...this.settings.layout };
    // Positions affichées ; les tailles restent celles choisies (une carte n'est jamais réduite d'office).
    for (const id of this.cards.keys()) { const { x, y } = this.rect(id); layout[id] = { ...layout[id], x, y }; }
    for (const [id, item] of Object.entries(updates)) layout[id] = { ...layout[id], ...item };
    this.context.updateSettings({ layout });
  }

  // « Ranger » : disposition affichée sans trous (voir tidyLayout). Renvoie la nouvelle disposition.
  tidy() {
    const items = [...this.cards.keys()].map((id) => ({ id, ...this.rect(id), locked: Boolean(this.settings.layout[id]?.locked) }));
    const tidied = tidyLayout(items, this.container.clientWidth);
    const layout = { ...this.settings.layout };
    for (const [id, { x, y }] of Object.entries(tidied)) layout[id] = { ...layout[id], x, y };
    return layout;
  }

  updateCanvasHeight() {
    const rects = [...this.cards.keys()].map((id) => this.rect(id));
    const bottom = Math.max(0, ...rects.map((rect) => rect.y + rect.height));
    this.container.style.height = Math.max(900, bottom + Math.max(400, ...rects.map((rect) => rect.height + 76))) + 'px';
  }

  rect(id) {
    const card = this.cards.get(id);
    return { x: parseFloat(card.style.left), y: parseFloat(card.style.top),
      width: parseFloat(card.style.width), height: parseFloat(card.style.height) };
  }

  others(id) { return [...this.cards.keys()].filter((key) => key !== id).map((key) => this.rect(key)); }
  area() { return { width: this.container.clientWidth, height: this.container.clientHeight }; }
  paint(card, rect) { Object.assign(card.style, { left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px' }); }

  addCard(definition) {
    const id = definition.id;
    const saved = this.settings.layout[id] || {
      x: 0, y: [...this.cards.values()].reduce((max, item) => Math.max(max, parseInt(item.style.top) + parseInt(item.style.height) + 20), 0),
      width: 400, height: 300, locked: false, order: WIDGETS.findIndex((item) => item.id === id),
    };
    this.settings.layout[id] = saved;
    const minimum = constraints(id, this.settings);
    const card = el('article', { className: 'widget-card managed-card', 'aria-label': definition.title, 'data-widget': id });
    Object.assign(card.style, { left: saved.x + 'px', top: saved.y + 'px', width: saved.width + 'px', height: saved.height + 'px' });
    card.classList.toggle('is-locked', saved.locked);
    this.cards.set(id, card);

    const handle = el('div', { className: 'card-drag-handle', title: 'Déplacer', 'aria-label': 'Déplacer ' + definition.title, tabIndex: saved.locked ? -1 : 0 },
      [el('span', { className: 'card-chip', 'aria-hidden': 'true' }, [icon(definition.icon)]), el('span', { text: definition.title })]);
    const applyLock = (locked) => {
      card.classList.toggle('is-locked', locked);
      handle.tabIndex = locked ? -1 : 0;
      grip.tabIndex = locked ? -1 : 0;
      if (lock.getAttribute('aria-pressed') === String(locked)) return;
      const label = locked ? 'Déverrouiller taille et position' : 'Verrouiller taille et position';
      lock.replaceChildren(icon(locked ? 'lock' : 'unlock'), el('span', { text: label }));
      lock.setAttribute('aria-label', label + ' : ' + definition.title);
      lock.setAttribute('aria-pressed', String(locked));
    };
    const lock = toolButton(saved.locked ? 'lock' : 'unlock', 'Verrouiller taille et position', () => {
      const locked = !this.settings.layout[id].locked;
      this.persist(id, { ...this.settings.layout[id], locked });
      applyLock(locked);
    });
    lock.setAttribute('aria-pressed', String(saved.locked));
    this.locks.set(id, applyLock);
    // Menu « … » : verrou, bureau, masquer (fenêtre flottante, au-dessus de tout, fermée par Échap ou un clic ailleurs).
    const actions = el('div', { className: 'card-actions', role: 'menu', 'aria-label': 'Options : ' + definition.title }, [lock]);
    actions.popover = 'auto';
    actions.addEventListener('click', (event) => { if (event.target.closest('.card-menu-item')) actions.hidePopover(); });
    if (definition.available) {
      const desktop = toolButton('desktop', 'Afficher sur le bureau', async () => {
        try {
          const result = await this.context.api.toggleDesktop(id);
          if (!result.ok) throw new Error(result.error);
          this.context.desktopState[id] = result.visible;
          this.updateDesktopState(this.context.desktopState);
        } catch (error) { this.context.reportError(error.message || 'Impossible de modifier le widget du bureau.'); }
      });
      this.desktopButtons.set(id, desktop);
      actions.append(desktop);
    }
    // Croix et non poubelle : la carte est seulement masquée (elle revient par les paramètres).
    const hide = toolButton('close', 'Masquer dans l’application', () => this.context.updateSettings({ widgets: { ...this.settings.widgets, [id]: false } }));
    hide.classList.add('is-hide');
    actions.append(hide);
    const more = el('button', { type: 'button', className: 'card-more', title: 'Options', 'aria-label': 'Options : ' + definition.title, 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
      [icon('more')]);
    more.popoverTargetElement = actions;
    // Le menu s'accroche au bouton de SA carte (nom d'ancre propre à chaque carte).
    more.style.anchorName = `--more-${id}`;
    actions.style.positionAnchor = `--more-${id}`;
    actions.addEventListener('toggle', (event) => {
      more.setAttribute('aria-expanded', String(event.newState === 'open'));
      if (event.newState === 'open') actions.querySelector('.card-menu-item')?.focus();
    });
    const toolbar = el('div', { className: 'card-toolbar' }, [handle, more, actions]);
    const body = el('div', { className: 'card-body' });
    card.append(toolbar, body);
    this.container.append(card);

    if (legacyPages[id]) {
      const frame = el('iframe', { className: 'legacy-frame', title: definition.title, src: legacyPages[id] });
      body.append(frame);
      const bridge = attachLegacyBridge(frame, id, this.context);
      this.bridges.set(id, bridge);
      this.disposers.set(id, () => bridge.dispose());
    } else {
      const mount = views.get(id);
      this.disposers.set(id, mount ? mount(body, this.context) : mountPlaceholder(body, definition));
    }

    handle.addEventListener('pointerdown', (event) => this.startDrag(event, id, handle));
    handle.addEventListener('keydown', (event) => {
      if (this.settings.layout[id]?.locked) return;
      const delta = { ArrowRight: [10, 0], ArrowLeft: [-10, 0], ArrowDown: [0, 10], ArrowUp: [0, -10] }[event.key];
      if (!delta) return;
      event.preventDefault();
      const current = this.rect(id);
      const rect = boundedPosition({ ...current, x: current.x + delta[0], y: current.y + delta[1] }, this.area());
      if (!isValid(rect, this.others(id), this.area())) return;
      this.paint(card, rect);
      this.commit({ [id]: { x: rect.x, y: rect.y } });
      this.updateCanvasHeight();
    });

    const grip = el('div', { className: 'card-resize-grip', role: 'separator', tabIndex: saved.locked ? -1 : 0, 'aria-label': 'Redimensionner ' + definition.title, title: 'Tirer pour redimensionner' });
    card.append(grip);
    grip.addEventListener('pointerdown', (event) => this.startResize(event, id, grip));
    grip.addEventListener('keydown', (event) => {
      if (this.settings.layout[id]?.locked) return;
      const delta = { ArrowRight: [20, 0], ArrowLeft: [-20, 0], ArrowDown: [0, 20], ArrowUp: [0, -20] }[event.key];
      if (!delta) return;
      event.preventDefault();
      const origin = this.rect(id);
      const rect = resizeRect(origin, { width: origin.width + delta[0], height: origin.height + delta[1] }, this.others(id), this.area(), minimum);
      this.paint(card, rect);
      this.commit({ [id]: rect });
      this.updateCanvasHeight();
    });
  }

  startDrag(event, id, handle) {
    if (event.button !== 0 || this.settings.layout[id]?.locked || this.drag) return;
    event.preventDefault();
    const card = this.cards.get(id);
    const origin = this.rect(id);
    const area = this.area();
    const cards = [...this.cards.keys()].map((key) => ({ id: key, ...this.rect(key), locked: Boolean(this.settings.layout[key]?.locked) }));
    const others = cards.filter((item) => item.id !== id);
    const blockers = others.filter((item) => item.locked);
    const startHeight = this.container.clientHeight;
    const startPoint = this.point(event);
    const preview = el('div', { className: 'drag-preview', 'aria-hidden': 'true', 'data-widget-preview': id });
    this.paint(preview, origin);
    const label = el('span', { className: 'placement-label' });
    preview.append(label);
    const vertical = el('div', { className: 'snap-guide vertical' });
    const horizontal = el('div', { className: 'snap-guide horizontal' });
    this.container.append(preview, vertical, horizontal);
    card.classList.add('drag-source');
    // Aperçus des widgets que le widget déplacé va pousser.
    const ghosts = new Map();
    let plan = { valid: true, rect: origin, moves: {} };
    let previous = {};
    const move = (pointer) => {
      const point = this.point(pointer);
      const raw = { ...origin, x: origin.x + point.x - startPoint.x, y: origin.y + point.y - startPoint.y };
      const snapped = snapPosition(raw, others, area, this.settings.magnetism, 10, previous, blockers);
      previous = snapped.snap;
      plan = planMove(id, snapped, cards, area, plan);
      preview.classList.toggle('is-invalid', !plan.valid);
      preview.dataset.valid = String(plan.valid);
      label.textContent = plan.valid ? '' : 'Widget verrouillé : dépôt impossible';
      this.paint(preview, plan.rect);
      this.paintGhosts(ghosts, plan.moves);
      // Un repère n'apparaît que s'il correspond à la disposition qui sera réellement appliquée.
      const moved = Object.keys(plan.moves).length > 0;
      const finalOthers = others.map((item) => ({ ...item, ...plan.moves[item.id] }));
      const guides = !plan.valid || !this.settings.magnetism ? { vertical: null, horizontal: null }
        : moved ? alignmentGuides(plan.rect, finalOthers, area) : snapped;
      vertical.style.display = guides.vertical === null ? 'none' : 'block';
      horizontal.style.display = guides.horizontal === null ? 'none' : 'block';
      vertical.style.left = guides.vertical + 'px';
      horizontal.style.top = guides.horizontal + 'px';
      // La zone s'agrandit vers le bas si un widget poussé n'y tient plus.
      const bottom = Math.max(0, ...Object.entries(plan.moves).map(([key, item]) => item.y + this.rect(key).height));
      this.container.style.height = Math.max(startHeight, bottom + 76) + 'px';
    };
    const finish = (cancelled) => {
      preview.remove(); vertical.remove(); horizontal.remove();
      card.classList.remove('drag-source');
      this.paintGhosts(ghosts, {});
      // Annulé ou impossible : rien ne bouge et rien n'est enregistré.
      if (cancelled || !plan.valid) return;
      const updates = { [id]: { x: plan.rect.x, y: plan.rect.y } };
      for (const [key, item] of Object.entries(plan.moves)) updates[key] = { ...item };
      // Au dépôt seulement : les widgets poussés glissent vers leur nouvelle place.
      for (const [key, item] of Object.entries(updates)) {
        const target = this.cards.get(key);
        const from = this.rect(key);
        this.paint(target, { ...from, ...item });
        if (key !== id) this.slide(target, from, { ...from, ...item });
      }
      this.commit(updates);
    };
    this.trackPointer(event, handle, move, finish);
  }

  // Crée, déplace ou retire les aperçus des widgets poussés.
  paintGhosts(ghosts, moves) {
    for (const [key, ghost] of ghosts) {
      if (moves[key]) continue;
      ghost.remove();
      ghosts.delete(key);
      this.cards.get(key)?.classList.remove('drag-displaced');
    }
    for (const [key, item] of Object.entries(moves)) {
      let ghost = ghosts.get(key);
      if (!ghost) {
        const title = WIDGETS.find((widget) => widget.id === key)?.title || '';
        ghost = el('div', { className: 'drag-preview is-displaced', 'aria-hidden': 'true', 'data-widget-preview': key }, [el('span', { className: 'placement-label', text: title })]);
        ghosts.set(key, ghost);
        this.container.append(ghost);
        this.cards.get(key).classList.add('drag-displaced');
      }
      this.paint(ghost, { ...this.rect(key), ...item });
    }
  }

  point(event) {
    // clientX/Y et les rectangles DOM sont déjà en pixels CSS, quel que soit le DPI Windows.
    const bounds = this.container.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) * this.container.clientWidth / bounds.width,
      y: (event.clientY - bounds.top) * this.container.clientHeight / bounds.height };
  }

  startResize(event, id, grip) {
    if (event.button !== 0 || this.settings.layout[id]?.locked || this.drag) return;
    event.preventDefault();
    const origin = this.rect(id);
    const start = this.point(event);
    const area = this.area();
    const others = this.others(id);
    const minimum = constraints(id, this.settings);
    const card = this.cards.get(id);
    const move = (pointer) => {
      const point = this.point(pointer);
      let requested = { width: origin.width + point.x - start.x, height: origin.height + point.y - start.y };
      if (this.settings.magnetism) requested = snapSize(origin, requested, area);
      this.paint(card, resizeRect(origin, requested, others, area, minimum));
    };
    this.trackPointer(event, grip, move, (cancelled) => {
      if (cancelled) this.paint(card, origin);
      else this.commit({ [id]: this.rect(id) });
    });
  }

  trackPointer(event, target, move, complete) {
    let last = event;
    const pointerId = event.pointerId;
    const onMove = (pointer) => { if (pointer.pointerId === pointerId) { last = pointer; move(pointer); } };
    const onScroll = () => move(last);
    const finish = (cancelled) => {
      if (!this.drag) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('scroll', onScroll, true);
      target.removeEventListener('lostpointercapture', cancel);
      this.drag = null;
      this.container.classList.remove('placement-active');
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
      complete(cancelled);
      this.updateCanvasHeight();
    };
    const onUp = (pointer) => { if (pointer.pointerId === pointerId) { onMove(pointer); finish(false); } };
    const cancel = () => finish(true);
    const onKey = (key) => { if (key.key === 'Escape') { key.preventDefault(); cancel(); } };
    this.drag = { cancel };
    this.container.classList.add('placement-active');
    target.setPointerCapture(pointerId);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', cancel);
    window.addEventListener('scroll', onScroll, true);
    target.addEventListener('lostpointercapture', cancel);
  }

  persist(id, item) { this.context.updateSettings({ layout: { ...this.settings.layout, [id]: item } }); }

  dispose() {
    this.drag?.cancel();
    this.disposers.forEach((dispose) => dispose());
    this.disposers.clear();
    this.bridges.clear();
    this.locks.clear();
    this.cards.clear();
    this.desktopButtons.clear();
  }
}
