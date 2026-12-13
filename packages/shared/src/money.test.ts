import { describe, it, expect } from 'vitest';
import { toPaisa, addPaisa, mulRate, formatTaka } from './money';
import { normalizeBdMobile } from './phone';

describe('money', () => {
  it('converts taka to integer paisa without float drift', () => {
    expect(toPaisa('0.1')).toBe(10);
    expect(toPaisa(19.99)).toBe(1999);
    expect(toPaisa('-5.5')).toBe(-550);
    expect(addPaisa(toPaisa('0.1'), toPaisa('0.2'))).toBe(30);
  });
  it('rejects invalid amounts', () => {
    expect(() => toPaisa('1.234')).toThrow();
    expect(() => toPaisa('abc')).toThrow();
    expect(() => addPaisa(1.5)).toThrow();
  });
  it('applies rates with explicit rounding', () => {
    expect(mulRate(10001, 0.15)).toBe(1500); // 1500.15 -> 1500
    expect(mulRate(10003, 0.15, 'ceil')).toBe(1501);
    expect(mulRate(10003, 0.15, 'floor')).toBe(1500);
  });
  it('formats with South Asian grouping and Bangla numerals', () => {
    expect(formatTaka(123456789)).toBe('৳12,34,567.89');
    expect(formatTaka(500, 'bn')).toBe('৳৫.০০');
  });
});

describe('phone', () => {
  it('normalises BD mobiles', () => {
    expect(normalizeBdMobile('01712345678')).toBe('+8801712345678');
    expect(normalizeBdMobile('+880 1712-345678')).toBe('+8801712345678');
    expect(normalizeBdMobile('8801912345678')).toBe('+8801912345678');
  });
  it('rejects invalid numbers', () => {
    expect(normalizeBdMobile('01212345678')).toBeNull();
    expect(normalizeBdMobile('12345')).toBeNull();
  });
});
