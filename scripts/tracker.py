#!/usr/bin/env python3
"""Product delivery tracker: CSV files are the source, an Excel workbook is the view.

  python3 scripts/tracker.py collect <product>          refresh tests, API list, documents and change log from the code
  python3 scripts/tracker.py check   [<product> ...]    validate IDs, links and allowed values (standard library only)
  python3 scripts/tracker.py build   <product> [out]    write the workbook (needs openpyxl)
  python3 scripts/tracker.py import  <product> <file>   bring edits from the workbook back into the CSV files
  python3 scripts/tracker.py new     <product> <CODE> <name>   start another product from the template

<product> is a folder name under docs/tracker/.
"""
import csv, datetime, json, re, shutil, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TRACKER = ROOT / "docs" / "tracker"

LISTS = {
    "Level": ["Product", "Module", "Feature", "Sub-feature"],
    "Priority": ["Must", "Should", "Could"],
    "StoryStatus": ["Done", "Built, not proven", "In progress", "Not started"],
    "TaskStatus": ["Done", "In progress", "Blocked", "Not started"],
    "Size": ["S", "M", "L"],
    "Result": ["Pass", "Fail", "Not run"],
    "UatResult": ["Pass", "Fail", "Not started"],
    "Severity": ["Critical", "High", "Medium", "Low"],
    "BugStatus": ["Open", "In progress", "Fixed", "Accepted"],
    "GapType": ["Functional", "Technical", "Integration", "Security", "Business"],
    "GapStatus": ["Open", "In progress", "Closed"],
    "YesNo": ["Yes", "No"],
    "Rating": ["High", "Medium", "Low"],
    "RiskStatus": ["Open", "Watching", "Closed"],
    "MilestoneStatus": ["Done", "In progress", "Planned"],
    "Environment": ["Development", "CI", "Staging", "Production"],
    "DeployStatus": ["Deployed", "Passed", "Failed", "Not deployed"],
    "Rollback": ["Not tested", "Tested", "Rolled back"],
}

# file name -> (sheet title, [(column, width, list name or None)])
SHEETS = {
    "breakdown": ("Breakdown", [("ID", 14, None), ("Level", 12, "Level"), ("Parent ID", 14, None), ("Name", 36, None), ("Description", 80, None), ("Release", 12, None)]),
    "stories": ("Stories", [("ID", 16, None), ("Feature ID", 14, None), ("Persona", 18, None), ("User story", 60, None), ("Acceptance criteria", 70, None), ("Priority", 10, "Priority"), ("Release", 10, None), ("Status", 16, "StoryStatus"), ("Requirement source", 30, None), ("Notes", 30, None)]),
    "tasks": ("Tasks", [("ID", 12, None), ("Story ID", 16, None), ("Gap ID", 10, None), ("Task", 60, None), ("Owner role", 20, None), ("Depends on", 14, None), ("Size", 7, "Size"), ("Status", 13, "TaskStatus"), ("Deadline", 12, None), ("Release", 10, None), ("Commit", 12, None)]),
    "gaps": ("Gaps", [("ID", 10, None), ("Type", 13, "GapType"), ("Module ID", 11, None), ("Story ID", 16, None), ("Gap", 70, None), ("Impact", 45, None), ("What closes it", 45, None), ("Status", 12, "GapStatus"), ("Blocks go-live", 10, "YesNo"), ("Owner role", 20, None), ("Source", 28, None)]),
    "tests": ("Tests", [("ID", 24, None), ("Story ID", 16, None), ("Type", 14, None), ("File", 44, None), ("Test case", 80, None), ("Result", 10, "Result"), ("Last run", 12, None), ("Release", 10, None)]),
    "uat": ("UAT", [("ID", 12, None), ("Story ID", 16, None), ("Steps", 70, None), ("Expected result", 55, None), ("Tester role", 20, None), ("Result", 12, "UatResult"), ("Signed off by", 18, None), ("Sign-off date", 13, None)]),
    "bugs": ("Bugs", [("ID", 10, None), ("Story ID", 16, None), ("Bug", 60, None), ("Severity", 10, "Severity"), ("Status", 12, "BugStatus"), ("Cause", 45, None), ("Resolution", 45, None), ("Commit", 12, None), ("Found in", 14, None)]),
    "deployments": ("Deployments", [("ID", 14, None), ("Release", 10, None), ("Environment", 13, "Environment"), ("Status", 13, "DeployStatus"), ("Version", 12, None), ("Date", 12, None), ("Rollback", 12, "Rollback"), ("Notes", 70, None)]),
    "risks": ("Risks", [("ID", 9, None), ("Risk", 65, None), ("Likelihood", 11, "Rating"), ("Impact", 9, "Rating"), ("Mitigation", 65, None), ("Owner role", 20, None), ("Status", 10, "RiskStatus")]),
    "milestones": ("Milestones", [("ID", 9, None), ("Milestone", 55, None), ("Release", 10, None), ("Target date", 13, None), ("Actual date", 13, None), ("Status", 13, "MilestoneStatus"), ("Exit criteria", 80, None)]),
    "documents": ("Documents", [("ID", 10, None), ("Type", 18, None), ("Title", 70, None), ("Path", 55, None)]),
    "api": ("API", [("ID", 10, None), ("Method", 9, None), ("Path", 70, None), ("Area", 16, None), ("Source file", 60, None)]),
    "changelog": ("Change log", [("Commit", 12, None), ("Date", 12, None), ("Change", 100, None)]),
}

