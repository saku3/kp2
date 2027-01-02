import { useSyncExternalStore } from 'react';

// The latest Run of each block, for its "Copy output" button: document scope (see Guide) -> block id
// from rehype-step.ts -> the id TerminalPane gave the Run. Not kept in the rendered block, as React
// reuses that for another block when the document is switched or edited. In memory only.
const latest = new Map<string, Map<string, number>>();
// The block whose command waits for its terminal to open; only one does at a time (see sender.ts).
let awaited: { scope: string; blockId: string } | null = null;
const listeners = new Set<() => void>();

/** Remember the latest Run of a block; null if it is not tracked, so there is no output to copy. */
export function setLatestRun(scope: string, blockId: string, runId: number | null): void {
  const runs = latest.get(scope) ?? new Map<string, number>();
  if (runId === null) runs.delete(blockId);
  else runs.set(blockId, runId);
  latest.set(scope, runs);
  listeners.forEach((l) => l());
}

/** The command of a block was taken and is sent later. Forgotten as its Run would be, if the block goes meanwhile. */
export function awaitRun(scope: string, blockId: string): void {
  awaited = { scope, blockId };
}

/** That command was sent: as setLatestRun, unless the block was forgotten. */
export function setAwaitedRun(runId: number | null): void {
  if (awaited) setLatestRun(awaited.scope, awaited.blockId, runId);
  awaited = null;
}

/** Whether any block of the document has a Run to copy, or waits for one. */
export function hasRuns(scope: string): boolean {
  return awaited?.scope === scope || (latest.get(scope)?.size ?? 0) > 0;
}

export function getLatestRun(scope: string, blockId: string | undefined): number | null {
  return blockId === undefined ? null : (latest.get(scope)?.get(blockId) ?? null);
}

export function useLatestRun(scope: string, blockId: string | undefined): number | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => getLatestRun(scope, blockId),
  );
}

/**
 * After a document was read: forget the Runs of blocks that are not in it, given the ids of those that
 * are. For every document with Runs, shown or not. An id can come back, as when a copy of the block is added and removed again, and the block may
 * have been run under its other id since.
 */
export function syncRuns(scope: string, blockIds: Set<string>): void {
  if (awaited?.scope === scope && !blockIds.has(awaited.blockId)) awaited = null;
  const runs = latest.get(scope);
  if (!runs) return;
  for (const id of [...runs.keys()]) {
    if (!blockIds.has(id)) runs.delete(id);
  }
  listeners.forEach((l) => l());
}

/** Forget the Runs of documents no longer in the folder: a new file may get the same name. */
export function forgetMissingRuns(label: string, names: string[]): void {
  const isMissing = (scope: string) => {
    const [folder, name] = JSON.parse(scope) as string[];
    return folder === label && !names.includes(name);
  };
  if (awaited && isMissing(awaited.scope)) awaited = null;
  for (const scope of [...latest.keys()]) {
    if (isMissing(scope)) latest.delete(scope);
  }
  listeners.forEach((l) => l());
}

/** Forget every Run: changes to the documents of a folder are not followed while another is open. */
export function forgetAllRuns(): void {
  awaited = null;
  latest.clear();
  listeners.forEach((l) => l());
}
