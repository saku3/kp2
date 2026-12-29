// A hash of quoted lines, kept in the link (`<vscode:path?hash=…#L10-L30>`) to notice later that the
// lines changed or moved. It is of the lines themselves, so uncommitted code can have one too.

/** Hex digits written in a link. More are accepted, up to a whole SHA-256. */
const HASH_DIGITS = 12;
const HASH = /^[0-9a-f]{12,64}$/i;

// Limits of the search for moved lines, nearest first: one digest per position.
const MAX_POSITIONS = 20_000;
const MAX_SEARCH_BYTES = 256 * 1024 * 1024;
// Digests started at once. The browser copies the bytes of each.
const BATCH_POSITIONS = 256;
const BATCH_BYTES = 8 * 1024 * 1024;

export function isHash(value: string): boolean {
  return HASH.test(value);
}

/** Browsers offer SHA-256 only to pages on https or localhost. */
export function canHash(): boolean {
  return globalThis.crypto?.subtle !== undefined;
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

function encodeLines(lines: string[]): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(lines.map((line) => line + '\n').join(''));
}

/**
 * Hash lines, each ended by "\n" whatever the file uses, so for a file with such line ends it is
 * what `sed -n 10,30p file | shasum -a 256` starts with.
 */
export async function hashLines(lines: string[]): Promise<string> {
  return (await sha256(encodeLines(lines))).slice(0, HASH_DIGITS);
}

export async function matchesHash(lines: string[], hash: string): Promise<boolean> {
  return (await sha256(encodeLines(lines))).startsWith(hash.toLowerCase());
}

/**
 * The number (from 1) of the first of `count` lines with this hash, or null if there are none, or
 * several: then nothing tells which of them the link meant.
 */
export async function findLines(all: string[], count: number, hash: string, near: number): Promise<number | null> {
  const found = await findNearest(all, count, hash.toLowerCase(), near);
  if (found === null) return null;
  // The search has limits, so look for a second place by text, in the whole file. The newlines
  // around both keep the match to whole lines.
  const text = `\n${all.join('\n')}\n`;
  const lines = `\n${all.slice(found - 1, found - 1 + count).join('\n')}\n`;
  return text.indexOf(lines) === text.lastIndexOf(lines) ? found : null;
}

/** The place nearest to line `near` with this hash, within the limits of the search. */
async function findNearest(all: string[], count: number, hash: string, near: number): Promise<number | null> {
  const last = all.length - count + 1;
  if (last < 1) return null;
  const bytes = encodeLines(all);
  const offsets = [0]; // where each line starts
  for (let i = bytes.indexOf(10); i !== -1; i = bytes.indexOf(10, i + 1)) offsets.push(i + 1);

  let batch: { start: number; hash: Promise<string> }[] = [];
  let batchBytes = 0;
  const flush = async (): Promise<number | null> => {
    const hashes = await Promise.all(batch.map((b) => b.hash));
    const match = batch[hashes.findIndex((h) => h.startsWith(hash))];
    batch = [];
    batchBytes = 0;
    return match?.start ?? null;
  };

  let positions = 0;
  let searched = 0;
  for (const start of nearestFirst(near, last)) {
    const window = bytes.subarray(offsets[start - 1], offsets[start - 1 + count]);
    searched += window.length;
    if (++positions > MAX_POSITIONS || searched > MAX_SEARCH_BYTES) break;
    batch.push({ start, hash: sha256(window) });
    batchBytes += window.length;
    if (batch.length >= BATCH_POSITIONS || batchBytes >= BATCH_BYTES) {
      const found = await flush();
      if (found !== null) return found;
    }
  }
  return flush();
}

/** 1 to `last`, by distance from `near`. */
function* nearestFirst(near: number, last: number): Generator<number> {
  let below = Math.min(near, last);
  let above = below + 1;
  while (below >= 1 || above <= last) {
    if (above > last || (below >= 1 && near - below <= above - near)) yield below--;
    else yield above++;
  }
}
