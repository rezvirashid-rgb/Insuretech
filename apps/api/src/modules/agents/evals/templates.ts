import { SEED_PRODUCTS, validateDefinition, type ProductDefinition } from '@rokkhok/product-schemas';

/** The demo products of one insurer, checked and with defaults filled in. */
export function seedProductsFor(tenant: 'ALPHA' | 'BETA'): ProductDefinition[] {
  return SEED_PRODUCTS.filter((p) => p.tenantCode === tenant).map((p) => { const r = validateDefinition(p.definition); if (!r.ok) throw new Error('Seed product is not valid'); return r.definition; });
}
