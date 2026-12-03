"""Business descriptions for the explorer: input packets, automatic checks and the merge.

Run from the workspace root (code-modernise):
  python analysis/explorer/business_descriptions.py packets sample_orders            # pilot nodes -> _business/packets.json
  python analysis/explorer/business_descriptions.py check sample_orders <out.json>...  # check returned records, print failures
  python analysis/explorer/business_descriptions.py merge sample_orders <out.json>...  # check, then write business_descriptions.json
  python analysis/explorer/business_descriptions.py restamp sample_orders            # accept input changes that are white space only

A packet holds every input for one node: the designer text from the CA Gen encyclopaedia
(designer_descriptions.json), the technical description, the purpose comment and other comments that are
not template text, the plain English of the rule cards, the flows and personas, and the entities used.
A writer (an AI agent) returns one business record for each packet. The check accepts a record only if:
- every number and identifier-like word occurs in its packet (the describe_nodes.py rule);
- it has no code names, for example CO37 or model_assembly;
- the business name has 2 to 6 words, and the summary has 1 or 2 sentences of 20 words or fewer;
- it has no contractions and no "e.g.";
- "Used by" names only personas from the packet;
- a record that does not know the purpose says "Purpose unknown".
Each record keeps a hash of its packet. The explorer build marks a record "Out of date" when the hash changes.
See business-descriptions-plan.md.
"""

import collections
import datetime
import hashlib
import importlib.util
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from paths import ANALYSIS, source_path  # noqa: E402  the workspace analysis folder, or inputs/analysis in a clone (paths.py)
WORKSPACE = os.path.dirname(ANALYSIS)

TOKEN = re.compile(r"\b(?:\d[\d,.]*|[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+|[A-Z][A-Z0-9]{2,})\b")
CODE_NAME = re.compile(r"\b[A-Za-z0-9]+_[A-Za-z0-9_]+\b|\b[A-Z]{2,}[0-9][A-Z0-9]*\b")
# Acronyms that a business reader knows, or that the the legacy system glossary defines.
ALLOW = {"client layer", "the legacy system", "XML", "the organisation",
         "ADR", "SME", "CICS", "ID", "IDS", "CSV"}
CONTRACTION = re.compile(r"\b\w+n't\b|\b(?:it|that|there|we|you|they|what|who)'(?:s|re|ll|ve|d)\b|\be\.g\.", re.I)


def load(name, rel):
    spec = importlib.util.spec_from_file_location(name, source_path(rel))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


build = load("build_explorer_data", "explorer/build_explorer_data.py")


def first_sentence(text, words=30):
    s = re.split(r"(?<=[.!?])\s", (text or "").strip(), maxsplit=1)[0]
    w = s.split()
    return " ".join(w[:words]) + ("…" if len(w) > words else "")


def packet_hash(p):
    """Hash of a packet without its hash. White space does not count: it does not change the meaning."""
    def norm(v):
        if isinstance(v, str):
            return re.sub(r"\s+", " ", v).strip()
        if isinstance(v, list):
            return [norm(x) for x in v]
        if isinstance(v, dict):
            return {k: norm(x) for k, x in v.items() if k != "hash"}
        return v
    return hashlib.sha256(json.dumps(norm(p), sort_keys=True).encode("utf-8")).hexdigest()[:16]


def designer_quality(text, name):
    if not text:
        return None
    if re.fullmatch(r"[A-Z0-9_]+", text):
        return "a block name only"
    if name.upper() in text.upper() and len(text.split()) < 4:
        return "a block name only"
    return None


