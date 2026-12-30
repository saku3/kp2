import { focusCurrentStep, focusFirstVisibleStep, setStepMode, useCurrentStep, useStepMode } from './step';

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
