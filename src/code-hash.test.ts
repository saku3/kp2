import { expect, it } from 'vitest';
import { findLines, hashLines, isHash, matchesHash } from './code-hash';

it('is the start of what sha256sum prints for the lines', async () => {
  // printf 'fn a() {\n  // 日本語\n' | shasum -a 256
  const whole = '4b39dbb44d4eec3609b6237e0a7d5d8197025fa7d3d362e3e85f9929120f9690';
  const lines = ['fn a() {', '  // 日本語'];
  expect(await hashLines(lines)).toBe(whole.slice(0, 12));
  expect(await matchesHash(lines, whole)).toBe(true);
  expect(await matchesHash(lines, whole.slice(0, 63) + (whole.endsWith('0') ? '1' : '0'))).toBe(false);
});

it('takes 12 to 64 hex digits', () => {
  expect(['825601a3756a', '825601A3756A', 'a'.repeat(64)].every(isHash)).toBe(true);
  expect(['', '825601a3756', 'a'.repeat(65), '825601a3756g'].some(isHash)).toBe(false);
});

it('finds lines anywhere in the file, unless they are there twice', async () => {
  const all = Array.from({ length: 1000 }, (_, i) => `行 ${i + 1}`);
  for (const at of [1, 2, 499, 500, 501, 998]) {
    const hash = await hashLines(all.slice(at - 1, at + 2));
    for (const near of [1, 500, 998, 5000]) expect(await findLines(all, 3, hash, near)).toBe(at);
  }
  expect(await findLines([...all, ...all], 3, await hashLines(all.slice(0, 3)), 1)).toBeNull();
  expect(await findLines(all, 1001, await hashLines(all), 1)).toBeNull();
  expect(await findLines(all, 3, '000000000000', 1)).toBeNull();
});

it('sees a second place beyond the number of positions searched', async () => {
  const long = Array.from({ length: 20_100 }, (_, i) => `line ${i + 1}`);
  long[1] = 'target';
  expect(await findLines(long, 1, await hashLines(['target']), 1)).toBe(2);
  long[20_000] = 'target';
  expect(await findLines(long, 1, await hashLines(['target']), 1)).toBeNull();
});

it('sees a second place beyond the number of bytes searched', async () => {
  // 500 lines of about 1 KB at every position.
  const wide = Array.from({ length: 1600 }, (_, i) => `${i % 1000} `.padEnd(1100, 'x'));
  wide[0] = 'changed';
  expect(await findLines(wide, 500, await hashLines(wide.slice(1, 501)), 1)).toBeNull();
});

it('compares whole lines when looking for a second place', async () => {
  const hash = await hashLines(['a', 'b']);
  expect(await findLines(['x', 'a', 'b', 'xa', 'b', 'a', 'bx'], 2, hash, 1)).toBe(2);
  expect(await findLines(['x', 'a', 'a', 'a'], 2, await hashLines(['a', 'a']), 1)).toBeNull(); // overlapping
});
