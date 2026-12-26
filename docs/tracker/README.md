# Product development and delivery tracker

One workbook per product: what it is made of, what each user needs, what was built, what proves it, and what still stands between it and production.

| File | What it is |
|---|---|
| `rokkhok-tracker.xlsx` | The Rokkhok workbook. Start at **Dashboard**, then **Trace** |
| `tracker-template.xlsx` | A blank copy with one example of each row |
| `rokkhok/*.csv` | The source of the workbook, one file per sheet |
| `_template/` | The source of the blank copy |
| `../../scripts/tracker.py` | `collect`, `check`, `build`, `import`, `new` |

`build` and `import` need `openpyxl` (`pip install openpyxl`). `check` and `collect` need only Python 3.

## The chain

Product → module → feature (and sub-feature) → user story → development task → test case → deployment.

| Row | ID | Points to |
|---|---|---|
| Module | `RK-CLM` | product `RK` |
| Feature | `RK-CLM-01` | its module |
| User story | `RK-CLM-01-S2` | its feature |
| Task, test, UAT, bug | `TSK-…`, `T.…`, `UAT-…`, `BUG-…` | a story ID |
| Gap | `GAP-…` | a module ID or the product code, and a story ID if it is about one story |
| Deployment | `DEP-…` | a release |

Never reuse or renumber an ID. Retire a row by changing its status.

## What the statuses mean

| Word | Meaning |
|---|---|
| Done | Built, and at least one linked test passes. `check` refuses "Done" without one |
| Built, not proven | Built, but no test is linked |
| Ready for production | Done, UAT passed and signed, no open bug or blocking gap, and the release deployed to Production |

## Everyday use

After a code change, add new tests and endpoints, then give each new test its story ID in `tests.csv`:

```bash
python3 scripts/tracker.py collect rokkhok
```

After editing the workbook, bring the edits back into the CSV files:

```bash
python3 scripts/tracker.py import rokkhok docs/tracker/rokkhok-tracker.xlsx
```

Before committing, check the links and rebuild the workbook:

```bash
python3 scripts/tracker.py check
```

```bash
python3 scripts/tracker.py build rokkhok docs/tracker/rokkhok-tracker.xlsx
```

`collect` does not run tests. A new test starts as "Not run"; set its result and date after a run. Run without saved results, or the tool may replay an old pass:

```bash
pnpm turbo run test --force
```

Edit either the CSV files or the workbook between two builds, not both: `import` overwrites the CSV files with what the workbook says.

## Another product or team

```bash
python3 scripts/tracker.py new claims-app CA "Claims app"
```

Then fill in the CSV files (or build first and fill in the workbook, then import). To let `collect` read its code, set `tests`, `journeys`, `api` and `documents` in its `config.json`.

## Who updates what

| Role | Sheets |
|---|---|
| Product manager | Breakdown, Stories, Milestones, Risks |
| Developers | Tasks, Tests, Bugs |
| QA lead | Tests, UAT, Bugs |
| DevOps | Deployments |
| Everyone | Gaps |

## How the first Rokkhok version was made

It was written after the fact on 26 December 2026 from the phase documents, decision records, commits and tests. So past tasks are one per story, not day-to-day work; owners are suggested roles, not people; sizes, priorities and risks are proposals; deadlines and sign-offs are empty because none were ever agreed. The bug list holds only what was recorded.
