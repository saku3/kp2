import { useEffect, useRef, useState } from 'react';
import { Terminal, type IBuffer, type IMarker } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { forgetAllSteps } from './step';
import { TerminalClient, type TerminalStatus } from './terminal';

export interface TerminalHandle {
  /** Whether there is a shell to send to; otherwise `send` drops the text. */
  isOpen(): boolean;
  /** Write text to the PTY as if typed. */
  send(text: string): void;
  focus(): void;
  /**
   * Mark where a Run starts: the line the cursor is on, normally the prompt the command is about to
   * be typed after. Call it just before sending the command. Null while a full-screen program
   * (vim, less, ...) holds the alternate screen, since its output is not kept.
   */
  markRun(): number | null;
  /**
   * The text from a Run's mark up to the next Run's mark, or to the end of the output for the latest
   * Run. Null when the mark is gone: scrolled out of the scrollback, or the terminal was reconnected.
   */
  runOutput(id: number): string | null;
}

interface Props {
  onReady: (handle: TerminalHandle | null) => void;
}

const wsProto = location.protocol === 'https:' ? 'wss' : 'ws';
const WS_URL = `${wsProto}://${location.host}/ws`;

/**
 * Buffer lines [start, end) as plain text. Lines that xterm wrapped to fit the width are joined back
 * into one, and trailing blank lines (such as the unused part of the screen) are dropped.
 */
function linesText(buf: IBuffer, start = 0, end = buf.length): string[] {
  const lines: string[] = [];
  for (let i = start; i < end; i++) {
    const line = buf.getLine(i);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  return lines;
}

/** Where one Run started: a marker on the prompt line, and the prompt text before the command. */
interface RunMark {
  id: number;
  marker: IMarker;
  prompt: string;
}

// Ids stay unique across reconnects (each makes a new Terminal), so an old id never matches a new Run.
let nextRunId = 1;

type CopyState = 'idle' | 'copied' | 'failed';

export function TerminalPane({ onReady }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<TerminalStatus>('connecting');
  const [title, setTitle] = useState('');
  const [reconnectKey, setReconnectKey] = useState(0);
  const termRef = useRef<Terminal | null>(null);
  const [copyState, setCopyState] = useState<CopyState>('idle');

  useEffect(() => {
    if (copyState === 'idle') return;
    const id = setTimeout(() => setCopyState('idle'), 1500);
    return () => clearTimeout(id);
  }, [copyState]);

  const copyAll = () => {
    const term = termRef.current;
    if (!term) return;
    navigator.clipboard.writeText(linesText(term.buffer.active).join('\n')).then(
      () => setCopyState('copied'),
      () => setCopyState('failed'),
    );
    term.focus();
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'Menlo, "SF Mono", Monaco, "DejaVu Sans Mono", monospace',
      scrollback: 5000,
      macOptionIsMeta: true,
      theme: { background: '#1e1e1e' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    fit.fit();
    termRef.current = term;
    let runs: RunMark[] = [];

    // Ctrl+Shift+C / Ctrl+Shift+V as copy/paste (Cmd+C / Cmd+V already work natively on macOS).
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || !e.ctrlKey || !e.shiftKey) return true;
      if (e.code === 'KeyC' && term.hasSelection()) {
        void navigator.clipboard.writeText(term.getSelection());
        return false;
      }
      if (e.code === 'KeyV') {
        void navigator.clipboard.readText().then((t) => term.paste(t));
        return false;
      }
      return true;
    });

    const client = new TerminalClient(term, {
      wsUrl: WS_URL,
      onStatus: setStatus,
      onTitle: setTitle,
    });
    void client.connect();

    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(container);

    onReady({
      isOpen: () => client.isOpen,
      send: (text) => client.sendInput(text),
      focus: () => term.focus(),
      markRun: () => {
        const buf = term.buffer.active;
        if (buf.type !== 'normal') return null;
        runs = runs.filter((r) => !r.marker.isDisposed); // xterm disposes markers trimmed from the scrollback
        const marker = term.registerMarker(0);
        if (!marker) return null;
        const prompt = buf.getLine(marker.line)?.translateToString(true).slice(0, buf.cursorX) ?? '';
        const id = nextRunId++;
        runs.push({ id, marker, prompt });
        return id;
      },
      runOutput: (id) => {
        const i = runs.findIndex((r) => r.id === id);
        const run = runs[i];
        if (!run || run.marker.isDisposed || run.marker.line < 0) return null;
        const buf = term.buffer.normal;
        const next = runs.slice(i + 1).find((r) => !r.marker.isDisposed && r.marker.line >= run.marker.line);
        const lines = linesText(buf, run.marker.line, next ? next.marker.line : buf.length);
        // For the latest Run the output ends at the shell's next prompt, still empty; drop it.
        if (!next && lines.length > 1 && run.prompt.trim() !== '' && lines[lines.length - 1].trimEnd() === run.prompt.trimEnd()) lines.pop();
        return lines.join('\n');
      },
    });

    return () => {
      onReady(null);
      termRef.current = null;
      runs = [];
      observer.disconnect();
      client.close();
      // xterm 5.5 schedules an unguarded setTimeout in Viewport on open(); disposing synchronously
      // (React StrictMode dev double-mount) makes it throw. Deferring dispose lets that timer run first.
      setTimeout(() => term.dispose(), 0);
    };
  }, [onReady, reconnectKey]);

  return (
    <div className="terminal-pane">
      <div className="terminal-bar">
        <span className={`status status-${status}`}>{status}</span>
        <span className="terminal-title">{title}</span>
        <button
          type="button"
          className="btn-copy-all"
          onClick={copyAll}
          title="Copy the whole terminal output (scrollback included) to the clipboard"
          aria-live="polite"
        >
          {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy all'}
        </button>
        {status === 'closed' || status === 'error' ? (
          <button
            onClick={() => {
              forgetAllSteps(); // the server starts a new shell for each connection
              setReconnectKey((k) => k + 1);
            }}
          >
            Reconnect
          </button>
        ) : null}
      </div>
      <div className="terminal-host" ref={containerRef} />
    </div>
  );
}
