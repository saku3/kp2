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

/** Whether a link shows its own URL, i.e. was pasted as is rather than written as `[text](url)`. */
export function isBareLink(text: string, href: string): boolean {
  return safeDecode(text) === safeDecode(href); // the href is percent-encoded by the parser, the text is not
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// A permalink's content never changes, so each file is fetched once per page load. This also keeps
// live reload (every save of the runbook) from requesting the same files again.
const files = new Map<string, Promise<string>>();

function fetchFile(rawUrl: string): Promise<string> {
  let file = files.get(rawUrl);
  if (!file) {
    file = fetch(rawUrl, { credentials: 'omit', referrerPolicy: 'no-referrer' }).then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    });
    files.set(rawUrl, file);
    file.catch(() => files.delete(rawUrl)); // try again the next time the link is shown
  }
  return file;
}

/** The lines a permalink points at. Rejects if the file cannot be read, is binary or is too short. */
export async function fetchLines({ rawUrl, start, end }: Permalink): Promise<string[]> {
  const text = await fetchFile(rawUrl);
  if (text.includes('\0')) throw new Error('binary file');
  const all = text.split(/\r?\n/);
  if (all[all.length - 1] === '') all.pop(); // the final newline does not start another line
  const lines = all.slice(start - 1, end);
  if (lines.length === 0) throw new Error('no such line');
  return lines;
}
