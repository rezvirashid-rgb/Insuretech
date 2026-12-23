import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
const v = Object.fromEntries([...css.matchAll(/--([\w-]+):(#[0-9a-f]{3,6})/g)].map((m) => [m[1], m[2]]));
const light = (hex: string) => {
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('design tokens are readable (WCAG AA)', () => {
  it.each([
    ['ink', 'bg'], ['muted', 'bg'], ['muted', 'sunken'], ['muted', 'card'], ['teal-600', 'card'], ['teal-600', 'bg'], ['brand-ink', 'teal-600'], ['brand-ink', 'teal-700'], ['teal-800', 'teal-100'],
    ['teal-100', 'teal-800'], ['teal-100', 'teal-700'], ['teal-100', 'teal-600'], ['teal-100', 'teal-950'], ['ok', 'ok-bg'], ['warn', 'warn-bg'], ['warn', 'sun-100'], ['danger', 'danger-bg'], ['danger', 'card'], ['info', 'info-bg'],
  ])('%s text on %s', (text, surface) => { expect(contrast(v[text], v[surface])).toBeGreaterThanOrEqual(4.5); });
  it.each(['chart-1', 'chart-2', 'chart-3'])('%s can be seen on a card', (c) => { expect(contrast(v[c], v.card)).toBeGreaterThanOrEqual(3); });
  it('field borders can be seen', () => { expect(contrast(v['line-strong'], v.card)).toBeGreaterThanOrEqual(3); });
});
