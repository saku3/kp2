import { createContext, isValidElement, useContext, useEffect, useId, useMemo, useRef, useState, type ComponentProps, type ReactNode, type MouseEvent, type SyntheticEvent } from 'react';
import Markdown, { defaultUrlTransform, type Components, type ExtraProps } from 'react-markdown';
import { diffKinds } from './diff';
import { openInEditor, parseEditorLink } from './editor';
import { isBareLink, parsePermalink } from './github';
import { GithubSnippet } from './GithubSnippet';
import { fenceLanguage, highlightWithPlaceholders, sliceTokens, type Token } from './highlight';
import { embedRange } from './local-code';
import { LocalSnippet } from './LocalSnippet';
import { MermaidBlock } from './Mermaid';
import { rehypePlugins, remarkPlugins } from './markdown';
import { codeLanguage, isRunnable } from './rehype-step';
import { awaitRun, setAwaitedRun, setLatestRun, useLatestRun } from './runs';
import type { SendRequest } from './sender';
import { Tokens } from './Tokens';
import { MAIN } from './term-target';
import { MAX_TERMINALS, useHasRoomFor, useOpening } from './terminals';
import { advanceStep, focusStep, getStepMode, isDryRun, markDryRunDone, markStep, planAdvance, readOn, useCurrentStep, useDryRun, useDryRunDone, useStepMode } from './step';
import { missingVars, setVar, splitPlaceholders, substitute, useVars, type Segment } from './vars';

interface Props {
  markdown: string;
  /** Changes when this document is read again, even with the same text, or another is shown; see LocalSnippet. */
  revision: number | undefined;
  /** Relative path of the document being shown, e.g. "k8s/setup.md". */
  docName: string | null;
  /** All documents in the current folder; relative links to one of them switch documents. */
  names: string[];
  /** Key under which `{{NAME}}` values are stored, normally the folder and the document. */
  varsScope: string;
  onNavigate: (name: string) => void;
  /** URL for a file in the folder (relative path), used for images; see assetUrl in docs.ts. */
  resolveAsset: (name: string) => Promise<string>;
  /** Send text to a terminal; false if it is not taken. See sender.ts. */
  onSend: (request: SendRequest) => boolean;
  /** The terminal text of a Run, from its prompt up to the next Run; null if it is no longer there. */
  runOutput: (id: number) => string | null;
}

/**
 * Resolve a relative URL against the current document, giving a path within the folder.
 * Null for absolute URLs, fragments and root-relative paths. A path that leaves the folder is
 * returned as-is (still containing ".."), so it never matches a file in the folder.
 */
export function resolveRelative(docName: string | null, href: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('/') || href.startsWith('#')) return null;
  const path = href.split(/[?#]/)[0];
  if (path === '') return null;
  const base = docName?.includes('/') ? docName.slice(0, docName.lastIndexOf('/')).split('/') : [];
  const out = [...base];
  for (const seg of path.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return path; // escapes the folder
      out.pop();
    } else out.push(seg);
  }
  try {
    return decodeURIComponent(out.join('/'));
  } catch {
    return out.join('/');
  }
}

