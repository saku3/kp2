import type { Token } from './highlight';

/** Highlighted code (highlight.ts); the colours are in styles.css. */
export function Tokens({ tokens }: { tokens: Token[] }) {
  return tokens.map(({ text, kind }, i) =>
    kind === 'plain' ? (
      text
    ) : (
      <span key={i} className={`tok-${kind}`}>
        {text}
      </span>
    ),
  );
}
