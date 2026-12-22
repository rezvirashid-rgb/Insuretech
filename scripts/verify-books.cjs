#!/usr/bin/env node
/**
 * Checks an insurer's exported books without our server, our database or any library.
 *   node scripts/verify-books.cjs export.json [hash saved earlier]
 * Exit 0 = the entries match every seal. Exit 1 = something was changed, removed or added after sealing.
 * With a saved hash it also proves the insurer did not rebuild the whole chain since the day you saved it.
 */
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');

const canonical = (v) => v === null || v === undefined ? 'null' : Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : typeof v === 'object' ? `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` : JSON.stringify(v);
const sha = (v) => createHash('sha256').update(canonical(v)).digest('hex');
const entryHash = (e) => sha([e.seq, e.entryDate, e.kind, e.description, e.sourceType, e.sourceId, e.policyId, e.claimId, e.decisionId, e.reversesEntryId, e.lines]);

const [file, saved] = process.argv.slice(2);
if (!file) { console.error('Usage: node scripts/verify-books.cjs export.json [saved hash]'); process.exit(2); }
const b = JSON.parse(readFileSync(file, 'utf8'));
if (b.format !== 'rokkhok-books-1') { console.error('Not a Rokkhok book export'); process.exit(2); }
const fail = (m) => { console.log(`FAILED: ${m}`); process.exit(1); };

let prev = '0'.repeat(64), next = 1, debit = 0, credit = 0;
for (const s of b.seals) {
  const part = b.entries.filter((e) => e.seq >= s.fromSeq && e.seq <= s.toSeq);
  if (s.fromSeq !== next || part.length !== s.toSeq - s.fromSeq + 1 || part.some((e, i) => e.seq !== s.fromSeq + i)) fail(`seal ${s.sealNo}: an entry is missing or repeated`);
  if (s.prevHash !== prev || sha([prev, b.insurer, s.sealNo, s.fromSeq, s.toSeq, part.map(entryHash)]) !== s.hash) fail(`seal ${s.sealNo}: entries ${s.fromSeq} to ${s.toSeq} do not match the seal`);
  for (const e of part) {
    const funds = {};
    for (const [, , d, c, fund] of e.lines) { funds[fund] = (funds[fund] || 0) + d - c; debit += d; credit += c; }
    if (Object.values(funds).some((v) => v !== 0)) fail(`entry ${e.seq} does not balance`);
  }
  prev = s.hash; next = s.toSeq + 1;
}
if (saved && !b.seals.some((s) => s.hash === saved.toLowerCase())) fail('the hash you saved is not in this chain: history was rebuilt');
console.log(`OK: ${b.insurer}, ${b.entries.length} entries in ${b.seals.length} seals, debits ${debit} = credits ${credit} paisa.`);
console.log(`Latest hash (save this): ${prev}`);