def packets(slice_id, pilot_only=True):
    """Return {node id: packet} for the pilot nodes (or every node)."""
    cfg = build.SLICES[slice_id]
    folder = os.path.join(ANALYSIS, slice_id)
    legacy = os.path.join(WORKSPACE, "legacy", slice_id)
    notes_mod = build.load_module(cfg["notes"])
    topo = json.load(open(os.path.join(folder, "topology.json"), encoding="utf-8"))
    checked = build.read_json(os.path.join(folder, "topology_descriptions.json"), {})
    designer = build.read_json(os.path.join(folder, "designer_descriptions.json"), {"nodes": {}})["nodes"]
    rules, _ = build.load_rules(folder)

    domain_name, nodes = {}, {}
    for d in topo["root"]["children"]:
        domain_name[d["id"]] = d["name"]
        for c in d.get("children", []):
            nodes[c["id"]] = dict(c, domain=d["id"])
    flows = topo.get("flows", [])
    in_flow = collections.defaultdict(list)
    for f in flows:
        for st in f["steps"]:
            for nid in st["nodes"]:
                in_flow[nid].append({"flow": f["name"], "persona": f.get("persona", ""), "step": st["label"]})
    out_e, in_e = collections.defaultdict(list), collections.defaultdict(list)
    for e in topo["edges"]:
        out_e[e["source"]].append(e)
        in_e[e["target"]].append(e)

    # Comments, and the template comments (the same text in 5 or more blocks of the slice).
    comments = {}
    for nid, n in nodes.items():
        if n.get("file"):
            lines = open(os.path.join(legacy, n["file"]), encoding="latin-1").read().splitlines()
            _, start = build.parse_views(lines)
            _, flat, _ = build.parse_tree(lines, start)
            comments[nid] = [c for c in build.notes_of(flat, notes_mod) if c["kind"] == "comment"]
    seen = collections.Counter(c["text"] for cs in comments.values() for c in cs)
    rules_of = collections.defaultdict(list)
    for r in rules:
        for ref in r["refs"]:
            if ref["primary"]:
                rules_of[ref["block"]].append(r)

    entry = set(topo["entryPoints"])
    want = {nid for nid, n in nodes.items()
            if not pilot_only or n["kind"] in ("datastore", "screen") or nid in entry or nid in in_flow}
    out = {}
    for nid in sorted(want):
        n = nodes[nid]
        if nid.startswith("ext:"):
            continue
        p = {"id": nid, "kind": n["kind"], "domain": domain_name[n["domain"]],
             "technicalDescription": n.get("description") or None,
             "technicalDescriptionSource": "AI summary, checked" if nid in checked else ("code comment" if n.get("description") else None),
             "flows": in_flow.get(nid, [])}
        dz = designer.get(nid)
        if n["kind"] == "datastore":
            ent = nid[3:]
            readers = sorted({e["source"] for e in in_e[nid] if e["kind"] == "read"})
            writers = sorted({e["source"] for e in in_e[nid] if e["kind"] == "write"})
            dom_of = lambda ids: [domain_name[nodes[i]["domain"]] for i in ids if i in nodes]
            p.update({
                "entity": ent.replace("_", " "),
                "designerEntityText": (dz or {}).get("entity"),
                "designerAttributes": [{"attribute": a["name"].replace("_", " "), "text": first_sentence(a["text"], 25)}
                                       for a in (dz or {}).get("attributes", [])[:20]],
                "readBy": {"blocks": len(readers), "domains": collections.Counter(dom_of(readers)).most_common(4)},
                "writtenBy": {"blocks": len(writers), "domains": collections.Counter(dom_of(writers)).most_common(4)},
            })
        else:
            text = (dz or {}).get("text")
            q = designer_quality(text, nid.rsplit("-", 1)[0])
            purpose = [c for c in comments.get(nid, []) if seen[c["text"]] < 5 and len(c["text"].split()) >= 6]
            p.update({
                "designerText": None if q else text,
                "designerTextNote": f"The encyclopaedia text is {q}. It is left out." if q else None,
                "comments": [{"line": c["line"], "text": c["text"][:300]} for c in purpose[:6]],
                "rules": [{"id": r["id"], "name": r["name"], "plainEnglish": r["plainEnglish"][:400]}
                          for r in rules_of.get(nid, [])[:10]],
                "entitiesUsed": [{"entity": e["target"][3:].replace("_", " "), "use": "reads" if e["kind"] == "read" else "writes",
                                  "designerEntityText": first_sentence((designer.get(e["target"]) or {}).get("entity"), 20) or None}
                                 for e in out_e[nid] if e["kind"] in ("read", "write")][:12],
                "calledBy": {"count": sum(1 for e in in_e[nid] if e["kind"] in ("call", "dispatch")),
                             "domains": collections.Counter(domain_name[nodes[e["source"]]["domain"]]
                                                            for e in in_e[nid] if e["kind"] == "call" and e["source"] in nodes).most_common(3)},
                "calls": sum(1 for e in out_e[nid] if e["kind"] == "call"),
                "entryPoint": nid in entry,
            })
        p = {k: v for k, v in p.items() if v not in (None, [], {})}
        p["hash"] = packet_hash(p)
        out[nid] = p
    return out


