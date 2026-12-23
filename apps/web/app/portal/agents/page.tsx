'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { day } from '@/lib/desk';
import { useApp } from '@/lib/session';
import { Status, Words, words } from '@/components/ui';

interface Card { id: string; code: string; name: string; nameBn: string; department: string; job: string; release: string; status: string; level: number; maxLevel: number; limitPaisa: number; supervisorRole: string; dailyBudgetMicroUsd: number; spentTodayMicroUsd: number; licenceExpiresAt: string | null; licenceExpired: boolean; signedBy: string | null; suspendedBy: string | null; suspendedReason: string | null; toolList: { name: string; description: string }[]; lastEval: { passed: number; total: number; provider: string } | null; record: { runs: number; failed: number; blocked: number; waitingApproval: number; checkedByPeople: number; unchangedByPeople: number; challenged: number; disagreed: number; totalCostMicroUsd: number } }
interface Action { id: string; agentCode: string; tool: string; status: string; blockReason: string | null; amountPaisa: number | null; subjectLabel: string; input: Record<string, any>; approverRoles: string[]; createdAt: string }
interface Run { id: string; agentCode: string; status: string; blockReason: string | null; confidence: number | null; costMicroUsd: number; provider: string; createdAt: string }
interface Second { id: string; agentCode: string; detail: { subjectType?: string; differences?: { what: string; first: string; second: string }[] }; createdAt: string; reviewNote: string | null }
interface Seconds { totals: { agentCode: string; verdict: string; count: number }[]; open: Second[]; reviewed: Second[] }
const differs = (x: Second) => (x.detail.differences ?? []).map((v) => `${v.what}: first “${v.first}”, then “${v.second}”`).join('; ');
/** The same list as the API. */
const SEES_SECOND = ['EXECUTIVE', 'COMPLIANCE', 'INSURER_ADMIN', 'CLAIMS_MANAGER', 'FINANCE_CHECKER', 'FINANCE_MAKER', 'PRODUCT_MANAGER', 'HEAD_OF_UNDERWRITING'];
const LEVEL = ['Watches only', 'Drafts, a person submits', 'Acts after a person approves', 'Acts alone within its limit'];
/** What the agent wants to do, in words. Everything shown here comes from the stored request. */
const wants = (a: Action) => a.input.message ?? [a.input.line && `bank line ${a.input.line}`, Array.isArray(a.input.entries) && `match with entry ${a.input.entries.join(', ')}`, Array.isArray(a.input.evidence) && `because the text says “${a.input.evidence.join('”, “')}”`, a.input.what, a.input.hospital, a.input.lossDate && `on ${a.input.lossDate}`, a.input.visitDate && `visit on ${a.input.visitDate}`, Array.isArray(a.input.cuts) && `${a.input.cuts.length} line(s) above the agreed price`, a.amountPaisa !== null && formatTaka(a.amountPaisa)].filter(Boolean).join(', ');
const usd = (micro: number) => `US$ ${(micro / 1e6).toFixed(2)}`;

