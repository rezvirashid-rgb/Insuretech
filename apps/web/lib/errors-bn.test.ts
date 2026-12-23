import { describe, expect, it } from 'vitest';
import { inBangla } from './errors-bn';

describe('refusals in Bangla', () => {
  it('translates what a customer can meet and never shows them English', () => {
    expect(inBangla('/v1/auth/otp/verify', 'Invalid or expired code')).toMatch(/কোডটি/);
    for (const m of ['Sales are closed here because the measurement is close to the line', 'Policy not found', 'Some message nobody translated yet']) expect(inBangla('/v1/me/proposals', m)).not.toMatch(/[A-Za-z]/);
  });
  it('leaves staff messages as they are', () => { expect(inBangla('/v1/tenant/claims/x', 'Claim not found')).toBe('Claim not found'); });
});
