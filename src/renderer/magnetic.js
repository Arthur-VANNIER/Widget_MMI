/*
 * Boutons aimantés : quand la souris passe près d'un bouton (moins de 40 px de son bord),
 * il glisse doucement vers elle, de 4 pixels au plus. Le déplacement passe par la propriété
 * CSS `translate`, distincte de `transform` : rien n'est cassé dans les animations existantes.
 * Coupé pendant un glisser (souris appuyée) et quand les animations sont désactivées.
 */
const SELECTOR = '.button, .mode-switch, .card-more, .card-tool-round, .magnetic';
const REACH = 40; // distance d'attraction au-delà du bord, en pixels
const PULL = 4;   // déplacement maximal, en pixels

export function setupMagnetic(root = document) {
  let frame = 0;
  let pointer = null;
  let moved = new Set();

  const release = () => { for (const el of moved) el.style.translate = ''; moved = new Set(); };

  function update() {
    frame = 0;
    if (!pointer || document.documentElement.dataset.motion === 'off') { release(); return; }
    const next = new Set();
    for (const el of root.querySelectorAll(SELECTOR)) {
      if (el.disabled || !el.offsetParent) continue;
      const r = el.getBoundingClientRect();
      const dx = pointer.x - (r.left + r.width / 2);
      const dy = pointer.y - (r.top + r.height / 2);
      const reach = Math.max(r.width, r.height) / 2 + REACH;
      const distance = Math.hypot(dx, dy);
      if (distance >= reach) continue;
      el.style.translate = `${((dx / reach) * PULL).toFixed(2)}px ${((dy / reach) * PULL).toFixed(2)}px`;
      next.add(el);
    }
    for (const el of moved) if (!next.has(el)) el.style.translate = '';
    moved = next;
  }

  root.addEventListener('pointermove', (event) => {
    // Bouton appuyé (glisser une carte, un curseur) : pas d'attraction.
    pointer = event.pointerType === 'mouse' && !event.buttons ? { x: event.clientX, y: event.clientY } : null;
    if (!frame) frame = requestAnimationFrame(update);
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { pointer = null; release(); });
  window.addEventListener('blur', () => { pointer = null; release(); });
}
