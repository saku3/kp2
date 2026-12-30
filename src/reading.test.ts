import { describe, expect, it } from 'vitest';
import { readingScroll } from './reading';

const HEIGHT = 600;

/** Press Enter until the target can be acted on; returns the scroll of each press. */
function readTo(top: number, bottom: number): number[] {
  const scrolls: number[] = [];
  for (;;) {
    const by = readingScroll(top, bottom, HEIGHT);
    if (by === null) return scrolls;
    scrolls.push(by);
    if (scrolls.length > 50) throw new Error('never reached');
    top -= by;
    bottom -= by;
  }
}

describe('readingScroll', () => {
  it('does not scroll when the target is on screen', () => {
    expect(readingScroll(0, 100, HEIGHT)).toBeNull();
    expect(readingScroll(500, 600, HEIGHT)).toBeNull();
    expect(readingScroll(-0.5, 600.5, HEIGHT)).toBeNull();
  });

  it('scrolls only as far as needed when the target is just below', () => {
    expect(readingScroll(550, 650, HEIGHT)).toBe(66);
  });

  it('goes at most one overlapping page at a time towards a target far below', () => {
    const scrolls = readTo(2000, 2100);
    expect(scrolls).toEqual([552, 552, 412]);
  });

  it('goes back to a target above', () => {
    expect(readingScroll(-900, -800, HEIGHT)).toBe(-916);
    expect(readingScroll(-20, 80, HEIGHT)).toBe(-36);
  });

  it('pages through a target taller than the pane, to its end', () => {
    expect(readTo(0, 1500)).toEqual([552, 348]);
    expect(readingScroll(-900, 600, HEIGHT)).toBeNull();
  });

  it('settles on a target about as tall as the pane', () => {
    expect(readTo(700, 1295)).toHaveLength(2);
    expect(readTo(-300, 300)).toEqual([-300]);
  });
});
