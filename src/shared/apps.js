// Applications ajoutées par l'utilisateur, utilisées par le widget Lanceur et l'éditeur d'événements.
// Liste vide au départ : l'utilisateur choisit lui-même les .exe à proposer.
export const APPS_MAX = 24;
const ID_PATTERN = /^app-[0-9a-f]{8}$/;

// Nom affiché : nom du fichier sans « .exe » (« C:\…\Figma.exe » → « Figma »).
export const nameFromExe = (exe) => exe.split(/[\\/]/).pop().replace(/\.exe$/i, '').slice(0, 40);

// Garde seulement les entrées valides d'un fichier lu sur le disque (fichier abîmé ou modifié à la main).
export function normalizeApps(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const result = [];
  for (const item of value) {
    if (!item || !ID_PATTERN.test(item.id) || seen.has(item.id)) continue;
    if (typeof item.exe !== 'string' || !/\.exe$/i.test(item.exe)) continue;
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 40) : nameFromExe(item.exe);
    seen.add(item.id);
    result.push({ id: item.id, name, exe: item.exe });
  }
  return result.slice(0, APPS_MAX);
}

// Ajoute un .exe à la liste. Déjà présent : liste inchangée. Limite atteinte : erreur lisible.
export function withApp(list, exe, makeId) {
  if (list.some((item) => item.exe.toLowerCase() === exe.toLowerCase())) return list;
  if (list.length >= APPS_MAX) throw new Error(`${APPS_MAX} applications au plus.`);
  return [...list, { id: makeId(), name: nameFromExe(exe), exe }];
}
