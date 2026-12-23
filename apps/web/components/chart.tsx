'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { change, short } from '@/lib/finance';

export interface Series { name: string; values: number[] }
const COLOR = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)'], H = 220, LEFT = 74, TOP = 8, FOOT = 24, GAP = 2;
/** Round steps of 1, 2 or 5, so the axis reads 0, 2 lakh, 4 lakh. */
function ticks(lo: number, hi: number): number[] {
  const raw = (hi - lo || 100) / 4, p = 10 ** Math.floor(Math.log10(raw)), step = p * ([1, 2, 5, 10].find((m) => m * p >= raw) ?? 10), out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) out.push(v);
  return out;
}
/** A bar with a round end where the value is and a square one on the baseline. */
const bar = (x: number, w: number, y0: number, y1: number) => { const up = y1 < y0, r = Math.min(4, w / 2, Math.abs(y1 - y0)), d = up ? r : -r; return `M${x},${y0}V${y1 + d}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + d}V${y0}Z`; };

/** Amounts side by side over months or years. One axis, at most three series, and always a table with the same numbers. */
export function Columns({ title, labels, series, first = 'Month', testid }: { title: string; labels: string[]; series: Series[]; first?: string; testid?: string }) {
  const box = useRef<HTMLDivElement>(null), id = useId(); const [w, setW] = useState(640); const [on, setOn] = useState<number | null>(null);
  useEffect(() => { const o = new ResizeObserver(([e]) => setW(Math.max(240, e.contentRect.width))); if (box.current) o.observe(box.current); return () => o.disconnect(); }, []);
  const all = series.flatMap((s) => s.values), t = ticks(Math.min(0, ...all), Math.max(0, ...all)), lo = t[0], hi = t[t.length - 1], y = (v: number) => TOP + ((hi - v) / (hi - lo)) * (H - TOP - FOOT);
  const band = (w - LEFT) / labels.length, thick = Math.max(2, Math.min(24, (band * 0.72 - GAP * (series.length - 1)) / series.length)), group = thick * series.length + GAP * (series.length - 1), every = Math.ceil(labels.length / Math.max(1, Math.floor((w - LEFT) / 58)));
  return (
    <figure className="chart" ref={box} data-testid={testid} style={{ marginInline: 0 }}>
      <figcaption id={id}><strong>{title}</strong></figcaption>
      {series.length > 1 && <ul className="legend">{series.map((s, i) => <li key={s.name}><i style={{ background: COLOR[i] }} />{s.name}</li>)}</ul>}
      <div style={{ position: 'relative' }}>
        <svg height={H} viewBox={`0 0 ${w} ${H}`} role="group" aria-labelledby={id} onMouseLeave={() => setOn(null)}>
          {t.map((v) => <g key={v}><line x1={LEFT} x2={w} y1={y(v)} y2={y(v)} stroke={v === 0 ? 'var(--line-strong)' : 'var(--line)'} /><text x={LEFT - 8} y={y(v) + 4} textAnchor="end">{short(v)}</text></g>)}
          {labels.map((l, i) => { const x = LEFT + band * i + (band - group) / 2; return (
            <g key={l}>{series.map((s, k) => s.values[i] !== 0 && <path key={s.name} d={bar(x + k * (thick + GAP), thick, y(0), y(s.values[i]))} fill={COLOR[k]} />)}
              {i % every === 0 && <text x={LEFT + band * (i + 0.5)} y={H - 6} textAnchor="middle">{l}</text>}
              <rect x={LEFT + band * i} y={TOP} width={band} height={H - TOP - FOOT} fill={on === i ? 'var(--ink)' : 'transparent'} fillOpacity={on === i ? 0.05 : 0} tabIndex={0} role="img" aria-label={`${l}: ${series.map((s) => `${s.name} ${formatTaka(s.values[i])}`).join(', ')}`} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)} /></g>); })}
        </svg>
        {on !== null && on < labels.length && <div className="tip" style={LEFT + band * on > w / 2 ? { right: w - LEFT - band * on + 6 } : { left: LEFT + band * (on + 1) + 6 }}><b>{first} {labels[on]}</b>{series.map((s, k) => <span key={s.name}><i style={{ background: COLOR[k] }} /><strong>{formatTaka(s.values[on])}</strong> {series.length > 1 && s.name}</span>)}</div>}
      </div>
      <details><summary>The same numbers as a table</summary><div className="scroll"><table><thead><tr><th>{first}</th>{series.map((s) => <th key={s.name} className="num">{s.name}</th>)}</tr></thead><tbody>{labels.map((l, i) => <tr key={l}><td>{l}</td>{series.map((s) => <td key={s.name} className="num">{formatTaka(s.values[i])}</td>)}</tr>)}</tbody></table></div></details>
    </figure>
  );
}

/** More or less than before, per group. The sign is always written; the colour only helps. */
export function ChangeBars({ rows, testid }: { rows: { label: string; bps: number | null; title?: string }[]; testid?: string }) {
  const most = Math.max(1, ...rows.map((r) => Math.abs(r.bps ?? 0)));
  return (
    <div className="signed-bars" data-testid={testid}>{rows.map((r) => { const v = r.bps ?? 0, half = (Math.abs(v) / most) * 50; return (
      <div key={r.label} title={r.title}><span>{r.label}</span><span className="track" aria-hidden="true">{v !== 0 && <i style={{ width: `${half}%`, ...(v > 0 ? { left: '50%', background: 'var(--chart-2)', borderRadius: '0 4px 4px 0' } : { right: '50%', background: 'var(--chart-1)', borderRadius: '4px 0 0 4px' }) }} />}</span><strong className="num">{change(r.bps)}</strong></div>); })}</div>
  );
}