PREFIX = {"tasks": "TSK", "gaps": "GAP", "uat": "UAT", "bugs": "BUG", "risks": "RSK", "milestones": "MS", "deployments": "DEP"}


def cols(name):
    return [c[0] for c in SHEETS[name][1]]


def read(product, name):
    p = TRACKER / product / f"{name}.csv"
    if not p.exists():
        return []
    with p.open(newline="", encoding="utf-8") as f:
        return [{c: (r.get(c) or "") for c in cols(name)} for r in csv.DictReader(f)]


def write(product, name, rows):
    d = TRACKER / product
    d.mkdir(parents=True, exist_ok=True)
    with (d / f"{name}.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=cols(name), lineterminator="\n", extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)


def config(product):
    p = TRACKER / product / "config.json"
    if not p.exists():
        sys.exit(f"No tracker at {p.parent.relative_to(ROOT)}")
    return json.loads(p.read_text(encoding="utf-8"))


def git(*args):
    r = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True)
    return r.stdout if r.returncode == 0 else None


# ---------------------------------------------------------------- collect

def test_files(cfg):
    skip = {"node_modules", "dist", ".next"}
    out = set()
    for pattern in cfg.get("tests", []):
        out |= {p for p in ROOT.glob(pattern) if not skip & set(p.parts)}
    return sorted(out)


def test_names(path):
    text = path.read_text(encoding="utf-8")
    pat = re.compile(r"""^\s*it(?:\.each\(.*?\))?\(\s*(['"`])((?:\\.|(?!\1).)*)\1""", re.M)
    return [m.group(2).replace("\\'", "'").replace('\\"', '"') for m in pat.finditer(text)]


def slug(path):
    s = str(path.relative_to(ROOT))
    s = re.sub(r"^(apps|packages)/", "", s)
    s = re.sub(r"(\.test\.tsx?|\.cjs|\.py)$", "", s)
    return re.sub(r"/(src|test|lib)/", "/", s).replace("/", ".")


