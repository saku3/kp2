import { useSyncExternalStore } from 'react';

// Step mode: after a Run, keyboard focus moves to the next runnable code block, so Enter runs the
// runbook one block at a time. Off by default; remembered in localStorage.
const LS_KEY = 'kp2.step';
let on = (() => {
  try {
    return localStorage.getItem(LS_KEY) === '1';
  } catch {
    return false;
  }
})();
const listeners = new Set<() => void>();

export function setStepMode(value: boolean): void {
  on = value;
  try {
    localStorage.setItem(LS_KEY, value ? '1' : '0');
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function getStepMode(): boolean {
  return on;
}

export function useStepMode(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => on,
  );
}

const BLOCKS = '.guide .code-block.runnable';

/**
 * Put keyboard focus on a runnable block: its Run button, or, while a `{{NAME}}` in it is still
 * empty (Run is disabled), that placeholder, so Enter opens it. Scrolls the block to the middle
 * (or, with 'nearest', only as far as needed to show it). Returns false if there was nothing to focus.
 */
export function focusStep(block: Element | null | undefined, scroll: ScrollLogicalPosition = 'center'): boolean {
  if (!block) return false;
  const target = block.querySelector<HTMLElement>('.btn-run:not(:disabled)') ?? block.querySelector<HTMLElement>('.var-empty');
  if (!target) return false;
  target.focus({ preventScroll: true });
  block.scrollIntoView({ block: scroll, behavior: 'smooth' });
  return true;
}

/** Focus the runnable block after `block` in the document. False when `block` was the last one. */
export function focusNextStep(block: Element): boolean {
  const all = Array.from(document.querySelectorAll(BLOCKS));
  return focusStep(all[all.indexOf(block) + 1]);
}

/**
 * Focus the first runnable block whose top is inside the scrolled guide pane (where the reader is),
 * or the first block of the document when none is.
 */
export function focusFirstVisibleStep(): boolean {
  const all = Array.from(document.querySelectorAll(BLOCKS));
  const pane = document.querySelector('.pane-guide')?.getBoundingClientRect();
  const visible = pane && all.find((b) => b.getBoundingClientRect().top >= pane.top);
  return focusStep(visible ?? all[0]);
}

/**
 * Focus the first runnable block of the document, for a document just opened in step mode.
 * Scrolls only if the block is out of view, so the top of the document stays on screen.
 */
export function focusFirstStep(): boolean {
  return focusStep(document.querySelector(BLOCKS), 'nearest');
}
