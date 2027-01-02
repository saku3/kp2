import { MAIN, parseTarget } from './term-target';

/**
 * rehype plugin: give every runnable code block the terminal it is sent to (`data-term`, or
 * `data-term-error`; see term-target.ts), and an id that step mode can remember it by.
 *
 * The id (`data-step-id` on the <pre>) is made of the block's code and terminal and, among blocks
 * where both are the same, which one it is and how many there are. So it still names the same block after other
 * parts of the document are edited, and names nothing once the block itself is changed or it is
 * no longer clear which of several identical blocks was meant.
 */

interface Node {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
  /** On a <code>: what follows the language after the opening ```. */
  data?: { meta?: string | null };
}

/**
 * The language of a code block, from the class react-markdown gives its <code>: the word after the
 * opening ```, in lower case. Includes "c++" and "c#", and stops at what some tools append to it,
 * as in "rust,ignore" or "bash{1,3}".
 */
export function codeLanguage(className: string): string {
  return /language-([\w+#-]+)/.exec(className)?.[1]?.toLowerCase() ?? '';
}

const RUNNABLE = new Set(['bash', 'sh', 'shell']);

export function isRunnable(lang: string): boolean {
  return RUNNABLE.has(lang);
}

function runnableBlock(pre: Node): { code: string; info: string } | null {
  const code = pre.children?.[0];
  if (code?.tagName !== 'code' || !Array.isArray(code.properties?.className)) return null;
  const className = code.properties.className.join(' ');
  if (!isRunnable(codeLanguage(className))) return null;
  // The class holds the first word, which has the attributes too in ```bash{term=observe}
  return { code: (code.children ?? []).map((c) => c.value ?? '').join(''), info: `${className} ${code.data?.meta ?? ''}` };
}

export default function rehypeStep() {
  return (tree: Node) => {
    const groups = new Map<string, { suffix: string; blocks: Node[] }>();
    const walk = (node: Node) => {
      for (const child of node.children ?? []) {
        const block = child.tagName === 'pre' ? runnableBlock(child) : null;
        if (!block) {
          walk(child);
          continue;
        }
        const target = parseTarget(block.info);
        child.properties = { ...child.properties, ...('error' in target ? { dataTermError: target.error } : { dataTerm: target.term }) };
        const suffix = `${'term' in target && target.term !== MAIN ? `@${target.term}` : ''}:${block.code}`;
        const group = groups.get(suffix) ?? { suffix, blocks: [] };
        group.blocks.push(child);
        groups.set(suffix, group);
      }
    };
    walk(tree);
    for (const { suffix, blocks } of groups.values()) {
      blocks.forEach((pre, i) => {
        pre.properties = { ...pre.properties, dataStepId: `${i + 1}/${blocks.length}${suffix}` };
      });
    }
  };
}
