// Which terminal a code block is sent to: ```bash {term=observe}

/** The terminal of every block that names none. It is always there and cannot be closed. */
export const MAIN = 'main';

export type Target = { term: string } | { error: string };

const QUOTED = /(^|[\s={,])(?:"[^"]*"|'[^']*')/g;
// A `term` attribute, well written or not. Outside braces it is one only with a value: the word alone may be any text.
const IN_BRACES = /(?:^|[\s,{}"])term(?![\w-])[^\s,]*/gi;
const OUTSIDE = /(?:^|[\s,}"])term\s*[=:]/i;
const VALID = /^[\s,]*term=([A-Za-z0-9_-]{1,24})$/;

/** What each outermost {...} holds, with any braces inside it, and the text around them, with a } for each. */
function splitBraces(text: string): { groups: { inside: string; closed: boolean }[]; outside: string } {
  const groups: { inside: string; closed: boolean }[] = [];
  let outside = '';
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{' && depth++ === 0) start = i + 1;
    else if (text[i] === '}' && depth > 0 && --depth === 0) groups.push({ inside: text.slice(start, i), closed: true });
    if (depth === 0) outside += text[i];
  }
  if (depth > 0) groups.push({ inside: text.slice(start), closed: false });
  return { groups, outside };
}

/**
 * Read the target from what is written after the opening ```. A `term` that cannot be read is an
 * error and not the main terminal: the command would run in a shell the author did not mean.
 */
export function parseTarget(info: string): Target {
  // Without what is in quotes, such as a title. The quotes stay, so a name with any is an error.
  const text = info.replace(QUOTED, '$1""');
  const { groups, outside } = splitBraces(text);
  const found: string[] = [];
  let malformed = OUTSIDE.test(outside);
  for (const { inside, closed } of groups) {
    const attempts = inside.match(IN_BRACES) ?? [];
    found.push(...attempts);
    // Braces in braces, such as {term={{NAME}}}: values are not filled in here.
    if (attempts.length > 0 && (!closed || /[{}]/.test(inside))) malformed = true;
  }
  if (found.length > 1) return { error: 'more than one term' };
  const name = VALID.exec(found[0] ?? '')?.[1];
  if (name && !malformed) return { term: name };
  if (found.length === 0 && !malformed) return { term: MAIN };
  return { error: 'use {term=name}, with letters, digits, - or _' };
}
