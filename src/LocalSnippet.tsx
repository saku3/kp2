import { useEffect, useRef, useState, type ReactNode } from 'react';
import { parseEditorLink } from './editor';
import type { Token } from './highlight';
import { embedRange, fetchLocalLines, linkToLines, type EmbedRange, type LocalLines } from './local-code';
import { highlightLines, QuotedCode } from './QuotedCode';

type Result = { href: string } & ({ found: LocalLines; tokens: Token[][] } | { error: string });

interface Props {
  href: string;
  /** The link as the runbook has it; the parser may have percent-encoded `href`. */
  written: string;
  /** Changes when the runbook is read again or switched, which reads the lines again too. */
  revision: number | undefined;
  /** The link that opens the file in the editor, showing `text`, or one to other lines (`href`). */
  renderLink: (text?: string, href?: string) => ReactNode;
}

/**
 * The lines of a workspace file that `<vscode:path#L10-L30>` points at. The link stays while
 * loading; when the lines cannot be read, the reason is shown next to it. With a `?hash=…` in the
 * link, it says when the lines have moved or changed.
 */
export function LocalSnippet({ href, written, revision, renderLink }: Props) {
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
    fetchLocalLines(range).then(
      (found) => show({ href, found, tokens: highlightLines(found, range.file) }),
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
  const { found, tokens } = result;
  const count = found.lines.length;
  return (
    <QuotedCode
      source={renderLink(range.file, linkToLines(href, found.start, count, null))}
      start={found.start}
      lines={found.lines}
      tokens={tokens}
      notice={<CheckNotice range={range} found={found} linkToOld={(text) => renderLink(text, href)} />}
      actions={
        <>
          {reload}
          {found.hash !== null && <CopyLink link={`<${linkToLines(written, found.start, count, found.hash)}>`} />}
        </>
      }
    />
  );
}

/** Says how the lines differ from what the link's hash was taken of; nothing when they do not. */
function CheckNotice({ range, found, linkToOld }: { range: EmbedRange; found: LocalLines; linkToOld: (text: string) => ReactNode }) {
  const { check } = found;
  if (check === null || check === 'same') return null;
  if (check === 'changed') {
    return (
      <div className="quoted-notice quoted-changed" role="status">
        The code has changed since this link was made. Check that the text and the lines still fit, then update the link with Copy link.
      </div>
    );
  }
  if (check === 'moved') {
    // Not "moved": the same code may have been in both places when the link was made, and only the
    // one it meant was edited. The hash cannot tell.
    const from = range.end > range.start ? `L${range.start}-L${range.end}` : `L${range.start}`;
    return (
      <div className="quoted-notice" role="status">
        This code is no longer at {linkToOld(from)}, but the same code is here. If this is the part the text is about, update the link with
        Copy link.
      </div>
    );
  }
  return (
    <div className="quoted-notice" role="status">
      Cannot tell whether the code has changed: {check.unchecked}.
    </div>
  );
}

/** Copies the link to the lines shown, with their hash, for pasting into the runbook. */
function CopyLink({ link }: { link: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const t = setTimeout(() => setState('idle'), 1200);
    return () => clearTimeout(t);
  }, [state]);
  const copy = () => {
    navigator.clipboard.writeText(link).then(
      () => setState('copied'),
      () => setState('failed'),
    );
  };
  return (
    <button
      className="btn-copy-link"
      title="Copy a link to these lines that notices when they change, to paste into the runbook"
      onClick={copy}
      aria-live="polite"
    >
      {{ idle: 'Copy link', copied: 'Copied', failed: 'Copy failed' }[state]}
    </button>
  );
}
