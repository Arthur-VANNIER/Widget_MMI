/*
 * Notifications Windows natives de l'application.
 *
 * - Son : celui de Windows (choix validé). Le mode « Ne pas déranger » et le volume système
 *   s'appliquent donc d'eux-mêmes : Windows range alors la notification sans bruit.
 * - Une notification n'est jamais envoyée deux fois : chaque envoi porte une clé unique.
 * - Le texte est fourni par l'appelant et ne contient jamais de donnée du presse-papiers.
 * - Notifications bloquées ou indisponibles : rien n'est affiché, l'application continue.
 */
export const NOTIFICATION_SOUNDS = Object.freeze({
  session: 'ms-winsoundevent:Notification.Default',
  break: 'ms-winsoundevent:Notification.IM', // plus discret
  reminder: 'ms-winsoundevent:Notification.Reminder',
});

const escapeXml = (text) => String(text).replace(/[<>&"']/g, (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[char]));

export function toastXml({ title, body, sound }) {
  return `<toast activationType="foreground" launch="widget-windows"><visual><binding template="ToastGeneric"><text>${escapeXml(title)}</text><text>${escapeXml(body)}</text></binding></visual><audio src="${escapeXml(sound)}"/></toast>`;
}

export class NotificationService {
  constructor({ Notification, platform = process.platform, enabled = () => true, onClick = () => {}, icon, log = () => {} }) {
    this.Notification = Notification;
    this.platform = platform;
    this.enabled = enabled;
    this.onClick = onClick;
    this.icon = icon;
    this.log = log;
    this.sent = new Map();   // clé → date d'envoi
    this.active = new Set(); // références gardées : sans elles, le clic peut être perdu
  }

  /*
   * `kind` : focusEnd, breakEnd ou reminders (interrupteurs des paramètres).
   * `target` : widget à ramener au premier plan lors d'un clic.
   */
  show({ kind, key, title, body, sound = 'session', target = null, silent = false }) {
    if (!this.enabled(kind) || this.sent.has(key)) return false;
    this.sent.set(key, Date.now());
    this.prune();
    try {
      if (!this.Notification?.isSupported?.()) return false;
      const options = this.platform === 'win32'
        ? { title, body, toastXml: toastXml({ title, body, sound: silent ? '' : NOTIFICATION_SOUNDS[sound] }).replace('<audio src=""/>', '<audio silent="true"/>') }
        : { title, body, silent, icon: this.icon };
      const notification = new this.Notification(options);
      this.active.add(notification);
      const release = () => this.active.delete(notification);
      notification.on('click', () => { release(); this.onClick(target); });
      notification.on('close', release);
      notification.on('failed', release);
      notification.show();
      return true;
    } catch {
      this.log('notification non affichée');
      return false;
    }
  }

  // Les clés de plus de deux jours sont oubliées (un rappel ne peut plus revenir après).
  prune(now = Date.now()) {
    for (const [key, at] of this.sent) if (now - at > 2 * 86400000) this.sent.delete(key);
  }
}
