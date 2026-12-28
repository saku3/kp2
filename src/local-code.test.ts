import { afterEach, describe, expect, it, vi } from 'vitest';
import { embedRange, fetchLocalLines } from './local-code';

it('embedRange embeds only links with lines and nothing reserved', () => {
  const file = 'a.rs';
  expect(embedRange({ file, line: 3, endLine: 5, reserved: false })).toEqual({ file, start: 3, end: 5 });
  expect(embedRange({ file, line: 3, reserved: false })).toEqual({ file, start: 3, end: 3 });
  expect(embedRange({ file, reserved: false })).toBeNull();
  expect(embedRange({ file, line: 3, reserved: true })).toBeNull();
  expect(embedRange(null)).toBeNull();
});

describe('fetchLocalLines', () => {
  afterEach(() => vi.unstubAllGlobals());

  const serve = (body: string, status = 200) => {
    const fetch = vi.fn(async (_url: string) => new Response(body, { status }));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };

  it('reads the file again every time', async () => {
    const fetch = serve('a\nb\nc\n');
    expect(await fetchLocalLines('src/a b&c.rs', 2, 3)).toEqual({ lines: ['b', 'c'], before: 'a\n' });
    await fetchLocalLines('src/a b&c.rs', 2, 3);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][0]).toBe('/api/code?file=src%2Fa%20b%26c.rs');
  });

  it('rejects with the reason', async () => {
    serve('{"error":"Not found: /w/a.rs"}', 404);
    await expect(fetchLocalLines('a.rs', 1, 1)).rejects.toThrow('Not found: /w/a.rs');
    serve('kp2: not signed in', 401);
    await expect(fetchLocalLines('a.rs', 1, 1)).rejects.toThrow('HTTP 401');
    serve('a\n');
    await expect(fetchLocalLines('a.rs', 2, 2)).rejects.toThrow('no such line');
  });
});
