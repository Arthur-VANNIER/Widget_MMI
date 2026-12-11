/*
 * Electron 45 : un « mouseMove » simulé après un « mouseDown » arrive sans bouton appuyé
 * (buttons = 0), et l'application arrête alors le geste, comme pour une vraie souris relâchée.
 * Pour les tests, le bouton gauche est déclaré maintenu entre mouseDown et mouseUp.
 */
const pressed = new WeakSet();
// `contents` : n'importe quelle page ; toutes partagent le même prototype WebContents.
export function installInputCompat(contents) {
  const proto = Object.getPrototypeOf(contents);
  if (proto.__inputCompat) return;
  const send = proto.sendInputEvent;
  proto.sendInputEvent = function (event) {
    if (event.type === 'mouseDown' && event.button === 'left') pressed.add(this);
    if (event.type === 'mouseUp') pressed.delete(this);
    if (event.type === 'mouseMove' && pressed.has(this)) event = { ...event, button: 'left', modifiers: [...(event.modifiers || []), 'leftButtonDown'] };
    return send.call(this, event);
  };
  proto.__inputCompat = true;
}
