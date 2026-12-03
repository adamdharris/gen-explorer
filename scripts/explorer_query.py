"""Read the CA Gen explorer data for the plugin skills. This script reads only.

  python explorer_query.py --workspace <code-modernise> status
  python explorer_query.py --workspace <code-modernise> find   <slice> "<text>"
  python explorer_query.py --workspace <code-modernise> block  <slice> <block id>
  python explorer_query.py --workspace <code-modernise> rule   <slice> <RULE-NNN>
  python explorer_query.py --workspace <code-modernise> queue  <slice> [--priority P0] [--unreviewed] [--sme]
                                                                       [--defect] [--block <id>] [--limit 20]
  python explorer_query.py --workspace <code-modernise> reach  <slice> <block id>      [--plumbing] [--no-outside]
  python explorer_query.py --workspace <code-modernise> path   <slice> <from> <to>     [--plumbing] [--callers-first]
  python explorer_query.py --workspace <code-modernise> impact <slice> <ds:... or block id>  [--plumbing]
Add --json for machine-readable output. Add --base <url> to change the explorer address in the links
(default http://localhost:8778).

<code-modernise> is the folder that holds analysis/explorer/data/ and analysis/<slice>/. The live SME verdicts
come from analysis/<slice>/RULE_REVIEWS.json, so a verdict shows here before the explorer data is built again.

The answers come from the read module of the explorer service, analysis/explorer/service/explorer_read.py in the
workspace, so the plugin and the service give the same answer. The service does not have to run. If the workspace
has no read module, or with --no-service-module, the script uses its own code below. The output is the same.
The rule command also opens legislation (LRULE-NNN) and procedure (PRULE-NNN) cards when the module is there.
reach, path and impact (the graph walks of the Code Explorer Reach and Graph tabs) need the read module.
"""

import argparse
import importlib.util
import json
import os
import sys
import urllib.parse

VERDICT = {"confirmed": "SME: right", "wrong": "SME: wrong", "discuss": "SME: not sure"}
PROD = {"same": "Same as production", "same-except-zzz": "Same as production except zzz_ calls",
        "missing": "Not in production", "error": "Production check failed"}


class Explorer:
    def __init__(self, workspace, base):
        self.ws = os.path.abspath(workspace)
        self.data = os.path.join(self.ws, "analysis", "explorer", "data")
        if not os.path.isdir(self.data):
            sys.exit(f"No explorer data in {self.data}. Give --workspace as the code-modernise folder.")
        self.base = base.rstrip("/")
        self._sys, self._blocks = {}, {}

    def slices(self):
        return json.load(open(os.path.join(self.data, "slices.json"), encoding="utf-8"))["slices"]

    def system(self, sl):
        if sl not in self._sys:
            p = os.path.join(self.data, sl, "system.json")
            if not os.path.exists(p):
                sys.exit(f"Unknown slice {sl}. Known: {', '.join(s['id'] for s in self.slices())}")
            self._sys[sl] = json.load(open(p, encoding="utf-8"))
        return self._sys[sl]

    def block(self, sl, bid):
        key = (sl, bid)
        if key not in self._blocks:
            p = os.path.join(self.data, sl, "blocks", f"{bid}.json")
            self._blocks[key] = json.load(open(p, encoding="utf-8")) if os.path.exists(p) else None
        return self._blocks[key]

    def reviews(self, sl):
        """The live verdicts: analysis/<slice>/RULE_REVIEWS.json, newer than the built data."""
        p = os.path.join(self.ws, "analysis", sl, "RULE_REVIEWS.json")
        return json.load(open(p, encoding="utf-8")).get("reviews", {}) if os.path.exists(p) else {}

    def link(self, page, **q):
        return f"{self.base}/{page}?" + urllib.parse.urlencode({k: v for k, v in q.items() if v})


def node_row(n):
    b = n.get("business") or {}
    prod = n.get("prod")
    return {"id": n["id"], "codeName": n["name"], "businessName": b.get("businessName"), "kind": n["kind"],
            "domain": n["domain"], "summary": b.get("summary"),
            "summarySource": ("AI summary, " + ("out of date" if b.get("stale") else (b.get("review") or "Not reviewed").lower())) if b else None,
            "production": (PROD.get(prod["status"]) if prod and prod["status"] != "differs"
                           else f"Differs from production: {prod['changed']} lines" if prod else None)}


