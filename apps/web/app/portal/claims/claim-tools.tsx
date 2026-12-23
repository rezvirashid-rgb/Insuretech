'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { day, useDesk } from '@/lib/desk';

interface Letter { id: string; audience: string; status: string; body: string; bodyBn: string | null; createdAt: string; sentAt: string | null }
export interface ClaimExtras { id: string; kind: string; status: string; member?: { memberNo: string; name: string } | null; reservePaisa?: number; reserves?: { at: string; afterPaisa: number; reason: string }[]; letters?: Letter[]; captures?: { id: string; sha256: string; capturedAt: string; lat: number | null; lng: number | null }[]; details?: { photos?: { name: string }[]; confirmation?: string } }
interface Line { lineId: string; description: string; claimedPaisa: number; eligiblePaisa: number; agreedPaisa: number | null; proposedPaisa: number; verdict: string }
interface Exam { assessment: { lines: Line[]; cutPaisa: number; payablePaisa: number; checkByHand: number } | null; cut: { actionId: string; status: string; amountPaisa: number; blockReason: string | null } | null; blockReason?: string }
interface Advice { status?: string; blockReason?: string | null; at?: string | null; advice: { suggestedPaisa: number; basis: string; basisPaisa: number; signs: { sign: string; evidence: string; bps: number }[]; cappedAtCover: boolean } | null }
const BASIS: Record<string, string> = { SURVEY: 'the surveyor’s figure', BILL: 'the bill', ESTIMATE: 'the garage’s estimate', SIMILAR: 'the middle of similar past claims', CURRENT: 'today’s reserve' };
const VERDICT: Record<string, string> = { WITHIN: 'Within the agreed price', ABOVE: 'Above the agreed price', NO_PRICE: 'No agreed price: check by hand', UNSURE: 'AI is not sure: check by hand' };
const STAY: Record<string, string> = { PENDING: 'The customer has not said yet whether this is their stay.', CONFIRMED: 'The customer confirmed this stay.', DENIED: 'The customer says this is not their stay.', BY_HOSPITAL: 'Group member: the hospital confirmed the person from the e-card.' };

