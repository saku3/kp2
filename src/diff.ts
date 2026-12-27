// Line kinds of a ```diff block, for colouring it as GitHub does.

export type DiffKind = 'add' | 'del' | 'hunk' | 'meta' | 'context';

/**
 * The kind of each line, in order. Runbooks often show only the changed lines, so neither a file
 * header nor `@@` is required.
 *
 * `--- old` followed by `+++ new` is either a file header or a changed line whose text starts with
 * `-- ` / `++ `. The line counts in `@@ -1,3 +1,4 @@` tell them apart: until that many lines have
 * passed, it is a change. Without counts, such a pair is taken as a file header, and a `--- text`
 * on its own (a removed SQL comment, for example) as a removed line.
 */
export function diffKinds(lines: string[]): DiffKind[] {
  // Lines of the current hunk still to come, in the old and the new file.
  let oldLeft = 0;
  let newLeft = 0;
  return lines.map((line, i) => {
    if (line.startsWith('@@')) {
      const counts = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
      oldLeft = counts ? Number(counts[1] ?? 1) : 0; // "-5" is short for "-5,1"
      newLeft = counts ? Number(counts[2] ?? 1) : 0;
      return 'hunk';
    }
    if (/^(diff --git |index [0-9a-f]+\.\.[0-9a-f]+)/.test(line)) {
      oldLeft = newLeft = 0;
      return 'meta';
    }
    if (oldLeft <= 0 && newLeft <= 0) {
      if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) return 'meta';
      if (line.startsWith('+++ ') && lines[i - 1]?.startsWith('--- ')) return 'meta';
    }
    if (line.startsWith('+')) {
      newLeft--;
      return 'add';
    }
    if (line.startsWith('-')) {
      oldLeft--;
      return 'del';
    }
    if (!line.startsWith('\\')) {
      // Not for "\ No newline at end of file", which is not a line of either file.
      oldLeft--;
      newLeft--;
    }
    return 'context';
  });
}
