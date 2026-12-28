import { describe, expect, it } from 'vitest';
import {
  fenceLanguage,
  fileLanguage,
  highlight,
  highlightWithPlaceholders,
  MAX_HIGHLIGHT_CHARS,
  sliceTokens,
  tokenLines,
  type Token,
} from './highlight';

const textOf = (tokens: Token[]) => tokens.map((t) => t.text).join('');
const kindOf = (tokens: Token[], text: string) => tokens.find((t) => t.text.includes(text))?.kind;

const SAMPLES: Record<string, string> = {
  bash: '# list\nfor i in 1 2; do echo "n $i" | grep \'n\'; done\n',
  rust: '/// Doc\n#[derive(Debug)]\npub fn f<T>(x: &str) -> u32 { println!("{x}"); 42 } // é 日本語 🦀\n',
  go: 'package main\n\nfunc main() { s := `raw\nstring`; _ = s }\n',
  c: '#include <stdio.h>\n/* a\n * b */\nint main(void) { return 0; }\n',
  json: '{ "a": [1, true, null], "b": "<&>" }\n',
  yaml: 'a: 1 # c\nb:\n  - "x"\n',
  toml: '[package]\nname = "x"\n',
  dockerfile: 'FROM busybox\nRUN echo hi\n',
  protobuf: 'message A { string b = 1; }\n',
};

describe('language names', () => {
  it.each(Object.keys(SAMPLES))('knows %s', (lang) => {
    expect(fenceLanguage(lang)).toBe(lang);
  });

  it('knows aliases, and names with symbols', () => {
    for (const lang of ['rs', 'yml', 'sh', 'proto', 'c++', 'c#']) expect(fenceLanguage(lang), lang).not.toBeNull();
  });

  it('reads shell as a script, not a session', () => {
    expect(fenceLanguage('shell')).toBe('bash');
  });

  it('leaves out diff, no language and unknown ones', () => {
    for (const lang of ['diff', '', 'no-such-language']) expect(fenceLanguage(lang), lang).toBeNull();
  });

  it('goes by the file name or its extension', () => {
    expect(fileLanguage('src/main.rs')).toBe('rs');
    expect(fileLanguage('tools/Makefile')).toBe('makefile');
    expect(fileLanguage('a.rs/LICENSE')).toBeNull();
    expect(fileLanguage('x.unknown')).toBeNull();
  });
});

describe('highlight', () => {
  it.each(Object.entries(SAMPLES))('never changes the text: %s', (lang, code) => {
    const tokens = highlight(code, lang);
    expect(tokens.length).toBeGreaterThan(1);
    expect(textOf(tokens)).toBe(code);
    expect(tokenLines(tokens).map(textOf).join('\n')).toBe(code);
  });

  it('gives tokens their kinds', () => {
    const tokens = highlight('fn main() { let s = "text"; } // note', 'rust');
    expect(kindOf(tokens, 'fn')).toBe('keyword');
    expect(kindOf(tokens, 'main')).toBe('function');
    expect(kindOf(tokens, 'text')).toBe('string');
    expect(kindOf(tokens, 'note')).toBe('comment');
  });

  it('tells a JSON literal from a keyword', () => {
    expect(kindOf(highlight('{ "a": true }', 'json'), 'true')).toBe('constant');
    expect(kindOf(highlight('#include <stdio.h>', 'c'), 'include')).toBe('keyword');
  });

  it('is one plain token without a language or over the limit', () => {
    expect(highlight('let x', null)).toEqual([{ text: 'let x', kind: 'plain' }]);
    expect(highlight('1'.repeat(MAX_HIGHLIGHT_CHARS + 1), 'rust')).toHaveLength(1);
  });
});

describe('highlightWithPlaceholders', () => {
  it.each([
    ['bash', 'kubectl --context {{CLUSTER}} get "{{NS}}" # {{A_B}}\necho $X'],
    ['json', '{ "port": {{PORT}}, "tty": true }'],
  ])('keeps {{NAME}} as written: %s', (lang, code) => {
    expect(textOf(highlightWithPlaceholders(code, lang))).toBe(code);
  });

  it('colours a placeholder as the name it stands for, not as braces', () => {
    expect(kindOf(highlightWithPlaceholders('{{KEY}}: value', 'yaml'), '{{KEY}}')).toBe('constant');
    expect(kindOf(highlightWithPlaceholders('fn {{NAME}}() {}', 'rust'), '{{NAME}}')).toBe('function');
  });
});

describe('sliceTokens', () => {
  const tokens: Token[] = [
    { text: 'abc', kind: 'keyword' },
    { text: 'def', kind: 'string' },
  ];

  it('cuts tokens at both ends', () => {
    expect(sliceTokens(tokens, 1, 5)).toEqual([
      { text: 'bc', kind: 'keyword' },
      { text: 'de', kind: 'string' },
    ]);
    expect(sliceTokens(tokens, 3, 6)).toEqual([{ text: 'def', kind: 'string' }]);
    expect(sliceTokens(tokens, 2, 2)).toEqual([]);
  });

  it('keeps the colour of a range that starts inside a comment', () => {
    const code = '/* one\n * two\n */\nint x;';
    const lines = tokenLines(sliceTokens(highlight(code, 'c'), code.indexOf(' * two'), code.length));
    expect(lines.map((line) => line[0].kind)).toEqual(['comment', 'comment', 'type']);
  });
});

it('tokenLines keeps blank lines', () => {
  expect(tokenLines(highlight('a\n\nb', null)).map(textOf)).toEqual(['a', '', 'b']);
});
