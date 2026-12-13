/**
 * Product inheritance: a variant stores only `overrides` on top of a base definition.
 * Objects merge recursively. Arrays of keyed objects (by `code` or `id`) merge by key; an item
 * with `"$remove": true` deletes that key. Any other array is replaced wholesale.
 */
type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
const isObj = (v: unknown): v is Record<string, Json> => !!v && typeof v === 'object' && !Array.isArray(v);
const keyOf = (item: unknown): string | undefined => (isObj(item) ? (typeof item.code === 'string' ? 'code' : typeof item.id === 'string' ? 'id' : undefined) : undefined);
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

export function mergeDefinition(base: unknown, overrides: unknown): unknown {
  if (overrides === undefined) return clone(base);
  if (isObj(base) && isObj(overrides)) {
    const out: Record<string, Json> = clone(base) as Record<string, Json>;
    for (const [k, v] of Object.entries(overrides)) {
      if (FORBIDDEN.has(k)) throw new Error(`Forbidden key "${k}" in overrides`);
      out[k] = k in out ? (mergeDefinition(out[k], v) as Json) : (stripRemoved(v) as Json);
    }
    return out;
  }
  if (Array.isArray(base) && Array.isArray(overrides)) {
    const bk = base.length ? keyOf(base[0]) : undefined;
    const allKeyed = (arr: unknown[], k: string) => arr.length > 0 && arr.every((x) => isObj(x) && typeof x[k] === 'string');
    const ok = overrides.length ? keyOf(overrides[0]) : bk;
    if (ok && (base.length === 0 || allKeyed(base, ok)) && allKeyed(overrides, ok)) {
      const result = (clone(base) as Record<string, Json>[]).slice();
      for (const item of overrides as Record<string, Json>[]) {
        const idx = result.findIndex((r) => r[ok] === item[ok]);
        if (item.$remove === true) { if (idx >= 0) result.splice(idx, 1); continue; }
        if (idx >= 0) result[idx] = mergeDefinition(result[idx], item) as Record<string, Json>;
        else result.push(stripRemoved(item) as Record<string, Json>);
      }
      return result;
    }
    return clone(overrides);
  }
  return stripRemoved(overrides);
}

function stripRemoved(v: unknown): unknown {
  if (Array.isArray(v)) return v.filter((x) => !(isObj(x) && x.$remove === true)).map(stripRemoved);
  if (isObj(v)) return Object.fromEntries(Object.entries(v).filter(([k]) => !FORBIDDEN.has(k)).map(([k, x]) => [k, stripRemoved(x)]));
  return v;
}
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export interface DiffEntry { path: string; kind: 'added' | 'removed' | 'changed'; before?: unknown; after?: unknown }

export function diffDefinitions(a: unknown, b: unknown, path = ''): DiffEntry[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (isObj(a) && isObj(b)) {
    const out: DiffEntry[] = [];
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const p = path ? `${path}.${k}` : k;
      if (!(k in a)) out.push({ path: p, kind: 'added', after: b[k] });
      else if (!(k in b)) out.push({ path: p, kind: 'removed', before: a[k] });
      else out.push(...diffDefinitions(a[k], b[k], p));
    }
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const k = a.length ? keyOf(a[0]) : b.length ? keyOf(b[0]) : undefined;
    if (k && a.every((x) => isObj(x) && typeof x[k] === 'string') && b.every((x) => isObj(x) && typeof x[k] === 'string')) {
      const out: DiffEntry[] = [];
      const am = new Map((a as Record<string, Json>[]).map((x) => [x[k] as string, x])); const bm = new Map((b as Record<string, Json>[]).map((x) => [x[k] as string, x]));
      for (const id of new Set([...am.keys(), ...bm.keys()])) {
        const p = `${path}[${id}]`;
        if (!am.has(id)) out.push({ path: p, kind: 'added', after: bm.get(id) });
        else if (!bm.has(id)) out.push({ path: p, kind: 'removed', before: am.get(id) });
        else out.push(...diffDefinitions(am.get(id), bm.get(id), p));
      }
      return out;
    }
  }
  return [{ path, kind: 'changed', before: a, after: b }];
}