/** Resolve an href relative to the current document within the folder; null if it is not a local .md file. */
export function resolveDocLink(docName: string | null, href: string): string | null {
  const path = href.split(/[?#]/)[0];
  if (!path.endsWith('.md')) return null;
  return resolveRelative(docName, href);
}

/** A link to a folder opens its README.md, as on GitHub; null if there is none. */
export function resolveDirLink(docName: string | null, href: string, names: string[]): string | null {
  const dir = resolveRelative(docName, href);
  if (dir === null) return null;
  const readme = dir === '' ? 'README.md' : `${dir}/README.md`;
  return names.includes(readme) ? readme : null;
}

// The custom renderers reach the current document and callbacks through context rather than
// closures, so the `components` object below is created once. react-markdown identifies a
// component by function identity; a renderer created per render would make React unmount and
// recreate every code block on each Guide render, resetting its horizontal scroll, the
// "Copied" label and any text selection.
type GuideContextValue = Omit<Props, 'markdown'>;
const GuideContext = createContext<GuideContextValue>({
  revision: undefined,
  docName: null,
  names: [],
  varsScope: '',
  onNavigate: () => {},
  resolveAsset: (name) => Promise.resolve(name),
  onSend: () => false,
  runOutput: () => null,
});

interface CodeBlockProps {
  lang: string;
  code: string;
  stepId?: string;
  /** The terminal a runnable block is sent to. */
  term?: string;
  /** Why the terminal written in the block cannot be read. */
  termError?: string;
}

function CodeBlock({ lang, code, stepId, term = MAIN, termError }: CodeBlockProps) {
  const { onSend, varsScope } = useContext(GuideContext);
  const runnable = isRunnable(lang);
  const values = useVars(varsScope);
  // Literal runs as highlighted tokens, and placeholders. The colours come from the text as written,
  // so filling in a value does not change them.
  const segments = useMemo(() => {
    const text = code.replace(/\n$/, '');
    const tokens = highlightWithPlaceholders(text, fenceLanguage(lang));
    let at = 0;
    return splitPlaceholders(text).map((seg) => {
      const start = at;
      if (typeof seg !== 'string') {
        at += seg.name.length + 4; // {{NAME}}
        return seg;
      }
      at += seg.length;
      return sliceTokens(tokens, start, at);
    });
  }, [lang, code]);
  // A ```diff block is drawn line by line. The kinds come from the text as written, so a
  // placeholder's value never changes a line's colour.
  const diffLines = useMemo(() => {
    if (lang !== 'diff') return null;
    const lines = code.replace(/\n$/, '').split('\n');
    const kinds = diffKinds(lines);
    return lines.map((line, i) => ({ kind: kinds[i], segments: splitPlaceholders(line) }));
  }, [lang, code]);
  const renderSegments = (segs: (Segment | Token[])[]) =>
    segs.map((seg, i) => {
      if (typeof seg === 'string') return seg;
      if (Array.isArray(seg)) return <Tokens key={i} tokens={seg} />;
      return <Placeholder key={i} name={seg.name} value={values[seg.name] ?? ''} scope={varsScope} />;
    });
  // The command shown is exactly the command sent: placeholders are displayed with the same
  // values that get substituted, and nothing else is transformed.
  const command = substitute(code.replace(/\n$/, ''), values);
  const missing = missingVars(command, values);
  const dryRun = useDryRun();
  const hasRoom = useHasRoomFor(term) || dryRun; // a dry run opens none
  // Shown in the block as well: unlike an empty placeholder, nothing else there tells why Run is disabled.
  const noTerminal = termError ? `Bad terminal: ${termError}` : hasRoom ? null : `Close a terminal first (at most ${MAX_TERMINALS})`;
  const blocked = missing.length > 0 || noTerminal !== null;
  const blockedTitle = noTerminal ?? `Fill in ${missing.join(', ')} first`;
  const terminalLabel = term === MAIN ? 'terminal' : `terminal "${term}"`;
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = () => {
    void navigator.clipboard.writeText(command).then(() => setCopied(true));
  };
  const runId = useLatestRun(varsScope, stepId);
  const blockRef = useRef<HTMLDivElement>(null);
  const dryRunDone = useDryRunDone(varsScope, stepId);
  // While a terminal opens for one block, no block can be run (see sender.ts). The buttons are not
  // `disabled`, which would take the focus from them.
  const blockId = useId();
  const opening = useOpening();
  const openingTitle = opening === null ? null : 'Wait for the terminal to open';
  const insertCommand = () => {
    // Bracketed paste keeps a multi-line snippet editable as a single input in zsh/bash.
    onSend({ term, text: `\x1b[200~${command}\x1b[201~`, run: false, by: blockId, onSent: () => {} });
  };
  const runCommand = () => {
    if (opening !== null) return;
    if (isDryRun()) {
      if (stepId !== undefined) markDryRunDone(varsScope, stepId);
      if (blockRef.current) advanceStep(blockRef.current);
      return;
    }
    const advance = blockRef.current && planAdvance(blockRef.current);
    let sent = false;
    let waits = false;
    // Stay on this block until the command is sent, or if it never is.
    const taken = onSend({
      term,
      text: `${command}\n`,
      run: true,
      by: blockId,
      onSent: ({ id, focusKept }) => {
        sent = true;
        if (waits) setAwaitedRun(id);
        else if (stepId !== undefined) setLatestRun(varsScope, stepId, id);
        // Run puts focus in the terminal; step mode moves it on to the next block's Run instead.
        // After the last block it moves to the link to the next document, or stays in the terminal.
        advance?.(focusKept);
      },
    });
    waits = taken && !sent;
    if (waits && stepId !== undefined) awaitRun(varsScope, stepId);
  };
  const stepMode = useStepMode();
  const isCurrent = useCurrentStep(varsScope) === stepId && stepMode && runnable;
  // Step mode: a click on the block makes it the current step, without running it. Not a click on
  // one of its controls, the end of a text selection, or the second click of a double-click (Run).
  const pickStep = (e: MouseEvent<HTMLDivElement>) => {
    if (!stepMode || !runnable || e.detail > 1) return;
    if ((e.target as Element).closest('button, input, .var')) return;
    if (window.getSelection()?.isCollapsed === false) return;
    focusStep(e.currentTarget, false);
  };
  return (
    <div
      className={`code-block${runnable ? ' runnable' : ''}${diffLines ? ' diff-block' : ''}`}
      ref={blockRef}
      data-step-id={stepId}
      aria-current={isCurrent ? 'step' : undefined}
      onClick={pickStep}
    >
      <div className="code-block-bar">
        <span className="code-lang">
          {lang || 'text'}
          {term !== MAIN && <span className="term-target" title={`Sent to ${terminalLabel}`}>→ {term}</span>}
          {runnable && noTerminal && <span className="dry-run-mark">{noTerminal}</span>}
          {dryRunDone && <span className="dry-run-mark">dry run, not executed</span>}
        </span>
        <span className="code-actions">
          <button className="btn-copy" title="Copy to clipboard" onClick={copy} aria-live="polite">
            {copied ? 'Copied' : 'Copy'}
          </button>
          {runnable && (
            <>
              <button
                className="btn-insert"
                aria-disabled={opening !== null}
                title={dryRun ? 'Dry run: nothing is sent to the terminal' : blocked ? blockedTitle : (openingTitle ?? `Type into ${terminalLabel} (no Enter)`)}
                disabled={blocked || dryRun}
                onClick={insertCommand}
              >
                Insert
              </button>
              <button
                className={`btn-run${dryRun ? ' is-dry' : ''}`}
                aria-disabled={opening !== null}
                title={blocked ? blockedTitle : dryRun ? 'Dry run: go on without sending the command' : (openingTitle ?? `Type into ${terminalLabel} and press Enter`)}
                disabled={blocked}
                // From the keyboard (detail 0), step mode first scrolls to a block that is out of view.
                onClick={(e) => {
                  if (e.detail === 0 && readOn(blockRef.current)) return;
                  runCommand();
                }}
                // Step mode: tabbing to a Run makes its block the current step, as Enter runs it.
                onFocus={() => {
                  if (stepMode && blockRef.current) markStep(blockRef.current);
                }}
                // A held Enter would repeat and run block after block; take only the first press.
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.repeat) e.preventDefault();
                }}
              >
                {opening === blockId ? 'Opening…' : dryRun ? 'Dry run' : 'Run'}
              </button>
              {runId !== null && <CopyOutput key={runId} runId={runId} />}
            </>
          )}
        </span>
      </div>
      <pre
        title={runnable ? (blocked ? blockedTitle : dryRun ? 'Double-click to dry run' : 'Double-click to run') : undefined}
        onDoubleClick={
          runnable && !blocked
            ? () => {
                window.getSelection()?.removeAllRanges(); // a double-click also selects a word; drop that
                runCommand();
              }
            : undefined
        }
      >
        <code>
          {diffLines
            ? diffLines.map((line, i) => (
                <span key={i} className={`diff-line diff-${line.kind}`}>
                  {renderSegments(line.segments)}
                  {'\n'}
                </span>
              ))
            : renderSegments(segments)}
        </code>
      </pre>
    </div>
  );
}

