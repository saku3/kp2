import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchLines, isBareLink, parsePermalink } from './github';

const SHA = '0123456789abcdef0123456789abcdef01234567';
const BLOB = `https://github.com/o/r/blob/${SHA}`;

describe('parsePermalink', () => {
  it('reads the file and the range', () => {
    expect(parsePermalink(`${BLOB}/src/a%20b.rs#L10-L20`)).toEqual({
      repo: 'o/r',
      sha: SHA,
      path: 'src/a b.rs',
      start: 10,
      end: 20,
      rawUrl: `https://raw.githubusercontent.com/o/r/${SHA}/src/a%20b.rs`,
    });
  });

  it.each([
    ['#L10', 10, 10],
    ['#L20-L10', 10, 20],
    ['#L10C5-L20C3', 10, 20],
  ])('reads the range %s', (hash, start, end) => {
    expect(parsePermalink(`${BLOB}/a.rs${hash}`)).toMatchObject({ start, end });
  });

  it.each([
    'https://github.com/o/r/blob/main/a.rs#L1', // a branch moves
    `${BLOB}/a.rs`,
    `${BLOB}/a.rs#L0`,
    `${BLOB}/a.rs#readme`,
    `https://github.com.example.com/o/r/blob/${SHA}/a.rs#L1`,
    `http://github.com/o/r/blob/${SHA}/a.rs#L1`,
    'not a url',
  ])('is null for %s', (href) => {
    expect(parsePermalink(href)).toBeNull();
  });
});

it('isBareLink tells a pasted URL from a written link', () => {
  const url = 'https://github.com/o/r';
  expect(isBareLink(url, url, url.length)).toBe(true);
  expect(isBareLink(url, url, url.length + 2)).toBe(true); // <url>
  expect(isBareLink(url, url, `[${url}](${url})`.length)).toBe(false);
  expect(isBareLink('text', url, 4)).toBe(false);
});

describe('fetchLines', () => {
  afterEach(() => vi.unstubAllGlobals());

  // Files are cached by URL, so every test uses its own.
  let n = 0;
  const serve = (body: BodyInit, status = 200) => {
    const fetch = vi.fn(async () => new Response(body, { status }));
    vi.stubGlobal('fetch', fetch);
    const file = `${BLOB}/file${++n}.txt`;
    return { fetch, lines: (hash: string) => fetchLines(parsePermalink(file + hash)!) };
  };

  it('returns the lines and the text above them', async () => {
    const { lines } = serve('a\r\nb\nc\nd\n');
    expect(await lines('#L3-L4')).toEqual({ lines: ['c', 'd'], before: 'a\nb\n' });
    expect(await lines('#L1')).toEqual({ lines: ['a'], before: '' });
  });

  it('stops at the end of the file', async () => {
    const { lines } = serve('a\nb\n');
    expect((await lines('#L2-L9')).lines).toEqual(['b']);
    await expect(lines('#L3')).rejects.toThrow('no such line');
  });

  it('fetches a file once, without credentials', async () => {
    const { fetch, lines } = serve('a\nb\n');
    await Promise.all([lines('#L1'), lines('#L2')]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/raw\.githubusercontent\.com\//),
      expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' }),
    );
  });

  it('tries again after a failure', async () => {
    const { fetch, lines } = serve('', 404);
    await expect(lines('#L1')).rejects.toThrow('HTTP 404');
    await expect(lines('#L1')).rejects.toThrow('HTTP 404');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('rejects binary files, long ranges and large files', async () => {
    await expect(serve('a\0b').lines('#L1')).rejects.toThrow('binary file');
    const long = serve('x\n'.repeat(501));
    await expect(long.lines('#L1-L501')).rejects.toThrow('too many lines');
    expect((await long.lines('#L1-L500')).lines).toHaveLength(500);
    await expect(serve(new Uint8Array(5 * 1024 * 1024 + 1).fill(97)).lines('#L1')).rejects.toThrow('file too large');
  });
});
