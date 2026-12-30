import { expect, it } from 'vitest';
import { closeShare, dragShares, shareOf, type Shares } from './shares';

const NONE: Shares = new Map();
const of = (shares: Shares, ...names: string[]) => names.map((n) => Math.round(shareOf(shares, n) * 100) / 100);

it('moves height between the two terminals at the divider only', () => {
  expect(of(dragShares(NONE, 'main', 'a', 0.25), 'main', 'a', 'b')).toEqual([0.5, 1.5, 1]);
  expect(of(dragShares(NONE, 'main', 'a', -3), 'main', 'a')).toEqual([0.3, 1.7]);
  expect(of(dragShares(NONE, 'main', 'a', 9), 'main', 'a')).toEqual([1.7, 0.3]);
});

it('fills the place of a closed terminal, keeping the proportions of the others', () => {
  const dragged = dragShares(NONE, 'main', 'a', 0.25);
  expect(of(closeShare(dragged, ['main']), 'main')).toEqual([1]);
  expect(of(closeShare(dragged, ['main', 'b']), 'main', 'b')).toEqual([0.67, 1.33]);
  expect(of(closeShare(dragged, ['main']), 'a')).toEqual([1]); // opened again
});

it('takes any name', () => {
  expect(of(NONE, 'constructor')).toEqual([1]);
  expect(of(dragShares(NONE, 'main', 'constructor', 0.25), 'main', 'constructor')).toEqual([0.5, 1.5]);
});
