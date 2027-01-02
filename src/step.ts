import { useSyncExternalStore } from 'react';
import { readingScroll, sidewaysScroll } from './reading';
import { isOpening } from './terminals';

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
  if (!value) setDryRun(false); // its switch is only shown in step mode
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

// Dry run, a part of step mode: a Run goes on to the next block as usual but sends nothing to the
// terminal, to go through a runbook without its effects. In memory only, so a reload never leaves
// the user unsure whether commands are sent.
//
// It moves the current step past blocks that did not run, so the steps from before it are kept
// aside and put back when it ends: a real run goes on where the real one was.
//
// The blocks gone through are remembered by document and block id, not in the rendered block: React
// reuses that for another block when the document is switched or edited.
let dryRun: { stepsBefore: Map<string, string>; done: Map<string, Set<string>> } | null = null;

export function setDryRun(value: boolean): void {
  if (value === (dryRun !== null)) return;
  // A command that waits for its terminal would be sent during the dry run, and its step kept as not run.
  if (value && isOpening()) return;
  if (value) {
    dryRun = { stepsBefore: new Map(current), done: new Map() };
  } else {
    current.clear();
    dryRun?.stepsBefore.forEach((id, scope) => current.set(scope, id));
    dryRun = null;
  }
  listeners.forEach((l) => l());
}

/** Whether a dry run is in progress, so Run must not send its command. */
export function isDryRun(): boolean {
  return dryRun !== null;
}

export function useDryRun(): boolean {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, isDryRun);
}

/** Remember that the dry run in progress went through this block. */
export function markDryRunDone(scope: string, id: string): void {
  if (!dryRun) return;
  dryRun.done.set(scope, new Set(dryRun.done.get(scope)).add(id));
  listeners.forEach((l) => l());
}

/** Whether the dry run in progress went through this block. */
export function isDryRunDone(scope: string, id: string | undefined): boolean {
  return id !== undefined && (dryRun?.done.get(scope)?.has(id) ?? false);
}

export function useDryRunDone(scope: string, id: string | undefined): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => isDryRunDone(scope, id),
  );
}

/** Forget the current step of every document: a terminal they may have run in has a new shell, or is closed. */
export function forgetAllSteps(): void {
  current.clear();
  dryRun?.stepsBefore.clear();
  listeners.forEach((l) => l());
}

/** Forget the current steps of the folder with this label (the first part of a scope, see App). */
export function forgetFolderSteps(label: string): void {
  const inFolder = (scope: string) => (JSON.parse(scope) as string[])[0] === label;
  for (const scope of [...current.keys()].filter(inFolder)) setCurrent(scope, null);
  for (const kept of dryRun ? [dryRun.stepsBefore, dryRun.done] : []) {
    for (const scope of [...kept.keys()].filter(inFolder)) kept.delete(scope);
  }
  listeners.forEach((l) => l());
}

/** Id of the document's current step, or null when there is none. */
export function getCurrentStep(scope: string): string | null {
  return current.get(scope) ?? null;
}

export function useCurrentStep(scope: string): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => getCurrentStep(scope),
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
 * it. Scrolls the block to the middle (a tall one to its start), unless `scroll` is false. Returns
 * false if there was nothing to focus.
 */
export function focusStep(block: HTMLElement | null | undefined, scroll = true): boolean {
  if (!block) return false;
  markStep(block);
  const target = block.querySelector<HTMLElement>('.btn-run:not(:disabled)') ?? block.querySelector<HTMLElement>('.var-empty');
  target?.focus({ preventScroll: true });
  if (scroll) scrollToMiddle(block);
  return !!target;
}

// The smooth scroll in progress. An Enter pressed during it completes it and does nothing else, even
// if the target is on screen on the way: what the reader sees is still moving. It is over when the
// pane arrives or the reader scrolls by hand; SCROLL_MS is for browsers without `scrollend`.
const SCROLL_MS = 2000;
let scrolling: { top: number; left: number; until: number; listeners: AbortController } | null = null;

const isAt = (pane: HTMLElement, { top, left }: { top: number; left: number }) =>
  Math.abs(pane.scrollTop - top) <= 1 && Math.abs(pane.scrollLeft - left) <= 1;

const guidePane = () => document.querySelector<HTMLElement>('.pane-guide');

/** Drop the scroll in progress, if any: also when another document is shown, where it has no meaning. */
export function forgetScroll(): void {
  scrolling?.listeners.abort();
  scrolling = null;
}

