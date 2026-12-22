'use client';
import { useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';

interface Line { description: string; benefit: string; amountPaisa: number; confidence: number; issues: string[] }
interface Reading { status: 'DRAFTED' | 'BLOCKED'; actionId: string; notice: string; benefits?: { code: string; name: string }[]; reading: { lines: Line[]; totalPaisa: number; statedTotalPaisa: number | null; warnings: { code: string; message: string }[] } | null }
type Edit = { description: string; benefit: string; taka: string; confidence: number };
const SAMPLE = 'Demo City Hospital\nDiagnosis: Appendicitis\nCabin rent 3 days Tk 15,000\nOperation theatre Tk 38,500\nMedicine Tk 12,250\nAmbulance Tk 2,500\nGrand Total Tk 68,250';

/** The AI fills in the bill, a person checks every line, and only the person can submit it. */
export function BillReader({ preAuthId, token, onDone, onClose }: { preAuthId: string; token: string | null; onDone: () => void; onClose: () => void }) {
  const [text, setText] = useState(''); const [r, setR] = useState<Reading | null>(null); const [lines, setLines] = useState<Edit[]>([]); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<void>) => { setErr(''); setBusy(true); try { await f(); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Network error'); } finally { setBusy(false); } };
  const read = () => run(async () => {
    const x = await api<Reading>(`/v1/hospital/preauths/${preAuthId}/read-bill`, { body: { billText: text }, token });
    setR(x); setLines((x.reading?.lines ?? []).map((l) => ({ description: l.description, benefit: l.benefit, taka: String(l.amountPaisa / 100), confidence: l.confidence })));
  });
  const paisa = (s: string) => Math.round(Number(s) * 100);
  const valid = lines.length > 0 && lines.every((l) => l.benefit !== 'UNKNOWN' && l.description.length > 1 && paisa(l.taka) > 0);
  const submit = () => run(async () => { await api(`/v1/hospital/preauths/${preAuthId}/confirm-bill`, { body: { actionId: r!.actionId, lines: lines.map((l) => ({ description: l.description, benefit: l.benefit, amountPaisa: paisa(l.taka) })) }, token }); onDone(); });
  const set = (i: number, o: Partial<Edit>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...o } : l)));
  return (
    <section className="card" data-testid="bill-reader">
      <div className="row" style={{ justifyContent: 'space-between' }}><h2>Read a bill with AI</h2><button onClick={onClose}>Close</button></div>
      <label htmlFor="bill">Bill text (synthetic data only)</label>
      <textarea id="bill" rows={8} style={{ width: '100%' }} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row" style={{ marginTop: '.5rem' }}><button onClick={() => setText(SAMPLE)} data-testid="sample-bill">Use a sample bill</button><button className="primary" disabled={busy || text.trim().length < 10} onClick={() => void read()} data-testid="read-bill">Read bill</button></div>
      {err && <p className="err" role="alert">{err}</p>}
      {r && <p role="status" data-testid="reading-status">{r.notice}</p>}
      {r?.reading && <>
        {r.reading.warnings.map((w) => <p className="err" key={w.code} data-testid={`warn-${w.code}`}>⚠ {w.message}</p>)}
        <table><thead><tr><th>Item</th><th>Benefit</th><th>Amount (Tk)</th><th>Confidence</th><th /></tr></thead><tbody>
          {lines.map((l, i) => <tr key={i} data-testid="read-line"><td><input aria-label={`Item ${i + 1}`} value={l.description} onChange={(e) => set(i, { description: e.target.value })} /></td>
            <td><select aria-label={`Benefit ${i + 1}`} value={l.benefit} onChange={(e) => set(i, { benefit: e.target.value })}>{l.benefit === 'UNKNOWN' && <option value="UNKNOWN">Choose…</option>}{r.benefits?.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</select></td>
            <td><input aria-label={`Amount ${i + 1}`} inputMode="decimal" style={{ width: '8rem' }} value={l.taka} onChange={(e) => set(i, { taka: e.target.value })} /></td>
            <td>{Math.round(l.confidence * 100)}%{l.confidence < 0.7 && ' ⚠'}</td><td><button aria-label={`Remove item ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button></td></tr>)}
        </tbody></table>
        <button onClick={() => setLines([...lines, { description: '', benefit: r.benefits?.[0]?.code ?? 'UNKNOWN', taka: '', confidence: 1 }])}>Add a line</button>
        <p>Sum of lines <strong>{formatTaka(lines.reduce((s, l) => s + (paisa(l.taka) || 0), 0))}</strong> · printed total {r.reading.statedTotalPaisa === null ? 'not found' : formatTaka(r.reading.statedTotalPaisa)}</p>
        <button className="primary" disabled={busy || !valid} onClick={() => void submit()} data-testid="confirm-bill">I checked every line. Submit</button>
      </>}
    </section>
  );
}
