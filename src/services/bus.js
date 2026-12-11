import { EventEmitter } from 'node:events';

/*
 * Bus d'événements de l'application (processus principal). Les services publient ce qui s'est
 * passé ; statistiques et notifications écoutent, sans toucher à la logique des widgets.
 *
 * Événements publiés :
 *   focus:work-finished   { at }          session Focus terminée (échéance réelle)
 *   focus:break-finished  { at, long }    pause terminée
 *   notes:finished        { at }          note rangée dans les notes terminées (aucun contenu)
 *   mode:applied          { id }          mode chargé
 *
 * Les données transportées sont volontairement minimales : jamais de texte de note ni de copie.
 */
export const BUS_EVENTS = Object.freeze(['focus:work-finished', 'focus:break-finished', 'notes:finished', 'mode:applied']);

export class AppBus extends EventEmitter {
  emit(name, payload) {
    if (!BUS_EVENTS.includes(name)) throw new Error(`Événement inconnu : ${name}`);
    return super.emit(name, Object.freeze({ ...payload }));
  }
}
