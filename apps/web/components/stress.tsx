'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { useDesk } from '@/lib/desk';

interface Row { name: string; families: number; grossPaisa: number; sharePaisa: number; abovePaisa: number; keptPaisa: number; keptWithoutPaisa: number; missed: number }

/** Bad years on paper, with and without the cover above a limit. */
export function Stress() {
  const d = useDesk(), { session, get, run, err } = d; const [v, setV] = useState<{ coverName: string | null; missedSharePct: number; rows: Row[] } | null>(null);
  const load = useCallback(async () => setV(await get('/v1/tenant/climate/stress')), [get]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!v) return err ? <p className="err" role="alert">{err}</p> : null;
  return (
    <section className="card" data-testid="stress"><h2>Bad years, on paper</h2><p className="muted">Today’s book, and one line for a book sold to the ceiling. These are what-ifs with invented assumptions, not a forecast.</p>
      <div className="scroll"><table><thead><tr><th>What happens</th><th className="num">Families paid</th><th className="num">Paid out</th><th className="num">Fixed share pays</th><th className="num">Cover above a limit pays</th><th className="num">We keep</th><th className="num">We would keep without it</th><th className="num">Flooded, paid nothing</th></tr></thead>
        <tbody>{v.rows.map((r) => <tr key={r.name}><td>{r.name}</td><td className="num">{r.families ? r.families.toLocaleString('en-GB') : '—'}</td>{[r.grossPaisa, r.sharePaisa, r.abovePaisa, r.keptPaisa, r.keptWithoutPaisa].map((x, i) => <td className="num" key={i}>{formatTaka(x)}</td>)}<td className="num">{r.missed ? r.missed.toLocaleString('en-GB') : '—'}</td></tr>)}</tbody></table></div>
      <p className="muted">“Flooded, paid nothing” assumes {v.missedSharePct}% of covered families are flooded when the river stops just below the line. The help fund is for them.</p>
    </section>
  );
}
