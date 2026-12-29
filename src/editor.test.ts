import { describe, expect, it, vi } from 'vitest';

// The document store starts loading as soon as it is imported, which needs a browser.
vi.mock('./docs', () => ({ showNotice: () => {} }));

const { parseEditorLink } = await import('./editor');

describe('parseEditorLink', () => {
  it.each([
    ['vscode:src/main.rs', {}],
    ['vscode:src/main.rs#L120', { line: 120 }],
    ['vscode:src/main.rs#120', { line: 120 }],
    ['vscode:src/main.rs#L10-L30', { line: 10, endLine: 30 }],
    ['vscode:src/main.rs#10-30', { line: 10, endLine: 30 }],
    ['vscode:src/main.rs#L30-L10', { line: 10, endLine: 30 }],
    ['vscode:src/main.rs#L0', {}],
    ['vscode:src/main.rs#main', {}],
    ['vscode:src/main.rs#L10-', {}],
  ])('reads %s', (href, lines) => {
    expect(parseEditorLink(href)).toEqual({ file: 'src/main.rs', reserved: false, ...lines });
  });

  it('keeps what follows "?" out of the path', () => {
    expect(parseEditorLink('vscode:a.rs?fn=main#L1')).toEqual({ file: 'a.rs', line: 1, reserved: true });
    expect(parseEditorLink('vscode:a.rs?')).toEqual({ file: 'a.rs', reserved: true });
    expect(parseEditorLink('vscode:a%3Fb%23c.rs#L1')).toEqual({ file: 'a?b#c.rs', line: 1, reserved: false });
  });

  it('reads a hash of the lines', () => {
    expect(parseEditorLink('vscode:a.rs?hash=825601a3756a#L1')).toEqual({ file: 'a.rs', line: 1, hash: '825601a3756a', reserved: false });
    expect(parseEditorLink('vscode:a.rs?hash=#L1')).toEqual({ file: 'a.rs', line: 1, hash: '', reserved: false });
    // Together with an option this version does not know, the link is not embedded.
    expect(parseEditorLink('vscode:a.rs?hash=825601a3756a&fn=main#L1')).toEqual({ file: 'a.rs', line: 1, reserved: true });
  });

  it('decodes the path', () => {
    expect(parseEditorLink('vscode:/w/a%20b.rs')?.file).toBe('/w/a b.rs');
    expect(parseEditorLink('vscode:100%.txt')?.file).toBe('100%.txt'); // not a valid escape
  });

  it.each(['https://example.com/a.rs#L1', 'vscode:', 'vscode:#L1', 'vscode:?a#L1'])('is null for %s', (href) => {
    expect(parseEditorLink(href)).toBeNull();
  });
});
