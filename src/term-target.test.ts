import { describe, expect, it } from 'vitest';
import { parseTarget } from './term-target';

describe('parseTarget', () => {
  it.each(['bash', 'bash {1,3}', 'bash title="long term plan"', 'bash {longterm=x}', 'bash {term-x=y}', 'bash a term', 'bash {title={{NAME}}}', 'bash {title="log term=observe output"}', "bash title='{term=observe}'", ''])('%j goes to the main terminal', (info) => {
    expect(parseTarget(info)).toEqual({ term: 'main' });
  });

  it.each([
    ['bash {term=observe}', 'observe'],
    ['bash{term=observe}', 'observe'],
    ['bash { term=observe }', 'observe'],
    ['bash {title=a, term=ns-2_b}', 'ns-2_b'],
    ['bash {term=observe other}', 'observe'],
    ['bash {1,3} {term=observe}', 'observe'],
    ['bash {term=main}', 'main'],
    ['bash {title="a term" term=observe}', 'observe'],
    ['bash {"a term", term=observe}', 'observe'],
  ])('%j goes to %j', (info, term) => {
    expect(parseTarget(info)).toEqual({ term });
  });

  it.each([
    'bash term=observe', // no braces
    'bash {term=observe', // not closed
    'bash {term=}',
    'bash {term}',
    'bash {term:observe}',
    'bash {term: observe}',
    'bash {Term=observe}',
    'bash {1,3, term}',
    'bash {title=a} term=observe',
    'bash {term=a} term=b',
    'bash {term = observe}',
    'bash {term=a.b}',
    'bash {term="observe"}',
    `bash {term=${'a'.repeat(25)}}`,
    'bash {term=a term=b}',
    'bash {term=a} {term=b}',
    'bash {term={{HOST}}}', // values are not filled in here
    'bash{term={{HOST}}}',
    'bash {term=${OBSERVE}}',
    'bash {term=observe {1,3}}',
    'bash {{1,3} term=observe}',
    'bash {{term=observe}}',
    'bash {title={{NAME}} term=observe',
    'bash {term="observe"2}',
    'bash {term="{{HOST}}"-logs}',
    'bash {term=""main}',
    "bash {term='a'b}",
    'bash {title="x"term=observe}',
    'bash title="x"term=observe',
  ])('%j is an error, not the main terminal', (info) => {
    expect(parseTarget(info)).toHaveProperty('error');
  });
});
