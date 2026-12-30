// When a new shell can be typed into. Text sent while it is still starting does run, but shows up
// twice (echoed by the PTY, then again by the shell's line editor) and before the prompt, where
// "Copy output" would not find its start. The shell does not say when it is ready, so wait until its
// output has paused; not forever, as a shell may keep printing.
export const QUIET_MS = 300;
export const MAX_MS = 3000;

/** Calls `onSettled` once: QUIET_MS after the last `output()`, or MAX_MS from now. */
export function waitForQuiet(onSettled: () => void): { output(): void; cancel(): void } {
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  const cancel = () => {
    done = true;
    clearTimeout(quiet);
    clearTimeout(max);
  };
  const settle = () => {
    cancel();
    onSettled();
  };
  const max = setTimeout(settle, MAX_MS);
  return {
    output: () => {
      if (done) return;
      clearTimeout(quiet);
      quiet = setTimeout(settle, QUIET_MS);
    },
    cancel,
  };
}
