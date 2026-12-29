// Picking lines out of a file, for code quoted in a runbook (from GitHub or from the workspace).

export const MAX_LINES = 500;

export interface Lines {
  lines: string[];
  /** Everything above them in the file, ending with a newline unless empty. */
  before: string;
}

/** All lines of a text file. Throws for a binary one. */
export function splitLines(text: string): string[] {
  if (text.includes('\0')) throw new Error('binary file');
  const all = text.split(/\r?\n/);
  if (all[all.length - 1] === '') all.pop(); // the final newline does not start another line
  return all;
}

/** Lines `start` to `end` (from 1), or up to the end of the file. Throws with the reason they cannot be shown. */
export function pickLines(all: string[], start: number, end: number): Lines {
  const lines = all.slice(start - 1, end);
  if (lines.length === 0) throw new Error(`no such line: the file has ${all.length}`);
  if (lines.length > MAX_LINES) throw new Error(`too many lines: at most ${MAX_LINES} are shown`);
  return { lines, before: all.slice(0, start - 1).map((line) => line + '\n').join('') };
}