/** Photos, reserve, price check and letters of one claim. */
export function ClaimTools({ claim, onChange }: { claim: ClaimExtras; onChange: () => Promise<unknown> }) {
  const d = useDesk(), { get, post, run, can, err, msg, busy, bn } = d; const id = claim.id;
  const [pic, setPic] = useState<{ id: string; src: string; unchanged: boolean } | null>(null); const [exam, setExam] = useState<Exam | null>(null); const [advice, setAdvice] = useState<Advice | null>(null); const [amount, setAmount] = useState(''); const [why, setWhy] = useState('');
  const bill = claim.kind === 'CASHLESS', staff = can('CLAIMS_OFFICER', 'CLAIMS_MANAGER');
  const loadExam = useCallback(async () => { if (bill && staff) setExam(await get<Exam>(`/v1/tenant/claims/${id}/assessment`)); }, [bill, staff, get, id]);
  useEffect(() => { void run(loadExam); }, [loadExam, run, claim.status]);
  const estimates = can('CLAIMS_MANAGER') && claim.kind !== 'DEATH' && ['INTIMATED', 'UNDER_REVIEW', 'APPROVAL_PENDING'].includes(claim.status);
  useEffect(() => { if (estimates) void get<Advice>(`/v1/tenant/claims/${id}/reserve-advice`).then(setAdvice).catch(() => undefined); }, [estimates, get, id]);
  const act = (f: () => Promise<unknown>, done: string) => run(async () => { await f(); await onChange(); await loadExam(); }, done);
  const look = (p: string) => run(async () => { const x = await get<{ mime: string; base64: string; unchanged: boolean }>(`/v1/tenant/claims/${id}/photos/${p}`); setPic({ id: p, src: `data:${x.mime};base64,${x.base64}`, unchanged: x.unchanged }); });
  const signed = claim.captures ?? [], plain = claim.details?.photos ?? [], stay = STAY[claim.details?.confirmation ?? ''];
  return (
    <div data-testid="claim-tools">
      {claim.member && <p>Employee: {claim.member.name} ({claim.member.memberNo})</p>}
      {stay && <p data-testid="stay-state">{stay}</p>}
      {signed.length + plain.length > 0 && <div data-testid="photos"><h3>Photos</h3><ul>
        {signed.map((p) => <li key={p.id}><span className="chip ok">Signed</span> {p.capturedAt.slice(0, 16).replace('T', ' ')}{p.lat !== null && p.lng !== null ? ` · ${p.lat}, ${p.lng}` : ' · no place given'} {can('CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'EXECUTIVE', 'COMPLIANCE') && <button data-testid="view-photo" onClick={() => void look(p.id)}>View</button>}</li>)}
        {plain.map((p, i) => <li key={i} data-testid="unsigned"><span className="chip warn">Unsigned</span> {p.name}</li>)}</ul>
        {pic && <figure style={{ margin: 0 }}><img className="photo" src={pic.src} alt="Claim photo" data-testid="photo" /><figcaption className={pic.unchanged ? '' : 'err'} data-testid="photo-check">{pic.unchanged ? 'The file is unchanged since the phone signed it.' : 'WARNING: this file is not the one that was signed.'}</figcaption></figure>}
        <p className="muted">A signature proves the file, time and place reported by the phone have not changed. It does not prove the scene is real. Look at the photo.</p></div>}
      {claim.reservePaisa !== undefined && <details><summary data-testid="reserve">Money set aside for this claim: {formatTaka(claim.reservePaisa)}</summary>
        <ul>{claim.reserves?.map((r, i) => <li key={i}>{day(r.at)} · {formatTaka(r.afterPaisa)} · {r.reason}</li>)}</ul>
        {can('CLAIMS_MANAGER') && ['INTIMATED', 'UNDER_REVIEW', 'APPROVAL_PENDING'].includes(claim.status) && <div className="row"><input aria-label="New reserve in Taka" type="number" min={0} style={{ width: '10rem' }} placeholder="Taka" value={amount} onChange={(e) => setAmount(e.target.value)} /><input aria-label="Reason for the reserve" style={{ flex: 1 }} placeholder="Reason" value={why} onChange={(e) => setWhy(e.target.value)} /><button data-testid="set-reserve" disabled={busy || amount === '' || why.length < 5} onClick={() => void act(async () => { await post(`/v1/tenant/claims/${id}/reserve`, { amountPaisa: Math.round(Number(amount) * 100), reason: why }); setAmount(''); setWhy(''); }, 'Reserve changed')}>Change reserve</button></div>}
        {estimates && <div data-testid="reserve-advice" style={{ marginTop: '.6rem' }}><button className="small" disabled={busy} data-testid="reserve-suggest" onClick={() => void run(async () => { const r = await post<Advice>(`/v1/tenant/claims/${id}/suggest-reserve`); if (!r.advice) throw new Error(r.blockReason ?? 'The AI worker could not do this'); setAdvice(r); })}>Ask the AI worker for a suggestion</button>
          {advice?.advice && <div className="said"><strong>Suggested: {formatTaka(advice.advice.suggestedPaisa)}</strong>{'\n'}Starts from {BASIS[advice.advice.basis]}, {formatTaka(advice.advice.basisPaisa)}.{advice.advice.signs.map((s) => `\n${s.bps > 0 ? '+' : ''}${s.bps / 100}% because the claim says “${s.evidence}”`)}{advice.advice.signs.length === 0 && '\nThe claim gives no reason for more or less.'}{advice.advice.cappedAtCover && '\nLimited to what the policy can pay.'}
            <div className="row" style={{ marginTop: '.5rem' }}><button className="small" data-testid="reserve-use" onClick={() => { setAmount(String(advice.advice!.suggestedPaisa / 100)); setWhy('Suggested by the AI worker, checked by me'); }}>Put it in the form</button><span className="muted">The steps are invented until an actuary sets them. You decide.</span></div></div>}</div>}</details>}
      {bill && staff && <div data-testid="examiner"><h3>Price check by the claims examiner (AI)</h3>
        {claim.status === 'APPROVAL_PENDING' && exam?.cut?.status !== 'PENDING_APPROVAL' && <button data-testid="examine" disabled={busy} onClick={() => void act(async () => { const r = await post<Exam>(`/v1/tenant/claims/${id}/examine`); if (!r.assessment) throw new Error(r.blockReason ?? 'The examiner could not do this'); }, 'Bill compared with the agreed prices')}>Compare with agreed prices</button>}
        {exam?.assessment && <><div className="scroll"><table><thead><tr><th>Item</th><th>Billed</th><th>Agreed</th><th>Proposed</th><th>Result</th></tr></thead><tbody>{exam.assessment.lines.map((l) => <tr key={l.lineId} data-testid="exam-line"><td>{l.description}</td><td className="num">{formatTaka(l.claimedPaisa)}</td><td className="num">{l.agreedPaisa === null ? '—' : formatTaka(l.agreedPaisa)}</td><td className="num">{formatTaka(l.proposedPaisa)}</td><td>{VERDICT[l.verdict] ?? l.verdict}</td></tr>)}</tbody></table></div>
          {exam.cut ? <p data-testid="cut">Proposed cut: <strong>{formatTaka(exam.cut.amountPaisa)}</strong> · {exam.cut.status === 'EXECUTED' ? 'approved by a person' : exam.cut.status === 'PENDING_APPROVAL' ? 'waits for your decision' : exam.cut.blockReason ?? exam.cut.status.toLowerCase()} {exam.cut.status === 'PENDING_APPROVAL' && <><button className="primary" data-testid="cut-approve" disabled={busy} onClick={() => void act(() => post(`/v1/tenant/agents/actions/${exam.cut!.actionId}/approve`, { note: 'Checked against the agreed prices' }), 'Cut applied')}>Apply the cut</button> <button data-testid="cut-reject" disabled={busy} onClick={() => void act(() => post(`/v1/tenant/agents/actions/${exam.cut!.actionId}/reject`, { note: 'The billed price stays' }), 'Cut refused')}>Refuse</button></>}</p> : <p className="muted">No line is above the agreed price.</p>}
          {exam.assessment.checkByHand > 0 && <p className="muted">{exam.assessment.checkByHand} line(s) need your own check. The AI never cuts a line it is not sure about.</p>}</>}</div>}
      {claim.letters?.map((l) => <details key={l.id} data-testid="letter" open={l.status === 'DRAFT'}><summary>Letter to {l.audience.toLowerCase()} · {l.status.toLowerCase()} {l.sentAt && day(l.sentAt)}</summary><p style={{ whiteSpace: 'pre-wrap' }}>{(bn && l.bodyBn) || l.body}</p>
        {l.status === 'DRAFT' && staff && <div className="row"><button className="primary" data-testid="letter-send" disabled={busy} onClick={() => void act(() => post(`/v1/tenant/letters/${l.id}/send`), 'Letter sent')}>Send</button><button disabled={busy} onClick={() => void act(() => post(`/v1/tenant/letters/${l.id}/discard`), 'Letter discarded')}>Discard</button></div>}</details>)}
      {msg && <p role="status">{msg}</p>}{err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}