def cmd_status(ex, a):
    out = []
    for s in ex.slices():
        sy = ex.system(s["id"])
        rv = ex.reviews(s["id"])
        counts = {}
        for r in rv.values():
            counts[r.get("verdict")] = counts.get(r.get("verdict"), 0) + 1
        out.append({"slice": s["id"], "title": s["title"], "built": sy.get("built"), "nodes": len(sy["nodes"]),
                    "rules": len(sy["rules"]), "reviews": counts,
                    "businessDescriptions": (sy.get("business") or {}).get("records", 0),
                    "production": sy.get("production"), "open": ex.link("index.html", slice=s["id"])})
    return out


def cmd_find(ex, a):
    sy, t = ex.system(a.slice), a.text.lower()
    hits = []
    for n in sy["nodes"]:
        b = n.get("business") or {}
        words = " ".join([n["name"], n["id"], b.get("businessName", ""), b.get("summary", ""), " ".join(b.get("searchWords", []))]).lower()
        if t in words:
            row = node_row(n)
            row["link"] = ex.link("code.html" if n.get("hasCode") else "index.html", slice=a.slice,
                                  block=n["id"] if n.get("hasCode") else None, select=None if n.get("hasCode") else n["id"])
            hits.append(row)
    rules = [{"id": r["id"], "name": r["name"], "priority": r["priority"], "category": r["category"]}
             for r in sy["rules"] if t in r["name"].lower() or t == r["id"].lower()]
    return {"blocks": hits[: a.limit], "blocksFound": len(hits), "rules": rules[: a.limit], "rulesFound": len(rules)}


def cmd_block(ex, a):
    sy = ex.system(a.slice)
    n = next((x for x in sy["nodes"] if x["id"] == a.id), None)
    if not n:
        sys.exit(f"No node {a.id} in {a.slice}. Use find first.")
    row = node_row(n)
    b = ex.block(a.slice, a.id)
    live = ex.reviews(a.slice)
    if n.get("designer"):
        row["designerText"] = n["designer"].get("entity") or n["designer"].get("text")
    row["technicalDescription"] = n.get("description")
    row["counts"] = {k: n.get(k) for k in ("loc", "decisions", "callersIn", "callsOut")} | {"rules": n.get("rules")}
    if b:
        row["rules"] = [{"id": r["id"], "name": r["name"], "priority": r["priority"], "mainSource": r["primary"],
                         "lines": f"{r['from']}-{r['to']}", "review": VERDICT.get((live.get(r["id"]) or {}).get("verdict"), "Not reviewed")}
                        for r in sorted(b["rules"], key=lambda r: (not r["primary"], r["priority"], r["from"]))]
        row["file"] = b.get("grokFile")
    row["links"] = {"system": ex.link("index.html", slice=a.slice, select=a.id),
                    "code": ex.link("code.html", slice=a.slice, block=a.id) if n.get("hasCode") else None}
    return row


def find_card(ex, sl, rid):
    sy = ex.system(sl)
    meta = next((r for r in sy["rules"] if r["id"] == rid), None)
    if not meta:
        sys.exit(f"No rule {rid} in {sl}.")
    refs = meta.get("refs") or []
    main = next((x["block"] for x in refs if x.get("primary")), refs[0]["block"] if refs else None)
    for bid in [main] + [x["block"] for x in refs if x["block"] != main]:
        b = ex.block(sl, bid) if bid else None
        card = next((r for r in (b or {}).get("rules", []) if r["id"] == rid), None)
        if card:
            return meta, bid, card
    return meta, main, None


def cmd_rule(ex, a):
    meta, bid, card = find_card(ex, a.slice, a.id)
    live = ex.reviews(a.slice).get(a.id) or {}
    out = {"id": a.id, "name": meta["name"], "category": meta["category"], "priority": meta["priority"],
           "source": "AI extracted", "review": VERDICT.get(live.get("verdict"), "Not reviewed"),
           "reviewNote": live.get("note"), "mainBlock": bid,
           "citedBlocks": sorted({x["block"] for x in meta.get("refs", [])})}
    if card:
        out.update({k: card.get(k) for k in ("plainEnglish", "given", "when", "then", "parameters", "confidence",
                                             "edgeCases", "smeQuestion", "suspectedDefect")})
        out["lines"] = f"{card['from']}-{card['to']}"
    out["link"] = ex.link("code.html", slice=a.slice, block=bid, tab="rules", rule=a.id)
    return out


