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

const RUNNABLE = new Set(['bash', 'sh', 'shell']);

export function isRunnable(lang: string): boolean {
  return RUNNABLE.has(lang);
}

function runnableCode(pre: Node): string | null {
  const code = pre.children?.[0];
  if (code?.tagName !== 'code' || !Array.isArray(code.properties?.className)) return null;
  const lang = /language-([\w-]+)/.exec(code.properties.className.join(' '))?.[1]?.toLowerCase() ?? '';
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
