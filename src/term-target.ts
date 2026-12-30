// Which terminal a code block is sent to: ```bash {term=observe}

/** The terminal of every block that names none. It is always there and cannot be closed. */
export const MAIN = 'main';

export type Target = { term: string } | { error: string };

const QUOTED = /(^|[\s={,])(?:"[^"]*"|'[^']*')/g;
const BRACES = /\{([^{}]*)(?:\}|$)/g;
// A `term` attribute, well written or not. Outside braces it is one only with a value: the word alone may be any text.
const IN_BRACES = /(?:^|[\s,])term(?![\w-])[^\s,]*/gi;
const OUTSIDE = /(?:^|[\s,}])term\s*[=:]/i;
const VALID = /^[\s,]*term=([A-Za-z0-9_-]{1,24})$/;

/**
 * Read the target from what is written after the opening ```. A `term` that cannot be read is an
 * error and not the main terminal: the command would run in a shell the author did not mean.
 */
export function parseTarget(info: string): Target {
  // Without quoted text, such as a title. A quoted name is left empty by this, which is an error.
  const text = info.replace(QUOTED, '$1');
  const found: string[] = [];
  let unclosed = false;
  const outside = text.replace(BRACES, (group: string, inside: string) => {
    const attempts = inside.match(IN_BRACES) ?? [];
    found.push(...attempts);
    if (attempts.length > 0 && !group.endsWith('}')) unclosed = true;
    return '}';
  });
  if (found.length > 1) return { error: 'more than one term' };
  const name = VALID.exec(found[0] ?? '')?.[1];
  if (name && !unclosed && !OUTSIDE.test(outside)) return { term: name };
  if (found.length === 0 && !OUTSIDE.test(outside)) return { term: MAIN };
  return { error: 'use {term=name}, with letters, digits, - or _' };
}
