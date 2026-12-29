import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashLines } from './code-hash';
import { embedRange, fetchLocalLines, linkToLines } from './local-code';

it('embedRange embeds only links with lines and nothing reserved', () => {
  const file = 'a.rs';
  expect(embedRange({ file, line: 3, endLine: 5, reserved: false })).toEqual({ file, start: 3, end: 5 });
  expect(embedRange({ file, line: 3, reserved: false })).toEqual({ file, start: 3, end: 3 });
  expect(embedRange({ file, reserved: false })).toBeNull();
  expect(embedRange({ file, line: 3, reserved: true })).toBeNull();
  expect(embedRange({ file, line: 3, hash: 'x', reserved: false })).toEqual({ file, start: 3, end: 3, hash: 'x' });
  expect(embedRange(null)).toBeNull();
});

it('linkToLines keeps the path as written and replaces the rest', () => {
  expect(linkToLines('vscode:src/日本%20語.rs#L1-L2', 5, 3, 'abc')).toBe('vscode:src/日本%20語.rs?hash=abc#L5-L7');
  expect(linkToLines('vscode:a.rs?hash=old#10', 4, 1, 'new')).toBe('vscode:a.rs?hash=new#L4');
  expect(linkToLines('vscode:a.rs?hash=old#L10', 4, 1, null)).toBe('vscode:a.rs#L4');
});

describe('fetchLocalLines', () => {
  afterEach(() => vi.unstubAllGlobals());

  const serve = (body: BodyInit, status = 200) => {
    const fetch = vi.fn(async (_url: string) => new Response(body, { status }));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };

  it('reads the file again every time', async () => {
    const fetch = serve('a\nb\nc\n');
    expect(await fetchLocalLines({ file: 'src/a b&c.rs', start: 2, end: 3 })).toMatchObject({ lines: ['b', 'c'], before: 'a\n', start: 2, check: null });
    await fetchLocalLines({ file: 'src/a b&c.rs', start: 2, end: 3 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][0]).toBe('/api/code?file=src%2Fa%20b%26c.rs');
  });

  it('refuses lines that are not UTF-8, but not the rest of the file', async () => {
    serve(new Uint8Array([0x61, 0x0a, 0xe9, 0x0a, 0x62, 0x0a])); // "a", "é" in Latin-1, "b"
    await expect(fetchLocalLines({ file: 'a.c', start: 1, end: 2 })).rejects.toThrow('not UTF-8 text');
    expect((await fetchLocalLines({ file: 'a.c', start: 3, end: 3 })).lines).toEqual(['b']);
    serve('\uFFFD é 日本語\n'); // U+FFFD written in a valid file
    expect((await fetchLocalLines({ file: 'a.c', start: 1, end: 1 })).lines).toEqual(['\uFFFD é 日本語']);
  });

  it('rejects with the reason', async () => {
    serve('{"error":"Not found: /w/a.rs"}', 404);
    await expect(fetchLocalLines({ file: 'a.rs', start: 1, end: 1 })).rejects.toThrow('Not found: /w/a.rs');
    serve('kp2: not signed in', 401);
    await expect(fetchLocalLines({ file: 'a.rs', start: 1, end: 1 })).rejects.toThrow('HTTP 401');
    serve('a\n');
    await expect(fetchLocalLines({ file: 'a.rs', start: 2, end: 2 })).rejects.toThrow('no such line');
  });

  describe('with a hash', () => {
    const read = async (body: BodyInit, hash: string, start = 2, end = 3) => {
      serve(body);
      return fetchLocalLines({ file: 'a.rs', start, end, hash });
    };

    it('tells the same, moved and changed lines apart', async () => {
      const hash = await hashLines(['b', 'c']);
      expect(await read('a\nb\nc\n', hash)).toMatchObject({ check: 'same', start: 2, hash });
      expect(await read('a\r\nb\r\nc', hash.toUpperCase())).toMatchObject({ check: 'same', start: 2, hash });
      expect(await read('a\nx\ny\nb\nc\n', hash)).toMatchObject({ check: 'moved', start: 4, lines: ['b', 'c'], before: 'a\nx\ny\n', hash });
      const changed = await read('a\nb \nc\n', hash);
      expect(changed).toMatchObject({ check: 'changed', start: 2, lines: ['b ', 'c'] });
      expect(changed.hash).toBe(await hashLines(['b ', 'c']));
    });

    it('does not guess between several places', async () => {
      const hash = await hashLines(['b', 'c']);
      expect(await read('b\nc\nx\nb\nc\n', hash)).toMatchObject({ check: 'changed', lines: ['c', 'x'] });
      expect(await read('b\nc\nb\nc\n', hash, 3, 4)).toMatchObject({ check: 'same', start: 3 });
    });

    it('cannot tell a move from a copy that was there all along', async () => {
      // Line 2 was edited; line 5 always had the same code. The page asks the reader to check.
      const body = 'fn foo() {\n  Err(e)\n}\nfn bar() {\n  Ok(())\n}\n';
      expect(await read(body, await hashLines(['  Ok(())']), 2, 2)).toMatchObject({ check: 'moved', start: 5 });
    });

    it('finds lines above when the file got shorter', async () => {
      expect(await read('b\nc\n', await hashLines(['b', 'c']), 8, 9)).toMatchObject({ check: 'moved', start: 1 });
      await expect(read('a\nc\n', await hashLines(['b', 'c']), 8, 9)).rejects.toThrow('no such line');
    });

    it('shows the lines when it cannot compare', async () => {
      expect(await read('a\nb\nc\n', 'main')).toMatchObject({ lines: ['b', 'c'], check: { unchecked: 'the hash in the link is not valid' } });
      vi.stubGlobal('crypto', {}); // a page on plain http
      const found = await read('a\nb\nc\n', '825601a3756a');
      expect(found).toMatchObject({ lines: ['b', 'c'], hash: null, check: { unchecked: expect.stringContaining('https') } });
    });
  });
});
