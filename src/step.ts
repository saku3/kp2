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

/** Forget the current step of every document: they all run in the one terminal, whose shell is new. */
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
 * it. Scrolls the block to the middle ('nearest': only as far as needed to show it; null: not at
 * all). Returns false if there was nothing to focus.
 */
export function focusStep(block: HTMLElement | null | undefined, scroll: ScrollLogicalPosition | null = 'center'): boolean {
  if (!block) return false;
  markStep(block);
  const target = block.querySelector<HTMLElement>('.btn-run:not(:disabled)') ?? block.querySelector<HTMLElement>('.var-empty');
  if (!target) return false;
  target.focus({ preventScroll: true });
  if (scroll) block.scrollIntoView({ block: scroll, behavior: 'smooth' });
  return true;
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
 * one), and in step mode gets focus. Recorded with step mode off too, so turning it on later
 * continues after the last block run.
 *
 * After the last block, step mode puts focus on the link to the next document instead, so Enter
 * opens it, and there on its first block (see App). It waits for that Enter rather than opening
 * the document itself: the output of the last command is still to be read.
 */
export function advanceStep(block: HTMLElement): void {
  const all = allBlocks();
  const next = all[all.indexOf(block) + 1];
  if (next) {
    if (on) focusStep(next);
    else markStep(next);
    return;
  }
  setCurrent(scopeOf(block), null);
  const link = on ? nextDocLink(block) : undefined;
  if (!link) return;
  link.focus({ preventScroll: true });
  link.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

/** Go back to the current step of the shown document. False when there is none. */
export function focusCurrentStep(): boolean {
  return focusStep(currentBlock());
}

/**
 * Focus the first runnable block whose top is inside the scrolled guide pane (where the reader is),
 * or the first block of the document when none is.
 */
export function focusFirstVisibleStep(): boolean {
  const all = allBlocks();
  const pane = document.querySelector('.pane-guide')?.getBoundingClientRect();
  const visible = pane && all.find((b) => b.getBoundingClientRect().top >= pane.top);
  return focusStep(visible ?? all[0]);
}

/**
 * Focus the first runnable block of the document, for a document just opened in step mode.
 * Scrolls only if the block is out of view, so the top of the document stays on screen.
 */
export function focusFirstStep(): boolean {
  return focusStep(allBlocks()[0], 'nearest');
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
  if (!focusStep(block, null)) active.blur();
}
