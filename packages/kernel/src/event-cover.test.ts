import { describe, expect, it } from 'vitest';
import { aboveLimit, capacity, keptOf } from './reinsurance';

describe('cover above a limit', () => {
  const cover = { retentionPaisa: 2_000, limitPaisa: 8_000 };
  it('pays only what lies above the limit, up to its own limit', () => {
    expect([0, 2_000, 2_001, 10_000, 50_000].map((v) => aboveLimit(v, cover))).toEqual([0, 0, 1, 8_000, 8_000]);
    expect(keptOf(12_500, 2000, cover)).toEqual({ sharePaisa: 2_500, abovePaisa: 8_000, keptPaisa: 2_000 });
  });
  it('the parts always add up, and selling up to capacity never leaves us above what we accept', () => {
    let s = 7;
    const next = (n: number) => (s = (s * 48271) % 2147483647) % n;
    for (let i = 0; i < 3000; i++) {
      const c = { retentionPaisa: next(1_000_000), limitPaisa: next(1_000_000) }, bps = next(9000), accept = next(2_000_000), gross = next(5_000_000);
      const k = keptOf(gross, bps, c);
      expect(k.sharePaisa + k.abovePaisa + k.keptPaisa).toBe(gross);
      expect(keptOf(capacity(accept, bps, c), bps, c).keptPaisa).toBeLessThanOrEqual(accept + 1);
    }
  });
});
