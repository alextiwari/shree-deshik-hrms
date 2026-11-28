import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatePalette, SHREE_DESHIK_LIGHT, SHREE_DESHIK_DARK, contrastRatio, toCssVars, toFlutterArgb } from '../src';
test('brand themes are valid with good contrast', () => {
  for (const p of [SHREE_DESHIK_LIGHT, SHREE_DESHIK_DARK]) { const v = validatePalette(p); assert.deepEqual(v.errors, []); assert.deepEqual(v.warnings, []); }
});
test('invalid colours rejected', () => { assert.ok(validatePalette({ ...SHREE_DESHIK_LIGHT, primary: 'orange' }).errors.length === 1); });
test('contrast math', () => { assert.equal(contrastRatio('#000000', '#FFFFFF'), 21); });
test('exports', () => { assert.match(toCssVars(SHREE_DESHIK_LIGHT), /--c-primary-text: #FFFFFF;/); assert.equal(toFlutterArgb(SHREE_DESHIK_LIGHT).primary, '0xFFE06A37'); });
