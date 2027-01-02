import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MAX_MS, QUIET_MS, waitForQuiet } from './settle';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('settles once the output has paused', () => {
  const settled = vi.fn();
  const wait = waitForQuiet(settled);
  vi.advanceTimersByTime(QUIET_MS * 2); // nothing printed yet: the shell has not started
  wait.output();
  vi.advanceTimersByTime(QUIET_MS - 1);
  wait.output();
  vi.advanceTimersByTime(QUIET_MS - 1);
  expect(settled).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(settled).toHaveBeenCalledTimes(1);
  wait.output();
  vi.advanceTimersByTime(MAX_MS * 2);
  expect(settled).toHaveBeenCalledTimes(1);
});

it('does not wait forever for a shell that keeps printing', () => {
  const settled = vi.fn();
  const wait = waitForQuiet(settled);
  for (let t = 0; t < MAX_MS; t += 100) {
    expect(settled).not.toHaveBeenCalled();
    wait.output();
    vi.advanceTimersByTime(100);
  }
  expect(settled).toHaveBeenCalledTimes(1);
});

it('does nothing once cancelled', () => {
  const settled = vi.fn();
  const wait = waitForQuiet(settled);
  wait.output();
  wait.cancel();
  wait.output();
  vi.advanceTimersByTime(MAX_MS * 2);
  expect(settled).not.toHaveBeenCalled();
});