def collect(product):
    cfg = config(product)
    # Tests: keep the story link and result of a test that is already listed.
    old = {(r["File"], r["Test case"]): r for r in read(product, "tests")}
    taken = {r["ID"] for r in old.values()}
    rows = []

    def add(rel, name, kind, base):
        prev = old.get((rel, name))
        if prev:
            rows.append(prev)
            return
        n = 1
        while f"{base}-{n:02d}" in taken:
            n += 1
        taken.add(f"{base}-{n:02d}")
        rows.append({"ID": f"{base}-{n:02d}", "Type": kind, "File": rel, "Test case": name, "Result": "Not run"})

    for p in test_files(cfg):
        rel = str(p.relative_to(ROOT))
        for name in test_names(p):
            add(rel, name, "Automated", "T." + slug(p))
    for pattern in cfg.get("journeys", []):
        for p in sorted(ROOT.glob(pattern)):
            add(str(p.relative_to(ROOT)), f"Browser journey {p.stem}", "Browser journey", "E2E." + p.stem)
    # Tests written by hand (manual, or from a tool this script cannot read) are kept as they are.
    rows += [r for r in old.values() if r["Type"] not in ("Automated", "Browser journey")]
    write(product, "tests", rows)

    if cfg.get("api"):
        api = []
        for p in sorted(ROOT.glob(cfg["api"])):
            text = p.read_text(encoding="utf-8")
            # A file can hold several controllers, so walk the decorators in order.
            prefix = ""
            for m in re.finditer(r"@(Controller|Get|Post|Put|Patch|Delete)\(\s*(?:['\"`]([^'\"`]*)['\"`])?", text):
                if m.group(1) == "Controller":
                    prefix = m.group(2) or ""
                    continue
                path = "/" + "/".join(x.strip("/") for x in (prefix, m.group(2) or "") if x.strip("/"))
                api.append({"Method": m.group(1).upper(), "Path": path, "Area": p.parent.name, "Source file": str(p.relative_to(ROOT))})
        for i, r in enumerate(api, 1):
            r["ID"] = f"API-{i:03d}"
        write(product, "api", api)

    docs = []
    for kind, pattern in cfg.get("documents", []):
        for p in sorted(ROOT.glob(pattern)):
            first = next((l[2:].strip() for l in p.read_text(encoding="utf-8").splitlines() if l.startswith("# ")), p.stem)
            docs.append({"ID": f"DOC-{len(docs) + 1:03d}", "Type": kind, "Title": first, "Path": str(p.relative_to(ROOT))})
    if cfg.get("documents"):
        write(product, "documents", docs)

    log = git("log", "--reverse", "--date=short", "--format=%h%x09%ad%x09%s", "--", *cfg.get("paths", ["."]))
    if log is not None and git("rev-parse", "--is-shallow-repository").strip() == "false":
        write(product, "changelog", [dict(zip(cols("changelog"), l.split("\t", 2))) for l in log.splitlines()])
    print(f"{product}: {len(rows)} tests, {len(read(product, 'api'))} endpoints, {len(docs)} documents")


# ---------------------------------------------------------------- check

