// Sends what Run and Insert ask for to the terminal with the right name, once its shell can take it.
import type { TerminalHandle } from './TerminalPane';

export interface SendRequest {
  term: string;
  /** What to send, as if typed. */
  text: string;
  /** Track it for runOutput. */
  run: boolean;
  /** The code block that asks, for `setOpening`. */
  by: string;
  /**
   * Called when the text has been sent: at once, or after the terminal has opened. Not called if it
   * never is. `id` is for runOutput, null if the Run is not tracked. `focusKept` is false if the
   * reader moved the focus elsewhere while the terminal opened.
   */
  onSent: (sent: { id: number | null; focusKept: boolean }) => void;
}

interface Env {
  /** Open the terminal unless it is open; false if it cannot be. */
  open(term: string): boolean;
  /** Tell the page which block waits for a terminal to open, null when none does. */
  setOpening(by: string | null): void;
  /** What has the keyboard focus. */
  focused(): unknown;
}

// Unique over all terminals and their reconnects, so an id never matches another Run.
let nextRunId = 1;

/**
 * What xterm.js answers by itself to a program's query (cursor position, colours, ...), which comes
 * the same way as what is typed. A shell may ask while it starts, and wait for the answer.
 */
export function isReport(data: string): boolean {
  return /^\x1b(?:\[[?>]?[\d;]*\$?[cRnyt]|[\]P].)/.test(data);
}

/**
 * While a terminal opens, one request waits and no other is taken, for any terminal. So commands run
 * in the order they were asked for: one that watches is in place before the one it is to watch.
 */
export class Sender {
  private readonly handles = new Map<string, TerminalHandle>();
  private waiting: { request: SendRequest; focused: unknown; typed: string[] } | null = null;

  constructor(private readonly env: Env) {}

  register(term: string, handle: TerminalHandle | null): void {
    if (handle) this.handles.set(term, handle);
    else this.handles.delete(term);
  }

  /** False if the request is not taken: another one waits, or the terminal is disconnected or cannot be opened. */
  send(request: SendRequest): boolean {
    if (this.waiting || !this.env.open(request.term)) return false;
    const t = this.handles.get(request.term);
    const state = t?.state() ?? 'starting'; // not mounted yet
    if (state === 'closed') return false;
    if (t && state === 'ready') {
      return this.deliver(t, request, true, []);
    }
    this.waiting = { request, focused: this.env.focused(), typed: [] };
    this.env.setOpening(request.by);
    return true;
  }

  /** The terminal's shell can be typed into now or, with `ready` false, will not start. */
  settled(term: string, ready: boolean): void {
    const waiting = this.waiting;
    if (waiting?.request.term !== term) return;
    this.cancel(term);
    const t = this.handles.get(term);
    if (!t) return;
    if (ready) this.deliver(t, waiting.request, this.env.focused() === waiting.focused, waiting.typed);
    else t.note('not sent: the terminal did not start');
  }

  /** Offer what was typed into a terminal. True if it is kept, to go after the request that waits. */
  typed(term: string, data: string): boolean {
    if (this.waiting?.request.term !== term || isReport(data)) return false;
    this.waiting.typed.push(data);
    return true;
  }

  /** Drop the request that waits for this terminal, if any. */
  cancel(term: string): void {
    if (this.waiting?.request.term !== term) return;
    this.waiting = null;
    this.env.setOpening(null);
  }

  /** See TerminalHandle.runOutput. */
  runOutput(id: number): string | null {
    for (const t of this.handles.values()) {
      const text = t.runOutput(id);
      if (text !== null) return text;
    }
    return null;
  }

  /** False if it could not be sent. */
  private deliver(t: TerminalHandle, { text, run, onSent }: SendRequest, focusKept: boolean, typed: string[]): boolean {
    const id = run ? nextRunId++ : null;
    const tracked = id !== null && t.markRun(id); // before sending, so the mark is on the prompt the command is typed after
    if (!t.send(text)) {
      t.note('not sent: the terminal is disconnected');
      return false;
    }
    if (typed.length > 0) t.send(typed.join(''));
    if (focusKept) t.focus();
    onSent({ id: tracked ? id : null, focusKept });
    return true;
  }
}