/** Copies the terminal text of one Run. Rendered with the Run's id as key, so its label is about that Run. */
function CopyOutput({ runId }: { runId: number }) {
  const { runOutput } = useContext(GuideContext);
  const [state, setState] = useState<'idle' | 'copied' | 'gone' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const t = setTimeout(() => setState('idle'), 1500);
    return () => clearTimeout(t);
  }, [state]);
  const copy = () => {
    const text = runOutput(runId);
    if (text === null) {
      setState('gone');
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => setState('copied'),
      () => setState('failed'),
    );
  };
  return (
    <button
      className="btn-copy-output"
      title="Copy the terminal text of this block's last Run, from its prompt up to the next Run"
      onClick={copy}
      aria-live="polite"
    >
      {{ idle: 'Copy output', copied: 'Copied', gone: 'No longer in terminal', failed: 'Copy failed' }[state]}
    </button>
  );
}

/**
 * One `{{NAME}}` inside a code block. Shows the current value (or just the name when
 * empty) and turns into a text field on click; Enter or leaving the field saves, Escape cancels.
 */
function Placeholder({ name, value, scope }: { name: string; value: string; scope: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  // Declared before the early return below: hooks must run in the same order on every render.
  const inputRef = useRef<HTMLInputElement>(null);
  const stop = (e: SyntheticEvent) => e.stopPropagation(); // keep double-click-to-run out of it
  if (draft === null) {
    return (
      <span
        className={`var${value ? ' var-set' : ' var-empty'}`}
        role="button"
        tabIndex={0}
        title={`${name}: click to edit`}
        onClick={() => setDraft(value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            // As for Run: step mode first scrolls to it if it is out of view. The rest of a long
            // block need not be on screen to fill in a value.
            if (e.repeat || readOn(e.currentTarget)) return;
            setDraft(value);
          }
        }}
        onDoubleClick={stop}
      >
        {value || name}
      </span>
    );
  }
  const commit = (byEnter = false) => {
    const block = inputRef.current?.closest<HTMLElement>('.code-block');
    setVar(scope, name, draft.trim());
    setDraft(null);
    // Step mode: after Enter, go on to the block's next empty placeholder, or to Run once all are
    // filled (after the re-render that enables it). Leaving the field by clicking elsewhere does not.
    // Without scrolling: Enter reads on to what is out of view.
    if (byEnter && getStepMode()) setTimeout(() => focusStep(block, false), 0);
  };
  return (
    <input
      className="var-input"
      autoFocus
      value={draft}
      size={Math.max(draft.length, name.length + 4, 6)}
      placeholder={name}
      aria-label={name}
      spellCheck={false}
      onChange={(e) => setDraft(e.target.value)}
      ref={inputRef}
      onBlur={() => commit()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit(true);
        else if (e.key === 'Escape') setDraft(null);
      }}
      onDoubleClick={stop}
      onClick={stop}
    />
  );
}

