import { expect, it } from 'vitest';
import { pickLines } from './lines';

it('picks the lines and the text above them', () => {
  expect(pickLines('a\r\nb\nc\nd\n', 3, 4)).toEqual({ lines: ['c', 'd'], before: 'a\nb\n' });
  expect(pickLines('a\nb', 1, 1)).toEqual({ lines: ['a'], before: '' });
  expect(pickLines('a\nb\n', 2, 9).lines).toEqual(['b']);
});

it('says why lines cannot be shown', () => {
  expect(() => pickLines('a\nb\n', 3, 3)).toThrow('no such line: the file has 2');
  expect(() => pickLines('', 1, 1)).toThrow('no such line: the file has 0');
  expect(() => pickLines('a\0', 1, 1)).toThrow('binary file');
  expect(() => pickLines('x\n'.repeat(501), 1, 501)).toThrow('too many lines');
  expect(pickLines('x\n'.repeat(501), 1, 500).lines).toHaveLength(500);
  expect(pickLines('x\n'.repeat(500), 1, 1000).lines).toHaveLength(500); // only lines that exist count
});
