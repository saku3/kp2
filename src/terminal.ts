// WebSocket client for kp2's terminal protocol (server side: server/src/pty.rs).
//
//   client -> server : '0' + input bytes | '1' + JSON({columns, rows}) | '2' pause | '3' resume
//   server -> client : '0' + output bytes | '1' + window title | '2' + JSON preferences
//
// The first message after connect is a JSON text frame {AuthToken, columns, rows}.
import type { Terminal } from '@xterm/xterm';

const enum ClientCmd { Input = '0', Resize = '1', Pause = '2', Resume = '3' }
const enum ServerCmd { Output = '0', Title = '1', Prefs = '2' }

export type TerminalStatus = 'connecting' | 'open' | 'closed' | 'error';

export interface TerminalClientOptions {
  wsUrl: string;
  onStatus?: (status: TerminalStatus) => void;
  onTitle?: (title: string) => void;
  onOutput?: () => void;
  /** Whether to take the keyboard focus, asked once connected. */
  focus: () => boolean;
  /** Offered what is typed; true if it is not to be sent now. */
  onTyped?: (data: string) => boolean;
}

export class TerminalClient {
  private socket: WebSocket | null = null;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();
  private disposables: { dispose(): void }[] = [];
  private closedByUser = false;

  // Flow control: ask the server to pause while xterm.js still has a backlog to render.
  private written = 0;
  private pending = 0;
  private paused = false;

  constructor(private readonly term: Terminal, private readonly opts: TerminalClientOptions) {}

  async connect(): Promise<void> {
    this.closedByUser = false;
    this.opts.onStatus?.('connecting');

    // Access is checked on the upgrade request by the server (auth cookie and Origin); the
    // browser sends the cookie with it.
    const socket = new WebSocket(this.opts.wsUrl, ['tty']);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;

    // From before it is connected: what is typed after a command that waits is kept to go after it.
    // Anything else is dropped until then; the size is sent on connect.
    this.disposables.push(
      this.term.onData((data) => {
        if (!this.opts.onTyped?.(data)) this.sendInput(data);
      }),
      this.term.onBinary((data) => this.sendInput(Uint8Array.from(data, (c) => c.charCodeAt(0)))),
      this.term.onResize(({ cols, rows }) => this.sendResize(cols, rows)),
    );

    socket.onopen = () => {
      socket.send(JSON.stringify({ columns: this.term.cols, rows: this.term.rows }));
      this.opts.onStatus?.('open');
      if (this.opts.focus()) this.term.focus();
    };

    socket.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
      const bytes = new Uint8Array(ev.data);
      const cmd = String.fromCharCode(bytes[0]);
      const payload = bytes.subarray(1);
      switch (cmd) {
        case ServerCmd.Output:
          this.writeOutput(payload);
          this.opts.onOutput?.();
          break;
        case ServerCmd.Title:
          this.opts.onTitle?.(this.decoder.decode(payload));
          break;
        case ServerCmd.Prefs:
          // Preferences frame; xterm options are managed on the client, so it is ignored.
          break;
      }
    };

    socket.onerror = () => this.opts.onStatus?.('error');
    socket.onclose = () => {
      this.disposeListeners();
      this.opts.onStatus?.('closed');
      if (!this.closedByUser) {
        this.term.write('\r\n\x1b[90m[connection closed]\x1b[0m\r\n');
      }
    };
  }

  /** Send raw input to the PTY (what the user would have typed). False if it is not connected, also while it is closing. */
  sendInput(data: string | Uint8Array): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    const body = typeof data === 'string' ? this.encoder.encode(data) : data;
    const frame = new Uint8Array(body.length + 1);
    frame[0] = ClientCmd.Input.charCodeAt(0);
    frame.set(body, 1);
    this.socket.send(frame);
    return true;
  }

  close(): void {
    this.closedByUser = true;
    this.socket?.close();
    this.socket = null;
  }

  private sendResize(cols: number, rows: number): void {
    this.sendText(ClientCmd.Resize + JSON.stringify({ columns: cols, rows }));
  }

  private sendText(text: string): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.socket.send(this.encoder.encode(text));
  }

  private writeOutput(data: Uint8Array): void {
    const limit = 100_000, highWater = 10, lowWater = 4;
    this.written += data.length;
    if (this.written > limit) {
      this.pending += 1;
      this.written = 0;
      this.term.write(data, () => {
        this.pending = Math.max(this.pending - 1, 0);
        if (this.paused && this.pending < lowWater) {
          this.paused = false;
          this.sendText(ClientCmd.Resume);
        }
      });
      if (!this.paused && this.pending > highWater) {
        this.paused = true;
        this.sendText(ClientCmd.Pause);
      }
    } else {
      this.term.write(data);
    }
  }

  private disposeListeners(): void {
    this.disposables.forEach((d) => d.dispose());
    this.disposables = [];
  }
}
