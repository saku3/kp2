import { useSyncExternalStore } from 'react';

// The latest Run of each block, for its "Copy output" button: document scope (see Guide) -> block id
// from rehype-step.ts -> the id TerminalPane gave the Run. Not kept in the rendered block, as React
// reuses that for another block when the document is switched or edited. In memory only.
const latest = new Map<string, Map<string, number>>();
const listeners = new Set<() => void>();

/** Remember the latest Run of a block; null if it is not tracked, so there is no output to copy. */
export function setLatestRun(scope: string, blockId: string, runId: number | null): void {
  const runs = latest.get(scope) ?? new Map<string, number>();
  if (runId === null) runs.delete(blockId);
  else runs.set(blockId, runId);
  latest.set(scope, runs);
  listeners.forEach((l) => l());
}

/** Whether any block of the document has a Run to copy. */
export function hasRuns(scope: string): boolean {
  return (latest.get(scope)?.size ?? 0) > 0;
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
  const runs = latest.get(scope);
  if (!runs) return;
  for (const id of [...runs.keys()]) {
    if (!blockIds.has(id)) runs.delete(id);
  }
  listeners.forEach((l) => l());
}

/** Forget the Runs of documents no longer in the folder: a new file may get the same name. */
export function forgetMissingRuns(label: string, names: string[]): void {
  for (const scope of [...latest.keys()]) {
    const [folder, name] = JSON.parse(scope) as string[];
    if (folder === label && !names.includes(name)) latest.delete(scope);
  }
  listeners.forEach((l) => l());
}

/** Forget every Run: changes to the documents of a folder are not followed while another is open. */
export function forgetAllRuns(): void {
  latest.clear();
  listeners.forEach((l) => l());
}