def check_record(rec, pkt):
    """Return a list of problems. An empty list means the record passes."""
    bad = []
    hay = json.dumps(pkt, ensure_ascii=False).lower()
    name, summary = (rec.get("businessName") or "").strip(), (rec.get("summary") or "").strip()
    if not 2 <= len(name.split()) <= 6:
        bad.append(f"business name has {len(name.split())} words (2 to 6)")
    sentences = [s for s in re.split(r"(?<=[.!?])\s+", summary) if s]
    if not 1 <= len(sentences) <= 2:
        bad.append(f"summary has {len(sentences)} sentences (1 or 2)")
    for s in sentences:
        if len(s.split()) > 20:
            bad.append(f"sentence of {len(s.split())} words: {s[:50]}")
    text = f"{name} {summary} {' '.join(rec.get('searchWords', []))}"
    for t in CODE_NAME.findall(text):
        bad.append(f"code name: {t}")
    for tok in TOKEN.findall(f"{name} {summary}"):
        t = tok.rstrip(".,")
        if t.upper() in ALLOW or CODE_NAME.fullmatch(t):
            continue
        if t.lower() not in hay and t.replace(",", "") not in hay:
            bad.append(f"not in the inputs: {t}")
    if CONTRACTION.search(text):
        bad.append("contraction or e.g.")
    personas = {f["persona"] for f in pkt.get("flows", [])}
    for u in rec.get("usedBy", []):
        if u not in personas:
            bad.append(f"persona not in the inputs: {u}")
    if rec.get("purposeKnown") is False and not summary.startswith("Purpose unknown"):
        bad.append('purpose not known, but the summary does not start with "Purpose unknown"')
    if len(rec.get("searchWords", [])) > 6 or any(len(w.split()) > 3 for w in rec.get("searchWords", [])):
        bad.append("search words: 6 at most, 3 words each at most")
    return bad


def read_records(files):
    recs = {}
    for f in files:
        data = json.load(open(f, encoding="utf-8"))
        for r in data["records"] if isinstance(data, dict) else data:
            recs[r["id"]] = r
    return recs


def main():
    if len(sys.argv) < 3 or sys.argv[1] not in ("packets", "check", "merge", "restamp"):
        print(__doc__)
        return 2
    cmd, slice_id, files = sys.argv[1], sys.argv[2], sys.argv[3:]
    folder = os.path.join(ANALYSIS, slice_id)
    work = os.path.join(folder, "_business")
    os.makedirs(work, exist_ok=True)
    if cmd == "restamp":
        # A record keeps its text when its old packet (_business/packets.json) and its new packet differ only in
        # white space. Then its hash is updated. Any other change leaves the record out of date.
        dest = os.path.join(folder, "business_descriptions.json")
        data = json.load(open(dest, encoding="utf-8"))
        old = json.load(open(os.path.join(work, "packets.json"), encoding="utf-8"))
        new = packets(slice_id, pilot_only=False)
        done = changed = 0
        for nid, r in data["nodes"].items():
            if nid not in old or nid not in new:
                continue
            if packet_hash(old[nid]) == packet_hash(new[nid]):
                if r.get("inputHash") != new[nid]["hash"]:
                    r["inputHash"] = new[nid]["hash"]
                    done += 1
            else:
                changed += 1
        json.dump(data, open(dest, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
        print(f"restamped {done} records (white space only); {changed} records have real input changes")
        return 0
    if cmd == "packets":
        pk = packets(slice_id)
        json.dump(pk, open(os.path.join(work, "packets.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
        print(f"{len(pk)} packets -> {build.rel_path(os.path.join(work, 'packets.json'))}",
              dict(collections.Counter(p["kind"] for p in pk.values())))
        return 0
    pk = json.load(open(os.path.join(work, "packets.json"), encoding="utf-8"))
    recs = read_records(files)
    fails = {}
    for nid, r in recs.items():
        if nid not in pk:
            fails[nid] = ["no packet for this id"]
            continue
        b = check_record(r, pk[nid])
        if b:
            fails[nid] = b
    missing = sorted(set(pk) - set(recs))
    print(f"records {len(recs)}, passed {len(recs) - len(fails)}, failed {len(fails)}, missing {len(missing)}")
    for nid, b in fails.items():
        print(f"  {nid}: {'; '.join(b)}")
    if missing:
        print("  missing:", ", ".join(missing[:20]))
    json.dump({"failed": fails, "missing": missing}, open(os.path.join(work, "check.json"), "w", encoding="utf-8"), indent=1)
    if cmd == "check":
        return 0 if not fails else 1
    today = datetime.date.today().isoformat()
    dest = os.path.join(folder, "business_descriptions.json")
    old = build.read_json(dest, {"nodes": {}})["nodes"]
    nodes = dict(old)
    for nid, r in recs.items():
        if nid in fails:
            continue
        nodes[nid] = {
            "businessName": r["businessName"].strip(), "summary": r["summary"].strip(),
            "usedBy": r.get("usedBy", []), "searchWords": r.get("searchWords", []),
            "purposeKnown": r.get("purposeKnown", True), "basis": r.get("basis", []),
            "origin": "AI summary", "review": "Not reviewed", "written": today, "inputHash": pk[nid]["hash"],
        }
    meta = {"origin": "AI summary", "writer": "Claude subagents in a Claude Code session",
            "checks": "business_descriptions.py check_record", "updated": today,
            "note": "Business names and summaries for business readers. Not reviewed by an SME unless 'review' says so."}
    json.dump({"meta": meta, "nodes": nodes}, open(dest, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    print(f"wrote {len(nodes)} records -> {build.rel_path(dest)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
