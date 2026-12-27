// Syntax highlighting: splits code into tokens, each with the kind that decides its colour.
// The text itself is never changed, so what a block shows is still what Copy and Run send.
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import protobuf from 'highlight.js/lib/languages/protobuf';
import { common, createLowlight } from 'lowlight';
import { PLACEHOLDER } from './vars';

export type TokenKind = 'comment' | 'keyword' | 'string' | 'constant' | 'type' | 'function' | 'tag' | 'plain';

export interface Token {
  text: string;
  kind: TokenKind;
}

const lowlight = createLowlight({ ...common, dockerfile, protobuf });

/** Longer code is shown without colours: highlighting runs on the page's main thread. */
export const MAX_HIGHLIGHT_CHARS = 200_000;

// highlight.js scopes to our kinds. A scope that is not listed takes the kind of the one around it.
const KINDS: Record<string, TokenKind> = {
  comment: 'comment',
  quote: 'comment',
  keyword: 'keyword',
  doctag: 'keyword',
  string: 'string',
  regexp: 'string',
  number: 'constant',
  literal: 'constant',
  symbol: 'constant',
  variable: 'constant',
  'template-variable': 'constant',
  attr: 'constant',
  attribute: 'constant',
  meta: 'constant',
  type: 'type',
  built_in: 'type',
  title: 'function',
  section: 'function',
  name: 'tag',
  'selector-tag': 'tag',
  subst: 'plain', // code inside a string, such as `${...}`
};

/** The highlight.js language for the word after ``` in a runbook; null if it is not known. */
export function fenceLanguage(lang: string): string | null {
  // To highlight.js "shell" is a session with prompts; in a runbook it is a script, like "bash".
  if (lang === 'shell') return 'bash';
  // Its lines are not code in one language, and a partly coloured diff is harder to read.
  if (lang === 'diff' || lang === 'patch') return null;
  return lang && lowlight.registered(lang) ? lang : null;
}

/** The highlight.js language for a file, from its name ("Makefile") or its extension. */
export function fileLanguage(path: string): string | null {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  if (lowlight.registered(name)) return name;
  const dot = name.lastIndexOf('.');
  return dot === -1 ? null : fenceLanguage(name.slice(dot + 1));
}

interface Node {
  type: string;
  value?: string;
  properties?: { className?: unknown };
  children?: Node[];
}

/** Split code into tokens; a single plain token when the language is null or the code is too long. */
export function highlight(code: string, language: string | null): Token[] {
  const plain: Token[] = [{ text: code, kind: 'plain' }];
  if (language === null || code.length > MAX_HIGHLIGHT_CHARS) return plain;
  const tokens: Token[] = [];
  const walk = (node: Node, kind: TokenKind, parent = '') => {
    if (node.type === 'text') {
      tokens.push({ text: node.value ?? '', kind });
      return;
    }
    let own = kind;
    let name = '';
    if (Array.isArray(node.properties?.className)) {
      const [scope, sub] = node.properties.className.map(String);
      name = scope.replace(/^hljs-/, '');
      if (name === 'title' && sub === 'class_') own = 'type';
      // JSON's true / false / null are a keyword inside a literal; they are values, not keywords.
      else if (name !== 'keyword' || parent !== 'literal') own = KINDS[name] ?? kind;
    }
    for (const child of node.children ?? []) walk(child, own, name);
  };
  try {
    walk(lowlight.highlight(language, code) as Node, 'plain');
  } catch {
    return plain; // a grammar failed; the code matters more than its colours
  }
  return tokens;
}

/**
 * Highlight code that may contain `{{NAME}}`. The braces would be read as syntax, so the grammar
 * sees an identifier of the same length instead, and the original text is put back by position.
 */
export function highlightWithPlaceholders(code: string, language: string | null): Token[] {
  let at = 0;
  return highlight(code.replace(PLACEHOLDER, '__$1__'), language).map(({ text, kind }) => {
    const original = code.slice(at, at + text.length);
    at += text.length;
    return { text: original, kind };
  });
}

/** The tokens covering code[start, end), cut at both ends. */
export function sliceTokens(tokens: Token[], start: number, end: number): Token[] {
  const out: Token[] = [];
  let at = 0;
  for (const { text, kind } of tokens) {
    const part = text.slice(Math.max(start - at, 0), Math.max(end - at, 0));
    if (part) out.push({ text: part, kind });
    at += text.length;
  }
  return out;
}

/** Split tokens at newlines, which are dropped: a comment or string over several lines becomes one token per line. */
export function tokenLines(tokens: Token[]): Token[][] {
  const lines: Token[][] = [[]];
  for (const { text, kind } of tokens) {
    text.split('\n').forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ text: part, kind });
    });
  }
  return lines;
}
