import fs from 'node:fs';
import path from 'node:path';

/*
 * Règles de répétition du Calendrier (copie locale src/legacy/commun/recurrence.js, fichier non modifié).
 * Ce fichier est écrit pour `require` en CommonJS ; le projet étant en modules ES, il est exécuté ici
 * avec un objet `module` fourni, dans le même contexte JavaScript (dates comparables).
 */
const file = path.resolve(import.meta.dirname, '../legacy/commun/recurrence.js');
const module = { exports: {} };
new Function('module', 'self', fs.readFileSync(file, 'utf8'))(module, undefined);
export const Recurrence = module.exports;
