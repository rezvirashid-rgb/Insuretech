import { inBangla } from './errors-bn';

const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
export const API_URL = BASE;

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: { reason?: string }) { super(message); }
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown; token?: string | null } = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const message = String((data && (Array.isArray(data.message) ? data.message.join(', ') : data.message)) || res.statusText);
    // The chosen language of this browser; server messages are written in English.
    const bn = typeof window !== 'undefined' && window.localStorage.getItem('rokkhok.locale') === 'bn';
    throw new ApiError(res.status, bn ? inBangla(path, message) : message, bn ? undefined : data ?? undefined);
  }
  return data as T;
}

export interface Membership {
  id: string; organizationName: string; organizationType: string; tenantId: string | null; roles: string[]; portal: string;
}
export interface Session {
  accessToken: string; refreshToken: string;
  user: { id: string; name: string; mobile: string; locale: string };
  activeMembershipId: string | null; memberships: Membership[];
}
export interface Persona {
  userId: string; membershipId: string; name: string; nameBn: string | null; mobile: string;
  roles: string[]; organization: string; organizationType: string; portal: string;
}
