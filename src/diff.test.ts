import { describe, expect, it } from 'vitest';
import { diffKinds, type DiffKind } from './diff';

const SHORT: Record<DiffKind, string> = { add: '+', del: '-', hunk: '@', meta: 'm', context: '.' };

/** One character per line: + add, - del, @ hunk, m meta, . context. */
const kinds = (...lines: string[]) =>
  diffKinds(lines)
    .map((k) => SHORT[k])
    .join('');

describe('diffKinds', () => {
  it('needs neither a file header nor @@', () => {
    expect(kinds(' a', '-b', '+c')).toBe('.-+');
  });

  it('reads a unified diff', () => {
    expect(
      kinds('diff --git a/x b/x', 'index 12ab..34cd 100644', '--- a/x', '+++ b/x', '@@ -1,2 +1,2 @@ fn', ' a', '-b', '+c'),
    ).toBe('mmmm@.-+');
  });

  it('reads several files without "diff --git" lines', () => {
    expect(
      kinds('--- a/x', '+++ b/x', '@@ -1,2 +1,2 @@', ' a', '-b', '+c', '--- a/y', '+++ b/y', '@@ -1 +1 @@', '-b', '+c'),
    ).toBe('mm@.-+mm@-+');
  });

  it('reads a new file', () => {
    expect(kinds('--- /dev/null', '+++ b/x', '@@ -0,0 +1,2 @@', '+a', '+++ b')).toBe('mm@++');
  });

  describe('lines that look like a file header', () => {
    it.each([
      ['with counts', '@@ -1,1 +1,1 @@'],
      ['with counts left out', '@@ -1 +1 @@'],
    ])('are changes inside a hunk, %s', (_, hunk) => {
      expect(kinds(hunk, '--- old label', '+++ new label')).toBe('@-+');
    });

    it('are changes at the end of a hunk followed by another', () => {
      expect(kinds('@@ -1,2 +1,2 @@', ' a', '--- o', '+++ n', '@@ -9 +9 @@', '-b', '+c')).toBe('@.-+@-+');
    });

    it('are a file header as a pair outside a hunk', () => {
      expect(kinds('--- a/x', '+++ b/x', '-b', '+c')).toBe('mm-+');
      expect(kinds('@@ ... @@', '--- a/x', '+++ b/x')).toBe('@mm'); // no counts to go by
    });

    it('are a change when alone', () => {
      expect(kinds('--- an SQL comment', '-b')).toBe('--');
    });
  });

  it('counts a blank line as context', () => {
    expect(kinds('@@ -1,3 +1,3 @@', '', ' a', '--- o', '+++ n')).toBe('@..-+');
  });

  it('does not count "\\ No newline at end of file"', () => {
    const marker = '\\ No newline at end of file';
    expect(kinds('@@ -1 +1 @@', '--- o', marker, '+++ n', marker, '--- a/y', '+++ b/y')).toBe('@-.+.mm');
  });

  it('starts over at "diff --git" when the counts were too large', () => {
    expect(kinds('@@ -1,9 +1,9 @@', '-b', '+c', 'diff --git a/y b/y', '--- a/y', '+++ b/y')).toBe('@-+mmm');
  });
});
