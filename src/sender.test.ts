import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isReport, Sender } from './sender';
import type { TerminalHandle } from './TerminalPane';

let log: string[];
let focused: string;
let opening: string | null;
let full: boolean;
let sender: Sender;

/** A terminal that logs what reaches it, as "name<text". */
function terminal(name: string, state: ReturnType<TerminalHandle['state']>, tracks = true) {
  const marks: number[] = [];
  const handle = {
    current: state,
    state: () => handle.current,
    connected: true,
    send: (text: string) => handle.connected && log.push(`${name}<${text}`) > 0,
    focus: () => void (focused = name),
    note: (text: string) => void log.push(`${name}: ${text}`),
    markRun: (id: number) => tracks && marks.push(id) > 0,
    runOutput: (id: number) => (marks.includes(id) ? `${name} output` : null),
  };
  sender.register(name, handle);
  return handle;
}

const request = (term: string, text: string, onSent = vi.fn()) => ({ term, text, run: true, by: `${term}:${text}`, onSent });

beforeEach(() => {
  log = [];
  focused = 'button';
  opening = null;
  full = false;
  sender = new Sender({ open: () => !full, setOpening: (by) => void (opening = by), focused: () => focused });
});

describe('a terminal that is ready', () => {
  it('gets the text at once, and the focus', () => {
    terminal('main', 'ready');
    const r = request('main', 'ls\n');
    expect(sender.send(r)).toBe(true);
    expect(log).toEqual(['main<ls\n']);
    expect(focused).toBe('main');
    expect(opening).toBeNull();
    const { id, focusKept } = r.onSent.mock.calls[0][0];
    expect(focusKept).toBe(true);
    expect(sender.runOutput(id)).toBe('main output');
    expect(sender.typed('main', 'x')).toBe(false); // typing goes straight to the shell
  });

  it('does not take the request if the connection is going, before it is known to be closed', () => {
    terminal('main', 'ready').connected = false;
    const r = request('main', 'ls\n');
    expect(sender.send(r)).toBe(false);
    expect(log).toEqual(['main: not sent: the terminal is disconnected']);
    expect(r.onSent).not.toHaveBeenCalled();
    expect(focused).toBe('button');
  });

  it('gives no id for an Insert, or a Run that cannot be marked', () => {
    terminal('main', 'ready');
    terminal('vim', 'ready', false);
    const insert = { ...request('main', 'ls'), run: false };
    const run = request('vim', 'ls\n');
    sender.send(insert);
    sender.send(run);
    expect(insert.onSent).toHaveBeenCalledWith({ id: null, focusKept: true });
    expect(run.onSent).toHaveBeenCalledWith({ id: null, focusKept: true });
  });
});

describe('a terminal that is opening', () => {
  it('gets the text once it is ready, and only then is it reported as sent', () => {
    const r = request('observe', 'watch\n');
    expect(sender.send(r)).toBe(true); // before the terminal is even on the page
    expect(opening).toBe(r.by);
    const t = terminal('observe', 'starting');
    expect(log).toEqual([]);
    expect(r.onSent).not.toHaveBeenCalled();
    t.current = 'ready';
    sender.settled('observe', true);
    expect(log).toEqual(['observe<watch\n']);
    expect(r.onSent).toHaveBeenCalledTimes(1);
    expect(opening).toBeNull();
    sender.settled('observe', true);
    expect(log).toHaveLength(1);
  });

  it('lets no other request pass, for whichever terminal', () => {
    terminal('main', 'ready');
    terminal('observe', 'starting');
    const event = request('main', 'event\n');
    sender.send(request('observe', 'watch\n'));
    expect(sender.send(event)).toBe(false);
    expect(sender.send(request('observe', 'watch\n'))).toBe(false); // pressed twice
    sender.settled('main', true); // another terminal's news
    expect(log).toEqual([]);
    sender.settled('observe', true);
    expect(sender.send(event)).toBe(true);
    expect(log).toEqual(['observe<watch\n', 'main<event\n']);
  });

  it('keeps what is typed until after the text', () => {
    terminal('main', 'ready');
    terminal('observe', 'starting');
    sender.send(request('observe', 'pwd\n'));
    expect(sender.typed('observe', 'ec')).toBe(true);
    expect(sender.typed('observe', 'ho')).toBe(true);
    expect(sender.typed('main', 'x')).toBe(false);
    expect(sender.typed('observe', '\x1b[1;1R')).toBe(false); // the shell may be waiting for it
    sender.settled('observe', true);
    expect(log).toEqual(['observe<pwd\n', 'observe<echo']);
  });

  it('does not take the focus back from where the reader moved it', () => {
    terminal('observe', 'starting');
    const r = request('observe', 'watch\n');
    sender.send(r);
    focused = 'elsewhere';
    sender.settled('observe', true);
    expect(focused).toBe('elsewhere');
    expect(r.onSent.mock.calls[0][0].focusKept).toBe(false);
  });

  it('says so if it does not start, and reports nothing as sent', () => {
    const t = terminal('observe', 'starting');
    const r = request('observe', 'watch\n');
    sender.send(r);
    sender.typed('observe', 'x');
    t.current = 'closed';
    sender.settled('observe', false);
    expect(log).toEqual(['observe: not sent: the terminal did not start']);
    expect(r.onSent).not.toHaveBeenCalled();
    expect(opening).toBeNull();
    expect(sender.send(r)).toBe(false); // until it is reconnected
  });

  it('reports nothing as sent if the connection is going by then', () => {
    const t = terminal('observe', 'starting');
    const r = request('observe', 'watch\n');
    sender.send(r);
    sender.typed('observe', 'x');
    t.connected = false;
    sender.settled('observe', true);
    expect(log).toEqual(['observe: not sent: the terminal is disconnected']);
    expect(r.onSent).not.toHaveBeenCalled();
    expect(focused).toBe('button');
    expect(opening).toBeNull();
  });

  it('can be closed, which drops the request', () => {
    terminal('main', 'ready');
    terminal('observe', 'starting');
    sender.send(request('observe', 'watch\n'));
    sender.cancel('main');
    expect(opening).not.toBeNull();
    sender.cancel('observe');
    sender.register('observe', null);
    sender.settled('observe', true);
    expect(opening).toBeNull();
    sender.send(request('main', 'ls\n'));
    expect(log).toEqual(['main<ls\n']);
  });
});

it('does not send when there are too many terminals', () => {
  full = true;
  expect(sender.send(request('five', 'ls\n'))).toBe(false);
  expect(opening).toBeNull();
});

it.each([
  ['\x1b[24;80R', true], // cursor position
  ['\x1b[?1;2c', true], // device attributes
  ['\x1b[?2026;2$y', true], // mode
  ['\x1b]11;rgb:1e1e/1e1e/1e1e\x1b\\', true], // background colour
  ['\x1bP1$r0m\x1b\\', true],
  ['echo ', false],
  ['\r', false],
  ['\x1b', false],
  ['\x1b[A', false], // arrow up
  ['\x1b[3~', false], // delete
  ['\x1b[200~ls\x1b[201~', false], // paste
])('%j is an answer of xterm.js itself: %s', (data, report) => {
  expect(isReport(data)).toBe(report);
});
