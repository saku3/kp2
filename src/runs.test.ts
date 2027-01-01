import { beforeEach, describe, expect, it } from 'vitest';
import { awaitRun, forgetAllRuns, forgetMissingRuns, getLatestRun, hasRuns, setAwaitedRun, setLatestRun, syncRuns } from './runs';

const A = JSON.stringify(['notes', 'a.md']);
const B = JSON.stringify(['other', 'b.md']);

beforeEach(forgetAllRuns);

describe('latest Run of a block', () => {
  it('belongs to that block of that document only', () => {
    setLatestRun(A, '1/1:echo A1', 1);
    expect(getLatestRun(A, '1/1:echo A1')).toBe(1);
    expect(getLatestRun(B, '1/1:echo A1')).toBeNull();
    expect(getLatestRun(A, '1/1:echo edited')).toBeNull();
    expect(getLatestRun(A, undefined)).toBeNull(); // not runnable
  });

  it('is replaced by the next one, and gone when that is not tracked', () => {
    setLatestRun(A, 'a1', 1);
    setLatestRun(A, 'a1', 2);
    expect(getLatestRun(A, 'a1')).toBe(2);
    setLatestRun(A, 'a1', null);
    expect(getLatestRun(A, 'a1')).toBeNull();
  });

  it('does not come back with an id that was gone for a while', () => {
    setLatestRun(A, '1/1:n', 1);
    setLatestRun(A, '1/1:other', 2);
    setLatestRun(B, '1/1:n', 3);
    syncRuns(A, new Set(['1/2:n', '2/2:n', '1/1:other'])); // a copy of the block was added
    setLatestRun(A, '1/2:n', 4);
    syncRuns(A, new Set(['1/1:n', '1/1:other'])); // and removed
    expect(getLatestRun(A, '1/1:n')).toBeNull();
    expect(getLatestRun(A, '1/2:n')).toBeNull();
    expect(getLatestRun(A, '1/1:other')).toBe(2);
    expect(getLatestRun(B, '1/1:n')).toBe(3);
  });

  it('is forgotten when its document is no longer in the folder', () => {
    const A2 = JSON.stringify(['notes', 'a2.md']);
    setLatestRun(A, 'a1', 1);
    setLatestRun(A2, 'a1', 2);
    setLatestRun(B, 'b1', 3);
    forgetMissingRuns('notes', ['a2.md']);
    expect(getLatestRun(A, 'a1')).toBeNull();
    expect(getLatestRun(A2, 'a1')).toBe(2);
    expect(getLatestRun(B, 'b1')).toBe(3); // another folder
  });
});

describe('Run that waits for its terminal', () => {
  it('is the latest Run of its block once sent', () => {
    awaitRun(A, 'a1');
    expect(getLatestRun(A, 'a1')).toBeNull();
    expect(hasRuns(A)).toBe(true); // so its document is read when it changes
    syncRuns(A, new Set(['a1']));
    forgetMissingRuns('notes', ['a.md']);
    setAwaitedRun(1);
    expect(getLatestRun(A, 'a1')).toBe(1);
  });

  it.each([
    ['its block', () => syncRuns(A, new Set(['other']))],
    ['its document', () => forgetMissingRuns('notes', ['b.md'])],
    ['its folder', () => forgetAllRuns()],
  ])('is not kept when %s went meanwhile', (_, forget) => {
    awaitRun(A, 'a1');
    forget();
    setAwaitedRun(1);
    expect(getLatestRun(A, 'a1')).toBeNull();
    expect(hasRuns(A)).toBe(false);
  });
});
