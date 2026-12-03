"""The prototype tests that name a rule card, for each slice with a prototype. No AI, no network.

Run from the workspace root (code-modernise):
  python -I analysis/explorer/build_tests.py                    # every slice with a "prototype" setting (slices.py)
  python -I analysis/explorer/build_tests.py sample_orders --report mm-api/vitest.json --report mm-web/vitest.json

It reads the test files (*.test.ts, *.test.tsx) of the slice's prototype, outside node_modules, and keeps each
it(), test() and describe() whose name has a RULE-NNN: the file, the line and the name. A --report is a vitest JSON
report (vitest run --reporter=json --outputFile=<file>), relative to the prototype folder; with one, each test also
gets its status (passed, failed, skipped) from the report. With no report the status is null: the tests were found, not run.
It also checks the prototype's rule-catalogue.json against the slice's current rule cards (same ID, same title).

These are tests of the reimagined prototype, run on fictional data. They are not tests of CA Gen, and a pass says
nothing about the legacy system. Writes data/<slice>/tests.json. In a clone, which has no modernized/ folder, the
slice's tests.json is left as it is.
"""

import datetime
import glob
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from paths import WORKSPACE  # noqa: E402  the code-modernise workspace, or inputs/ in a clone (paths.py)
from slices import SLICES, pick  # noqa: E402

NAME = re.compile(r"""\b(it|test|describe)(?:\.(?:skip|only|todo|concurrent|fails))?\(\s*(['"`])((?:\\.|(?!\2).)*)\2""", re.S)
EACH = re.compile(r"\b(it|test|describe)\.each\(")
RULE = re.compile(r"RULE-\d+")
NOTE = "Tests of the reimagined prototype, run on fictional data. They are not tests of CA Gen."


def statuses(root, reports):
    """(file, test name) -> status, from vitest JSON reports."""
    out = {}
    for rep in reports:
        for f in json.load(open(os.path.join(root, rep), encoding="utf-8")).get("testResults", []):
            rel = os.path.relpath(f["name"], root).replace("\\", "/")
            for a in f.get("assertionResults", []):
                out[(rel, a["title"])] = a["status"]
    return out


def calls(text):
    """(kind, offset, name, rule IDs) of each it(), test() and describe() that names a rule. An it.each(table)('%s: ...')
    gives one test for each rule ID in its table (inline, or the const of that name in the file), with the first %s
    filled in, as vitest names it."""
    for m in NAME.finditer(text):
        ids = list(dict.fromkeys(RULE.findall(m.group(3))))
        if ids:
            yield m.group(1), m.start(), m.group(3), ids
    for m in EACH.finditer(text):
        depth, i = 0, m.end() - 1
        while True:                       # the closing parenthesis of each(...)
            depth += {"(": 1, ")": -1}.get(text[i], 0)
            if depth == 0:
                break
            i += 1
        table = text[m.end():i]
        named = re.search(r"\bconst\s+" + re.escape(table.strip()) + r"\b[^=]*=\s*(\[.*?\n\];)", text, re.S) \
            if re.fullmatch(r"\s*\w+\s*", table) else None
        title = re.match(r"""\(\s*(['"`])((?:\\.|(?!\1).)*)\1""", text[i + 1:], re.S)
        if not title:
            continue
        name, rows = title.group(2), list(dict.fromkeys(RULE.findall(named.group(1) if named else table)))
        if RULE.match(name) or not rows or "%s" not in name:   # the name gives the rule ('RULE-424: ... %s')
            if RULE.search(name):
                yield m.group(1), m.start(), name, list(dict.fromkeys(RULE.findall(name)))
            continue
        for rid in rows:
            filled = name.replace("%s", rid, 1)
            yield m.group(1), m.start(), filled, list(dict.fromkeys(RULE.findall(filled)))


def find_status(status, rel, name):
    """The status of a test in the vitest reports, or None. A name with a %s left (it.each) matches any value there."""
    if not status:
        return None
    if "%" not in name:
        return status.get((rel, name))
    pat = re.compile(re.sub(r"%[sdif]", ".*?", re.escape(name)) + "$")
    hits = [v for (f, t), v in status.items() if f == rel and pat.match(t)]
    return hits[0] if hits else None


def build(sid, root, reports):
    status = statuses(root, reports)
    cards = {r["id"]: r["name"] for r in json.load(open(os.path.join(HERE, "data", sid, "system.json"), encoding="utf-8"))["rules"]}
    rules, tests = {}, 0
    for path in sorted(glob.glob(os.path.join(root, "**", "*.test.ts*"), recursive=True)):
        rel = os.path.relpath(path, root).replace("\\", "/")
        if "node_modules" in rel.split("/"):
            continue
        text = open(path, encoding="utf-8").read()
        for kind, at, name, ids in calls(text):
            tests += 1
            row = {"file": rel, "line": text.count(chr(10), 0, at) + 1, "name": name,
                   "kind": "suite" if kind == "describe" else "test", "status": find_status(status, rel, name)}
            for rid in ids:
                rules.setdefault(rid, []).append(row)
    cat = json.load(open(os.path.join(root, "rule-catalogue.json"), encoding="utf-8")).get("rules", []) \
        if os.path.exists(os.path.join(root, "rule-catalogue.json")) else []
    return {
        "slice": sid, "generated": datetime.datetime.now().isoformat(timespec="seconds"), "kind": "prototype", "note": NOTE,
        "root": os.path.relpath(root, WORKSPACE).replace("\\", "/"), "reports": reports, "tests": tests,
        "rules": dict(sorted(rules.items(), key=lambda kv: int(kv[0][5:]))),
        "notCards": sorted((r for r in rules if r not in cards), key=lambda r: int(r[5:])),
        "catalogue": {"rules": len(cat), "sameTitle": sum(1 for c in cat if cards.get(c["id"]) == c.get("title")),
                      "differ": [c["id"] for c in cat if cards.get(c["id"]) != c.get("title")]},
    }


def main():
    args = sys.argv[1:]
    reports = [args[i + 1] for i, a in enumerate(args) if a == "--report"]
    names = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or args[i - 1] != "--report")]
    for sid in pick(names):
        proto = SLICES[sid].get("prototype")
        if not proto:
            print(f"{sid}: no prototype, no tests.json")
            continue
        root = os.path.join(WORKSPACE, proto)
        if not os.path.isdir(root):
            print(f"{sid}: no prototype at {proto} (a clone), tests.json not changed")
            continue
        out = build(sid, root, reports)
        with open(os.path.join(HERE, "data", sid, "tests.json"), "w", encoding="utf-8") as f:
            json.dump(out, f, indent=1)
        run = len({(r["file"], r["line"]) for rows in out["rules"].values() for r in rows if r["status"]})
        print(f"{sid}: {out['tests']} tests name {len(out['rules'])} rules ({len(out['notCards'])} not a card: "
              f"{', '.join(out['notCards']) or 'none'}); status from a report: {run or 'none'}; "
              f"catalogue {out['catalogue']['sameTitle']} of {out['catalogue']['rules']} match the cards")


if __name__ == "__main__":
    main()
