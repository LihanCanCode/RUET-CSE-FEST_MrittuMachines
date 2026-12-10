/** Owner: Member 2 (Rules). */
import { describe, it } from 'vitest';

describe('rule compiler', () => {
  it.todo('compiles Night 0 R-1 R-ATO-02 to the RL 1.7 example JSON');
  it.todo('compiles Night 0 R-2 R-ATO-02 (reworded) to the same JSON');
  it.todo('compiles Night 0 R-2 R-ATO-03');
  it.todo('maps every boundary phrase to the right operator');
});

describe('evaluator', () => {
  it.todo('missing / null / wrong type makes every op false except is_missing');
  it.todo('booleans are not numbers');
  it.todo('contains_any is NFC + case-insensitive substring');
  it.todo('empty all is true, empty any is false');
});
