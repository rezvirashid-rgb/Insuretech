'use client';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { day, useDesk } from '@/lib/desk';

interface Text { en: string; bn: string }
interface Clause { ref: string; text: Text }
interface Doc { code: string; name: Text; insured: Clause[]; sections: { id: string; title: Text; clauses: Clause[] }[]; policyNumber?: string | null; startsAt?: string; endsAt?: string }
const FROM: Record<string, (id: string) => string> = { quote: (id) => `/v1/catalog/quotes/${id}/wording`, product: (id) => `/v1/catalog/products/${id}/wording`, policy: (id) => `/v1/me/policies/${id}/wording`, draft: (id) => `/v1/tenant/product-versions/${id}/wording` };

/** The policy document. It is written from the product rules, so it cannot say something the claims engine does not do. */
export default function WordingPage() {
  const { kind, id } = useParams<{ kind: string; id: string }>(); const { session, get, run, err, bn, t } = useDesk(); const [doc, setDoc] = useState<Doc | null>(null);
  useEffect(() => { if (session) void run(async () => { if (!FROM[kind]) throw new Error('Unknown document'); setDoc(await get<Doc>(FROM[kind](id))); }); }, [session, kind, id, get, run]);
  const l = (x: Text) => (bn ? x.bn : x.en);
  if (!session) return null;
  return (
    <article className="card doc" data-testid="wording">
      {err && <p className="err" role="alert">{err}</p>}
      {doc && <>
        <div className="row" style={{ justifyContent: 'space-between' }}><h1>{l(doc.name)}</h1><button className="noprint" onClick={() => window.print()}>{t('Print or save', 'প্রিন্ট বা সেভ')}</button></div>
        {doc.policyNumber && <p>{t('Policy', 'পলিসি')} <strong>{doc.policyNumber}</strong> · {day(doc.startsAt)} – {day(doc.endsAt)}</p>}
        {doc.insured.length > 0 && <p className="muted">{doc.insured.map((c) => l(c.text)).join(' · ')}</p>}
        {doc.sections.map((s, i) => <section key={s.id} data-testid={`section-${s.id}`}><h2>{bn ? (i + 1).toLocaleString('bn-BD') : i + 1}. {l(s.title)}</h2><ul>{s.clauses.map((c) => <li key={c.ref}>{l(c.text)}</li>)}</ul></section>)}
        <p className="muted">{t('This text is written by the system from the rules that also pay claims. Synthetic demo product, not an approved policy.', 'এই লেখা সেই নিয়ম থেকেই তৈরি, যা দিয়ে দাবির টাকা হিসাব হয়। এটি ডেমো পণ্য, অনুমোদিত পলিসি নয়।')}</p>
      </>}
    </article>
  );
}