export default function Agents() {
  const { session, ready, locale } = useApp(); const router = useRouter(); const t = session?.accessToken ?? null;
  const roles = session?.memberships.find((m) => m.id === session.activeMembershipId)?.roles ?? [], seesSecond = roles.some((r) => SEES_SECOND.includes(r));
  const [cards, setCards] = useState<Card[]>([]); const [provider, setProvider] = useState(''); const [inbox, setInbox] = useState<Action[]>([]); const [blocked, setBlocked] = useState<Action[]>([]); const [runs, setRuns] = useState<Run[]>([]); const [second, setSecond] = useState<Seconds | null>(null); const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [reason, setReason] = useState('');
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const fail = (e: unknown) => { setMsg(''); setErr(e instanceof ApiError ? e.message : 'Network error'); };
  const load = useCallback(async () => {
    if (!t) return;
    try { const c = await api<{ provider: string; agents: Card[] }>('/v1/tenant/agents', { token: t }); setCards(c.agents); setProvider(c.provider); const a = await api<Action[]>('/v1/tenant/agents/actions', { token: t }); setInbox(a.filter((x) => x.status === 'PENDING_APPROVAL')); setBlocked(a.filter((x) => x.status === 'BLOCKED').slice(0, 10)); setRuns((await api<Run[]>('/v1/tenant/agents/runs', { token: t })).slice(0, 20)); if (seesSecond) setSecond(await api<Seconds>('/v1/tenant/agents/challenges', { token: t })); } catch (e) { fail(e); }
  }, [t, seesSecond]);
  useEffect(() => { void load(); }, [load]);
  if (!session) return null;
  const act = async (path: string, body: object, done: string) => { setErr(''); setMsg(''); try { await api(`/v1/tenant/agents/${path}`, { method: 'POST', body, token: t }); await load(); setMsg(done); setReason(''); } catch (e) { fail(e); } };
  const can = (...r: string[]) => r.some((x) => roles.includes(x)); const why = reason.trim().length >= 3;
  const live = cards.filter((c) => c.status !== 'PLANNED'), later = cards.filter((c) => c.status === 'PLANNED');
  return (
    <>
      <h1>AI staff</h1>{err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
      <p className="muted">Running on: <span data-testid="provider">{provider === 'claude' ? 'Claude (paid)' : 'built-in mock (free, no text leaves this system)'}</span>. No agent can reject a claim, cancel a policy, release a payment, post to the ledger or change its own limits.</p>
      <label htmlFor="reason">Reason (needed to approve, suspend or resume)</label><input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      <section className="card"><h2>Waiting for approval ({inbox.length})</h2>
        {inbox.length === 0 && <p className="muted">Nothing is waiting.</p>}
        {inbox.map((a) => <div key={a.id} data-testid="approval"><p><strong>{a.agentCode}</strong> asks to use <code>{a.tool}</code> on {a.subjectLabel}: {wants(a)}</p>
          {can(...a.approverRoles) ? <div className="row"><button className="primary" disabled={!why} data-testid="approve" onClick={() => void act(`actions/${a.id}/approve`, { note: reason }, 'Approved and carried out')}>Approve</button><button disabled={!why} onClick={() => void act(`actions/${a.id}/reject`, { note: reason }, 'Rejected')}>Reject</button></div> : <p className="muted">Needs one of: {a.approverRoles.map((r) => words(r)).join(', ')}</p>}</div>)}
      </section>
      {second && <section className="card" data-testid="challenges"><h2>Second opinions</h2><p className="muted">Every night another AI does a sample of the work again without seeing the first answer. When the two differ, a person decides who was right. On the free mock this proves the plumbing, not real judgement.</p>
        {can('COMPLIANCE', 'EXECUTIVE') && <button data-testid="challenge-run" onClick={() => void act('challenges/run', {}, 'The second checker is finished')}>Check a sample now</button>}
        {second.totals.length > 0 && <p data-testid="challenge-totals">{['AGREE', 'DISAGREE', 'UNSURE'].map((v) => `${second.totals.filter((x) => x.verdict === v).reduce((s, x) => s + x.count, 0)} ${{ AGREE: 'agreed', DISAGREE: 'disagreed', UNSURE: 'not sure' }[v]}`).join(', ')}</p>}
        {second.open.length === 0 && <p className="muted">No open disagreement.</p>}
        {second.open.map((x) => <div key={x.id} data-testid="challenge"><p><strong>{x.agentCode}</strong> on {day(x.createdAt)}: {differs(x)}</p><button disabled={!why} data-testid="challenge-review" onClick={() => void act(`challenges/${x.id}/review`, { note: reason }, 'Your decision is recorded')}>Record who was right (write it above)</button></div>)}
        {second.reviewed.length > 0 && <details><summary>Decided by people</summary><ul>{second.reviewed.map((x) => <li key={x.id}>{x.agentCode}: {x.reviewNote}</li>)}</ul></details>}</section>}
      {live.map((c) => <section className="card" key={c.id} data-testid={`agent-${c.code}`}>
        <h2>{locale === 'bn' ? c.nameBn : c.name} <Status v={c.licenceExpired ? 'LICENCE EXPIRED' : c.status} data-testid="agent-status" /></h2><p>{c.job}</p>
        <table><tbody>
          <tr><th>Level</th><td>L{c.level}: {LEVEL[c.level]} <span className="muted">(may reach L{c.maxLevel})</span></td></tr>
          <tr><th>Money limit per action</th><td>{c.limitPaisa ? formatTaka(c.limitPaisa) : 'None: handles no money'}</td></tr>
          <tr><th>Tools</th><td>{c.toolList.map((x) => <div key={x.name}><code>{x.name}</code> <span className="muted">{x.description}</span></div>)}</td></tr>
          <tr><th>Supervisor</th><td><Words v={c.supervisorRole} /></td></tr>
          <tr><th>Licence</th><td>Signed by {c.signedBy ?? '—'}, ends {c.licenceExpiresAt?.slice(0, 10) ?? '—'}</td></tr>
          <tr><th>AI budget today</th><td>{usd(c.spentTodayMicroUsd)} of {usd(c.dailyBudgetMicroUsd)}</td></tr>
          <tr><th>Record</th><td data-testid="agent-record">{c.record.runs} runs, {c.record.failed} failed, {c.record.blocked} blocked{c.record.checkedByPeople > 0 && `; people kept ${c.record.unchangedByPeople} of ${c.record.checkedByPeople} drafts unchanged`}{c.record.challenged > 0 && `; the second checker disagreed ${c.record.disagreed} of ${c.record.challenged} times`}</td></tr>
          <tr><th>Test set</th><td data-testid="agent-eval">{c.lastEval ? `${c.lastEval.passed} of ${c.lastEval.total} (${c.lastEval.provider})` : 'Not run yet'}</td></tr>
          {c.suspendedReason && <tr><th>Suspended</th><td>{c.suspendedBy}: {c.suspendedReason}</td></tr>}</tbody></table>
        <div className="row" style={{ marginTop: '.5rem' }}>
          {c.status === 'ACTIVE' && can('EXECUTIVE', 'COMPLIANCE', 'INSURER_ADMIN', c.supervisorRole) && <button disabled={!why} data-testid="suspend" onClick={() => void act(`${c.code}/suspend`, { reason }, `${c.name} is suspended`)}>Suspend now</button>}
          {c.status === 'SUSPENDED' && can('EXECUTIVE') && <button className="primary" disabled={!why} data-testid="resume" onClick={() => void act(`${c.code}/resume`, { reason }, `${c.name} is working again`)}>Resume</button>}
          {can('EXECUTIVE', 'COMPLIANCE') && <button data-testid="evaluate" onClick={() => void act(`${c.code}/evaluate`, {}, 'Test set finished')}>Run test set (free)</button>}</div>
      </section>)}
      <section className="card"><h2>Recent runs</h2><table><thead><tr><th>Time</th><th>Agent</th><th>Result</th><th>Confidence</th><th>Cost</th></tr></thead><tbody>{runs.map((r) => <tr key={r.id} data-testid="run-row"><td>{r.createdAt.slice(0, 16).replace('T', ' ')}</td><td>{r.agentCode}</td><td><Status v={r.status} />{r.blockReason && ` (${r.blockReason})`}</td><td>{r.confidence === null ? '—' : `${Math.round(r.confidence * 100)}%`}</td><td>{usd(r.costMicroUsd)}</td></tr>)}</tbody></table>
        {blocked.length > 0 && <><h3>Blocked attempts</h3>{blocked.map((b) => <p key={b.id} data-testid="blocked">{b.agentCode} tried <code>{b.tool}</code>{b.amountPaisa !== null && ` for ${formatTaka(b.amountPaisa)}`}: {b.blockReason}</p>)}</>}</section>
      <section className="card"><h2>Planned AI staff ({later.length})</h2><table><tbody>{later.map((c) => <tr key={c.id} data-testid="planned"><td>{c.release}</td><td>{locale === 'bn' ? c.nameBn : c.name}</td><td className="muted">{c.job}</td></tr>)}</tbody></table></section>
    </>
  );
}
