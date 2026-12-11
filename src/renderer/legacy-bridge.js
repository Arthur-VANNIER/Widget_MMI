import { accentText, accentInk } from './theme.js';

// Les appels des copies restent limités aux deux iframes connues.
export function attachLegacyBridge(frame, id, context) {
  let baseline = [];
  let active = true;
  let compact = false;
  const send = (payload) => {
    if (active && frame.contentWindow) frame.contentWindow.postMessage({ source: 'widget-windows-parent', ...payload }, '*');
  };
  const handlers = {
    async loadEvents() {
      baseline = await context.api.loadEvents();
      return baseline;
    },
    async saveEvents(next) {
      const result = await context.api.saveEvents(next, baseline);
      if (result.ok) baseline = result.events;
      return result;
    },
    getSettings() {
      return { theme: context.getSettings().theme, mode: localStorage.getItem('legacy-mode-' + id) || 'importance', locked: false, compact };
    },
    setLocked(value) { send({ event: 'lock', value: Boolean(value) }); return Boolean(value); },
    setCompact(value) { compact = Boolean(value); send({ event: 'compact', value: compact }); return compact; },
    setMode(value) { localStorage.setItem('legacy-mode-' + id, value); },
    setTheme(value) { context.updateSettings({ theme: value }); return value; },
    openEditor(payload) { return context.api.openEditor(payload); },
    openBoard() { return context.api.openBoard(); },
  };
  const receive = async (event) => {
    if (event.source !== frame.contentWindow || event.data?.source !== 'widget-windows-legacy') return;
    const { method, args, id: request } = event.data;
    if (!Object.hasOwn(handlers, method)) return;
    try { send({ id: request, value: await handlers[method](...(args || [])) }); }
    catch (error) { send({ id: request, error: error.message }); context.reportError(error.message); }
  };
  window.addEventListener('message', receive);
  const unsubscribe = context.api.onEventsChanged(() => send({ event: 'events' }));
  // Calculé ici (et non lu dans la page) : pendant un fondu de thème, la page n'est pas encore repeinte.
  const applyAccent = (accent, theme) => {
    const root = frame.contentDocument?.documentElement;
    if (!root) return;
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-soft', `color-mix(in srgb, ${accent} 18%, var(--paper))`);
    root.style.setProperty('--accent-hover', `color-mix(in srgb, ${accent} 82%, var(--ink))`);
    root.style.setProperty('--on-accent', accentText(accent));
    // Accent en texte : même encre contrastée (4,5:1) que l'application.
    root.style.setProperty('--accent-ink', accentInk(accent, theme));
  };
  const onLoad = () => applyAccent(context.getSettings().accent, context.getSettings().theme);
  frame.addEventListener('load', onLoad);
  return {
    theme(value, accent) { send({ event: 'theme', value }); applyAccent(accent, value); },
    dispose() { active = false; unsubscribe(); frame.removeEventListener('load', onLoad); window.removeEventListener('message', receive); },
  };
}

