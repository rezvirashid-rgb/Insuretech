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

export interface Curve { name: string; points: { at: string; value: number }[] }
/** One measurement over time against its line. Hover or the arrow keys read a moment; the table has the same numbers. */
export function Levels({ title, curves, line, lineName, say, testid }: { title: string; curves: Curve[]; line: number; lineName: string; say: (v: number) => string; testid?: string }) {
  const box = useRef<HTMLDivElement>(null), id = useId(); const [w, setW] = useState(640); const [on, setOn] = useState<number | null>(null);
  useEffect(() => { const o = new ResizeObserver(([e]) => setW(Math.max(240, e.contentRect.width))); if (box.current) o.observe(box.current); return () => o.disconnect(); }, []);
  const times = [...new Set(curves.flatMap((c) => c.points.map((p) => Date.parse(p.at))))].sort((a, b) => a - b), maps = curves.map((c) => new Map(c.points.map((p) => [Date.parse(p.at), p.value])));
  if (!times.length) return <p className="muted">No measurements yet.</p>;
  const all = curves.flatMap((c) => c.points.map((p) => p.value)), t = ticks(Math.min(...all, line) * 0.9, Math.max(...all, line)), lo = t[0], hi = t[t.length - 1], left = 56;
  const y = (v: number) => TOP + ((hi - v) / (hi - lo)) * (H - TOP - FOOT), x = (at: number) => left + 6 + ((at - times[0]) / Math.max(1, times[times.length - 1] - times[0])) * (w - left - 14);
  const when = (at: number, o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', ...o }), marks = [0, 0.33, 0.66, 1].map((k) => times[Math.round(k * (times.length - 1))]);
  const near = (px: number) => { let b = 0; times.forEach((a, i) => { if (Math.abs(x(a) - px) < Math.abs(x(times[b]) - px)) b = i; }); return b; }, full = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } as const;
  return (
    <figure className="chart" ref={box} data-testid={testid} style={{ marginInline: 0 }}>
      <figcaption id={id}><strong>{title}</strong></figcaption>
      {curves.length > 1 && <ul className="legend">{curves.map((c, i) => <li key={c.name}><i style={{ background: COLOR[i] }} />{c.name}</li>)}</ul>}
      <div style={{ position: 'relative' }}>
        <svg height={H} viewBox={`0 0 ${w} ${H}`} role="img" aria-labelledby={id} tabIndex={0} onMouseLeave={() => setOn(null)} onBlur={() => setOn(null)} onFocus={() => setOn(times.length - 1)} onMouseMove={(e) => setOn(near(e.clientX - e.currentTarget.getBoundingClientRect().left))}
          onKeyDown={(e) => { if (e.key === 'ArrowLeft') setOn(Math.max(0, (on ?? times.length) - 1)); if (e.key === 'ArrowRight') setOn(Math.min(times.length - 1, (on ?? -1) + 1)); }}>
          {t.map((v) => <g key={v}><line x1={left} x2={w} y1={y(v)} y2={y(v)} stroke="var(--line)" /><text x={left - 8} y={y(v) + 4} textAnchor="end">{say(v)}</text></g>)}
          <line x1={left} x2={w} y1={y(line)} y2={y(line)} stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="6 4" /><text x={w - 4} y={y(line) - 6} textAnchor="end" style={{ fontWeight: 600, fill: 'var(--ink)' }}>{lineName} {say(line)}</text>
          {curves.map((c, k) => <path key={c.name} d={c.points.map((p, i) => `${i ? 'L' : 'M'}${x(Date.parse(p.at)).toFixed(1)},${y(p.value).toFixed(1)}`).join('')} fill="none" stroke={COLOR[k]} strokeWidth={2} strokeLinejoin="round" />)}
          {marks.filter((m, i) => marks.indexOf(m) === i).map((m, i, a) => <text key={m} x={x(m)} y={H - 6} textAnchor={i === 0 ? 'start' : i === a.length - 1 ? 'end' : 'middle'}>{when(m)}</text>)}
          {on !== null && times[on] !== undefined && <g><line x1={x(times[on])} x2={x(times[on])} y1={TOP} y2={H - FOOT} stroke="var(--line-strong)" />{maps.map((m, k) => m.has(times[on]) && <circle key={k} cx={x(times[on])} cy={y(m.get(times[on])!)} r={4.5} fill={COLOR[k]} stroke="var(--surface)" strokeWidth={2} />)}</g>}
        </svg>
        {on !== null && times[on] !== undefined && <div className="tip" style={x(times[on]) > w / 2 ? { right: w - x(times[on]) + 10 } : { left: x(times[on]) + 10 }}><b>{when(times[on], full)}</b>{curves.map((c, k) => maps[k].has(times[on]) && <span key={c.name}><i style={{ background: COLOR[k] }} />{c.name} {say(maps[k].get(times[on])!)}</span>)}</div>}
      </div>
      <details><summary>The same numbers as a table</summary><div className="scroll" style={{ maxHeight: 260 }}><table><thead><tr><th>Time</th>{curves.map((c) => <th key={c.name} className="num">{c.name}</th>)}</tr></thead><tbody>{[...times].reverse().map((a) => <tr key={a}><td>{when(a, full)}</td>{maps.map((m, k) => <td key={k} className="num">{m.has(a) ? say(m.get(a)!) : ''}</td>)}</tr>)}</tbody></table></div></details>
    </figure>
  );
}
