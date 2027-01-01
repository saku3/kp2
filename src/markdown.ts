import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeStep from './rehype-step';
import remarkAlert from './remark-alert';
import remarkBr from './remark-br';

// How a document is parsed, for Guide.tsx to show it and for stepIds.
export const remarkPlugins = [remarkGfm, remarkBr, remarkAlert];
export const rehypePlugins = [rehypeStep];

interface Node {
  properties?: Record<string, unknown>;
  children?: Node[];
}

/** The ids (see rehype-step.ts) of the runnable blocks of a document, which need not be shown. */
export function stepIds(markdown: string): Set<string> {
  const ids = new Set<string>();
  const collect = () => (tree: Node) => {
    const walk = (node: Node) => {
      const id = node.properties?.dataStepId;
      if (typeof id === 'string') ids.add(id);
      node.children?.forEach(walk);
    };
    walk(tree);
  };
  // Called as a plain function, which it is: this parses exactly as Guide.tsx does, and renders nothing.
  Markdown({ children: markdown, remarkPlugins, rehypePlugins: [...rehypePlugins, collect] });
  return ids;
}