/** Extract { lang, code } from the <code> element react-markdown puts inside <pre>. */
function parsePreChild(children: ReactNode): { lang: string; code: string } | null {
  if (!isValidElement<{ className?: string; children?: ReactNode }>(children)) return null;
  const lang = codeLanguage(children.props.className ?? '');
  const raw = children.props.children;
  const code = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.join('') : '';
  return { lang, code };
}

function GuidePre({ children, ...rest }: ComponentProps<'pre'> & ExtraProps & { 'data-step-id'?: string; 'data-term'?: string; 'data-term-error'?: string }) {
  const { varsScope } = useContext(GuideContext);
  const parsed = parsePreChild(children);
  if (!parsed) return <pre>{children}</pre>;
  if (parsed.lang === 'mermaid') return <MermaidBlock code={parsed.code.replace(/\n$/, '')} />;
  const term = rest['data-term'];
  // Another block when it has other code or another terminal: "Copied" and "Opening…" were not of this one.
  const key = JSON.stringify([varsScope, term, parsed.lang, parsed.code]);
  return <CodeBlock key={key} {...parsed} stepId={rest['data-step-id']} term={term} termError={rest['data-term-error']} />;
}

/**
 * A paragraph that is nothing but a pasted GitHub permalink shows the lines it points at, as on
 * GitHub. `<vscode:path#L10-L30>` does the same for a file in the workspace.
 */
function GuideParagraph({ node, ...rest }: ComponentProps<'p'> & ExtraProps) {
  const { revision } = useContext(GuideContext);
  const paragraph = <p {...rest} />;
  const only = node?.children.length === 1 ? node.children[0] : undefined;
  if (only?.type !== 'element' || only.tagName !== 'a') return paragraph;
  const href = String(only.properties.href ?? '');
  const text = only.children.length === 1 && only.children[0].type === 'text' ? only.children[0].value : '';
  const { start, end } = only.position ?? {};
  const sourceLength = (end?.offset ?? 0) - (start?.offset ?? 0);
  if (!isBareLink(text, href, sourceLength)) return paragraph;
  if (parsePermalink(href)) return <GithubSnippet href={href} fallback={paragraph} />;
  if (embedRange(parseEditorLink(href))) {
    return (
      <LocalSnippet
        href={href}
        written={text}
        revision={revision}
        renderLink={(label = text, to = href) => <GuideLink href={to}>{label}</GuideLink>}
      />
    );
  }
  return paragraph;
}

