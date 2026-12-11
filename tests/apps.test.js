import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeApps, withApp, nameFromExe, APPS_MAX } from '../src/shared/apps.js';

test('nom tiré du fichier', () => {
  assert.equal(nameFromExe('C:\\Programmes\\Exemple\\Figma.exe'), 'Figma');
  assert.equal(nameFromExe('D:/Outils/Mon Outil.EXE'), 'Mon Outil');
});

test('fichier abîmé : entrées invalides ignorées', () => {
  assert.deepEqual(normalizeApps(null), []);
  assert.deepEqual(normalizeApps({}), []);
  const list = normalizeApps([
    { id: 'app-0000000a', name: ' Outil ', exe: 'C:\\A\\outil.exe' },
    { id: 'app-0000000a', name: 'Doublon', exe: 'C:\\A\\autre.exe' },
    { id: 'mauvais', name: 'X', exe: 'C:\\X.exe' },
    { id: 'app-0000000b', name: 'Script', exe: 'C:\\B\\script.bat' },
    { id: 'app-0000000c', name: '', exe: 'C:\\C\\Lecteur.exe' },
  ]);
  assert.deepEqual(list, [
    { id: 'app-0000000a', name: 'Outil', exe: 'C:\\A\\outil.exe' },
    { id: 'app-0000000c', name: 'Lecteur', exe: 'C:\\C\\Lecteur.exe' },
  ]);
});

test('ajout : pas de doublon, limite respectée', () => {
  let n = 0;
  const id = () => `app-${String(++n).padStart(8, '0')}`;
  let list = withApp([], 'C:\\A\\Outil.exe', id);
  assert.equal(list.length, 1);
  assert.equal(withApp(list, 'c:\\a\\outil.EXE', id), list);
  list = Array.from({ length: APPS_MAX }, (_v, i) => ({ id: id(), name: `A${i}`, exe: `C:\\${i}.exe` }));
  assert.throws(() => withApp(list, 'C:\\nouveau.exe', id), /au plus/);
});

test('scripts PowerShell lus hors de l’archive app.asar dans la version installée', async () => {
  const { outsideAsar } = await import('../src/shared/unpacked.js');
  assert.equal(outsideAsar('C:\\Prog\\widget_MMI\\resources\\app.asar\\src\\a.ps1'), 'C:\\Prog\\widget_MMI\\resources\\app.asar.unpacked\\src\\a.ps1');
  assert.equal(outsideAsar('/opt/app/resources/app.asar/src/a.ps1'), '/opt/app/resources/app.asar.unpacked/src/a.ps1');
  assert.equal(outsideAsar('C:\\dev\\projet\\src\\a.ps1'), 'C:\\dev\\projet\\src\\a.ps1');
});