def check(product):
    cfg = config(product)
    data = {n: read(product, n) for n in SHEETS}
    errors, warnings = [], []

    for name, rows in data.items():
        key = cols(name)[0]
        seen = set()
        for i, r in enumerate(rows, 2):
            where = f"{name}.csv line {i} ({r[key] or 'no ID'})"
            if not r[key]:
                errors.append(f"{where}: empty {key}")
            elif r[key] in seen:
                errors.append(f"{where}: duplicate {key}")
            seen.add(r[key])
            for col, _, lst in SHEETS[name][1]:
                if lst and r[col] and r[col] not in LISTS[lst]:
                    errors.append(f"{where}: {col} '{r[col]}' is not one of {', '.join(LISTS[lst])}")
            for col in ("Deadline", "Sign-off date", "Target date", "Actual date", "Date", "Last run"):
                if r.get(col):
                    try:
                        datetime.date.fromisoformat(r[col])
                    except ValueError:
                        errors.append(f"{where}: {col} '{r[col]}' is not a date like 2026-12-31")

    ids = {n: {r[cols(n)[0]] for r in data[n]} for n in SHEETS}
    nodes = {r["ID"]: r for r in data["breakdown"]}
    parent_level = {"Module": ["Product"], "Feature": ["Module"], "Sub-feature": ["Feature"]}
    for r in data["breakdown"]:
        if not r["Level"]:
            errors.append(f"{r['ID']}: no level")
        elif r["Level"] != "Product":
            parent = nodes.get(r["Parent ID"])
            if not parent or parent["Level"] not in parent_level[r["Level"]]:
                errors.append(f"{r['ID']}: parent '{r['Parent ID']}' is missing or the wrong level")

    for r in data["stories"]:
        node = nodes.get(r["Feature ID"])
        if not node or node["Level"] not in ("Feature", "Sub-feature"):
            errors.append(f"{r['ID']}: feature '{r['Feature ID']}' not found")
        for col in ("User story", "Acceptance criteria", "Priority", "Release", "Status"):
            if not r[col]:
                errors.append(f"{r['ID']}: empty {col}")

    for name in ("tasks", "gaps", "tests", "uat", "bugs"):
        for r in data[name]:
            if r["Story ID"] and r["Story ID"] not in ids["stories"]:
                errors.append(f"{r['ID']}: story '{r['Story ID']}' not found")
    for r in data["uat"]:
        if not r["Story ID"]:
            errors.append(f"{r['ID']}: UAT must name a story")
        if r["Result"] == "Pass" and not (r["Signed off by"] and r["Sign-off date"]):
            errors.append(f"{r['ID']}: a passed UAT needs who signed and when")
    for r in data["gaps"]:
        if r["Module ID"] and r["Module ID"] not in nodes:
            errors.append(f"{r['ID']}: module '{r['Module ID']}' not found")
        if not r["Module ID"]:
            errors.append(f"{r['ID']}: needs a module, or the product code for a product-wide gap")
    for r in data["tasks"]:
        if r["Gap ID"] and r["Gap ID"] not in ids["gaps"]:
            errors.append(f"{r['ID']}: gap '{r['Gap ID']}' not found")
        for dep in filter(None, (x.strip() for x in r["Depends on"].split(";"))):
            if dep not in ids["tasks"]:
                errors.append(f"{r['ID']}: depends on '{dep}', which is not a task")

    passing = {r["Story ID"] for r in data["tests"] if r["Result"] == "Pass"}
    failing = {r["Story ID"] for r in data["tests"] if r["Result"] == "Fail"}
    for r in data["stories"]:
        if r["Status"] == "Done" and r["ID"] not in passing:
            errors.append(f"{r['ID']}: marked Done but no passing test is linked")
        if r["Status"] == "Done" and r["ID"] in failing:
            errors.append(f"{r['ID']}: marked Done but a linked test fails")

    found = {}
    for r in data["tests"]:
        path = ROOT / r["File"]
        if r["Type"] not in ("Automated", "Browser journey"):
            continue
        if not path.is_file():
            errors.append(f"{r['ID']}: file '{r['File']}' not found")
        elif r["Type"] == "Automated":
            found.setdefault(path, set(test_names(path)))
            if r["Test case"] not in found[path]:
                errors.append(f"{r['ID']}: no test with this name in {r['File']}")
    for p in test_files(cfg):
        listed = {r["Test case"] for r in data["tests"] if ROOT / r["File"] == p}
        for name in set(test_names(p)) - listed:
            warnings.append(f"not tracked yet (run collect): {p.relative_to(ROOT)}: {name}")

    # Commits can only be verified with full history.
    if (git("rev-parse", "--is-shallow-repository") or "").strip() == "false":
        for name in ("tasks", "bugs", "changelog"):
            for r in data[name]:
                if r["Commit"] and git("cat-file", "-e", r["Commit"] + "^{commit}") is None:
                    errors.append(f"{name}: commit '{r['Commit']}' does not exist")

    for w in warnings[:20]:
        print("warning:", w)
    for e in errors:
        print("error:", e)
    print(f"{product}: {len(data['stories'])} stories, {len(data['tests'])} tests, {len(data['gaps'])} gaps: "
          f"{len(errors)} errors, {len(warnings)} warnings")
    return not errors


# ---------------------------------------------------------------- build