function GuideLink({ href = '', children, node: _node, ...rest }: ComponentProps<'a'> & ExtraProps) {
  const { docName, names, onNavigate } = useContext(GuideContext);
  const editorLink = parseEditorLink(href);
  if (editorLink) {
    // "vscode:path#L12": opens the file in the editor pane, at the first line of a range.
    return (
      <a
        {...rest}
        href={href}
        className="link-editor"
        title={`Open in editor: ${editorLink.file}${editorLink.line ? `:${editorLink.line}` : ''}`}
        onClick={(e) => {
          e.preventDefault();
          void openInEditor(editorLink.file, editorLink.line);
        }}
      >
        {children}
      </a>
    );
  }
  const target = resolveDocLink(docName, href) ?? resolveDirLink(docName, href, names);
  if (target !== null && !names.includes(target)) {
    // A .md link that cannot be followed: either it leaves the folder (resolveDocLink reports
    // the raw path, still containing "..") or the file is not in the folder. Keep the link text
    // readable; the reason appears as a tooltip on hover (see .link-tip in styles.css).
    const outside = target.split('/').includes('..');
    const reason = outside ? 'outside folder' : 'not found';
    return (
      <span className="link-missing-wrap">
        <a {...rest} href={href} className="link-missing" onClick={(e) => e.preventDefault()}>
          {children}
        </a>
        <span className="link-tip" role="tooltip">
          {reason}: {target}
        </span>
      </span>
    );
  }
  if (target !== null) {
    return (
      <a
        {...rest}
        // A new element per document and target: React would otherwise reuse a focused link for
        // the link at the same place in the next document, and Enter would follow that one.
        key={JSON.stringify([docName, target])}
        href={`?doc=${encodeURIComponent(target)}`}
        // Step mode goes on to another document through this link after the last block (see step.ts).
        data-doc-link={target !== docName ? '' : undefined}
        onClick={(e) => {
          e.preventDefault();
          // As for Run: step mode first scrolls to a link that is out of view.
          if (e.detail === 0 && readOn(e.currentTarget)) return;
          onNavigate(target);
        }}
        // As for Run: a held Enter must not repeat, here into the next document.
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.repeat) e.preventDefault();
        }}
      >
        {children}
      </a>
    );
  }
  const external = /^https?:/i.test(href);
  return (
    <a {...rest} href={href} target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined}>
      {children}
    </a>
  );
}

/**
 * An image whose src is relative to the document. The browser would resolve it against the
 * page URL, so it is looked up in the document's folder instead (server API or picked folder).
 */
function GuideImage({ src, node: _node, ...rest }: ComponentProps<'img'> & ExtraProps) {
  const { docName, resolveAsset } = useContext(GuideContext);
  const raw = typeof src === 'string' ? src : '';
  const target = resolveRelative(docName, raw);
  const local = target !== null && !target.split('/').includes('..');
  const [resolved, setResolved] = useState<string | null>(null);
  useEffect(() => {
    if (!local) return;
    let cancelled = false;
    let url: string | null = null;
    resolveAsset(target)
      .then((u) => {
        url = u;
        if (cancelled) {
          if (u.startsWith('blob:')) URL.revokeObjectURL(u);
        } else setResolved(u);
      })
      .catch(() => {
        if (!cancelled) setResolved(raw); // leave it broken, with the original path visible in devtools
      });
    return () => {
      cancelled = true;
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
      setResolved(null);
    };
  }, [local, target, raw, resolveAsset]);
  if (!local) return <img {...rest} src={raw} />;
  if (resolved === null) return <img {...rest} />;
  return <img {...rest} src={resolved} />;
}

const components: Components = { a: GuideLink, p: GuideParagraph, pre: GuidePre, img: GuideImage };

// Keep our own "vscode:" links; everything else gets react-markdown's default sanitizing.
const urlTransform = (url: string) => (url.startsWith('vscode:') ? url : defaultUrlTransform(url));

export function Guide({ markdown, revision, docName, names, varsScope, onNavigate, resolveAsset, onSend, runOutput }: Props) {
  const stepMode = useStepMode();
  return (
    <GuideContext.Provider value={{ revision, docName, names, varsScope, onNavigate, resolveAsset, onSend, runOutput }}>
      <article className={`guide${stepMode ? ' step-mode' : ''}`} data-step-scope={varsScope}>
        <Markdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} urlTransform={urlTransform} components={components}>
          {markdown}
        </Markdown>
      </article>
    </GuideContext.Provider>
  );
}
