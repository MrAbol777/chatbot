import { describe, expect, it } from 'vitest';
import { computeSpacerHeight } from './useChatScrollAnchor';

describe('computeSpacerHeight', () => {
  it('adds room so the anchor can reach the top while the reply is short', () => {
    expect(computeSpacerHeight({ anchorTop: 1000, clientHeight: 600, scrollHeightWithoutSpacer: 1200 })).toBe(384);
  });
  it('is zero once the reply fills the viewport', () => {
    expect(computeSpacerHeight({ anchorTop: 1000, clientHeight: 600, scrollHeightWithoutSpacer: 2000 })).toBe(0);
  });
  it('never goes negative near the top', () => {
    expect(computeSpacerHeight({ anchorTop: 4, clientHeight: 600, scrollHeightWithoutSpacer: 300 })).toBe(300);
  });
});
