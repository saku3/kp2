import { useEffect, useRef, useState } from 'react';
import { Terminal, type IBuffer, type IMarker } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { waitForQuiet } from './settle';
import { forgetAllSteps } from './step';
import { MAIN } from './term-target';
import { TerminalClient, type TerminalStatus } from './terminal';

export interface TerminalHandle {
  /** Whether there is a shell to send to. While `starting`, wait for onSettled; once `closed`, nothing can be sent. */
  state(): 'starting' | 'ready' | 'closed';
  /** Write text to the PTY as if typed. False if it was not sent: the connection may be going while `state` is still `ready`. */
  send(text: string): boolean;
  focus(): void;
  /** Show a line from kp2 itself, not from the shell. */
  note(text: string): void;
  /**
   * Mark where a Run starts: the line the cursor is on, normally the prompt the command is about to
   * be typed after. Call it just before sending the command. False, and no mark, while a full-screen
   * program (vim, less, ...) holds the alternate screen, since its output is not kept.
   */
  markRun(id: number): boolean;
  /**
   * The text from a Run's mark up to the next Run's mark, or to the end of the output for the latest
   * Run. Null when there is no such mark here: it is another terminal's, it scrolled out of the
   * scrollback, or the terminal was reconnected.
   */
  runOutput(id: number): string | null;
}

interface Props {
  name: string;
  /** Show the name in the bar: only needed when there is more than one terminal. */
  showName: boolean;
  onReady: (name: string, handle: TerminalHandle | null) => void;
  /** The shell can be typed into now (or, with false, the connection failed before that). */
  onSettled: (name: string, ready: boolean) => void;
  /** Offered what is typed; true if it is kept, to be sent later. */
  onTyped: (name: string, data: string) => boolean;
  /** Close the terminal. Without it there is no close button. */
  onClose?: (name: string) => void;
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

type CopyState = 'idle' | 'copied' | 'failed';

export function TerminalPane({ name, showName, onReady, onSettled, onTyped, onClose }: Props) {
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

    let state: 'starting' | 'ready' | 'closed' = 'starting';
    let quiet: ReturnType<typeof waitForQuiet> | null = null;
    let unmounted = false;
    const client = new TerminalClient(term, {
      wsUrl: WS_URL,
      // Not taken from where the reader is by now, such as on a step. A terminal opened by a Run
      // gets it when the command is sent (sender.ts).
      focus: () => (name === MAIN || reconnectKey > 0) && (document.activeElement ?? document.body) === document.body,
      onTyped: (data) => onTyped(name, data),
      onStatus: (s) => {
        if (unmounted) return;
        setStatus(s);
        if (s === 'open') {
          quiet = waitForQuiet(() => {
            state = 'ready';
            onSettled(name, true);
          });
        } else if (s !== 'connecting' && state !== 'closed') {
          quiet?.cancel();
          const started = state === 'ready';
          state = 'closed';
          if (!started) onSettled(name, false);
        }
      },
      onOutput: () => quiet?.output(),
      onTitle: setTitle,
    });
    void client.connect();

    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(container);

    onReady(name, {
      state: () => state,
      send: (text) => client.sendInput(text),
      focus: () => term.focus(),
      note: (text) => term.write(`\r\n\x1b[90m[${text}]\x1b[0m\r\n`),
      markRun: (id) => {
        const buf = term.buffer.active;
        if (buf.type !== 'normal') return false;
        runs = runs.filter((r) => !r.marker.isDisposed); // xterm disposes markers trimmed from the scrollback
        const marker = term.registerMarker(0);
        if (!marker) return false;
        const prompt = buf.getLine(marker.line)?.translateToString(true).slice(0, buf.cursorX) ?? '';
        runs.push({ id, marker, prompt });
        return true;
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
      unmounted = true;
      quiet?.cancel();
      onReady(name, null);
      termRef.current = null;
      runs = [];
      observer.disconnect();
      client.close();
      // xterm 5.5 schedules an unguarded setTimeout in Viewport on open(); disposing synchronously
      // (React StrictMode dev double-mount) makes it throw. Deferring dispose lets that timer run first.
      setTimeout(() => term.dispose(), 0);
    };
  }, [name, onReady, onSettled, onTyped, reconnectKey]);

  return (
    <div className="terminal-pane" role="group" aria-label={`Terminal ${name}`}>
      <div className="terminal-bar">
        {showName && <span className="terminal-name">{name}</span>}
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
        {onClose && (
          <button type="button" className="btn-close-terminal" onClick={() => onClose(name)} title="Close this terminal and end its shell" aria-label={`Close terminal ${name}`}>
            ×
          </button>
        )}
      </div>
      <div className="terminal-host" ref={containerRef} />
    </div>
  );
}
