import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advanceStep, focusCurrentStep, focusStep, forgetAllSteps, getCurrentStep, isDryRun, planAdvance, setDryRun, setStepMode } from './step';
import { setOpening } from './terminals';

// The test setup has no DOM: just enough of the rendered blocks of one document.
const DOC = JSON.stringify(['notes', 'a.md']);
let blocks: ReturnType<typeof block>[];
let active: unknown;

/** A runnable block; without `run`, its Run is disabled and it has nothing to focus. */
function block(id: string, run = true) {
  const button = { focus: () => void (active = button), blur: () => void (active = null) };
  const el = {
    dataset: { stepId: id },
    isConnected: true,
    button,
    closest: () => ({ dataset: { stepScope: DOC }, querySelectorAll: () => [] }),
    querySelector: () => (run ? button : null),
    contains: (other: unknown) => other === button,
  };
  return el;
}
const el = (i: number) => blocks[i] as unknown as HTMLElement;

beforeEach(() => {
  vi.stubGlobal('document', {
    querySelectorAll: () => blocks,
    querySelector: () => null,
    get activeElement() {
      return active;
    },
  });
  blocks = [block('1'), block('2'), block('3', false)];
  active = blocks[0].button;
  forgetAllSteps();
  setStepMode(true);
});
afterEach(() => void vi.unstubAllGlobals());

describe('advanceStep', () => {
  it('moves the focus to the next block', () => {
    advanceStep(el(0));
    expect(getCurrentStep(DOC)).toBe('2');
    expect(active).toBe(blocks[1].button);
  });

  it('takes the focus off the block just run if the next one cannot have it', () => {
    active = blocks[1].button;
    advanceStep(el(1));
    expect(getCurrentStep(DOC)).toBe('3');
    expect(active).toBeNull();
  });

  it('leaves the focus elsewhere alone, there and when told not to move it', () => {
    active = 'terminal';
    advanceStep(el(1));
    expect(active).toBe('terminal');
    advanceStep(el(0), false);
    expect(getCurrentStep(DOC)).toBe('2');
    expect(active).toBe('terminal');
  });
});

describe('planAdvance', () => {
  it('goes on only when called', () => {
    const advance = planAdvance(el(0));
    expect(getCurrentStep(DOC)).toBe('1'); // what is being run
    advance(true);
    expect(active).toBe(blocks[1].button);
  });

  it.each([true, false])('goes on from the block as it is shown now, with the focus if that is on its Run (%s)', (onRun) => {
    const advance = planAdvance(el(0));
    blocks[0].isConnected = false; // another document was shown, and this one again
    blocks = [block('1'), block('2')];
    active = onRun ? blocks[0].button : 'elsewhere';
    advance(false); // the focus is not where it was
    expect(getCurrentStep(DOC)).toBe('2');
    expect(active).toBe(onRun ? blocks[1].button : 'elsewhere');
  });

  it('leaves no focus on the Run of the last block, where Enter would run it again', () => {
    blocks = [block('1')];
    const advance = planAdvance(el(0));
    active = blocks[0].button;
    advance(false);
    expect(getCurrentStep(DOC)).toBeNull();
    expect(active).toBeNull();
  });

  it('leaves a step picked meanwhile as it is', () => {
    blocks = [block('1'), block('2'), block('3')];
    const advance = planAdvance(el(0));
    focusStep(el(2));
    advance(false);
    expect(getCurrentStep(DOC)).toBe('3');
    expect(active).toBe(blocks[2].button);
  });

  it('goes on if the steps were forgotten meanwhile, as when another terminal is closed', () => {
    const advance = planAdvance(el(0));
    forgetAllSteps();
    advance(true);
    expect(getCurrentStep(DOC)).toBe('2');
  });

  it('records the next step for a block that is no longer shown, without touching what is', () => {
    const advance = planAdvance(el(0));
    blocks[0].isConnected = false;
    blocks = [block('other')];
    advance(true);
    expect(getCurrentStep(DOC)).toBe('2');
    expect(active).not.toBe(blocks[0].button);
  });
});

describe('focusCurrentStep', () => {
  it('tells a step that cannot be focused from no step', () => {
    expect(focusCurrentStep()).toBe(false);
    focusStep(el(2)); // its Run is disabled
    expect(focusCurrentStep()).toBe(true);
    expect(getCurrentStep(DOC)).toBe('3');
  });
});

describe('setDryRun', () => {
  it('does not start while a command waits for its terminal, which would be sent in the dry run', () => {
    setOpening('1');
    setDryRun(true);
    expect(isDryRun()).toBe(false);
    setOpening(null);
    setDryRun(true);
    expect(isDryRun()).toBe(true);
    setDryRun(false);
  });
});
