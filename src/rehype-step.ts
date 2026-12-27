/**
 * rehype plugin: give every runnable code block an id that step mode can remember it by.
 *
 * The id (`data-step-id` on the <pre>) is made of the block's code and, among blocks with that
 * same code, which one it is and how many there are. So it still names the same block after other
 * parts of the document are edited, and names nothing once the block itself is changed or it is
 * no longer clear which of several identical blocks was meant.
 */

interface Node {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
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

function runnableCode(pre: Node): string | null {
  const code = pre.children?.[0];
  if (code?.tagName !== 'code' || !Array.isArray(code.properties?.className)) return null;
  const lang = codeLanguage(code.properties.className.join(' '));
  return isRunnable(lang) ? (code.children ?? []).map((c) => c.value ?? '').join('') : null;
}

export default function rehypeStep() {
  return (tree: Node) => {
    const byCode = new Map<string, Node[]>();
    const walk = (node: Node) => {
      for (const child of node.children ?? []) {
        const code = child.tagName === 'pre' ? runnableCode(child) : null;
        if (code === null) walk(child);
        else byCode.set(code, [...(byCode.get(code) ?? []), child]);
      }
    };
    walk(tree);
    for (const [code, blocks] of byCode) {
      blocks.forEach((pre, i) => {
        pre.properties = { ...pre.properties, dataStepId: `${i + 1}/${blocks.length}:${code}` };
      });
    }
  };
}
