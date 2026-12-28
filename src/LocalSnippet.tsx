import { useEffect, useRef, useState, type ReactNode } from 'react';
import { parseEditorLink } from './editor';
import type { Token } from './highlight';
import { embedRange, fetchLocalLines } from './local-code';
import { highlightLines, QuotedCode } from './QuotedCode';

type Result = { href: string } & ({ lines: string[]; tokens: Token[][] } | { error: string });

interface Props {
  href: string;
  /** Changes when the runbook is read again or switched, which reads the lines again too. */
  revision: number | undefined;
  /** The link that opens the file in the editor, showing `text`. */
  renderLink: (text?: string) => ReactNode;
}

/**
 * The lines of a workspace file that `<vscode:path#L10-L30>` points at. The link stays while
 * loading; when the lines cannot be read, the reason is shown next to it.
 */
export function LocalSnippet({ href, revision, renderLink }: Props) {
  const [result, setResult] = useState<Result | null>(null);
  const [reloads, setReloads] = useState(0);
  const seenReloads = useRef(0);
  const [reloaded, setReloaded] = useState(false);
  useEffect(() => {
    const range = embedRange(parseEditorLink(href));
    if (!range) return;
    let cancelled = false;
    const show = (next: Result) => {
      if (cancelled) return;
      setResult(next);
      // Say so after a press of Reload: the lines are often the same as before.
      if (seenReloads.current !== reloads) setReloaded(true);
      seenReloads.current = reloads;
    };
    fetchLocalLines(range.file, range.start, range.end).then(
      (found) => show({ href, lines: found.lines, tokens: highlightLines(found, range.file) }),
      (err: unknown) => show({ href, error: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      cancelled = true;
    };
  }, [href, revision, reloads]);
  useEffect(() => {
    if (!reloaded) return;
    const t = setTimeout(() => setReloaded(false), 1200);
    return () => clearTimeout(t);
  }, [reloaded]);

  const range = embedRange(parseEditorLink(href));
  if (!range || result?.href !== href) return <p>{renderLink()}</p>;
  const reload = (
    <button className="btn-reload" title="Read the file again" onClick={() => setReloads((n) => n + 1)} aria-live="polite">
      {reloaded ? 'Reloaded' : 'Reload'}
    </button>
  );
  if ('error' in result) {
    return (
      <div className="snippet-error">
        <div>
          {renderLink()}
          <div className="snippet-error-reason" role="status">
            Cannot show the code: {result.error}
          </div>
        </div>
        <span className="code-actions">{reload}</span>
      </div>
    );
  }
  return <QuotedCode source={renderLink(range.file)} start={range.start} lines={result.lines} tokens={result.tokens} actions={reload} />;
}