def cmd_queue(ex, a):
    sy, live = ex.system(a.slice), ex.reviews(a.slice)
    rows = []
    for r in sy["rules"]:
        if a.priority and r["priority"] != a.priority:
            continue
        if a.unreviewed and r["id"] in live and live[r["id"]].get("verdict") != "discuss":
            continue      # "not sure" is still open; right and wrong are decided
        if a.sme and not r.get("sme"):
            continue
        if a.defect and not r.get("defect"):
            continue
        if a.block and not any(x["block"] == a.block for x in r.get("refs", [])):
            continue
        rows.append({"id": r["id"], "name": r["name"], "priority": r["priority"], "category": r["category"],
                     "review": VERDICT.get((live.get(r["id"]) or {}).get("verdict"), "Not reviewed"),
                     "smeQuestion": r.get("sme"), "suspectedDefect": r.get("defect")})
    rows.sort(key=lambda r: (r["priority"], int(r["id"].split("-")[1])))
    return {"found": len(rows), "rules": rows[: a.limit]}


# ---------------------------------------------------------------- the same commands through the service read module

def load_reader(workspace, base):
    """The ExplorerRead class of the service read module in the workspace, or None if the workspace has none."""
    path = os.path.join(os.path.abspath(workspace), "analysis", "explorer", "service", "explorer_read.py")
    if not os.path.exists(path):
        return None
    sys.dont_write_bytecode = True      # write no __pycache__ into the service folder
    spec = importlib.util.spec_from_file_location("explorer_read", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod, mod.ExplorerRead(workspace, base=base)


def svc_call(mod, fn, *args):
    try:
        return fn(*args)
    except (mod.NotFound, mod.BadRequest) as e:
        sys.exit(str(e))


def svc_status(mod, rd, a):
    return [{k: v for k, v in row.items() if k != "sourceFiles"} for row in svc_call(mod, rd.status)["slices"]]


def svc_find(mod, rd, a):
    ans = svc_call(mod, rd.search, a.text, a.slice, a.limit)
    return {"blocks": ans["blocks"], "blocksFound": ans["blocksFound"],
            "rules": [{k: v for k, v in r.items() if k != "type"} for r in ans["rules"]], "rulesFound": ans["rulesFound"]}


def svc_block(mod, rd, a):
    try:
        ans = rd.get_block(a.id, a.slice)
    except mod.NotFound:
        sys.exit(f"No node {a.id} in {a.slice}. Use find first.")
    except mod.BadRequest as e:
        sys.exit(str(e))
    n, b, row = ans["node"], ans["block"], dict(ans["summary"])
    if n.get("designer"):
        row["designerText"] = n["designer"].get("entity") or n["designer"].get("text")
    row["technicalDescription"] = n.get("description")
    row["counts"] = {k: n.get(k) for k in ("loc", "decisions", "callersIn", "callsOut")} | {"rules": n.get("rules")}
    if b:
        live = ans["ruleReviews"]
        row["rules"] = [{"id": r["id"], "name": r["name"], "priority": r["priority"], "mainSource": r["primary"],
                         "lines": f"{r['from']}-{r['to']}", "review": VERDICT.get(live[r["id"]].get("verdict"), "Not reviewed")}
                        for r in sorted(b["rules"], key=lambda r: (not r["primary"], r["priority"], r["from"]))]
        row["file"] = b.get("grokFile")
    row["links"] = ans["links"]
    return row


def svc_rule(mod, rd, a):
    try:
        ans = rd.get_rule(a.id, a.slice)
    except mod.NotFound:
        sys.exit(f"No rule {a.id} in {a.slice}.")
    except mod.BadRequest as e:
        sys.exit(str(e))
    card = ans["card"]
    if ans["type"] != "code":      # a legislation or procedure card from rules_index.json
        out = {"id": a.id, "type": ans["type"], "name": card.get("name"), "category": card.get("category"),
               "priority": card.get("priority"), "source": (card.get("source") or {}).get("label")}
        out.update({k: card.get(k) for k in ("plainEnglish", "given", "when", "then", "quote", "parameters",
                                             "confidence", "edgeCases", "smeQuestion", "suspectedSourceDefect")})
        out["link"] = ans["link"]
        return out
    meta, live = ans["summary"], ans["review"] or {}
    out = {"id": a.id, "name": meta["name"], "category": meta["category"], "priority": meta["priority"],
           "source": "AI extracted", "review": VERDICT.get(live.get("verdict"), "Not reviewed"),
           "reviewNote": live.get("note"), "mainBlock": ans["mainBlock"], "citedBlocks": ans["citedBlocks"]}
    if card:
        out.update({k: card.get(k) for k in ("plainEnglish", "given", "when", "then", "parameters", "confidence",
                                             "edgeCases", "smeQuestion", "suspectedDefect")})
        out["lines"] = f"{card['from']}-{card['to']}"
    out["link"] = ans["link"]
    return out


def svc_queue(mod, rd, a):
    ans = svc_call(mod, rd.review_queue, a.slice, a.priority, a.unreviewed, a.sme, a.defect, a.block, a.limit)
    return {"found": ans["found"], "rules": [{k: v for k, v in r.items() if k != "block"} for r in ans["rules"]]}


def svc_reach(mod, rd, a):
    ans = svc_call(mod, rd.reach, a.id, a.slice, not a.no_outside, a.plumbing, a.limit)
    return {k: ans[k] for k in ("id", "nodesOnChains", "endsByKind", "link")} | {
        "ends": [{"name": e["name"], "type": e["label"], "steps": e["steps"], "chain": " > ".join(e["chain"])} for e in ans["ends"]]}


def svc_path(mod, rd, a):
    ans = svc_call(mod, rd.path, a.source, a.target, a.slice, a.plumbing, not a.no_outside,
                   "callers" if a.callers_first else "calls")
    if not ans["found"]:
        return {"found": False, "note": ans["note"]}
    return {"direction": ans["direction"], "length": ans["length"],
            "steps": [f"{s['from']} -{s['kind']}-> {s['to']}" for s in ans["steps"]], "link": ans["link"]}


def svc_impact(mod, rd, a):
    ans = svc_call(mod, rd.impact, a.id, a.slice, not a.no_outside, a.plumbing, a.limit)
    return {k: ans[k] for k in ("id", "kind", "directFound", "nodesOnChains", "endsByKind", "rulesFound")} | {
        "direct": [f"{d['id']} ({', '.join(d['via'])})" for d in ans["direct"]],
        "ends": [{"name": e["name"], "type": e["label"], "steps": e["steps"]} for e in ans["ends"]],
        "rules": [{"id": r["id"], "priority": r["priority"], "name": r["name"], "review": r["review"],
                   "links": ", ".join(l["to"] for l in r["links"])} for r in ans["rules"]],
        "legislationLinked": ", ".join(ans["legislationLinked"]), "note": ans["note"]}


def text(obj, indent=0):
    pad = "  " * indent
    if isinstance(obj, dict):
        for k, v in obj.items():
            if v in (None, "", [], {}):
                continue
            if isinstance(v, (dict, list)):
                print(f"{pad}{k}:")
                text(v, indent + 1)
            else:
                print(f"{pad}{k}: {v}")
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            if isinstance(v, dict):
                print(f"{pad}- " + " | ".join(f"{k}={x}" for k, x in v.items() if x not in (None, "", [], {})))
            else:
                print(f"{pad}- {v}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--workspace", required=True)
    ap.add_argument("--base", default="http://localhost:8778")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--no-service-module", action="store_true", help="use the code of this script, not the service module")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    p = sub.add_parser("find"); p.add_argument("slice"); p.add_argument("text"); p.add_argument("--limit", type=int, default=15)
    p = sub.add_parser("block"); p.add_argument("slice"); p.add_argument("id")
    p = sub.add_parser("rule"); p.add_argument("slice"); p.add_argument("id")
    p = sub.add_parser("queue"); p.add_argument("slice")
    p.add_argument("--priority"); p.add_argument("--unreviewed", action="store_true"); p.add_argument("--sme", action="store_true")
    p.add_argument("--defect", action="store_true"); p.add_argument("--block"); p.add_argument("--limit", type=int, default=20)
    for name in ("reach", "path", "impact"):
        p = sub.add_parser(name); p.add_argument("slice")
        if name == "path":
            p.add_argument("source"); p.add_argument("target"); p.add_argument("--callers-first", action="store_true")
        else:
            p.add_argument("id"); p.add_argument("--limit", type=int, default=50)
        p.add_argument("--plumbing", action="store_true"); p.add_argument("--no-outside", action="store_true")
    a = ap.parse_args()
    ex = Explorer(a.workspace, a.base)
    reader = None if a.no_service_module else load_reader(a.workspace, a.base)
    if reader:
        mod, rd = reader
        result = {"status": svc_status, "find": svc_find, "block": svc_block, "rule": svc_rule,
                  "queue": svc_queue, "reach": svc_reach, "path": svc_path, "impact": svc_impact}[a.cmd](mod, rd, a)
    elif a.cmd in ("reach", "path", "impact"):
        sys.exit(f"{a.cmd} needs the service read module (analysis/explorer/service/explorer_read.py in the workspace).")
    else:
        result = {"status": cmd_status, "find": cmd_find, "block": cmd_block, "rule": cmd_rule, "queue": cmd_queue}[a.cmd](ex, a)
    if a.json:
        print(json.dumps(result, indent=1, ensure_ascii=False))
    else:
        text(result)


if __name__ == "__main__":
    main()
