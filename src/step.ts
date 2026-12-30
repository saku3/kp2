import { useSyncExternalStore } from 'react';
import { readingScroll } from './reading';

// Step mode: after a Run, keyboard focus moves to the next runnable code block, so Enter runs the
// runbook one block at a time. While that block is out of view, Enter scrolls towards it instead
// (see readOn), so the text in between is read and not skipped. Off by default; remembered in
// localStorage.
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

// The current step of each document: the block Enter runs next. Kept apart from keyboard focus, so
// clicking the terminal does not lose it. Keyed by the document's scope (see Guide), the value is
// the block's id from rehype-step.ts. In memory only, and forgotten when the terminal reconnects:
// a new shell is not in the state (directory, variables) the earlier steps left the old one in.
const current = new Map<string, string>();

function setCurrent(scope: string, id: string | null): void {
  if ((current.get(scope) ?? null) === id) return;
  if (id === null) current.delete(scope);
  else current.set(scope, id);
  listeners.forEach((l) => l());
}

/** Forget the current step of every document: they all run in the one terminal, whose shell is new. */
export function forgetAllSteps(): void {
  current.clear();
  listeners.forEach((l) => l());
}

/** Forget the current steps of the folder with this label (the first part of a scope, see App). */
export function forgetFolderSteps(label: string): void {
  for (const scope of [...current.keys()]) {
    if ((JSON.parse(scope) as string[])[0] === label) setCurrent(scope, null);
  }
}

/** Id of the document's current step, or null when there is none. */
export function useCurrentStep(scope: string): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current.get(scope) ?? null,
  );
}

const allBlocks = () => Array.from(document.querySelectorAll<HTMLElement>('.guide .code-block.runnable'));

// Both are rendered as data attributes by Guide.tsx.
const scopeOf = (block: Element) => block.closest<HTMLElement>('.guide')?.dataset.stepScope ?? '';
const idOf = (block: HTMLElement) => block.dataset.stepId ?? null;

function currentBlock(): HTMLElement | undefined {
  return allBlocks().find((b) => idOf(b) !== null && idOf(b) === current.get(scopeOf(b)));
}

/** Make a runnable block the current step, without moving focus. */
export function markStep(block: HTMLElement): void {
  setCurrent(scopeOf(block), idOf(block));
}

/**
 * Make a runnable block the current step and put keyboard focus on it: on its Run button, or,
 * while a `{{NAME}}` in it is still empty (Run is disabled), on that placeholder, so Enter opens
 * it. Scrolls the block to the middle, unless `scroll` is false. Returns false if there was
 * nothing to focus.
 */
export function focusStep(block: HTMLElement | null | undefined, scroll = true): boolean {
  if (!block) return false;
  markStep(block);
  const target = block.querySelector<HTMLElement>('.btn-run:not(:disabled)') ?? block.querySelector<HTMLElement>('.var-empty');
  if (!target) return false;
  target.focus({ preventScroll: true });
  if (scroll) block.scrollIntoView({ block: 'center', behavior: 'smooth' });
  return true;
}

// The scroll in progress. An Enter pressed during it completes it, rather than adding a page to a
// position the reader has not seen yet. A page scrolls in under SCROLL_MS; a longer way back to a
// step above can take more, but an Enter then only heads for that same step again.
const SCROLL_MS = 1000;
let scrolling: { top: number; until: number } | null = null;

const guidePane = () => document.querySelector<HTMLElement>('.pane-guide');

function scrollPane(pane: HTMLElement, by: number): void {
  const top = Math.max(0, Math.min(pane.scrollTop + by, pane.scrollHeight - pane.clientHeight));
  scrolling = { top, until: performance.now() + SCROLL_MS };
  pane.scrollTo({ top, behavior: 'smooth' });
}

