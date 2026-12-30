// Which terminal a code block is sent to: ```bash {term=observe}

/** The terminal of every block that names none. It is always there and cannot be closed. */
export const MAIN = 'main';

export type Target = { term: string } | { error: string };

// A `term` attribute, well written or not: at the start of the word it is in.
const ATTEMPT = /(?:^|[\s{,])term\s*=/g;
const TERM = /\{(?:[^{}]*[\s,])?term=([A-Za-z0-9_-]{1,24})(?=[\s,}])[^{}]*\}/;

/**
 * Read the target from what is written after the opening ```. A `term` that cannot be read is an
 * error and not the main terminal: the command would run in a shell the author did not mean.
 */
export function parseTarget(info: string): Target {
  const attempts = info.match(ATTEMPT)?.length ?? 0;
  if (attempts === 0) return { term: MAIN };
  if (attempts > 1) return { error: 'more than one term' };
  const name = TERM.exec(info)?.[1];
  return name ? { term: name } : { error: 'write it as {term=name}: up to 24 letters, digits, - and _' };
}
