// GitHub permalinks to lines of a file in a public repository, and fetching those lines.

export interface Permalink {
  /** "owner/repo" */
  repo: string;
  /** Full commit hash. */
  sha: string;
  /** Path within the repository, decoded for display. */
  path: string;
  start: number;
  end: number;
  /** Where the file's content is served; allows cross-origin reads, public repositories only. */
  rawUrl: string;
}

/**
 * Parse "https://github.com/<owner>/<repo>/blob/<sha>/<path>#L10-L20" (or "#L10"). Null for
 * anything else, including links to a branch: those are not permalinks, so the lines they point
 * at move, and a branch name containing "/" cannot be told apart from the path.
 */
export function parsePermalink(href: string): Permalink | null {
  if (!URL.canParse(href)) return null;
  const url = new URL(href);
  if (url.origin !== 'https://github.com') return null;
  const file = /^\/([^/]+\/[^/]+)\/blob\/([0-9a-f]{40})\/(.+)$/i.exec(url.pathname);
  // GitHub also writes columns ("#L10C5-L20C3"); whole lines are shown either way.
  const range = /^#L(\d+)(?:C\d+)?(?:-L(\d+)(?:C\d+)?)?$/.exec(url.hash);
  if (!file || !range) return null;
  const [, repo, sha, path] = file;
  const a = Number(range[1]);
  const b = Number(range[2] ?? range[1]);
  if (a < 1 || b < 1) return null;
  return {
    repo,
    sha,
    path: safeDecode(path),
    start: Math.min(a, b),
    end: Math.max(a, b),
    rawUrl: `https://raw.githubusercontent.com/${repo}/${sha}/${path}`,
  };
}

/**
 * Whether a link was pasted as is (or as `<url>`) rather than written as `[text](url)`.
 * `sourceLength` is the length of the link in the Markdown source, which also tells `[url](url)` apart.
 */
export function isBareLink(text: string, href: string, sourceLength: number): boolean {
  if (sourceLength > text.length + 2) return false; // more than the URL and "<>"
  return safeDecode(text) === safeDecode(href); // the href is percent-encoded by the parser, the text is not
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// Only a few lines are shown, but GitHub serves whole files. Past these limits the link stays a link.
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_LINES = 500;
const FETCH_TIMEOUT_MS = 10_000;
/** Total size of the files kept in memory; the oldest are dropped first. */
const MAX_CACHE_BYTES = 50 * 1024 * 1024;

// A permalink's content never changes, so a file is kept once fetched. Several links to one file
// then share a request, and live reload (every save of the runbook) does not repeat it.
const files = new Map<string, { text: Promise<string>; bytes: number }>();

function fetchFile(rawUrl: string): Promise<string> {
  const cached = files.get(rawUrl);
  if (cached) return cached.text;
  const body = download(rawUrl);
  const file = { text: body.then((b) => b.text), bytes: 0 };
  files.set(rawUrl, file);
  body.then(
    ({ bytes }) => {
      file.bytes = bytes;
      trimCache();
    },
    () => files.delete(rawUrl), // try again the next time the link is shown
  );
  return file.text;
}

function trimCache(): void {
  let total = 0;
  for (const { bytes } of files.values()) total += bytes;
  for (const [url, { bytes }] of files) {
    if (total <= MAX_CACHE_BYTES) return;
    if (bytes === 0) continue; // still loading, or empty
    files.delete(url);
    total -= bytes;
  }
}

/** Fetch a text file, giving up as soon as it turns out to be too large. */
async function download(rawUrl: string): Promise<{ text: string; bytes: number }> {
  const res = await fetch(rawUrl, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), // covers reading the body too
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  // Counted while reading: Content-Length is the compressed size, and may be missing.
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { text: text + decoder.decode(), bytes };
    bytes += value.byteLength;
    if (bytes > MAX_FILE_BYTES) {
      void reader.cancel();
      throw new Error('file too large');
    }
    text += decoder.decode(value, { stream: true });
  }
}

export interface Lines {
  lines: string[];
  /** Everything above them in the file, ending with a newline unless empty. */
  before: string;
}

/** The lines a permalink points at. Rejects if the file cannot be read, is binary, or a limit is exceeded. */
export async function fetchLines({ rawUrl, start, end }: Permalink): Promise<Lines> {
  const text = await fetchFile(rawUrl);
  if (text.includes('\0')) throw new Error('binary file');
  const all = text.split(/\r?\n/);
  if (all[all.length - 1] === '') all.pop(); // the final newline does not start another line
  const lines = all.slice(start - 1, end);
  if (lines.length === 0) throw new Error('no such line');
  if (lines.length > MAX_LINES) throw new Error('too many lines');
  return { lines, before: all.slice(0, start - 1).map((line) => line + '\n').join('') };
}
