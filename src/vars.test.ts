import { expect, it } from 'vitest';
import { missingVars, splitPlaceholders, substitute } from './vars';

it('splits text at placeholders', () => {
  expect(splitPlaceholders('a {{X}}{{Y_2}} b')).toEqual(['a ', { name: 'X' }, { name: 'Y_2' }, ' b']);
  expect(splitPlaceholders('plain')).toEqual(['plain']);
});

it('leaves template code of other tools alone', () => {
  const code = '{{ .Values.x }} {{end}} {{lower}} {{1X}} { {X} }';
  expect(splitPlaceholders(code)).toEqual([code]);
  expect(substitute(code, { X: 'v' })).toBe(code);
});

it('substitutes values, keeping placeholders without one', () => {
  expect(substitute('{{A}}-{{B}}-{{C}}-{{A}}', { A: '1', B: '' })).toBe('1-{{B}}-{{C}}-1');
});

it('inserts a value as it is', () => {
  expect(substitute('echo {{A}}', { A: '$& $1 {{B}}' })).toBe('echo $& $1 {{B}}');
});

it('lists missing values once, in order', () => {
  expect(missingVars('{{B}} {{A}} {{B}} {{C}}', { A: '1', C: '' })).toEqual(['B', 'C']);
});
