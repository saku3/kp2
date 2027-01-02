import type { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TerminalClient } from './terminal';

/** Just enough of a WebSocket, connected by the test. */
class Socket {
  static OPEN = 1;
  readyState = 0;
  sent: unknown[] = [];
  onopen = () => {};
  onclose = () => {};
  send = (data: unknown) => void this.sent.push(data);
  open() {
    this.readyState = Socket.OPEN;
    this.onopen();
  }
}

let socket: Socket;
let typing: Set<(data: string) => void>;
const type = (data: string) => typing.forEach((l) => l(data));
const term = {
  cols: 80,
  rows: 24,
  write: () => {},
  focus: () => {},
  onData: (l: (data: string) => void) => {
    typing.add(l);
    return { dispose: () => typing.delete(l) };
  },
  onBinary: () => ({ dispose: () => {} }),
  onResize: () => ({ dispose: () => {} }),
} as unknown as Terminal;

beforeEach(() => {
  typing = new Set();
  vi.stubGlobal(
    'WebSocket',
    class extends Socket {
      constructor() {
        super();
        socket = this;
      }
    },
  );
});
afterEach(() => void vi.unstubAllGlobals());

it('offers what is typed from before it is connected until it is closed', () => {
  const onTyped = vi.fn(() => true);
  void new TerminalClient(term, { wsUrl: 'ws://test', focus: () => false, onTyped }).connect();
  type('a');
  socket.open();
  type('b');
  expect(onTyped.mock.calls).toEqual([['a'], ['b']]);
  expect(socket.sent).toHaveLength(1); // the size; what is typed was taken
  socket.onclose();
  type('c');
  expect(onTyped).toHaveBeenCalledTimes(2);
});

it('tells whether input was sent', () => {
  const client = new TerminalClient(term, { wsUrl: 'ws://test', focus: () => false });
  expect(client.sendInput('a')).toBe(false);
  void client.connect();
  expect(client.sendInput('a')).toBe(false);
  socket.open();
  expect(client.sendInput('a')).toBe(true);
  socket.readyState = 2; // closing: the server has ended it, and onclose is still to come
  expect(client.sendInput('a')).toBe(false);
  expect(socket.sent).toHaveLength(2); // the size, and one input
});
