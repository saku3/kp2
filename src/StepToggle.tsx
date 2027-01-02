import { flushSync } from 'react-dom';
import { focusCurrentStep, focusFirstVisibleStep, setDryRun, setStepMode, syncStep, useCurrentStep, useDryRun, useStepMode } from './step';
import { useOpening } from './terminals';

const StepIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M3 3.5v9l6-4.5-6-4.5ZM12 3.5v9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * Header switch for step mode: after a Run, focus moves to the next Run so Enter runs the next
 * block, scrolling on to it first while it is out of view. While it is on, Resume goes back to the
 * current step after focus went elsewhere, or straight to it past the text in between.
 */
export function StepToggle({ scope }: { scope: string }) {
  const on = useStepMode();
  const dryRun = useDryRun();
  const opening = useOpening() !== null;
  const hasCurrent = useCurrentStep(scope) !== null;
  return (
    <>
      <button
        type="button"
        className={`header-toggle step-toggle${on ? ' is-on' : ''}`}
        onClick={() => {
          setStepMode(!on);
          if (!on && !focusCurrentStep()) focusFirstVisibleStep();
        }}
        aria-pressed={on}
        title={on ? 'Turn off step mode' : 'Step mode: after Run, focus moves to the next Run, so Enter runs the next block, or scrolls on while it is out of view. Click a block to start from it.'}
      >
        <StepIcon />
        <span>Step</span>
      </button>
      {on && (
        <button
          type="button"
          className={`header-toggle dry-run-toggle${dryRun ? ' is-on' : ''}`}
          // While a terminal opens it cannot be switched (see setDryRun), nor take the focus, which
          // the Run that waits may have to move on.
          aria-disabled={opening}
          onMouseDown={(e) => {
            if (opening) e.preventDefault();
          }}
          onClick={() => {
            if (opening) return;
            // Rendered before the focus is moved: a dry run can go through blocks that cannot be run.
            flushSync(() => setDryRun(!dryRun));
            // Off: back to the step from before the dry run, unless its block is gone by now.
            if (dryRun) syncStep(scope);
            else if (!focusCurrentStep()) focusFirstVisibleStep();
          }}
          aria-pressed={dryRun}
          title={opening ? 'Wait for the terminal to open' : dryRun ? 'Turn off dry run: Run sends commands again, from the step before the dry run' : 'Dry run: go through the steps without sending anything to the terminal'}
        >
          Dry run
        </button>
      )}
      {on && (
        <button
          type="button"
          className="header-toggle"
          disabled={!hasCurrent}
          onClick={() => focusCurrentStep()}
          title={hasCurrent ? 'Go back to the current step, so Enter runs it' : 'No current step: click a block to start from it'}
        >
          Resume
        </button>
      )}
    </>
  );
}
