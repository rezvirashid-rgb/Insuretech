'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { useDesk } from '@/lib/desk';
import { Messages } from '@/components/finance';
import { ReplayReport, type Replay } from '@/components/replay';
import { words } from '@/components/ui';

interface Prod { id: string; code: string; versions: { id: string; versionNo: number; status: string; name: { en: string } }[] }
interface Draft { status: string; message?: string; blockReason?: string | null; versionId: string; code: string; template: string; idea: { name: string }; notes: string[]; priceBeforePaisa: number | null; priceAfterPaisa: number | null; perPerson: boolean; tests: { total: number; passed: number }; replay: Replay }
const NOTE: Record<string, string> = { PRICE_LOWERED: 'The price is lowered to fit your idea', COVER_LOWERED_WITH_PRICE: 'The cover is smaller too, because a lower price must pay for it', COVER_AS_ASKED: 'The cover is what you asked for', COVER_CHOSEN_BY_CUSTOMER: 'The customer chooses the cover, so it was not changed', SHORTER_WAITING_COSTS_MORE: 'The waiting time is as you asked. A shorter wait costs more in claims, so the actuary must look at the price', WAITING_NOT_USED: 'The waiting time could not be used', AGE_NOT_USED: 'The ages could not be used', PRICE_NOT_FITTED: 'We do not lower the price of this kind of product by formula', TARGET_NOT_MET: 'The price you named could not be reached', NOBODY_CAN_BUY: 'With these rules nobody could buy it' };

/** Test a price: run a draft over our own past customers, or turn an idea into a draft first. */
export default function ReplayPage() {
  const d = useDesk(), { session, get, post, run, can, busy } = d; const [prods, setProds] = useState<Prod[]>([]); const [pick, setPick] = useState(''); const [r, setR] = useState<Replay | null>(null); const [idea, setIdea] = useState(''); const [made, setMade] = useState<Draft | null>(null);
  const load = useCallback(async () => setProds(await get<Prod[]>('/v1/tenant/products')), [get]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session) return null;
  const order = ['DRAFT', 'IN_REVIEW', 'APPROVED'], all = prods.flatMap((p) => p.versions.map((v) => ({ ...v, code: p.code }))).filter((v) => order.includes(v.status)).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.code.localeCompare(b.code));
  return (
    <>
      <section className="card"><h1>Test a price</h1><p className="muted">Runs a draft over our own past customers and claims, before anyone can buy it. It shows facts about the past, not a forecast.</p><Messages d={d} />
        <div className="row"><select aria-label="Product version" value={pick} data-testid="replay-pick" onChange={(e) => { setPick(e.target.value); setR(null); }}><option value="">Choose a version</option>{all.map((v) => <option key={v.id} value={v.id}>{v.name.en}, version {v.versionNo} ({words(v.status).toLowerCase()})</option>)}</select>
          <button className="primary" disabled={busy || !pick} data-testid="replay-go" onClick={() => void run(async () => setR(await post<Replay>(`/v1/tenant/product-versions/${pick}/replay`)))}>Test it</button></div>
        {prods.length > 0 && all.length === 0 && <p className="muted">There is no draft yet. Make a new version under <Link href="/portal/products">Products</Link>{can('PRODUCT_MANAGER', 'INSURER_ADMIN') && ' or start from an idea below'}.</p>}
        {r && <ReplayReport r={r} />}</section>
      {can('PRODUCT_MANAGER', 'INSURER_ADMIN') && <section className="card" data-testid="idea"><h2>Start from an idea</h2><p className="muted">The AI worker turns your sentence into a draft with test cases. It cannot send it for review, approve it or publish it.</p>
        <label htmlFor="idea">Your idea</label><input id="idea" placeholder="Health cover for garment workers under Tk 1,500" value={idea} onChange={(e) => setIdea(e.target.value)} /><p><button className="primary" disabled={busy || idea.trim().length < 10} data-testid="idea-go" onClick={() => void run(async () => { setMade(null); const x = await post<Draft>('/v1/tenant/product-ideas', { idea }); if (x.status !== 'DRAFTED') throw new Error(x.message ?? x.blockReason ?? 'The AI worker could not do this'); setMade(x); await load(); })}>Make a draft</button></p>
        {made && <div data-testid="idea-draft"><h3>{made.idea.name}</h3><p>Built on {words(made.template)}. {made.priceBeforePaisa !== null && made.priceAfterPaisa !== null && <>Lowest price{made.perPerson && ' per person'}: {formatTaka(made.priceBeforePaisa)} → <strong>{formatTaka(made.priceAfterPaisa)}</strong> a year.</>}</p><ul>{made.notes.map((n) => <li key={n}>{NOTE[n] ?? words(n)}</li>)}<li>{made.tests.passed} of {made.tests.total} test cases pass</li></ul><p role="note">The price only fits the sentence. An actuary must check it before anyone may buy it.</p><p><Link href="/portal/products">Open it under Products</Link> as {made.code}. <a href={`/wording/draft/${made.versionId}`}>Read the wording</a>.</p><ReplayReport r={made.replay} /></div>}</section>}
    </>
  );
}
