import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { assetUrl, getDocsState, selectDoc, subscribeDocs } from './docs';
import { DocsPicker } from './DocsPicker';
import { useEditor, useEditorShown } from './editor';
import { EditorToggle } from './EditorToggle';
import { StepToggle } from './StepToggle';
import { focusCurrentStep, focusFirstStep, forgetScroll, getStepMode, syncStep } from './step';
import { SplitPane } from './SplitPane';
import { Guide } from './Guide';
import { TerminalStack, type TerminalsHandle } from './TerminalStack';

export function App() {
  const docs = useSyncExternalStore(subscribeDocs, getDocsState);
  const docName = docs.docName;
  const editor = useEditor();
  const editorShown = useEditorShown();
  // Load VS Code only once the user first shows it; afterwards hiding just hides (no reload).
  const [editorLoaded, setEditorLoaded] = useState(editorShown);
  useEffect(() => {
    if (editorShown) setEditorLoaded(true);
  }, [editorShown]);

  // Start each document at the top (switching via a link or the dropdown, or to a document of the
  // same name in another folder).
  const guideRef = useRef<HTMLElement>(null);
  useEffect(() => {
    forgetScroll();
    guideRef.current?.scrollTo({ top: 0, left: 0 });
  }, [docs.source, docName]);

  const scope = JSON.stringify([docs.label, docName ?? '']);
  const loaded = !!docName && docName in docs.contents;
  const contents = loaded ? docs.contents[docName] : null;
  useEffect(() => {
    if (contents !== null) syncStep(scope);
  }, [scope, contents]);

  // Step mode stays on across documents: once a newly opened document has rendered, put focus on
  // the step it was left at, or its first runnable block, so Enter goes on from there. Done once
  // per opening, so a reload of the same document's contents does not move focus. An opening with
  // step mode off counts too; otherwise coming back to the document before it would look like no change.
  const source = docs.source;
  const openedDoc = useRef<{ source: typeof source; scope: string } | null>(null);
  useEffect(() => {
    if (!loaded || (openedDoc.current?.source === source && openedDoc.current.scope === scope)) return;
    // Marked inside the callback: React StrictMode runs this effect twice and cancels the first frame.
    const id = requestAnimationFrame(() => {
      openedDoc.current = { source, scope };
      if (getStepMode() && !focusCurrentStep()) focusFirstStep();
    });
    return () => cancelAnimationFrame(id);
  }, [source, scope, loaded]);

  const terminalsRef = useRef<TerminalsHandle | null>(null);
  const onReady = useCallback((h: TerminalsHandle | null) => {
    terminalsRef.current = h;
  }, []);

  const insert = useCallback((cmd: string, term: string) => {
    // Bracketed paste keeps a multi-line snippet editable as a single input in zsh/bash.
    terminalsRef.current?.send(term, `\x1b[200~${cmd}\x1b[201~`, false);
  }, []);
  const run = useCallback((cmd: string, term: string) => terminalsRef.current?.send(term, `${cmd}\n`, true) ?? null, []);
  const runOutput = useCallback((id: number) => terminalsRef.current?.runOutput(id) ?? null, []);

  let markdown: string;
  if (docName && docName in docs.contents) markdown = docs.contents[docName];
  else if (docs.loading || (docName && docs.source)) markdown = '_Loading…_';
  else if (docs.source) markdown = `# No markdown files\n\nNo \`.md\` files were found in \`${docs.label}\`.`;
  else markdown = '# No directory opened\n\nEnter a path above, or pick a folder.';

  return (
    <div className="app">
      <header className="app-header">
        <span className="app-title">Guide</span>
        <DocsPicker docs={docs} canEdit={!!editor?.available} />
        <StepToggle scope={scope} />
        <EditorToggle editor={editor} />
      </header>
      <main className="panes">
        {/* Guide | terminal (+ editor): drag the divider to change the guide width. */}
        <SplitPane
          horizontal
          storageKey="kp2.guideSplit"
          initial={0.45}
          top={
            <section className="pane pane-guide" ref={guideRef}>
              <Guide markdown={markdown} revision={docName ? docs.revisions[docName] : undefined} docName={docName} names={docs.names} varsScope={scope} onNavigate={selectDoc} resolveAsset={assetUrl} onInsert={insert} onRun={run} runOutput={runOutput} />
            </section>
          }
          bottom={
            <section className="pane pane-right">
              {/* The terminals are always the bottom pane so showing/hiding the editor never re-mounts them. */}
              <SplitPane
                storageKey="kp2.editorSplit"
                topHidden={!(editor?.available && editorShown)}
                top={editor?.available && editorLoaded ? <iframe className="editor-frame" src={editor.url} title="Editor" allow="clipboard-read; clipboard-write" /> : null}
                bottom={<TerminalStack onReady={onReady} />}
              />
            </section>
          }
        />
      </main>
    </div>
  );
}
