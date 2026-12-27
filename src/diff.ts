// Line kinds of a ```diff block, for colouring it as GitHub does.

export type DiffKind = 'add' | 'del' | 'hunk' | 'meta' | 'context';

/**
 * The kind of each line, in order. Runbooks often show only the changed lines, so neither a file
 * header nor `@@` is required.
 *
 * `--- a/file` and `+++ b/file` count as a file header only as a pair: on its own, `--- text` is a
 * removed line that starts with `-- ` (an SQL comment, for example).
 */
export function diffKinds(lines: string[]): DiffKind[] {
  return lines.map((line, i) => {
    if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) return 'meta';
    if (line.startsWith('+++ ') && lines[i - 1]?.startsWith('--- ')) return 'meta';
    if (/^(diff --git |index [0-9a-f]+\.\.[0-9a-f]+)/.test(line)) return 'meta';
    if (line.startsWith('@@')) return 'hunk';
    if (line.startsWith('+')) return 'add';
    if (line.startsWith('-')) return 'del';
    return 'context';
  });
}
