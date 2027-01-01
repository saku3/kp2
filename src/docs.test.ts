import { beforeEach, describe, expect, it, vi } from 'vitest';

const block = '```bash\necho 1\n```\n';
const ID = '1/1:echo 1\n';
const A = JSON.stringify(['/notes', 'a.md']);

// The files kp2 serves, by folder, and just enough of a browser for docs.ts.
let files: Record<string, Record<string, string>>;
let send: (name: string, event: string) => Promise<void>;
let docs: typeof import('./docs');
let runs: typeof import('./runs');

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  files = { '/notes': { 'a.md': block, 'b.md': '# B' }, '/other': { 'c.md': '# C' } };
  vi.resetModules();
  vi.stubGlobal('location', { href: 'http://x/?dir=/notes', search: '?dir=/notes' });
  vi.stubGlobal('history', { replaceState: () => {} });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener(type: string, listener: (e: { data: string }) => void) {
        if (type !== 'docs:changed') return;
        send = async (name, event) => {
          listener({ data: JSON.stringify({ dir: '/notes', name, event }) });
          await settle();
        };
      }
    },
  );
  vi.stubGlobal('fetch', async (path: string) => {
    const url = new URL(path, 'http://x');
    const dir = url.searchParams.get('dir') ?? '';
    if (url.pathname === '/api/favorites') return Response.json({ favorites: [], path: '' });
    if (url.pathname === '/api/docs') return Response.json({ dir, names: Object.keys(files[dir]) });
    const text = files[dir][url.searchParams.get('name') ?? ''];
    return text === undefined ? Response.json({ error: 'not found' }, { status: 404 }) : new Response(text);
  });
  docs = await import('./docs');
  runs = await import('./runs'); // the one docs.ts uses, after resetModules
  await settle();
  runs.setLatestRun(A, ID, 1);
  docs.selectDoc('b.md');
  await settle();
});

const write = (text: string) => {
  files['/notes']['a.md'] = text;
  return send('a.md', 'change');
};

describe('Runs of a document that is not shown', () => {
  it('stay when other parts of it are edited', async () => {
    await write(`# More\n\n${block}`);
    expect(docs.getDocsState().contents['a.md']).toContain('# More');
    expect(runs.getLatestRun(A, ID)).toBe(1);
  });

  it('do not come back with a block that was removed', async () => {
    await write('# No block');
    await write(block);
    expect(runs.getLatestRun(A, ID)).toBeNull();
  });

  it('do not come back either when a tool saves by removing and creating the file', async () => {
    await send('a.md', 'unlink'); // created again before the list is read
    expect(runs.getLatestRun(A, ID)).toBe(1);
    files['/notes']['a.md'] = '# No block';
    await send('a.md', 'add');
    await send('a.md', 'unlink');
    files['/notes']['a.md'] = block;
    await send('a.md', 'add');
    expect(runs.getLatestRun(A, ID)).toBeNull();
  });

  it('are forgotten when it is deleted', async () => {
    delete files['/notes']['a.md'];
    await send('a.md', 'unlink');
    expect(runs.getLatestRun(A, ID)).toBeNull();
  });

  it('are forgotten when another folder is opened, and not when the same one is', async () => {
    await docs.openServerDir('/notes');
    expect(runs.getLatestRun(A, ID)).toBe(1);
    await docs.openServerDir('/other');
    expect(runs.getLatestRun(A, ID)).toBeNull();
  });
});
