// Couleurs proposées dans l'application : une seule liste pour l'accentuation et pour les notes.
const C = Object.freeze({
  signal: '#f2c230', vert: '#3b7f6a', ardoise: '#596979', ambre: '#ad7628',
  bleu: '#2f80ed', indigo: '#5259c9', violet: '#8058d5',
});

// Couleur d'accentuation (Paramètres > Apparence) : [nom, valeur].
export const ACCENT_COLORS = Object.freeze([
  ['Signal', C.signal], ['Vert minéral', C.vert], ['Ardoise', C.ardoise], ['Ambre', C.ambre],
  ['Bleu', C.bleu], ['Indigo', C.indigo], ['Violet', C.violet],
]);

// Couleur d'une note : [valeur, nom]. `null` = sans couleur.
export const NOTE_COLOR_CHOICES = Object.freeze([
  [null, 'Sans couleur'], [C.vert, 'Vert'], [C.bleu, 'Bleu'], [C.indigo, 'Indigo'],
  [C.violet, 'Violet'], [C.ambre, 'Ambre'], [C.ardoise, 'Ardoise'],
]);
export const NOTE_COLORS = Object.freeze(NOTE_COLOR_CHOICES.map(([value]) => value));
