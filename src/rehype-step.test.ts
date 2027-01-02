import { describe, expect, it } from 'vitest';
import rehypeStep, { codeLanguage, isRunnable } from './rehype-step';

describe('codeLanguage', () => {
  it.each([
    ['language-rust', 'rust'],
    ['language-Rust', 'rust'],
    ['language-c++', 'c++'],
    ['language-c#', 'c#'],
    ['language-objective-c', 'objective-c'],
    ['language-rust,ignore', 'rust'],
    ['language-bash{1,3}', 'bash'],
    ['', ''],
  ])('%j is %j', (className, lang) => {
    expect(codeLanguage(className)).toBe(lang);
  });
});

it('only shell blocks can be run', () => {
  expect(['bash', 'sh', 'shell'].every(isRunnable)).toBe(true);
  expect(['', 'c', 'rust', 'console', 'diff'].some(isRunnable)).toBe(false);
});

describe('rehypeStep', () => {
  const pre = (lang: string, code: string) => ({
    type: 'element',
    tagName: 'pre',
    properties: {} as Record<string, unknown>,
    children: [
      {
        type: 'element',
        tagName: 'code',
        properties: { className: [`language-${lang}`] },
        children: [{ type: 'text', value: code }],
      },
    ],
  });

  it('gives runnable blocks an id, numbering identical ones', () => {
    const blocks = [pre('bash', 'ls'), pre('rust', 'ls'), pre('sh', 'pwd'), pre('bash', 'ls')];
    // The last one is nested, as in a list item.
    const item = { type: 'element', tagName: 'li', children: [blocks[3]] };
    rehypeStep()({ type: 'root', children: [blocks[0], blocks[1], blocks[2], item] });
    expect(blocks.map((b) => b.properties.dataStepId)).toEqual(['1/2:ls', undefined, '1/1:pwd', '2/2:ls']);
  });

  it('reads the terminal from the language or what follows it, and tells blocks apart by it', () => {
    const withMeta = (lang: string, code: string, meta: string) => {
      const block = pre(lang, code);
      Object.assign(block.children[0], { data: { meta } });
      return block;
    };
    const blocks = [pre('bash', 'ls'), withMeta('bash', 'ls', '{term=observe}'), pre('bash{term=observe}', 'ls'), withMeta('bash', 'ls', '{term=}'), withMeta('rust', 'ls', '{term=observe}')];
    rehypeStep()({ type: 'root', children: blocks });
    expect(blocks.map((b) => b.properties.dataTerm)).toEqual(['main', 'observe', 'observe', undefined, undefined]);
    expect(blocks.map((b) => b.properties.dataTermError !== undefined)).toEqual([false, false, false, true, false]);
    expect(blocks.map((b) => b.properties.dataStepId)).toEqual(['1/2:ls', '1/2@observe:ls', '2/2@observe:ls', '2/2:ls', undefined]);
  });
});
