import { useSyncExternalStore } from 'react';
import { MAIN } from './term-target';

// The terminals on the page, in the order they are shown: the main one, and those that a block's
// {term=...} opened. They are the page's and not a document's, so the chapters of a series can go on
// in the same shells. In memory only: a reload ends every shell anyway.
export const MAX_TERMINALS = 4;

let names: readonly string[] = [MAIN];
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function set(next: readonly string[]): void {
  names = next;
  listeners.forEach((l) => l());
}

export const getTerminals = () => names;

/** Whether a command can go to this terminal: it is open, or there is room to open it. */
export function hasRoomFor(name: string): boolean {
  return names.includes(name) || names.length < MAX_TERMINALS;
}

/** Open the terminal unless it is open. False if there are too many. */
export function openTerminal(name: string): boolean {
  if (!hasRoomFor(name)) return false;
  if (!names.includes(name)) set([...names, name]);
  return true;
}

export function closeTerminal(name: string): void {
  if (name !== MAIN && names.includes(name)) set(names.filter((n) => n !== name));
}

// The code block whose Run or Insert waits for a terminal to open (see sender.ts). Until then no
// other block can be run.
let opening: string | null = null;

export function setOpening(by: string | null): void {
  opening = by;
  listeners.forEach((l) => l());
}

/** Whether a command waits for its terminal to open. */
export const isOpening = () => opening !== null;

export function useOpening(): string | null {
  return useSyncExternalStore(subscribe, () => opening);
}

export function useTerminals(): readonly string[] {
  return useSyncExternalStore(subscribe, getTerminals);
}

export function useHasRoomFor(name: string): boolean {
  return useSyncExternalStore(subscribe, () => hasRoomFor(name));
}