/**
 * Step mode, on a key press that would act on `target` (a runnable block, or the link to the next
 * document): if it is out of view, scroll up to one page towards it and return true; the key press
 * is then used up. So Enter reads on until the target is on screen, and never runs a command that
 * is not. False when the target can be acted on.
 */
export function readOn(target: HTMLElement | null | undefined): boolean {
  const pane = guidePane();
  if (!on || !target || !pane) return false;
  const paneTop = pane.getBoundingClientRect().top;
  const { top, bottom } = target.getBoundingClientRect();
  const by = readingScroll(top - paneTop, bottom - paneTop, pane.clientHeight);
  if (by === null) return false;
  if (scrolling && performance.now() < scrolling.until && Math.abs(pane.scrollTop - scrolling.top) > 1) {
    pane.scrollTo({ top: scrolling.top, behavior: 'instant' });
    scrolling = null;
  } else {
    scrollPane(pane, by);
  }
  return true;
}

/** Bring what follows `block` (its expected output, the text up to the next step) to the top of the pane. */
function scrollPast(block: HTMLElement): void {
  const pane = guidePane();
  if (pane) scrollPane(pane, block.getBoundingClientRect().bottom - pane.getBoundingClientRect().top);
}

/**
 * Where the runbook goes on after its last step: the last link to another document below `block`
 * ("Next: [02 ...](02-....md)" at the end of a chapter). Links above it are references, not the way on.
 */
function nextDocLink(block: HTMLElement): HTMLElement | undefined {
  const links = Array.from(block.closest('.guide')?.querySelectorAll<HTMLElement>('a[data-doc-link]') ?? []);
  return links.reverse().find((a) => block.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING);
}

/**
 * After a Run of `block`: the next runnable block becomes the current step (none after the last
 * one), and in step mode gets focus. The guide scrolls to what follows `block`, not to the next
 * block: Enter reads on to there (see readOn). Recorded with step mode off too, so turning it on
 * later continues after the last block run.
 *
 * After the last block, step mode puts focus on the link to the next document instead, so Enter
 * opens it, and there on its first block (see App). It waits for that Enter rather than opening
 * the document itself: the output of the last command is still to be read.
 */
export function advanceStep(block: HTMLElement): void {
  const all = allBlocks();
  const next = all[all.indexOf(block) + 1];
  if (on) scrollPast(block);
  if (next) {
    if (on) focusStep(next, false);
    else markStep(next);
    return;
  }
  setCurrent(scopeOf(block), null);
  if (on) nextDocLink(block)?.focus({ preventScroll: true });
}

/** Go back to the current step of the shown document. False when there is none. */
export function focusCurrentStep(): boolean {
  return focusStep(currentBlock());
}

/**
 * Focus the first runnable block from the top of the scrolled guide pane (where the reader is) on,
 * without scrolling: Enter reads on to it. When there is none, go to the first block of the document.
 */
export function focusFirstVisibleStep(): boolean {
  const all = allBlocks();
  const pane = guidePane()?.getBoundingClientRect();
  const visible = pane && all.find((b) => b.getBoundingClientRect().top >= pane.top);
  return visible ? focusStep(visible, false) : focusStep(all[0]);
}

/**
 * Focus the first runnable block of the document, for a document just opened in step mode.
 * Does not scroll, so the document is read from its top: Enter reads on to the block.
 */
export function focusFirstStep(): boolean {
  return focusStep(allBlocks()[0], false);
}

/**
 * After the shown document's contents changed: forget the current step if its block is gone.
 * React may have reused a focused Run button for a different block, where Enter would run a
 * command the user did not pick; move focus back to the current step, or drop it.
 */
export function syncStep(scope: string): void {
  const block = currentBlock();
  if (!block) setCurrent(scope, null);
  const active = document.activeElement;
  if (!on || !(active instanceof HTMLElement) || !active.matches('.guide .btn-run')) return;
  if (block?.contains(active)) return;
  if (!focusStep(block, false)) active.blur();
}
