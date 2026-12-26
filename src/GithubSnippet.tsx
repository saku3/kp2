import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { fetchLines, parsePermalink } from './github';

/**
 * The lines a GitHub permalink points at. Shows `fallback` (the plain link) while loading and when
 * the lines cannot be fetched: offline, a private repository, a missing file.
 *
 * Quoted code is for reading, so there is only Copy: no Insert / Run even for a shell script, and
 * `{{NAME}}` in it is not a placeholder.
 */
export function GithubSnippet({ href, fallback }: { href: string; fallback: ReactNode }) {
  const [loaded, setLoaded] = useState<{ href: string; lines: string[] } | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const link = parsePermalink(href);
    if (!link) return;
    let cancelled = false;
    fetchLines(link).then(
      (lines) => {
        if (!cancelled) setLoaded({ href, lines });
      },
      () => {}, // the fallback stays
    );
    return () => {
      cancelled = true;
    };
  }, [href]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(t);
  }, [copied]);

  const link = parsePermalink(href);
  if (!link || loaded?.href !== href) return fallback;
  const { lines } = loaded;
  const last = link.start + lines.length - 1; // the range may go past the end of the file
  const copy = () => {
    void navigator.clipboard.writeText(lines.join('\n')).then(() => setCopied(true));
  };
  return (
    <div className="code-block github-snippet">
      <div className="code-block-bar">
        <span className="github-snippet-source">
          <a href={href} target="_blank" rel="noopener noreferrer" title={href}>
            {link.repo}/{link.path}
          </a>
          <span>
            {last > link.start ? `L${link.start}-L${last}` : `L${link.start}`} @ {link.sha.slice(0, 7)}
          </span>
        </span>
        <span className="code-actions">
          <button className="btn-copy" title="Copy to clipboard" onClick={copy} aria-live="polite">
            {copied ? 'Copied' : 'Copy'}
          </button>
        </span>
      </div>
      <pre style={{ '--line-digits': `${String(last).length}ch` } as CSSProperties}>
        <code>
          {lines.map((line, i) => (
            // The number is drawn by CSS from data-line, so selecting the code does not select it.
            <span key={i} className="github-line" data-line={link.start + i}>
              {line + '\n'}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}
