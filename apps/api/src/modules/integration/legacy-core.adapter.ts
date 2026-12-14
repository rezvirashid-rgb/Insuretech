import { Injectable } from '@nestjs/common';
import type { CoreSystemPort, LegacyClaimPayload, LegacyPolicy, LegacyPolicyPayload } from './core-system.port';

/** HTTP adapter for the mock legacy core. Anything but a 2xx is an error, so the sync layer retries. */
@Injectable()
export class LegacyCoreAdapter implements CoreSystemPort {
  private get base() { return process.env.LEGACY_CORE_URL ?? ''; }
  private async call<T>(method: string, path: string, body?: unknown, idem?: string): Promise<T> {
    if (!this.base) throw new Error('LEGACY_CORE_URL is not configured');
    const res = await fetch(this.base + path, {
      method, signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json', 'x-legacy-secret': process.env.LEGACY_CORE_SECRET ?? 'legacy-demo-secret', ...(idem ? { 'idempotency-key': idem } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`legacy core ${res.status}: ${text.slice(0, 200)}`);
    return JSON.parse(text) as T;
  }
  async issuePolicy(p: LegacyPolicyPayload, idem: string) { const r = await this.call<{ policyNo: string }>('POST', '/policies', p, idem); return { legacyRef: r.policyNo }; }
  async intimateClaim(c: LegacyClaimPayload, idem: string) { const r = await this.call<{ claimNo: string }>('POST', '/claims', c, idem); return { legacyRef: r.claimNo }; }
  async getPolicy(ref: string) { return this.call<LegacyPolicy>('GET', `/policies/${ref}`); }
}
