import { Fragment, useCallback, useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { followDrag } from './drag';
import { Sender } from './sender';
import { closeShare, dragShares, shareOf, type Shares } from './shares';
import { forgetAllSteps } from './step';
import { MAIN } from './term-target';
import { TerminalPane, type TerminalHandle } from './TerminalPane';
import { closeTerminal, openTerminal, setOpening, useTerminals } from './terminals';

export type TerminalsHandle = Pick<Sender, 'send' | 'runOutput'>;

/**
 * The terminals, one above the other, so that what one shows can be watched while another runs
 * something. The main one stays first and is never re-mounted when others open or close.
 */
export function TerminalStack({ onReady }: { onReady: (handle: TerminalsHandle | null) => void }) {
  const names = useTerminals();
  const [sender] = useState(() => new Sender({ open: openTerminal, setOpening, focused: () => document.activeElement }));
  useEffect(() => {
    onReady(sender);
    return () => onReady(null);
  }, [onReady, sender]);
  const register = useCallback((name: string, handle: TerminalHandle | null) => sender.register(name, handle), [sender]);
  const settled = useCallback((name: string, ready: boolean) => sender.settled(name, ready), [sender]);
  const typed = useCallback((name: string, data: string) => sender.typed(name, data), [sender]);

  const [shares, setShares] = useState<Shares>(new Map());
  const close = (name: string) => {
    sender.cancel(name);
    forgetAllSteps(); // as for Reconnect: the shell the steps ran in is gone
    setShares((s) => closeShare(s, names.filter((n) => n !== name)));
    closeTerminal(name);
  };

  const [dragging, setDragging] = useState(false);
  const drag = (e: ReactPointerEvent<HTMLDivElement>, above: string, below: string) => {
    const top = e.currentTarget.previousElementSibling?.getBoundingClientRect().top;
    const bottom = e.currentTarget.nextElementSibling?.getBoundingClientRect().bottom;
    if (top === undefined || bottom === undefined) return;
    setDragging(true);
    followDrag(
      e,
      (ev) => setShares((s) => dragShares(s, above, below, (ev.clientY - top) / (bottom - top))),
      () => setDragging(false),
    );
  };

  return (
    <div className={`split${dragging ? ' is-dragging' : ''}`}>
      {names.map((name, i) => (
        <Fragment key={name}>
          {i > 0 && <div className="split-divider" role="separator" aria-orientation="horizontal" onPointerDown={(e) => drag(e, names[i - 1], name)} />}
          <div className="terminal-slot" style={{ flexGrow: shareOf(shares, name) }}>
            <TerminalPane
              name={name}
              showName={names.length > 1}
              onReady={register}
              onSettled={settled}
              onTyped={typed}
              onClose={name === MAIN ? undefined : close}
            />
          </div>
        </Fragment>
      ))}
    </div>
  );
}
