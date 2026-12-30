import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusStep, forgetScroll, readOn, setStepMode } from './step';

// The test setup has no DOM: a pane of 600 x 800 px, and elements placed in its content. A smooth
// scroll stays where it is until the test moves the pane.
const HEIGHT = 600;
const WIDTH = 800;

class Pane extends EventTarget {
  scrollTop = 0;
  scrollLeft = 0;
  scrollHeight = 10_000;
  scrollWidth = 2000;
  clientHeight = HEIGHT;
  clientWidth = WIDTH;
  smooth: { top: number; left: number } | null = null;
  getBoundingClientRect = () => ({ top: 0, left: 0 });
  scrollTo({ top = this.scrollTop, left = this.scrollLeft, behavior }: ScrollToOptions) {
    if (behavior === 'smooth') this.smooth = { top, left };
    else this.moveTo(top, left);
  }
  moveTo(top: number, left = this.scrollLeft) {
    this.scrollTop = top;
    this.scrollLeft = left;
  }
  /** Let the smooth scroll arrive, as the browser reports it. */
  arrive() {
    if (this.smooth) this.moveTo(this.smooth.top, this.smooth.left);
    this.smooth = null;
    this.dispatchEvent(new Event('scrollend'));
  }
}

let pane: Pane;

/**
 * An element at `top`..`bottom` of the content, about as wide as the pane. `box` is the code block or
 * table around it: by default it is a code block itself, and null means there is none.
 */
function element(top: number, bottom: number, box?: HTMLElement | null): HTMLElement {
  const el = {
    dataset: { stepId: 'id' },
    querySelector: () => ({ focus: () => {} }),
    closest: (selector: string) => (selector === '.guide' ? { dataset: { stepScope: 'doc' } } : (box === undefined ? el : box)),
    getBoundingClientRect: () => ({
      top: top - pane.scrollTop,
      bottom: bottom - pane.scrollTop,
      left: 24 - pane.scrollLeft,
      right: WIDTH - 24 - pane.scrollLeft,
    }),
  };
  return el as unknown as HTMLElement;
}

beforeEach(() => {
  pane = new Pane();
  vi.stubGlobal('document', { querySelector: () => pane });
  forgetScroll();
  setStepMode(true);
});
afterEach(() => vi.unstubAllGlobals());

describe('readOn', () => {
  it('lets the key act on a block that is on screen', () => {
    expect(readOn(element(100, 200))).toBe(false);
    expect(pane.smooth).toBeNull();
  });

  it('scrolls to a block below, and lets the next key act on it', () => {
    const block = element(700, 800);
    expect(readOn(block)).toBe(true);
    pane.arrive();
    expect(readOn(block)).toBe(false);
  });

  it('does not run a tall block of which only the end is left on screen', () => {
    const block = element(100, 1213);
    pane.moveTo(1207); // 6 px left: only its padding
    expect(readOn(block)).toBe(true);
    pane.arrive();
    expect(pane.scrollTop).toBe(613); // its last lines fill the pane
    expect(readOn(block)).toBe(false);
  });

  it('does not run a block that is scrolled out sideways', () => {
    const block = element(100, 200);
    pane.moveTo(0, 790);
    expect(readOn(block)).toBe(true);
    pane.arrive();
    expect(pane.scrollLeft).toBeLessThanOrEqual(24);
    expect(readOn(block)).toBe(false);
  });

  it('does not follow a link that is scrolled out sideways', () => {
    const link = element(100, 120, null);
    pane.moveTo(0, 790);
    expect(readOn(link)).toBe(true);
    pane.arrive();
    expect(readOn(link)).toBe(false);
  });

  it('acts on a link in a table that is on screen, wherever the table is scrolled to', () => {
    const table = element(50, 300);
    const link = element(100, 120, table);
    const { top, bottom } = link.getBoundingClientRect();
    link.getBoundingClientRect = () => ({ top, bottom, left: 1500, right: 1600 }) as DOMRect;
    expect(readOn(link)).toBe(false);
  });

  it('acts on a block once the scroll arrived, without waiting for `scrollend`', () => {
    const block = element(700, 800);
    readOn(block);
    if (pane.smooth) pane.moveTo(pane.smooth.top); // a browser that does not report it
    expect(readOn(block)).toBe(false);
  });

  it('completes a scroll in progress, even when the block is already on screen on the way', () => {
    const block = element(900, 1000);
    expect(readOn(block)).toBe(true);
    const target = pane.smooth?.top;
    pane.moveTo(410); // on screen now, but still moving
    expect(readOn(block)).toBe(true);
    expect(pane.scrollTop).toBe(target);
    expect(readOn(block)).toBe(false);
  });

  it('completes the scroll of Resume too', () => {
    const block = element(3000, 3100);
    focusStep(block);
    pane.moveTo(2600);
    expect(readOn(block)).toBe(true);
    expect(pane.scrollTop).toBe(2750); // in the middle
  });

  it('does not take the scroll of the document before for its own', () => {
    readOn(element(5000, 5100));
    pane.moveTo(0); // another document, at its top
    forgetScroll();
    expect(readOn(element(2000, 2100))).toBe(true);
    expect(pane.scrollTop).toBe(0);
    expect(pane.smooth?.top).toBe(552); // one page
  });

  it('does not go back to a scroll that arrived, or that the reader took over', () => {
    const block = element(3000, 3100);
    readOn(block);
    pane.arrive();
    pane.moveTo(100);
    readOn(block);
    expect(pane.smooth?.top).toBe(652);
    pane.dispatchEvent(new Event('wheel'));
    pane.moveTo(300);
    readOn(block);
    expect(pane.smooth?.top).toBe(852);
  });

  it('opens a placeholder that is on screen in a block that is not wholly', () => {
    const block = element(50, 2000);
    expect(readOn(element(76, 96, block))).toBe(false);
    expect(readOn(block)).toBe(true);
  });
});
