import { focusFirstVisibleStep, setStepMode, useStepMode } from './step';

const StepIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M3 3.5v9l6-4.5-6-4.5ZM12 3.5v9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** Header switch for step mode: after a Run, focus moves to the next Run so Enter runs the next block. */
export function StepToggle() {
  const on = useStepMode();
  return (
    <button
      type="button"
      className={`header-toggle step-toggle${on ? ' is-on' : ''}`}
      onClick={() => {
        setStepMode(!on);
        if (!on) focusFirstVisibleStep();
      }}
      aria-pressed={on}
      title={on ? 'Turn off step mode' : 'Step mode: after Run, focus moves to the next Run, so Enter runs the next block'}
    >
      <StepIcon />
      <span>Step</span>
    </button>
  );
}
