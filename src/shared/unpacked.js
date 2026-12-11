// Version installée : le code est dans l'archive app.asar, que PowerShell ne sait pas lire.
// Les scripts .ps1 sont extraits à côté (build.asarUnpack) : on lance cette copie-là.
export const outsideAsar = (file) => file.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