function scrollPane(pane: HTMLElement, down: number, right = 0): void {
  const top = Math.max(0, Math.min(pane.scrollTop + down, pane.scrollHeight - pane.clientHeight));
  const left = Math.max(0, Math.min(pane.scrollLeft + right, pane.scrollWidth - pane.clientWidth));
  const arrived = () => isAt(pane, { top, left });
  forgetScroll();
  if (!arrived()) {
    const listeners = new AbortController();
    const { signal } = listeners;
    scrolling = { top, left, until: performance.now() + SCROLL_MS, listeners };
    pane.addEventListener('scrollend', () => arrived() && forgetScroll(), { signal });
    for (const byHand of ['wheel', 'touchmove', 'pointerdown']) pane.addEventListener(byHand, forgetScroll, { signal, passive: true });
  }
  pane.scrollTo({ top, left, behavior: 'smooth' });
}

/** The edges of an element, measured from the top left of the pane's visible area. */
function placeIn(pane: HTMLElement, el: HTMLElement) {
  const origin = pane.getBoundingClientRect();
  const { top, bottom, left, right } = el.getBoundingClientRect();
  return { top: top - origin.top, bottom: bottom - origin.top, left: left - origin.left, right: right - origin.left };
}

/**
 * Step mode, on a key press that would act on `target` (a runnable block, a placeholder in one, or
 * the link to the next document): if it is out of view, scroll up to one page towards it and return
 * true; the key press is then used up. So Enter reads on until the target is on screen, and never
 * runs a command that is not. False when the target can be acted on.
 */
export function readOn(target: HTMLElement | null | undefined): boolean {
  const pane = guidePane();
  if (!on || !target || !pane) return false;
  if (scrolling && performance.now() < scrolling.until && !isAt(pane, scrolling)) {
    const { top, left } = scrolling;
    forgetScroll();
    pane.scrollTo({ top, left, behavior: 'instant' });
    return true;
  }
  const { top, bottom } = placeIn(pane, target);
  const down = readingScroll(top, bottom, pane.clientHeight);
  // Sideways, what is in a code block or a table counts as being where that is: they have a scrollbar
  // of their own, so scrolling the pane may never bring the target itself into view.
  const across = placeIn(pane, target.closest<HTMLElement>('.code-block, table') ?? target);
  const right = sidewaysScroll(across.left, across.right, pane.clientWidth);
  if (down === null && right === 0) return false;
  scrollPane(pane, down ?? 0, right);
  return true;
}

function scrollToMiddle(block: HTMLElement): void {
  const pane = guidePane();
  if (!pane) return;
  const { top, bottom, left, right } = placeIn(pane, block);
  const room = pane.clientHeight - (bottom - top);
  scrollPane(pane, top - Math.max(room / 2, 0), sidewaysScroll(left, right, pane.clientWidth));
}

/** Bring what follows `block` (its expected output, the text up to the next step) to the top of the pane. */
function scrollPast(block: HTMLElement): void {
  const pane = guidePane();
  if (pane) scrollPane(pane, placeIn(pane, block).bottom);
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
 *
 * With `move` false, only the current step changes: nothing is scrolled or focused.
 */
export function advanceStep(block: HTMLElement, move = true): void {
  const all = allBlocks();
  const next = all[all.indexOf(block) + 1];
  const go = on && move;
  if (go) scrollPast(block);
  if (next) {
    // The next block may have nothing to focus, if it cannot be run. Then not on this one either,
    // where Enter would run it again.
    if (!go) markStep(next);
    else if (!focusStep(next, false) && block.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    return;
  }
  setCurrent(scopeOf(block), null);
  if (go) nextDocLink(block)?.focus({ preventScroll: true });
}

/**
 * advanceStep for a command that is sent later, when its terminal has opened: call this before, and
 * what it returns once the command is sent. Until then `block` is the current step; if the reader
 * picks another one meanwhile, that one stays. By then the block may be another element, if its
 * document was left and shown again, or not be shown; the step after it is recorded all the same.
 *
 * With `move` false the focus is not moved, unless it is on the block's own Run, where Enter would
 * run it again: put there by coming back to the document, or by turning step mode on.
 */
export function planAdvance(block: HTMLElement): (move: boolean) => void {
  const all = allBlocks();
  const next = all[all.indexOf(block) + 1];
  const scope = scopeOf(block);
  const id = idOf(block);
  const nextId = next ? idOf(next) : null;
  markStep(block);
  return (move) => {
    if ((current.get(scope) ?? id) !== id) return;
    const shown = block.isConnected ? block : allBlocks().find((b) => scopeOf(b) === scope && idOf(b) === id);
    if (!shown) {
      setCurrent(scope, nextId);
      return;
    }
    const button = shown.querySelector<HTMLElement>('.btn-run');
    const isOnRun = () => on && button !== null && document.activeElement === button;
    advanceStep(shown, move || isOnRun());
    if (isOnRun()) button?.blur(); // nothing after it to go to
  };
}

/**
 * Go back to the current step of the shown document. False only when there is none: one that cannot
 * be focused, as its Run is disabled, is still where the reader is.
 */
export function focusCurrentStep(): boolean {
  const block = currentBlock();
  focusStep(block);
  return block !== undefined;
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
