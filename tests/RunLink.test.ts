import { describe, expect, it } from 'vitest';
import { createRunLink, readRunLink } from '../src/engine/RunLink';

describe('shared campaign links', () => {
  const pages = 'https://lallievi-cell.github.io/blastwire/';

  it('round-trips only the public code and specialist on the GitHub Pages path', () => {
    const run = { seed: 'BW-A7Q2-9F', chassisId: 'tesla' } as const;
    const link = createRunLink(`${pages}?unused=old#menu`, run);
    expect(link).toBe(`${pages}?seed=BW-A7Q2-9F&chassis=tesla`);
    expect(readRunLink(link)).toEqual(run);
  });

  it('accepts a lowercase code and ignores an unknown specialist', () => {
    expect(readRunLink(`${pages}?seed=bw-a7q2-9f&chassis=prototype`)).toEqual({ seed: 'BW-A7Q2-9F' });
  });

  it('discards invalid, absent, or ambiguous codes', () => {
    expect(readRunLink('relative/path?seed=BW-1')).toBeNull();
    expect(readRunLink(`${pages}?seed=A&seed=B`)).toBeNull();
    expect(readRunLink(`${pages}?seed=%3Cscript%3E`)).toBeNull();
    expect(readRunLink(`${pages}?seed=ABCDEFGHIJKLMNOPQ`)).toBeNull();
    expect(readRunLink(pages)).toBeNull();
  });
});
