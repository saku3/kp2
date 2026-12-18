import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { TerminalClient, type TerminalStatus } from './terminal';

export interface TerminalHandle {
  /** Write text to the PTY as if typed. */
  send(text: string): void;
  focus(): void;
}

interface Props {
  onReady: (handle: TerminalHandle | null) => void;
}

const wsProto = location.protocol === 'https:' ? 'wss' : 'ws';
const WS_URL = `${wsProto}://${location.host}/ws`;
const TOKEN_URL = `${location.origin}/token`;

/**
 * The whole terminal buffer (scrollback and screen) as plain text. Lines that xterm wrapped to fit
 * the width are joined back into one, and trailing blank lines (the unused part of the screen) are dropped.
 */
function bufferText(term: Terminal): string {
  const buf = term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buf.length; i++) {
    const line = buf.getLine(i);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  return lines.join('\n');
}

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
    navigator.clipboard.writeText(bufferText(term)).then(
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
      tokenUrl: TOKEN_URL,
      onStatus: setStatus,
      onTitle: setTitle,
    });
    void client.connect();

    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(container);

    onReady({
      send: (text) => client.sendInput(text),
      focus: () => term.focus(),
    });

    return () => {
      onReady(null);
      termRef.current = null;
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
          <button onClick={() => setReconnectKey((k) => k + 1)}>Reconnect</button>
        ) : null}
      </div>
      <div className="terminal-host" ref={containerRef} />
    </div>
  );
}
