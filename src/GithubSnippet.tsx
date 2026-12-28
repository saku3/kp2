import { useEffect, useState, type ReactNode } from 'react';
import { fetchLines, parsePermalink } from './github';
import type { Token } from './highlight';
import { highlightLines, QuotedCode } from './QuotedCode';

/**
 * The lines a GitHub permalink points at. Shows `fallback` (the plain link) while loading and when
 * the lines cannot be fetched: offline, a private repository, a missing file.
 */
export function GithubSnippet({ href, fallback }: { href: string; fallback: ReactNode }) {
  const [loaded, setLoaded] = useState<{ href: string; lines: string[]; tokens: Token[][] } | null>(null);
  useEffect(() => {
    const link = parsePermalink(href);
    if (!link) return;
    let cancelled = false;
    fetchLines(link).then(
      (found) => {
        if (!cancelled) setLoaded({ href, lines: found.lines, tokens: highlightLines(found, link.path) });
      },
      () => {}, // the fallback stays
    );
    return () => {
      cancelled = true;
    };
  }, [href]);

  const link = parsePermalink(href);
  if (!link || loaded?.href !== href) return fallback;
  return (
    <QuotedCode
      source={
        <a href={href} target="_blank" rel="noopener noreferrer" title={href}>
          {link.repo}/{link.path}
        </a>
      }
      note={`@ ${link.sha.slice(0, 7)}`}
      start={link.start}
      lines={loaded.lines}
      tokens={loaded.tokens}
    />
  );
}
