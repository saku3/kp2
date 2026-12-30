import { beforeEach, describe, expect, it } from 'vitest';
import { forgetFolderRuns, getLatestRun, setLatestRun } from './runs';

const A = JSON.stringify(['notes', 'a.md']);
const B = JSON.stringify(['other', 'b.md']);

beforeEach(() => {
  forgetFolderRuns('notes');
  forgetFolderRuns('other');
});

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

  it('is forgotten with its folder', () => {
    setLatestRun(A, 'a1', 1);
    setLatestRun(B, 'b1', 2);
    forgetFolderRuns('notes');
    expect(getLatestRun(A, 'a1')).toBeNull();
    expect(getLatestRun(B, 'b1')).toBe(2);
  });
});
