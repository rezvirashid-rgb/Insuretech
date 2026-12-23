import { api } from './api';

/**
 * Proof at capture (ADR-018). The server asks for a photo, this phone signs it with time and place, and the server
 * checks the picture itself. The private key cannot be read out of the browser, not even by this code.
 */
const DB = 'rokkhok-phone', MAX_SIDE = 1280;
const store = (mode: IDBTransactionMode) => new Promise<IDBObjectStore>((ok, no) => {
  const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('keys'); r.onerror = () => no(r.error); r.onsuccess = () => ok(r.result.transaction('keys', mode).objectStore('keys'));
});
const wait = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function phoneKey(): Promise<CryptoKeyPair> {
  if (!globalThis.crypto?.subtle) throw new Error('Signed photos need a secure (https) page');
  const old = await store('readonly').then((s) => wait<CryptoKeyPair | undefined>(s.get('photo'))).catch(() => undefined);
  if (old) return old;
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  await store('readwrite').then((s) => wait(s.put(k, 'photo'))).catch(() => undefined); // private browsing: a new key each time also works
  return k;
}
const b64 = (b: ArrayBuffer) => { const u = new Uint8Array(b); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

export interface PhotoRequest { id: string; nonce: string; issuedAt: string; expiresAt: string; at: number }
/** Step 1: before the camera opens, so the photo can only answer this request. */
export async function requestPhoto(policyId: string, token: string | null): Promise<PhotoRequest> {
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', (await phoneKey()).publicKey);
  return { ...(await api<Omit<PhotoRequest, 'at'>>('/v1/me/captures', { body: { policyId, publicKey: { kty, crv, x, y } }, token })), at: performance.now() };
}
const place = () => new Promise<{ lat?: number; lng?: number }>((ok) => {
  if (!navigator.geolocation) return ok({});
  const round = (n: number) => Math.round(n * 1e5) / 1e5;
  navigator.geolocation.getCurrentPosition((p) => ok({ lat: round(p.coords.latitude), lng: round(p.coords.longitude) }), () => ok({}), { timeout: 5000, maximumAge: 60_000 });
});
async function shrink(f: File): Promise<Blob> {
  const img = await createImageBitmap(f), k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k)); c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Could not read the photo'))), 'image/jpeg', 0.85));
}
/** Step 2: make it smaller, sign it, send it. Time is counted from the server's clock, so a wrong phone clock does not matter. */
export async function sealPhoto(r: PhotoRequest, file: File, token: string | null): Promise<{ id: string; located: boolean }> {
  const capturedAt = new Date(Date.parse(r.issuedAt) + performance.now() - r.at).toISOString();
  const [blob, where] = await Promise.all([shrink(file), place()]), bytes = await blob.arrayBuffer();
  const text = ['rokkhok-photo-v1', r.id, r.nonce, hex(await crypto.subtle.digest('SHA-256', bytes)), capturedAt, where.lat ?? '', where.lng ?? ''].join('|');
  const signature = b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, (await phoneKey()).privateKey, new TextEncoder().encode(text)));
  return api(`/v1/me/captures/${r.id}/seal`, { body: { image: b64(bytes), signature, capturedAt, ...where }, token });
}
