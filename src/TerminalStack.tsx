import { Fragment, useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { followDrag } from './drag';
import { forgetAllSteps } from './step';
import { MAIN } from './term-target';
import { TerminalPane, type TerminalHandle } from './TerminalPane';
import { closeTerminal, openTerminal, useTerminals } from './terminals';

export interface TerminalsHandle {
  /**
   * Send text to a terminal as if typed, opening the terminal if needed. With `run`, the text is
   * tracked for runOutput. Null if it was not sent (the terminal is disconnected, or there are too
   * many); otherwise an id for runOutput, itself null if the Run is not tracked.
   */
  send(term: string, text: string, run: boolean): { id: number | null } | null;
  /** See TerminalHandle.runOutput. */
  runOutput(id: number): string | null;
}

/** What waits for a shell that is still starting. */
interface Waiting {
  text: string;
  runId: number | null;
  /** Where focus was: it moves to the terminal only if it has not gone elsewhere since. */
  focused: Element | null;
}

// Unique over all terminals and their reconnects, so an id never matches another Run.
let nextRunId = 1;

/** No terminal is dragged smaller than this share of the two that a divider is between. */
const MIN_SHARE = 0.15;

/**
 * The terminals, one above the other, so that what one shows can be watched while another runs
 * something. The main one stays first and is never re-mounted when others open or close.
 */
export function TerminalStack({ onReady }: { onReady: (handle: TerminalsHandle | null) => void }) {
  const names = useTerminals();
  const handles = useRef(new Map<string, TerminalHandle>());
  const waiting = useRef(new Map<string, Waiting[]>());

  const register = useCallback((name: string, handle: TerminalHandle | null) => {
    if (handle) handles.current.set(name, handle);
    else handles.current.delete(name);
  }, []);

  const settled = useCallback((name: string, ready: boolean) => {
    const queue = waiting.current.get(name) ?? [];
    waiting.current.delete(name);
    const t = handles.current.get(name);
    if (!t) return;
    for (const { text, runId, focused } of queue) {
      if (!ready) {
        t.note('not sent: the terminal did not start');
        continue;
      }
      if (runId !== null) t.markRun(runId);
      t.send(text);
      if (document.activeElement === focused) t.focus();
    }
  }, []);

  useEffect(() => {
    onReady({
      send: (term, text, run) => {
        if (!openTerminal(term)) return null;
        const t = handles.current.get(term);
        const state = t?.state() ?? 'starting'; // not mounted yet
        if (state === 'closed') return null;
        const id = run ? nextRunId++ : null;
        if (!t || state === 'starting') {
          const queue = waiting.current.get(term) ?? [];
          waiting.current.set(term, [...queue, { text, runId: id, focused: document.activeElement }]);
          return { id };
        }
        const tracked = id !== null && t.markRun(id); // before sending, so the mark is on the prompt the command is typed after
        t.send(text);
        t.focus();
        return { id: tracked ? id : null };
      },
      runOutput: (id) => {
        for (const t of handles.current.values()) {
          const text = t.runOutput(id);
          if (text !== null) return text;
        }
        return null;
      },
    });
    return () => onReady(null);
  }, [onReady]);

  const close = (name: string) => {
    waiting.current.delete(name);
    forgetAllSteps(); // as for Reconnect: the shell the steps ran in is gone
    closeTerminal(name);
  };

  // Heights as shares, 1 each until a divider is dragged.
  const [shares, setShares] = useState<Record<string, number>>({});
  const [dragging, setDragging] = useState(false);
  const share = (name: string) => shares[name] ?? 1;
  const drag = (e: ReactPointerEvent<HTMLDivElement>, above: string, below: string) => {
    const top = e.currentTarget.previousElementSibling?.getBoundingClientRect().top;
    const bottom = e.currentTarget.nextElementSibling?.getBoundingClientRect().bottom;
    if (top === undefined || bottom === undefined) return;
    const both = share(above) + share(below);
    setDragging(true);
    followDrag(
      e,
      (ev) => {
        const r = Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, (ev.clientY - top) / (bottom - top)));
        setShares((s) => ({ ...s, [above]: both * r, [below]: both * (1 - r) }));
      },
      () => setDragging(false),
    );
  };

  return (
    <div className={`split${dragging ? ' is-dragging' : ''}`}>
      {names.map((name, i) => (
        <Fragment key={name}>
          {i > 0 && <div className="split-divider" role="separator" aria-orientation="horizontal" onPointerDown={(e) => drag(e, names[i - 1], name)} />}
          <div className="terminal-slot" style={{ flexGrow: share(name) }}>
            <TerminalPane
              name={name}
              showName={names.length > 1}
              onReady={register}
              onSettled={settled}
              onClose={name === MAIN ? undefined : close}
            />
          </div>
        </Fragment>
      ))}
    </div>
  );
}
