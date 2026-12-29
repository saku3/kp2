import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { fileLanguage, highlight, MAX_HIGHLIGHT_CHARS, sliceTokens, tokenLines, type Token } from './highlight';
import type { Lines } from './lines';
import { Tokens } from './Tokens';

/**
 * Highlight the quoted lines, one token list per line. The grammar reads the file from its top, so
 * lines that start in the middle of a comment or a string get the right colours; in a file too long
 * for that, only the quoted lines are read.
 */
export function highlightLines({ lines, before }: Lines, path: string): Token[][] {
  const language = fileLanguage(path);
  const quoted = lines.join('\n');
  if (before.length + quoted.length > MAX_HIGHLIGHT_CHARS) return tokenLines(highlight(quoted, language));
  const all = before + quoted;
  return tokenLines(sliceTokens(highlight(all, language), before.length, all.length));
}

interface Props {
  /** Link to the file. */
  source: ReactNode;
  /** Shown after the line numbers, e.g. the commit. */
  note?: string;
  /** Number of the first line. */
  start: number;
  lines: string[];
  tokens: Token[][];
  /** A message above the code. */
  notice?: ReactNode;
  /** Buttons besides Copy. */
  actions?: ReactNode;
}

/**
 * Numbered lines of a file. Quoted code is for reading, so there is no Insert / Run even for a
 * shell script, and `{{NAME}}` in it is not a placeholder.
 */
export function QuotedCode({ source, note, start, lines, tokens, notice, actions }: Props) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = () => {
    void navigator.clipboard.writeText(lines.join('\n')).then(() => setCopied(true));
  };
  const last = start + lines.length - 1; // the range may go past the end of the file
  return (
    <div className="code-block quoted-code">
      <div className="code-block-bar">
        <span className="quoted-source">
          {source}
          <span>
            {last > start ? `L${start}-L${last}` : `L${start}`}
            {note && ` ${note}`}
          </span>
        </span>
        <span className="code-actions">
          {actions}
          <button className="btn-copy" title="Copy to clipboard" onClick={copy} aria-live="polite">
            {copied ? 'Copied' : 'Copy'}
          </button>
        </span>
      </div>
      {notice}
      <pre style={{ '--line-digits': `${String(last).length}ch` } as CSSProperties}>
        <code>
          {tokens.map((line, i) => (
            // The number is drawn by CSS from data-line, so selecting the code does not select it.
            <span key={i} className="quoted-line" data-line={start + i}>
              <Tokens tokens={line} />
              {'\n'}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}
