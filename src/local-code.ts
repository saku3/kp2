// Lines of a file in the workspace, embedded in a runbook with `<vscode:path#L10-L30>`.
import type { EditorLink } from './editor';
import { pickLines, type Lines } from './lines';

const FETCH_TIMEOUT_MS = 10_000;

/** The lines to embed for a link, or null if it stays a link: no lines given, or a reserved `?…`. */
export function embedRange(link: EditorLink | null): { file: string; start: number; end: number } | null {
  if (!link?.line || link.reserved) return null;
  return { file: link.file, start: link.line, end: link.endLine ?? link.line };
}

/**
 * Read the lines from the server (server/src/code.rs). Never cached: unlike a permalink's content,
 * the file changes. Rejects with a reason to show to the reader.
 */
export async function fetchLocalLines(file: string, start: number, end: number): Promise<Lines> {
  const res = await fetch(`/api/code?file=${encodeURIComponent(file)}`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), // covers reading the body too
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null; // not JSON when signed out
    throw new Error(body?.error ?? `HTTP ${res.status}`);
  }
  return pickLines(await res.text(), start, end);
}
