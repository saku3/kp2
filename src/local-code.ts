// Lines of a file in the workspace, embedded in a runbook with `<vscode:path#L10-L30>`.
import { canHash, findLines, hashLines, isHash, matchesHash } from './code-hash';
import type { EditorLink } from './editor';
import { MAX_LINES, pickLines, splitLines, type Lines } from './lines';

const FETCH_TIMEOUT_MS = 10_000;

export interface EmbedRange {
  file: string;
  start: number;
  end: number;
  /** What the lines were when the link was written. */
  hash?: string;
}

export interface LocalLines extends Lines {
  /** Number of the first line; not the link's when the lines moved. */
  start: number;
  /** Hash of these lines, or null when the browser cannot compute it. */
  hash: string | null;
  /**
   * How the lines compare with the link's hash; null without one. `moved` means that the same lines
   * are at one other place, which may also have been there all along.
   */
  check: 'same' | 'moved' | 'changed' | { unchecked: string } | null;
}

/** The lines to embed for a link, or null if it stays a link: no lines given, or a reserved `?…`. */
export function embedRange(link: EditorLink | null): EmbedRange | null {
  if (!link?.line || link.reserved) return null;
  const range: EmbedRange = { file: link.file, start: link.line, end: link.endLine ?? link.line };
  if (link.hash !== undefined) range.hash = link.hash;
  return range;
}

/** `vscode:path?hash=…#L10-L30` for these lines, with the path as `written` in a link has it. */
export function linkToLines(written: string, start: number, count: number, hash: string | null): string {
  const path = written.split(/[?#]/)[0];
  return `${path}${hash === null ? '' : `?hash=${hash}`}#L${start}${count > 1 ? `-L${start + count - 1}` : ''}`;
}

/** Decode UTF-8. When it is not valid, the bad bytes become U+FFFD, which a valid file may also contain. */
function decode(bytes: ArrayBuffer): { text: string; valid: boolean } {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), valid: true };
  } catch {
    return { text: new TextDecoder().decode(bytes), valid: false };
  }
}

/**
 * Read the lines from the server (server/src/code.rs), and compare them with the link's hash. When
 * they are not in their place but the same lines are elsewhere, those are given. Never cached: unlike a permalink's content, the file changes.
 * Rejects with a reason to show to the reader.
 */
export async function fetchLocalLines({ file, start, end, hash }: EmbedRange): Promise<LocalLines> {
  const res = await fetch(`/api/code?file=${encodeURIComponent(file)}`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), // covers reading the body too
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null; // not JSON when signed out
    throw new Error(body?.error ?? `HTTP ${res.status}`);
  }
  const { text, valid } = decode(await res.arrayBuffer());
  const all = splitLines(text);
  const pick = (from: number, to: number): Lines => {
    const found = pickLines(all, from, to);
    // Bad bytes elsewhere in the file (a name in an old Latin-1 comment) do not matter to these lines.
    if (!valid && found.lines.some((line) => line.includes('\uFFFD'))) throw new Error('not UTF-8 text');
    return found;
  };

  if (hash === undefined || !isHash(hash) || !canHash()) {
    const found = pick(start, end);
    const check =
      hash === undefined
        ? null
        : { unchecked: isHash(hash) ? 'the browser allows it only on https or localhost' : 'the hash in the link is not valid' };
    return { ...found, start, hash: canHash() ? await hashLines(found.lines) : null, check };
  }

  let here: Lines | null = null;
  let error: unknown;
  try {
    here = pick(start, end);
  } catch (err) {
    error = err; // e.g. the file got shorter; the lines may still be further up
  }
  if (here && (await matchesHash(here.lines, hash))) {
    return { ...here, start, hash: await hashLines(here.lines), check: 'same' };
  }
  const count = end - start + 1;
  const movedTo = count <= MAX_LINES ? await findLines(all, count, hash, start) : null;
  if (movedTo !== null) {
    const moved = pick(movedTo, movedTo + count - 1);
    return { ...moved, start: movedTo, hash: await hashLines(moved.lines), check: 'moved' };
  }
  if (!here) throw error;
  return { ...here, start, hash: await hashLines(here.lines), check: 'changed' };
}
