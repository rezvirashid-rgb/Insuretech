'use client';
import { useRef, useState } from 'react';
import { problem } from '@/lib/desk';
import { requestPhoto, sealPhoto, type PhotoRequest } from '@/lib/photo';

/** One button: we ask for a photo, the camera opens, and the picture is signed with time and place before it leaves the phone. */
export function SignedPhoto({ policyId, token, bn, onDone, label }: { policyId: string; token: string | null; bn: boolean; onDone: (captureId: string) => unknown; label?: string }) {
  const input = useRef<HTMLInputElement>(null); const [req, setReq] = useState<PhotoRequest | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [ok, setOk] = useState('');
  const t = (en: string, b: string) => (bn ? b : en);
  const run = async (f: () => Promise<void>) => { setErr(''); setOk(''); setBusy(true); try { await f(); } catch (e) { setErr(problem(e)); } finally { setBusy(false); } };
  const ask = () => run(async () => { setReq(await requestPhoto(policyId, token)); input.current?.click(); });
  const take = (file?: File) => file && req && run(async () => {
    const r = req; setReq(null);
    const s = await sealPhoto(r, file, token); await onDone(s.id);
    setOk(s.located ? t('Photo signed with time and place.', 'সময় ও স্থানসহ ছবি স্বাক্ষরিত হয়েছে।') : t('Photo signed with time. Your phone did not share the place.', 'সময়সহ ছবি স্বাক্ষরিত হয়েছে। ফোন স্থান জানায়নি।'));
  });
  return (
    <span className="signed-photo">
      <input ref={input} type="file" accept="image/*" capture="environment" hidden aria-label={t('Camera', 'ক্যামেরা')} data-testid="photo-file" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ''; }} />
      {req ? <button type="button" disabled={busy} data-testid="photo-open" onClick={() => input.current?.click()}>{t('Open camera', 'ক্যামেরা খুলুন')}</button> : <button type="button" disabled={busy} data-testid="photo-ask" onClick={() => void ask()}>{busy ? t('Working…', 'অপেক্ষা করুন…') : label ?? t('Take a signed photo', 'স্বাক্ষরিত ছবি তুলুন')}</button>}
      {err && <span className="err" role="alert"> {err}</span>}{ok && <span className="muted" role="status" data-testid="photo-ok"> {ok}</span>}
    </span>
  );
}
