# Phase 2: Product Configuration Engine, rating and quotation

Status: **complete** (verified below). All rates are illustrative, not actuarial. All insurers are fictional.

## What was built
- `@rokkhok/rules`: safe JSON expression evaluator (no `eval`, allowlisted operators, node/depth limits, forbidden keys, variable-read trace), static validator, and `RatingTable` lookup (exact and range columns, open-ended ranges, default).
- `@rokkhok/product-schemas`: zod discriminated union per line (HEALTH, MOTOR, LIFE), semantic validation (duplicates, required inputs, table and step references, step ordering, required `total` step), quote engine (input normalisation, eligibility, rating with trace, underwriting ACCEPT/REFER/DECLINE), test-case harness, inheritance (`mergeDefinition`, keyed arrays, `$remove`) and `diffDefinitions`. Seven seed products with hand-computed golden cases.
- Database (migration `20261214090000_product_engine`): `product`, `product_version`, `product_test_case`, `quote`, all with forced RLS (`tenant_isolation`).
- API:
  - Insurer back-office `/v1/tenant/products`, `/v1/tenant/product-versions/:id/...`: create, clone, revise, overrides, definition, test cases, run tests, preview quote, diff, and the lifecycle (submit, approve, reject, publish, suspend, resume, retire).
  - Cross-insurer `/v1/catalog/{products,inputs,quotes}`: any authenticated user; live versions only; quotes persist and pin the version id.
- Web: `/portal/products` (back-office builder) and `/shop` (customer comparison, EN/BN).

## Lifecycle rules (enforced server-side, audited, outbox event per transition)
`DRAFT → IN_REVIEW → APPROVED → LIVE → SUSPENDED/RETIRED`; reject returns to DRAFT with a mandatory note.
- Submit: PRODUCT_MANAGER or INSURER_ADMIN; definition valid; at least one test case; all tests pass.
- Approve/reject: HEAD_OF_UNDERWRITING, and a different person from the maker and the submitter.
- Publish: INSURER_ADMIN or HEAD_OF_UNDERWRITING; needs `regulatoryApprovalRef` (placeholder in the POC) and passing tests; retires the previously live version of the same product.
- Only DRAFT versions are editable. Live versions are immutable; changes go through a new revision.

## Verification (run on 2026-12-13)
| Check | Result |
|---|---|
| `@rokkhok/rules` unit tests | 12 pass |
| `@rokkhok/product-schemas` tests (7 seeds validate, all golden cases, negatives, merge/diff) | 22 pass |
| API tests (adds 11 for products: comparison, lifecycle exit scenario, maker-checker identity, RLS/404 across tenants, roles, suspend/resume) | 44 pass in total |
| Playwright `e2e/phase2.cjs` (exit scenario in a browser: clone, maternity, tests, submit, approve, publish, Rahima sees it) | pass |
| Only failed browser request | the deliberate 403 when the maker tries to approve |

Exit criterion met: a Product Manager clones Family Health Shield into "Women Plus", adds maternity cover, the tests pass, the Head of Underwriting approves, an admin publishes, and it is quotable live with no deployment.

## Known gaps
- Women Plus is priced the same as its base (maternity has no premium loading); the demo narrative should add a loading override.
- The back-office editor is a JSON overrides editor with a quick-add maternity helper, not a full form-per-section builder or rating-table grid editor.
- The shop shows one input form per line (union of live products' inputs), so group-health fields appear on the retail form; group products needing other inputs are hidden.
- Seeded Beta products have the same user as maker and checker (Beta has only one seeded staff persona); the rule is enforced for real lifecycle actions.
- `regulatoryApprovalRef` is free text; no regulator gateway yet. Quote expiry is fixed at 30 days.
- Catalogue and quote persistence use the audited system bypass; per-quote party linkage arrives with Phase 3.
