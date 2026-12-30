import { beforeEach, describe, expect, it } from 'vitest';
import { forgetAllSteps, forgetFolderSteps, getCurrentStep, isDryRun, isDryRunDone, markDryRunDone, markStep, setDryRun, setStepMode } from './step';

const A = JSON.stringify(['notes', 'a.md']);
const B = JSON.stringify(['other', 'b.md']);

/** Just enough of a rendered runnable block for markStep. */
const block = (scope: string, id: string) =>
  ({ dataset: { stepId: id }, closest: () => ({ dataset: { stepScope: scope } }) }) as unknown as HTMLElement;

beforeEach(() => {
  setStepMode(false);
  forgetAllSteps();
  setStepMode(true);
});

describe('dry run', () => {
  it('goes back to the steps from before it when it ends', () => {
    markStep(block(A, 'a2'));
    setDryRun(true);
    expect(getCurrentStep(A)).toBe('a2');
    markStep(block(A, 'a9'));
    markStep(block(B, 'b1'));
    setDryRun(false);
    expect(getCurrentStep(A)).toBe('a2');
    expect(getCurrentStep(B)).toBeNull();
  });

  it('keeps the steps from before it when turned on again while on', () => {
    markStep(block(A, 'a2'));
    setDryRun(true);
    markStep(block(A, 'a9'));
    setDryRun(true);
    setDryRun(false);
    expect(getCurrentStep(A)).toBe('a2');
  });

  it('ends with step mode', () => {
    markStep(block(A, 'a2'));
    setDryRun(true);
    markStep(block(A, 'a9'));
    setStepMode(false);
    expect(isDryRun()).toBe(false);
    expect(getCurrentStep(A)).toBe('a2');
  });

  it('marks a block only in its own document, and only as it was written', () => {
    setDryRun(true);
    markDryRunDone(A, '1/1:echo A1');
    expect(isDryRunDone(A, '1/1:echo A1')).toBe(true);
    expect(isDryRunDone(B, '1/1:echo A1')).toBe(false);
    expect(isDryRunDone(A, '1/1:echo edited')).toBe(false);
    expect(isDryRunDone(A, undefined)).toBe(false); // no longer runnable
  });

  it('starts without the marks of the one before', () => {
    setDryRun(true);
    markDryRunDone(A, 'a1');
    setDryRun(false);
    expect(isDryRunDone(A, 'a1')).toBe(false);
    setDryRun(true);
    expect(isDryRunDone(A, 'a1')).toBe(false);
  });

  it('forgets the marks of a forgotten folder', () => {
    setDryRun(true);
    markDryRunDone(A, 'a1');
    markDryRunDone(B, 'b1');
    forgetFolderSteps('notes');
    expect(isDryRunDone(A, 'a1')).toBe(false);
    expect(isDryRunDone(B, 'b1')).toBe(true);
  });

  it('does not bring back steps of a closed shell', () => {
    markStep(block(A, 'a2'));
    setDryRun(true);
    forgetAllSteps();
    setDryRun(false);
    expect(getCurrentStep(A)).toBeNull();
  });

  it('does not bring back steps of a forgotten folder', () => {
    markStep(block(A, 'a2'));
    markStep(block(B, 'b1'));
    setDryRun(true);
    forgetFolderSteps('notes');
    setDryRun(false);
    expect(getCurrentStep(A)).toBeNull();
    expect(getCurrentStep(B)).toBe('b1');
  });
});
