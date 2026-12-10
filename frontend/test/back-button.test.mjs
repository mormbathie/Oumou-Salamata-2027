// Phone "back" button: only plain closing controls are pressed, in French, English and Arabic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const source = readFileSync(new URL('../src/live/backButton.ts', import.meta.url), 'utf8');
const pattern = name => new RegExp(source.match(new RegExp(`const ${name} = /(.+)/i;`))[1], 'i');
const label = pattern('CLOSE_LABEL'), text = pattern('CLOSE_TEXT');
test('closing labels in the three languages', () => {
  for (const value of ['Fermer', 'Fermer le menu', 'Close', 'Close menu', 'Annuler', 'Cancel', 'Retour', 'إغلاق', 'إغلاق القائمة', 'إلغاء', 'رجوع']) assert.ok(label.test(value), value);
  for (const value of ['Fermer', 'Annuler', '×', 'إلغاء']) assert.ok(text.test(value), value);
});
test('never an action that only starts with a closing word', () => {
  for (const value of ['Annuler le paiement', 'Cancel invoice', 'Fermeture de caisse', 'Clôturer la journée', 'إلغاء الدفع', 'Retour au tableau de bord']) {
    assert.ok(!label.test(value), value); assert.ok(!text.test(value), value);
  }
});
