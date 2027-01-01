import { beforeEach, describe, expect, it, vi } from 'vitest';

const block = '```bash\necho 1\n```\n';
const ID = '1/1:echo 1\n';
const A = JSON.stringify(['/notes', 'a.md']);

// The files kp2 serves, by folder, and just enough of a browser for docs.ts.
let files: Record<string, Record<string, string>>;
/** While set, answers with a document wait for it, with the text from when they were asked for. */
let held: Promise<void> | null;
let reads: string[];
let send: (name: string, event: string) => Promise<void>;
let docs: typeof import('./docs');
let runs: typeof import('./runs');

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  files = { '/notes': { 'a.md': block, 'b.md': '# B' }, '/other': { 'c.md': '# C' } };
  held = null;
  reads = [];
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
    if (url.pathname === '/api/docs' && !files[dir]) return Response.json({ error: 'not found' }, { status: 404 });
    if (url.pathname === '/api/docs') return Response.json({ dir, names: Object.keys(files[dir]) });
    const name = url.searchParams.get('name') ?? '';
    const text = files[dir][name];
    reads.push(`${dir}/${name}`);
    await held;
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

describe('a document that changes while it is read', () => {
  const hold = () => {
    let release = () => {};
    held = new Promise((r) => (release = r));
    return async () => {
      held = null;
      release();
      await settle();
    };
  };
  const text = (name: string) => docs.getDocsState().contents[name];

  it('is read once more, and never given with the old text', async () => {
    await send('a.md', 'unlink'); // not loaded, but has a Run: read in the background
    const seen = new Set<string | undefined>();
    docs.subscribeDocs(() => seen.add(text('a.md')));
    reads = [];
    const release = hold();
    await write('old');
    await write('newer');
    await write('newest');
    await release();
    expect(text('a.md')).toBe('newest');
    expect([...seen]).toEqual([undefined, 'newest']);
    expect(reads).toEqual(['/notes/a.md', '/notes/a.md']);
    await write('later'); // and the next change is followed as usual
    expect(text('a.md')).toBe('later');
  });

  it('is read once more when it is being opened for the first time', async () => {
    files['/notes']['c.md'] = 'old';
    await send('c.md', 'add');
    const release = hold();
    docs.selectDoc('c.md');
    files['/notes']['c.md'] = 'new';
    await send('c.md', 'change');
    await release();
    expect(text('c.md')).toBe('new');
  });

  it('is read once more when the first read fails', async () => {
    const release = hold();
    delete files['/notes']['a.md'];
    await send('a.md', 'change');
    await write('new');
    await release();
    expect(text('a.md')).toBe('new');
    expect(docs.getDocsState().error).toBeNull();
  });

  it('forgets the Run of a block that was missing only in the old text', async () => {
    const release = hold();
    await write('# No block');
    await write(block);
    await release();
    expect(text('a.md')).toBe(block);
    expect(runs.getLatestRun(A, ID)).toBeNull();
  });

  it('does not get the text read before its folder was opened again', async () => {
    const release = hold();
    await write('old');
    held = null;
    files['/notes']['a.md'] = 'new';
    await docs.openServerDir('/notes', 'a.md');
    await settle();
    expect(text('a.md')).toBe('new');
    await release();
    expect(text('a.md')).toBe('new');
  });

  it('is still loaded when opening another folder fails', async () => {
    files['/notes']['c.md'] = 'text';
    await send('c.md', 'add');
    const release = hold();
    docs.selectDoc('c.md');
    await docs.openServerDir('/missing');
    expect(docs.getDocsState().error).toContain('/missing');
    await release();
    expect(text('c.md')).toBe('text');
  });
});