def build(product, out=None):
    from openpyxl import Workbook
    from openpyxl.formatting.rule import CellIsRule, DataBarRule
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter as L
    from openpyxl.worksheet.datavalidation import DataValidation

    cfg = config(product)
    data = {n: read(product, n) for n in SHEETS}
    wb = Workbook()
    teal, sand = "0B5D66", "F5F1E8"
    head_font, head_fill = Font(bold=True, color="FFFFFF", name="Calibri"), PatternFill("solid", fgColor=teal)
    wrap = Alignment(wrap_text=True, vertical="top")

    def header(ws, row, titles, widths=None):
        for c, t in enumerate(titles, 1):
            cell = ws.cell(row, c, t)
            cell.font, cell.fill, cell.alignment = head_font, head_fill, wrap
        if widths:
            for c, w in enumerate(widths, 1):
                ws.column_dimensions[L(c)].width = w

    def title(ws, row, text, size=14):
        ws.cell(row, 1, text).font = Font(bold=True, size=size, color=teal)

    def printable(ws):
        ws.page_setup.orientation = "landscape"
        ws.page_setup.paperSize = ws.PAPERSIZE_A4
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.page_setup.fitToHeight = 0

    dash = wb.active
    dash.title = "Dashboard"
    howto = wb.create_sheet("How to use")
    sheets = {}
    end = {}
    for name, (label, spec) in SHEETS.items():
        ws = sheets[name] = wb.create_sheet(label)
        rows = data[name]
        header(ws, 1, [c[0] for c in spec], [c[1] for c in spec])
        for i, r in enumerate(rows, 2):
            for c, (col, _, _) in enumerate(spec, 1):
                cell = ws.cell(i, c, r[col] or None)
                if r[col]:
                    cell.data_type = "s"  # text stays text, even if it starts with "="
                cell.alignment = wrap
        # Leave room for new rows in validation and formulas.
        end[name] = max(len(rows) + 1, 1) + 300
        for c, (col, _, lst) in enumerate(spec, 1):
            if lst:
                dv = DataValidation(type="list", formula1='"' + ",".join(x for x in LISTS[lst] if "," not in x) + '"', allow_blank=True)
                if any("," in x for x in LISTS[lst]):
                    n = list(LISTS).index(lst) + 1
                    dv = DataValidation(type="list", formula1=f"Lists!${L(n)}$2:${L(n)}${len(LISTS[lst]) + 1}", allow_blank=True)
                ws.add_data_validation(dv)
                dv.add(f"{L(c)}2:{L(c)}{end[name]}")
        ws.freeze_panes = "B2"
        ws.auto_filter.ref = f"A1:{L(len(spec))}{len(rows) + 1}"
        printable(ws)
        ws.print_title_rows = "1:1"

    def rng(name, col):
        letter = L(cols(name).index(col) + 1)
        return f"'{SHEETS[name][0]}'!${letter}$2:${letter}${end[name]}"

    # ---- Trace: one row per story, from requirement to production
    trace = wb.create_sheet("Trace", 2)
    t_cols = ["Story ID", "Module", "Feature", "Release", "Priority", "Status", "Requirement", "Tasks", "Tasks done",
              "Tests", "Passing", "Failing", "UAT passed", "Open bugs", "Blocking gaps", "Production", "Built", "Ready for production", "First missing link"]
    header(trace, 1, t_cols, [16, 24, 30, 9, 9, 15, 28, 7, 8, 7, 8, 8, 8, 8, 9, 11, 7, 11, 34])
    nodes = {r["ID"]: r for r in data["breakdown"]}

    def module_of(fid):
        n = nodes.get(fid)
        while n and n["Level"] != "Module":
            n = nodes.get(n["Parent ID"])
        return n

    s_rows = len(data["stories"])
    for i, s in enumerate(data["stories"], 2):
        src = i  # same row on the Stories sheet
        m = module_of(s["Feature ID"])
        ref = lambda col: f"Stories!{L(cols('stories').index(col) + 1)}{src}"
        sid = f"$A{i}"
        values = [
            f'={ref("ID")}', m["Name"] if m else "", nodes.get(s["Feature ID"], {}).get("Name", ""),
            f'={ref("Release")}&""', f'={ref("Priority")}&""', f'={ref("Status")}&""', f'={ref("Requirement source")}&""',
            f"=COUNTIF({rng('tasks', 'Story ID')},{sid})",
            f'=COUNTIFS({rng("tasks", "Story ID")},{sid},{rng("tasks", "Status")},"Done")',
            f"=COUNTIF({rng('tests', 'Story ID')},{sid})",
            f'=COUNTIFS({rng("tests", "Story ID")},{sid},{rng("tests", "Result")},"Pass")',
            f'=COUNTIFS({rng("tests", "Story ID")},{sid},{rng("tests", "Result")},"Fail")',
            f'=COUNTIFS({rng("uat", "Story ID")},{sid},{rng("uat", "Result")},"Pass",{rng("uat", "Signed off by")},"<>")',
            f'=COUNTIFS({rng("bugs", "Story ID")},{sid},{rng("bugs", "Status")},"Open")+COUNTIFS({rng("bugs", "Story ID")},{sid},{rng("bugs", "Status")},"In progress")',
            "=" + "+".join(
                f'COUNTIFS({rng("gaps", key)},{val},{rng("gaps", "Blocks go-live")},"Yes",{rng("gaps", "Status")},"<>Closed"{extra})'
                for key, val, extra in (
                    ("Story ID", sid, ""),
                    ("Module ID", f'"{m["ID"] if m else "-"}"', f',{rng("gaps", "Story ID")},""'),
                    ("Module ID", f'"{cfg["code"]}"', f',{rng("gaps", "Story ID")},""'),
                )),
            f'=IF(COUNTIFS({rng("deployments", "Release")},D{i},{rng("deployments", "Environment")},"Production",{rng("deployments", "Status")},"Deployed")>0,"Yes","No")',
            f'=IF(AND(F{i}="Done",K{i}>0,L{i}=0),1,0)',
            f'=IF(AND(Q{i}=1,M{i}>0,N{i}=0,O{i}=0,P{i}="Yes"),1,0)',
            f'=IF(G{i}="","Requirement",IF(H{i}=0,"Development task",IF(I{i}<H{i},"Task not finished",IF(J{i}=0,"Test case",'
            f'IF(L{i}>0,"Failing test",IF(K{i}=0,"Passing test",IF(M{i}=0,"UAT sign-off",IF(N{i}>0,"Open bug",IF(O{i}>0,"Blocking gap",'
            f'IF(P{i}="No","Production deployment","Complete"))))))))))',
        ]
        for c, v in enumerate(values, 1):
            trace.cell(i, c, v).alignment = wrap
    trace.freeze_panes = "B2"
    trace.auto_filter.ref = f"A1:{L(len(t_cols))}{s_rows + 1}"
    printable(trace)
    trace.print_title_rows = "1:1"
    last = max(s_rows + 1, 2)

    def tr(col):
        letter = L(t_cols.index(col) + 1)
        return f"Trace!${letter}$2:${letter}${last}"

    # ---- Dashboard
    title(dash, 1, f"{cfg['name']}: delivery dashboard", 18)
    dash.cell(2, 1, "Live figures. Built = story is Done with a passing test. Ready for production = also UAT signed off, no open bug or blocking gap, and deployed.").font = Font(italic=True, color="555555")
    widths = [34, 14, 14, 14, 14, 16, 16]
    for c, w in enumerate(widths, 1):
        dash.column_dimensions[L(c)].width = w
    row = 4

    def table(heading, head, lines, percent=(), bar=()):
        nonlocal row
        title(dash, row, heading)
        header(dash, row + 1, head)
        first = row + 2
        for k, line in enumerate(lines):
            for c, v in enumerate(line, 1):
                cell = dash.cell(first + k, c, v)
                if c in percent:
                    cell.number_format = "0%"
                if k % 2:
                    cell.fill = PatternFill("solid", fgColor=sand)
        for c in bar:
            if lines:
                dash.conditional_formatting.add(f"{L(c)}{first}:{L(c)}{first + len(lines) - 1}",
                                                DataBarRule(start_type="num", start_value=0, end_type="num", end_value=1, color="3FA7A0"))
        row = first + len(lines) + 1

    def progress(label, key, values):
        lines = []
        for k, (shown, value) in enumerate(values):
            r = row + 2 + k
            crit = f'{tr(key)},"{value}"'
            lines.append([shown, f"=COUNTIFS({crit})", f"=SUM(IFERROR(COUNTIFS({crit},{tr('Built')},1),0))",
                          f'=IF(B{r}=0,0,C{r}/B{r})', f"=COUNTIFS({crit},{tr('Ready for production')},1)",
                          f'=IF(B{r}=0,0,E{r}/B{r})', f"=B{r}-C{r}"])
        table(label, [label.split(" by ")[-1].capitalize(), "Stories", "Built", "Built %", "Ready", "Ready %", "Not built"],
              lines, percent=(4, 6), bar=(4, 6))

    total = f"COUNTA({tr('Story ID')})" if s_rows else "0"
    r0 = row + 2
    table("Where we stand", ["Measure", "Value"], [
        ["User stories", f"={total}"],
        ["Built in the sandbox", f"=SUM({tr('Built')})"],
        ["Built %", f"=IF(B{r0}=0,0,B{r0 + 1}/B{r0})"],
        ["Ready for production", f"=SUM({tr('Ready for production')})"],
        ["Ready %", f"=IF(B{r0}=0,0,B{r0 + 3}/B{r0})"],
        ["Test cases listed", f"=COUNTA({rng('tests', 'ID')})"],
        ["Test cases passing", f'=COUNTIF({rng("tests", "Result")},"Pass")'],
        ["UAT scripts passed and signed", f'=COUNTIFS({rng("uat", "Result")},"Pass",{rng("uat", "Signed off by")},"<>")&" of "&COUNTA({rng("uat", "ID")})'],
    ])
    for offset in (2, 4):
        dash.cell(r0 + offset, 2).number_format = "0%"

    # POC-2 before POC-10, and the proof-of-concept releases before the core ones.
    releases = sorted({s["Release"] for s in data["stories"]}, key=lambda x: [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", x)])
    progress("Completion by release", "Release", [(x, x) for x in releases])
    modules = [r["Name"] for r in data["breakdown"] if r["Level"] == "Module"]
    progress("Completion by module", "Module", [(x, x) for x in modules])

    open_task = lambda extra: f'=COUNTIFS({rng("tasks", "Status")},"<>Done",{rng("tasks", "ID")},"<>"{extra})'
    table("Pending, blockers and missing information", ["Measure", "Count"], [
        ["Stories not built", f'=COUNTA({tr("Story ID")})-SUM({tr("Built")})' if s_rows else 0],
        ["Open tasks", open_task("")],
        ["Blocked tasks", f'=COUNTIF({rng("tasks", "Status")},"Blocked")'],
        ["Open tasks with no owner", f'=COUNTIFS({rng("tasks", "Status")},"<>Done",{rng("tasks", "ID")},"<>",{rng("tasks", "Owner role")},"")'],
        ["Open tasks with no deadline", f'=COUNTIFS({rng("tasks", "Status")},"<>Done",{rng("tasks", "ID")},"<>",{rng("tasks", "Deadline")},"")'],
        ["Open tasks past deadline",
         f'=SUMPRODUCT(({rng("tasks", "Deadline")}<>"")*({rng("tasks", "Status")}<>"Done")*(({rng("tasks", "Deadline")}&"")<TEXT(TODAY(),"yyyy-mm-dd")))'],
    ])

    table("Open gaps", ["Type", "Open", "Block go-live"], [
        [t, f'=COUNTIFS({rng("gaps", "Type")},"{t}",{rng("gaps", "Status")},"<>Closed")',
         f'=COUNTIFS({rng("gaps", "Type")},"{t}",{rng("gaps", "Status")},"<>Closed",{rng("gaps", "Blocks go-live")},"Yes")']
        for t in LISTS["GapType"]])
    table("Bugs", ["Severity", "Open", "Fixed", "Accepted"], [
        [sev, f'=COUNTIFS({rng("bugs", "Severity")},"{sev}",{rng("bugs", "Status")},"Open")+COUNTIFS({rng("bugs", "Severity")},"{sev}",{rng("bugs", "Status")},"In progress")',
         f'=COUNTIFS({rng("bugs", "Severity")},"{sev}",{rng("bugs", "Status")},"Fixed")',
         f'=COUNTIFS({rng("bugs", "Severity")},"{sev}",{rng("bugs", "Status")},"Accepted")'] for sev in LISTS["Severity"]])
    table("Open risks (likelihood down, impact across)", ["Likelihood", "High", "Medium", "Low"], [
        [lk] + [f'=COUNTIFS({rng("risks", "Likelihood")},"{lk}",{rng("risks", "Impact")},"{im}",{rng("risks", "Status")},"<>Closed")' for im in LISTS["Rating"]]
        for lk in LISTS["Rating"]])
    m_first = row + 2
    table("Delivery milestones", ["Milestone", "Release", "Target date", "Actual date", "Status"], [
        [f"=Milestones!{L(cols('milestones').index(c) + 1)}{i}&\"\"" for c in ("Milestone", "Release", "Target date", "Actual date", "Status")]
        for i in range(2, len(data["milestones"]) + 2)])
    for r in range(m_first, row - 1):
        dash.cell(r, 1).alignment = wrap
    dash.conditional_formatting.add(f"E{m_first}:E{max(row - 2, m_first)}",
                                    CellIsRule(operator="equal", formula=['"Done"'], fill=PatternFill("solid", fgColor="CDEBDD")))
    printable(dash)

    # ---- How to use and Lists
    howto.column_dimensions["A"].width = 26
    howto.column_dimensions["B"].width = 100
    title(howto, 1, "How to use this tracker")
    guide = [
        ("Order of the hierarchy", "Product > Module > Feature > User story > Development task > Test case > Deployment. Each row names its parent by ID."),
        ("Start at", "Dashboard for the picture. Trace to see, story by story, the first missing link to production."),
        ("To add a story", "Add a row on Stories with a new ID under its feature ID. Add its Tasks, Tests and UAT rows with the same Story ID."),
        ("Done means", "At least one passing test is linked. Without one, use 'Built, not proven'."),
        ("Ready for production means", "Done, UAT passed and signed, no open bug or blocking gap, and its release deployed to Production."),
        ("Blocking gaps", "A gap with a story ID holds back that story. With only a module ID it holds back the module. With the product code it holds back everything."),
        ("Dates", "Type dates as 2026-12-31."),
        ("Keep in step", f"After editing here: python3 scripts/tracker.py import {product} <this file>, then check, then commit."),
        ("After code changes", f"python3 scripts/tracker.py collect {product} adds new tests and endpoints; link each new test to its story."),
        ("Do not edit", "Dashboard and Trace are formulas. Edits there are not imported."),
        ("New rows on Trace", "Trace and Dashboard cover the stories present when the workbook was built. Import and build again after adding stories."),
    ]
    for i, (k, v) in enumerate(guide, 3):
        howto.cell(i, 1, k).font = Font(bold=True)
        howto.cell(i, 1).alignment = wrap
        howto.cell(i, 2, v).alignment = wrap
    printable(howto)
    lists = wb.create_sheet("Lists")
    for c, (name, values) in enumerate(LISTS.items(), 1):
        lists.cell(1, c, name).font = Font(bold=True)
        lists.column_dimensions[L(c)].width = 18
        for i, v in enumerate(values, 2):
            lists.cell(i, c, v)

    out = Path(out) if out else TRACKER / f"{product}-tracker.xlsx"
    wb.save(out)
    print(f"wrote {out}")


# ---------------------------------------------------------------- import / new

def import_(product, file):
    from openpyxl import load_workbook

    config(product)
    wb = load_workbook(file)
    for name, (label, spec) in SHEETS.items():
        if label not in wb.sheetnames:
            continue
        ws = wb[label]
        head = [c.value for c in ws[1]]
        missing = [c[0] for c in spec if c[0] not in head]
        if missing:
            sys.exit(f"Sheet '{label}' has lost the column(s): {', '.join(missing)}. Nothing was changed for this sheet.")
        rows = []
        for line in ws.iter_rows(min_row=2, values_only=True):
            r = {}
            for h, v in zip(head, line):
                if isinstance(v, datetime.datetime):
                    v = v.date()
                if isinstance(v, float) and v.is_integer():
                    v = int(v)
                r[h] = "" if v is None else str(v)
            if any(r.get(c[0]) for c in spec):
                rows.append(r)
        before = read(product, name)
        after = [{c[0]: r.get(c[0], "") for c in spec} for r in rows]
        if after != before:
            write(product, name, after)
            key = spec[0][0]
            old, new = {r[key]: r for r in before}, {r[key]: r for r in after}
            print(f"{name}: {len(new.keys() - old.keys())} added, {len(old.keys() - new.keys())} removed, "
                  f"{sum(1 for k in old.keys() & new.keys() if old[k] != new[k])} changed")
    print("Now run: python3 scripts/tracker.py check " + product)


def new(product, code, name):
    d = TRACKER / product
    if d.exists():
        sys.exit(f"{d.relative_to(ROOT)} already exists")
    shutil.copytree(TRACKER / "_template", d)
    for p in d.iterdir():
        p.write_text(p.read_text(encoding="utf-8").replace("XX", code).replace("Example product", name), encoding="utf-8")
    print(f"created {d.relative_to(ROOT)}; fill in the CSV files, then run check and build")


def products():
    return sorted(p.parent.name for p in TRACKER.glob("*/config.json"))


def main(argv):
    cmd, args = (argv[0], argv[1:]) if argv else ("help", [])
    if cmd == "check":
        ok = [check(p) for p in (args or products())]
        sys.exit(0 if all(ok) else 1)
    elif cmd == "collect" and len(args) == 1:
        collect(args[0])
    elif cmd == "build" and args:
        build(*args[:2])
    elif cmd == "import" and len(args) == 2:
        import_(*args)
    elif cmd == "new" and len(args) == 3:
        new(*args)
    else:
        print(__doc__)
        sys.exit(2)


if __name__ == "__main__":
    main(sys.argv[1:])
