import { beforeEach, expect, it } from 'vitest';
import { closeTerminal, getTerminals, hasRoomFor, openTerminal } from './terminals';

beforeEach(() => getTerminals().forEach(closeTerminal));

it('opens each terminal once, after the main one', () => {
  expect(openTerminal('a')).toBe(true);
  expect(openTerminal('b')).toBe(true);
  expect(openTerminal('a')).toBe(true);
  expect(openTerminal('main')).toBe(true);
  expect(getTerminals()).toEqual(['main', 'a', 'b']);
});

it('does not close the main terminal', () => {
  openTerminal('a');
  closeTerminal('main');
  closeTerminal('a');
  expect(getTerminals()).toEqual(['main']);
});

it('opens at most four, and has room again once one is closed', () => {
  ['a', 'b', 'c'].forEach(openTerminal);
  expect(hasRoomFor('d')).toBe(false);
  expect(openTerminal('d')).toBe(false);
  expect(hasRoomFor('a')).toBe(true); // already open
  expect(getTerminals()).toEqual(['main', 'a', 'b', 'c']);
  closeTerminal('b');
  expect(openTerminal('d')).toBe(true);
  expect(getTerminals()).toEqual(['main', 'a', 'c', 'd']);
});
