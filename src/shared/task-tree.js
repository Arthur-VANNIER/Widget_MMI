/*
 * Arbre des tâches (v1.0.1), fonctions pures partagées par le service, la liste et la vue graphique.
 * Une tâche est rangée sous une autre par `parentId` (null = tâche principale). La flèche A → B de
 * la vue graphique et l'imbrication de la liste sont ce même lien : B est une sous-tâche de A.
 * L'ordre entre sœurs est celui du tableau.
 */
export const GRAPH = Object.freeze({ width: 220, height: 76, columnGap: 76, rowGap: 24, margin: 32 });

export const childrenOf = (tasks, parentId = null) => tasks.filter((task) => task.parentId === parentId);

// Identifiants de la tâche et de tout ce qui est rangé dessous.
export function branch(tasks, id) {
  const ids = new Set([id]);
  for (const current of ids) for (const child of tasks) if (child.parentId === current) ids.add(child.id);
  return ids;
}

// Ranger `id` sous `parentId` est possible si cela ne crée pas de boucle.
export const canNest = (tasks, id, parentId) => parentId === null || !branch(tasks, id).has(parentId);

// Place une tâche sous `parentId`, au rang `index` parmi ses sœurs (à la fin par défaut).
export function place(tasks, id, parentId, index = Infinity) {
  if (!canNest(tasks, id, parentId)) throw new Error('Une tâche ne peut pas être rangée sous elle-même.');
  const rest = tasks.filter((task) => task.id !== id);
  const moved = { ...tasks.find((task) => task.id === id), parentId };
  const next = childrenOf(rest, parentId)[index];
  rest.splice(next ? rest.indexOf(next) : rest.length, 0, moved);
  return rest;
}

// Fichier abîmé ou parent supprimé : parent inconnu ou boucle → la tâche redevient principale.
export function repair(tasks) {
  const byId = new Map(tasks.map((task) => [task.id, { ...task }]));
  for (const task of byId.values()) {
    const seen = new Set([task.id]);
    for (let up = task; up.parentId !== null; up = byId.get(up.parentId)) {
      if (!byId.has(up.parentId) || seen.has(up.parentId)) { up.parentId = null; break; }
      seen.add(up.parentId);
    }
  }
  return [...byId.values()];
}

// Vue graphique : tâches principales à gauche, sous-tâches à droite. Une place choisie à la main est gardée.
export function graphLayout(tasks) {
  const places = {};
  let row = 0;
  const visit = (task, depth) => {
    const children = childrenOf(tasks, task.id);
    const rows = children.map((child) => visit(child, depth + 1));
    const line = rows.length ? (rows[0] + rows[rows.length - 1]) / 2 : row++;
    places[task.id] = task.pos || {
      x: GRAPH.margin + depth * (GRAPH.width + GRAPH.columnGap),
      y: GRAPH.margin + Math.round(line * (GRAPH.height + GRAPH.rowGap)),
    };
    return line;
  };
  for (const task of childrenOf(tasks)) visit(task, 0);
  return places;
}
