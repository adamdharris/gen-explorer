"""Build the data files for the CA Gen System Explorer and Code Explorer (prototype), one slice at a time.

Run from the workspace root (code-modernise):
  python analysis/explorer/build_explorer_data.py              # every slice in SLICES (slices.py)
  python analysis/explorer/build_explorer_data.py sample_orders   # one slice
Writes analysis/explorer/data/<slice>/system.json, one data/<slice>/blocks/<id>.json for each block with
a .pad file, and data/slices.json (the slice picker). It prints a summary for each slice. Nothing under
legacy/ or analysis/<slice>/ is changed.

Sources for each slice (all read-only, in analysis/<slice>/ unless stated):
- topology.json                          domains, nodes, edges, entry points, dead ends, flows
- topology_descriptions.json             checked descriptions (describe_nodes.py)
- topology_descriptions_from_notes.json  descriptions inferred from code notes (if the file exists)
- rules_result.json + BUSINESS_RULES.md   rule cards and their RULE-NNN numbers
- RULE_REVIEWS.json                      SME verdicts
- graph_validation.json                  agreement with the encyclopaedia graph (if the file exists)
- kbase_links.json                       AI links from rule cards to knowledge base answers (the link pass)
- legislation_links.json                 AI links from rule cards to legislation (the link pass)
- legacy/<slice>/**/*.pad                action diagrams: views, condition tree, calls, entity actions
                                         and notes, each with its line number

Calls, reads and writes are found with the parser that built the slice map, so the counts agree with
topology.json. SAMPLE uses analysis/sample_orders/extract_topology.py. RG is a projection of the estate map,
so it uses analysis/sample_orders/extract_topology.py, and its calls outside RG resolve to the
ext:<subsystem> groups as in analysis/sample_orders/extract_topology.py. The script checks every block
against topology.json and prints the blocks that differ.
"""

import collections
import datetime
import hashlib
import importlib.util
import json
import os
import re
import shutil
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from paths import ANALYSIS, source_path  # noqa: E402  the workspace analysis folder, or inputs/analysis in a clone (paths.py)
from slices import SLICES, pick, write_has  # noqa: E402  the slices and their settings (slices.py)
WORKSPACE = os.path.dirname(ANALYSIS)
DATA = os.path.join(HERE, "data")

# OpenGrok: the one base URL for the source links. SAMPLE holds the development model (<NAME>-TR_D1.pad),
# PROD the production model (<NAME>-TR_P1.pad). Both are flat folders. Only on the corporate network.
OPENGROK = {"base": "https://opengrok.example.com/source/xref", "dev": "SAMPLE", "prod": "PROD"}

RAW = re.compile(r"^\s*(\d+)(.*)$")               # statement number, then the rest of the line
# Past a set depth the CA Gen export writes "..." in place of the bars ("1287 ...+--"). Before a marker the "..." is
# part of the bars; before text ("... Line 1") it is the text.
BARS = re.compile(r"^[\s!]*(?:\.\.\.(?=[+<]))?")
HEADER = re.compile(r"^\s*\+->\s+(\S+)\s+(\d\d)/(\d\d)/(\d{4})\s+\d\d:\d\d\s+\((\w+) DEV1\)")
VIEW = re.compile(r"^(Entity|Work|Group) View\s+(.*?)(?:\s+\((.*)\))?$")
ATTR = re.compile(r"^([a-z][a-z0-9_]*)\s+\((.*)\)$")
SOURCE_REF = re.compile(r"([A-Z0-9_]+-T[RC])_D1\.pad:(\d+)(?:[-–](\d+))?")
USING = re.compile(r"\bUSING\s+([a-z][a-z0-9_]*)")
STAMP = re.compile(r"REL=([\d.]+)[.,]VER=(\d+)(?:,CHG=([A-Z]?\d+))?(?:,[A-Z0-9]+)?(?:,(\d{8}))?")
OPENERS = {"IF", "CASE", "READ", "READ EACH", "FOR", "WHILE", "REPEAT", "CREATE", "UPDATE"}
FIRST_BRANCH = {"IF": "then", "READ EACH": "each row", "FOR": "each pass", "WHILE": "each pass",
                "REPEAT": "each pass", "READ": "read", "CREATE": "set values", "UPDATE": "set values"}


def load_module(rel):
    path = source_path(rel)
    spec = importlib.util.spec_from_file_location(re.sub(r"\W", "_", rel), path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def rel_path(p):
    return os.path.relpath(p, WORKSPACE).replace("\\", "/")


def read_json(path, default=None):
    if not os.path.exists(path):
        return default
    return json.load(open(path, encoding="utf-8"))


# ---------------------------------------------------------------- .pad parsing

def parse_views(lines):
    """IMPORTS, EXPORTS, ENTITY ACTIONS and LOCALS of the header, until PROCEDURE STATEMENTS."""
    views, section, cur = [], None, None
    for i, line in enumerate(lines):
        body = line.lstrip(" !").rstrip()
        if body.startswith("PROCEDURE STATEMENTS"):
            return views, i
        if body in ("IMPORTS:", "EXPORTS:", "ENTITY ACTIONS:", "LOCALS:"):
            section = body[:-1].title()
            continue
        if section is None or not body:
            continue
        m = VIEW.match(body)
        if m:
            words = m.group(2).split()
            cur = {"section": section, "type": m.group(1), "line": i + 1,
                   "view": " ".join(words[:-1]), "of": words[-1] if words else "",
                   "options": m.group(3) or "", "attrs": []}
            views.append(cur)
            continue
        m = ATTR.match(body)
        if m and cur is not None:
            cur["attrs"].append({"name": m.group(1), "type": m.group(2)})
    return views, 0


def classify_leaf(text):
    for word in ("USE", "SET", "MOVE", "EXIT STATE IS", "COMMAND IS", "DELETE", "ASSOCIATE", "DISASSOCIATE",
                 "TRANSFER", "SUMMARIZE", "PRINTER", "ESCAPE", "NEXT"):
        if text.startswith(word):
            return word
    return "OTHER"


def parse_tree(lines, start):
    """Build the statement tree from the +-> / +=> (open), +> (branch) and +-- (close) markers."""
    root = {"type": "BLOCK", "text": "", "line": start + 1, "stmt": None,
            "branches": [{"label": "procedure", "line": start + 1, "children": []}]}
    stack = [root]
    flat = []           # every statement, in order, for the notes
    last = None         # the last statement, to join continuation lines to it
    note = None
    unbalanced = 0
    for i in range(start, len(lines)):
        m = RAW.match(lines[i])
        if not m:
            continue
        no, rest = m.group(1), m.group(2)
        body = rest[BARS.match(rest).end():].rstrip()
        if not body:
            note = None
            continue
        line_no = i + 1
        if body.startswith("NOTE"):
            note = {"type": "NOTE", "text": body[4:].lstrip(":").strip(), "line": line_no, "stmt": no, "lines": []}
            stack[-1]["branches"][-1]["children"].append(note)
            flat.append(note)
            last = None
            continue
        if note is not None and note["stmt"] == no:
            if not re.match(r"^-+$", body):
                note["lines"].append(body)
            continue
        note = None
        if body.startswith("<"):                       # <------ESCAPE or <------NEXT
            kind = "ESCAPE" if "ESCAPE" in body else "NEXT"
            leaf = {"type": kind, "text": kind, "line": line_no, "stmt": no}
            stack[-1]["branches"][-1]["children"].append(leaf)
            flat.append(leaf)
            last = None
            continue
        if body.startswith("+--"):
            if len(stack) > 1:
                stack.pop()
            else:
                unbalanced += 1
            last = None
            continue
        if body.startswith("+> "):
            stack[-1]["branches"].append({"label": body[3:].strip(), "line": line_no, "children": []})
            last = None
            continue
        if body.startswith("+->") or body.startswith("+=>"):
            text = body[3:].strip()
            kind = next((k for k in sorted(OPENERS, key=len, reverse=True) if text.startswith(k)), "OTHER")
            node = {"type": kind, "text": text, "line": line_no, "stmt": no, "branches": []}
            if kind in FIRST_BRANCH:
                node["branches"].append({"label": FIRST_BRANCH[kind], "line": line_no, "children": []})
            parent = stack[-1]
            if not parent["branches"]:
                parent["branches"].append({"label": "", "line": parent["line"], "children": []})
            parent["branches"][-1]["children"].append(node)
            stack.append(node)
            flat.append(node)
            last = node
            continue
        if last is not None and last["stmt"] == no:     # continuation line of the same statement
            last["text"] += "\n" + body.strip()
            last["end"] = line_no
            continue
        leaf = {"type": classify_leaf(body), "text": body.strip(), "line": line_no, "stmt": no}
        parent = stack[-1]
        if not parent["branches"]:
            parent["branches"].append({"label": "", "line": parent["line"], "children": []})
        parent["branches"][-1]["children"].append(leaf)
        flat.append(leaf)
        last = leaf
    unbalanced += len(stack) - 1
    return root, flat, unbalanced


def tree_stats(root):
    decisions, depth = 0, 0

    def walk(node, d):
        nonlocal decisions, depth
        if node["type"] == "IF":
            decisions += len(node["branches"])
        elif node["type"] == "CASE":
            decisions += max(len(node["branches"]) - 1, 0)
        if node["type"] in OPENERS:
            depth = max(depth, d)
        for b in node.get("branches", []):
            for c in b["children"]:
                walk(c, d + (1 if node["type"] in OPENERS else 0))

    walk(root, 0)
    return decisions, depth


def calls_and_entities(lines, parser, resolve):
    """Call sites and entity actions with line numbers. The logic is the same as the slice parser."""
    calls, entities = [], []
    for i, s in parser.statements(lines):
        m = re.match(r"^USE\s+([a-z0-9_]+)", s)
        if m:
            calls.append({"target": resolve(m.group(1).upper()), "name": m.group(1).upper(), "line": i + 1, "via": "USE"})
            continue
        for u in USING.finditer(s):
            calls.append({"target": resolve(u.group(1).upper()), "name": u.group(1).upper(), "line": i + 1, "via": "USING"})
        m = re.match(r"^(READ EACH|READ)\s+(.*)$", s)
        if m:
            found = [parser.entity_of(m.group(2))]
            no = parser.STMT.match(lines[i]).group(1)
            for nxt in lines[i + 1:]:
                c = parser.STMT.match(nxt)
                if not c or c.group(1) != no or not parser.READ_CONT.match(c.group(2).strip()):
                    break
                found.append(c.group(2).split()[-1])
            for ent in dict.fromkeys(e for e in found if e):
                entities.append({"entity": ent, "op": m.group(1), "line": i + 1})
            continue
        m = re.match(r"^(CREATE|UPDATE|DELETE|TRANSFER|ASSOCIATE|DISASSOCIATE)\s+(.*)$", s)
        if m:
            rest = m.group(2)
            if m.group(1) in ("ASSOCIATE", "DISASSOCIATE") and rest.startswith("WITH"):
                ent = parser.entity_of(rest[len("WITH"):].split(" WHICH ")[0])
            elif m.group(1) == "TRANSFER":
                ent = rest.split()[0] if rest.split() else None
            else:
                ent = parser.entity_of(rest)
            # A name that is not an identifier (TRANSFER FROM ...) is a parse artefact; the estate parser drops it too.
            if ent and (not hasattr(parser, "IDENT") or parser.IDENT.match(ent)):
                entities.append({"entity": ent, "op": m.group(1), "line": i + 1})
    return calls, entities


def notes_of(flat, notes_mod):
    out = []
    for n in flat:
        if n["type"] != "NOTE":
            continue
        text = re.sub(r"\s+", " ", " ".join([n["text"]] + n["lines"])).strip()
        if not text:
            continue
        kind = "comment"
        if notes_mod.HISTORY.search(text) or re.match(r"^initial version\b", text, re.I):
            kind = "history"
        elif notes_mod.ROUTINE.match(text) or len(text.split()) < 4:
            kind = "heading"
        entry = {"line": n["line"], "stmt": n["stmt"], "kind": kind, "text": text}
        st = STAMP.search(text)
        if st:
            entry["release"], entry["version"], entry["change"] = st.group(1), st.group(2), st.group(3)
            if st.group(4):
                d = st.group(4)          # ddmmyyyy
                entry["date"] = f"{d[4:]}-{d[2:4]}-{d[:2]}"
        out.append(entry)
    return out


def strip_tree(node):
    """Drop the working fields before the tree is written."""
    out = {k: v for k, v in node.items() if k not in ("lines",)}
    if node["type"] == "NOTE":
        out["text"] = re.sub(r"\s+", " ", " ".join([node["text"]] + node["lines"])).strip()
    if "branches" in node:
        out["branches"] = [{"label": b["label"], "line": b["line"],
                            "children": [strip_tree(c) for c in b["children"]]} for b in node["branches"]]
    return out


# ---------------------------------------------------------------- call resolution

def slice_resolver(nodes, prefix):
    """SAMPLE: same model first, then the other model, else the outside prefix node (extract_topology.py)."""
    by_name = collections.defaultdict(dict)
    for nid, n in nodes.items():
        if n.get("file"):
            name, model = nid.rsplit("-", 1)
            by_name[name][model] = nid

    def for_block(nid):
        model = nid.rsplit("-", 1)[1]

        def resolve(tname):
            tgt = by_name.get(tname, {})
            if model in tgt:
                return tgt[model]
            if tgt:
                return next(iter(tgt.values()))
            return f"ext:{prefix(tname)}"
        return resolve
    return for_block


def estate_resolver(nodes):
    """RG: the estate map resolved each USE. Keep its target, then collapse it to ext:<subsystem>."""
    est = json.load(open(os.path.join(ANALYSIS, "sample_orders", "topology.json"), encoding="utf-8"))
    sub_of, by_base = {}, collections.defaultdict(list)
    for d in est["root"]["children"]:
        for c in d.get("children", []):
            sub_of[c["id"]] = d["name"]
            by_base[c["id"].rsplit("-", 1)[0]].append(c["id"])
    calls = collections.defaultdict(dict)
    for e in est["edges"]:
        if e["kind"] == "call" and e["source"] in nodes:
            calls[e["source"]][e["target"].rsplit("-", 1)[0]] = e["target"]

    def ep_id(eid):
        return eid if eid in nodes else "ext:" + sub_of.get(eid, "Outside SAMPLE")

    def for_block(nid):
        model = nid.rsplit("-", 1)[1]

        def resolve(tname):
            if tname in calls[nid]:
                return ep_id(calls[nid][tname])
            ids = by_base.get(tname, [])     # a USING call: the estate did not resolve it
            if not ids:
                return "ext:Outside SAMPLE"
            same = [i for i in ids if i.endswith(f"-{model}")]
            return ep_id((same or ids)[0])
        return resolve
    return for_block


# ---------------------------------------------------------------- rules

def rule_numbers(folder):
    """title -> [(RULE-NNN, source)], from the headings of BUSINESS_RULES.md. A long title or source ends in '…'."""
    out, title = collections.defaultdict(list), None
    for line in open(os.path.join(folder, "BUSINESS_RULES.md"), encoding="utf-8"):
        m = re.match(r"^### (RULE-\d+): (.*)$", line.rstrip())
        if m:
            title = (m.group(1), m.group(2).strip())
            continue
        m = re.match(r"^\*\*Source:\*\* `?(.*?)`?\s*$", line.rstrip())
        if m and title:
            out[title[1]].append((title[0], m.group(1).strip().rstrip("…").strip()))
            title = None
    return out


def number_cards(cards, numbers):
    """The RULE-NNN of each card (rules_result.json), or None when BUSINESS_RULES.md has no heading for it. A card
    matches a heading by its name (a long one cut with '…') and its source; each number is used once.
    render_rules.py (analysis/sample_orders) uses this too, so that it gives a number only to a card that has none."""
    out, used = [], set()
    cut = {t[:-1].rstrip(): t for t in numbers if t.endswith("…")}
    for c in cards:
        src = c["source"].strip()
        titles = [c["name"]] if c["name"] in numbers else [t for p, t in cut.items() if c["name"].startswith(p)]
        cands = [(rid, s) for t in titles for rid, s in numbers[t] if rid not in used]
        exact = [rid for rid, s in cands if s == src]
        prefix = [rid for rid, s in cands if s and src.startswith(s)]
        rid = (exact or prefix or ([cands[0][0]] if len(cands) == 1 else [None]))[0]
        if rid:
            used.add(rid)
        out.append(rid)
    return out


def load_rules(folder):
    """The rule cards of the slice and the count that BUSINESS_RULES.md has no number for. A slice whose rules are not
    mined yet (no rules_result.json) has no cards."""
    if not os.path.exists(os.path.join(folder, "rules_result.json")):
        return [], 0
    cards = json.load(open(os.path.join(folder, "rules_result.json"), encoding="utf-8"))["confirmedRules"]
    reviews = read_json(os.path.join(folder, "RULE_REVIEWS.json"), {"reviews": {}})["reviews"]
    rules, unmatched = [], 0
    for c, rid in zip(cards, number_cards(cards, rule_numbers(folder))):
        src = c["source"].strip()
        if rid is None:
            unmatched += 1
            continue
        refs = []
        for k, m in enumerate(SOURCE_REF.finditer(src)):
            a = int(m.group(2))
            refs.append({"block": m.group(1), "from": a, "to": int(m.group(3) or a), "primary": k == 0})
        review = reviews.get(rid, {})
        rules.append({
            "id": rid, "name": c["name"], "category": c["category"], "priority": c["priority"],
            "source": src, "refs": refs, "plainEnglish": c.get("plainEnglish", ""),
            "given": c.get("given", ""), "when": c.get("when", ""), "then": c.get("then", ""),
            "parameters": c.get("parameters", ""), "confidence": c.get("confidence", ""),
            "edgeCases": c.get("edgeCases", ""), "smeQuestion": c.get("smeQuestion", ""),
            "suspectedDefect": c.get("suspectedDefect", ""),
            "review": review.get("verdict"), "reviewNote": review.get("note", ""),
        })
    rules.sort(key=lambda r: int(r["id"].split("-")[1]))
    return rules, unmatched


# ---------------------------------------------------------------- business layer

def designer_texts(folder):
    """Designer text from the CA Gen encyclopaedia (designer_descriptions.json), if the slice has it.
    A block text that is only a block name is left out."""
    raw = read_json(os.path.join(folder, "designer_descriptions.json"), {"nodes": {}})["nodes"]
    out = {}
    for nid, d in raw.items():
        if nid.startswith("ds:"):
            out[nid] = {"entity": d.get("entity"), "attributes": [{"name": a["name"], "text": a["text"]} for a in d.get("attributes", [])],
                        "source": d.get("source")}
        elif d.get("text") and not re.fullmatch(r"[A-Z0-9_]+", d["text"]):
            out[nid] = {"text": d["text"], "source": d.get("source")}
    return out


def business_records(slice_id, folder):
    """Business records (business_descriptions.json). A record is out of date when its packet changed."""
    recs = read_json(os.path.join(folder, "business_descriptions.json"), {"nodes": {}})["nodes"]
    if not recs:
        return {}
    bd = load_module("explorer/business_descriptions.py")
    fresh = bd.packets(slice_id, pilot_only=False)
    out = {}
    for nid, r in recs.items():
        keep = {k: r.get(k) for k in ("businessName", "summary", "usedBy", "searchWords", "purposeKnown",
                                      "origin", "review", "reviewNote", "written") if r.get(k) is not None}
        keep["stale"] = fresh.get(nid, {}).get("hash") != r.get("inputHash")
        out[nid] = keep
    return out


# ---------------------------------------------------------------- knowledge base

# General context: a knowledge base answer that links as "context only" to at least GENERAL_MIN_RULES rules, in at least
# GENERAL_MIN_DOMAINS domains (the domain of the main block of each rule). Such an answer is about the whole
# subsystem, so the explorer shows it once in each block summary, not on each rule card. A link where either judge
# said "supports" or "conflicts" always stays on the card. The numbers come from a knowledge base link pass:
# 5 answers pass, and one large rule group stays on the cards.
GENERAL_MIN_RULES, GENERAL_MIN_DOMAINS = 20, 7


def movable(x):
    return x["relation"] == "context" and not any(j["relation"] in ("supports", "conflicts") for j in x.get("judges", []))


def general_answers(kbase, rules, nodes):
    main = {r["id"]: next((x["block"] for x in r["refs"] if x["primary"]), r["refs"][0]["block"]) for r in rules}
    by = collections.defaultdict(set)
    for rid, k in kbase["rules"].items():
        for x in k["links"] if rid in main else []:
            if movable(x):
                by[x["answerId"]].add(rid)
    out = {}
    for aid, rids in by.items():
        doms = {nodes.get(main[r], {}).get("domain") for r in rids}
        if len(rids) >= GENERAL_MIN_RULES and len(doms) >= GENERAL_MIN_DOMAINS:
            out[aid] = {"rules": len(rids), "domains": len(doms)}
    return out


def split_general(rules, general, key="knowledge"):
    """Take the general-context links off each card. The card keeps the answer IDs in <key>.general."""
    for r in rules:
        k = r[key]
        if k is None:
            continue
        gen = [x for x in k["links"] if x["answerId"] in general and movable(x)]
        k["links"] = [x for x in k["links"] if x not in gen]
        k["general"] = [{f: x[f] for f in ("answerId", "title", "ref", "url")} for x in gen]


def block_general(cards, key="knowledge"):
    """The general answers of a block: each with the rules of the block (main source) that link to it."""
    out = {}
    for c in cards:
        for x in (c[key] or {}).get("general", []):
            out.setdefault(x["answerId"], dict(x, rules=[]))["rules"].append(c["id"])
    return sorted(out.values(), key=lambda a: (-len(a["rules"]), a["title"]))


def kb_counts(r, key="knowledge"):
    """None: not checked. Else the number of agreed links of each relation on the card, the split links (the two AI
    judges disagree), and the general answers (shown in the block summary)."""
    if r[key] is None:
        return None
    links = r[key]["links"]
    rels = [x["relation"] for x in links if x.get("agreed", True)]
    return ({k: rels.count(k) for k in ("supports", "conflicts", "context")}
            | {"split": len(links) - len(rels), "general": len(r[key]["general"])})


def knowledge_index(kbase, rules, general, key="knowledge"):
    """One row for each knowledge base answer that a rule links to, with its rules, for the Knowledge view."""
    if not kbase.get("generated"):
        return None
    names = {r["id"]: r for r in rules}
    answers = {}
    for rid, k in kbase["rules"].items():
        if rid not in names:
            continue
        for x in k["links"]:
            a = answers.setdefault(x["answerId"], {"id": x["answerId"], "title": x["title"], "ref": x["ref"],
                                                   "url": x["url"], "general": x["answerId"] in general, "rules": []}
                                  | ({"version": x["version"]} if x.get("version") else {}))
            a["rules"].append({"id": rid, "relation": x["relation"], "agreed": x.get("agreed", True),
                               "votes": x.get("votes"), "conflictMinority": x.get("conflictMinority", False),
                               "priority": names[rid]["priority"]})
    order = {"conflicts": 0, "supports": 1, "context": 2}
    rows = sorted(answers.values(), key=lambda a: (min((not r["agreed"], order[r["relation"]]) for r in a["rules"]),
                                                   -len(a["rules"]), a["title"]))
    for a in rows:
        a["rules"].sort(key=lambda r: (not r["agreed"], order[r["relation"]], int(r["id"].split("-")[1])))
    checked = [r for r in rules if r[key] is not None]
    return {"generated": kbase["generated"], "models": kbase.get("models"), "index": kbase["search"]["index"],
            "vectorIndex": kbase["search"].get("vectorIndex"), "rrfK": kbase["search"].get("rrfK"),
            "refs": kbase["search"]["refs"], "checked": len(checked),
            "general": {"minRules": GENERAL_MIN_RULES, "minDomains": GENERAL_MIN_DOMAINS,
                        "answers": [{"id": a, **v} for a, v in sorted(general.items(), key=lambda kv: -kv[1]["rules"])]},
            "linked": sum(1 for r in checked if r[key]["links"] or r[key]["general"]), "answers": rows}


# ---------------------------------------------------------------- one slice

def retry_unlink(func, path, exc):
    """rmtree: on Windows a virus scan or a web server can hold a file for a moment. Try again, then give up."""
    for _ in range(20):
        time.sleep(0.25)
        try:
            return func(path)
        except FileNotFoundError:
            return None
        except PermissionError:
            pass
    raise exc[1]


def build(slice_id):
    cfg = SLICES[slice_id]
    folder = os.path.join(ANALYSIS, slice_id)
    legacy = os.path.join(WORKSPACE, "legacy", slice_id)
    out_dir = os.path.join(DATA, slice_id)
    blocks_dir = os.path.join(out_dir, "blocks")
    parser = load_module(cfg["parser"])
    notes_mod = load_module(cfg["notes"])

    topo = json.load(open(os.path.join(folder, "topology.json"), encoding="utf-8"))
    checked = read_json(os.path.join(folder, "topology_descriptions.json"), {})
    inferred = read_json(os.path.join(folder, "topology_descriptions_from_notes.json"), {})
    validation = read_json(os.path.join(folder, "graph_validation.json"))
    data_objects = {d["name"].split(" (")[0]: d for d in
                    read_json(os.path.join(folder, "rules_result.json"), {}).get("dataObjects", [])}
    rules, unmatched_rules = load_rules(folder)
    # knowledge base links (the link pass), if the slice has them. A rule that the job has not checked
    # has knowledge None; a checked rule with no link has an empty list.
    kbase = read_json(os.path.join(folder, "kbase_links.json"), {"rules": {}})
    # Legislation links have the same shape (the link pass, or version 3 from
    # legislation_map.py, with link type, "why", critic, dependencies and links through called blocks).
    legislation = read_json(os.path.join(folder, "legislation_links.json"), {"rules": {}})
    for r in rules:
        k = kbase["rules"].get(r["id"])
        r["knowledge"] = None if k is None else {"at": k["at"], "links": k["links"], "leftOut": k.get("leftOut", [])}
        k = legislation["rules"].get(r["id"])
        r["legislation"] = None if k is None else {"at": k["at"], "links": k["links"], "leftOut": k.get("leftOut", [])} \
            | ({"relatedThrough": k["relatedThrough"]} if k.get("relatedThrough") else {})
    designer = designer_texts(folder)
    business = business_records(slice_id, folder)
    # The read-only comparison with OpenGrok PROD (compare_production.py), if the slice has one.
    production = read_json(os.path.join(folder, "production_comparison.json"), {"meta": None, "blocks": {}})

    domains, nodes = [], {}
    for d in topo["root"]["children"]:
        domains.append({"id": d["id"], "name": d["name"], "phase": cfg["phase"].get(d["id"])})
        for c in d.get("children", []):
            nodes[c["id"]] = dict(c, domain=d["id"])
    general = general_answers(kbase, rules, nodes)
    split_general(rules, general)
    leg_general = general_answers(legislation, rules, nodes)
    split_general(rules, leg_general, "legislation")
    resolver = (estate_resolver(nodes) if cfg["resolve"] == "estate"
                else slice_resolver(nodes, parser.prefix))

    entry, dead = set(topo["entryPoints"]), set(topo["deadEnds"])
    rules_by_block = collections.defaultdict(list)
    for r in rules:
        for ref in r["refs"]:
            rules_by_block[ref["block"]].append((r, ref))

    if os.path.isdir(blocks_dir):
        shutil.rmtree(blocks_dir, onerror=retry_unlink)   # generated files only: the previous build of this slice
    os.makedirs(blocks_dir)
    blocks, call_sites, mismatches, unbalanced_blocks = {}, [], [], []
    edges_by_source = collections.defaultdict(set)
    for e in topo["edges"]:
        edges_by_source[e["source"]].add((e["target"], e["kind"]))

    for nid, n in nodes.items():
        if not n.get("file"):
            continue
        raw = open(os.path.join(legacy, n["file"]), "rb").read()
        lines = raw.decode("latin-1").splitlines()
        header = HEADER.match(lines[0]) if lines else None
        views, start = parse_views(lines)
        tree, flat, unbalanced = parse_tree(lines, start)
        if unbalanced:
            unbalanced_blocks.append(nid)
        decisions, depth = tree_stats(tree)
        calls, entities = calls_and_entities(lines, parser, resolver(nid))
        for c in calls:
            call_sites.append((nid, c["target"], c["line"]))

        # Self-check against topology.json: the same targets for calls, reads and writes.
        mine = {(c["target"], "call") for c in calls if c["via"] == "USE" or cfg["using_is_call"]}
        mine |= {(f"ds:{e['entity']}", "read" if e["op"].startswith("READ") else "write") for e in entities}
        theirs = {x for x in edges_by_source[nid] if x[1] in ("call", "read", "write")}
        if mine != theirs:
            mismatches.append((nid, sorted(theirs - mine)[:3], sorted(mine - theirs)[:3]))

        # One card for each rule. A rule can cite this block more than once (as main and as related source, or
        # for two line ranges); the card keeps every range, and its main range first.
        own = {}
        for r, ref in rules_by_block.get(nid, []):
            rng = {"from": ref["from"], "to": ref["to"], "primary": ref["primary"]}
            card = own.get(r["id"])
            if card is None:
                own[r["id"]] = {k: r[k] for k in ("id", "name", "category", "priority", "plainEnglish", "given",
                                                  "when", "then", "parameters", "confidence", "edgeCases",
                                                  "smeQuestion", "suspectedDefect", "review", "reviewNote", "source",
                                                  "knowledge", "legislation")}                     | {"from": ref["from"], "to": ref["to"], "primary": ref["primary"], "ranges": [rng]}
                continue
            if all((x["from"], x["to"]) != (rng["from"], rng["to"]) for x in card["ranges"]):
                card["ranges"].append(rng)
            if ref["primary"] and not card["primary"]:
                card.update({"from": ref["from"], "to": ref["to"], "primary": True})
        own_rules = list(own.values())
        primary = [r for r in own_rules if r["primary"]]
        blocks[nid] = {
            "decisions": decisions, "depth": depth, "logicLine": start + 1,
            "rules": {"total": len(primary), "related": len(own_rules) - len(primary), "p0": sum(r["priority"] == "P0" for r in primary),
                      "p0Related": sum(r["priority"] == "P0" for r in own_rules if not r["primary"]),
                      "smeRelated": sum(bool(r["smeQuestion"]) for r in own_rules if not r["primary"]),
                      "sme": sum(bool(r["smeQuestion"]) for r in primary),
                      "defect": sum(bool(r["suspectedDefect"]) for r in primary),
                      "byCategory": dict(collections.Counter(r["category"] for r in primary))},
            "kbGeneral": block_general(primary),
            "legGeneral": block_general(primary, "legislation"),
        }
        desc_source = ("checked" if nid in checked else "notes" if nid in inferred else None)
        blocks[nid]["_out"] = {
            "id": nid, "name": n["name"], "kind": n["kind"], "domain": n["domain"], "file": n["file"],
            "loc": n.get("loc"), "description": n.get("description"), "descriptionSource": desc_source,
            # The OpenGrok file name, and a hash of the local copy: a later check can tell when OpenGrok changed.
            "grokFile": os.path.basename(n["file"]), "fileHash": hashlib.sha256(raw).hexdigest()[:16],
            "production": production["blocks"].get(nid),
            "business": business.get(nid), "designer": designer.get(nid),
            "header": {"name": header.group(1), "date": f"{header.group(4)}-{header.group(3)}-{header.group(2)}",
                       "model": header.group(5)} if header else None,
            "entry": nid in entry, "dead": nid in dead,
            "views": views, "tree": strip_tree(tree), "calls": calls, "entities": entities,
            "notes": notes_of(flat, notes_mod), "rules": own_rules, "decisions": decisions, "depth": depth,
            "lines": lines, "usedBy": [],
        }

    # Callers with line numbers, from the call sites of every parsed block.
    for caller, target, line in call_sites:
        if target in blocks:
            blocks[target]["_out"]["usedBy"].append({"source": caller, "line": line})
    # Callers outside the slice are group nodes (ext:...) with no .pad file, so they have no line.
    for e in topo["edges"]:
        if e["kind"] == "call" and e["target"] in blocks and e["source"] not in blocks:
            blocks[e["target"]]["_out"]["usedBy"].append({"source": e["source"], "line": None})

    for nid, b in blocks.items():
        # The counts that the System Explorer shows for the usage diagram: distinct callers and called blocks,
        # USING calls included (the RG map counts USE only).
        b["callersIn"] = len({u["source"] for u in b["_out"]["usedBy"]})
        b["callsOut"] = len({c["target"] for c in b["_out"]["calls"]})
        with open(os.path.join(blocks_dir, f"{nid}.json"), "w", encoding="utf-8") as f:
            json.dump(b.pop("_out"), f, separators=(",", ":"))

    readers, writers = collections.defaultdict(set), collections.defaultdict(set)
    for e in topo["edges"]:
        if e["kind"] == "read":
            readers[e["target"]].add(e["source"])
        elif e["kind"] == "write":
            writers[e["target"]].add(e["source"])

    out_nodes = []
    for nid, n in nodes.items():
        row = {"id": nid, "name": n["name"], "kind": n["kind"], "domain": n["domain"],
               "loc": n.get("loc"), "hasCode": nid in blocks, "entry": nid in entry, "dead": nid in dead}
        if n.get("description"):
            row["description"] = n["description"]
            row["descriptionSource"] = "checked" if nid in checked else "notes" if nid in inferred else None
        if nid in business:
            row["business"] = business[nid]
        if nid in designer:
            row["designer"] = designer[nid]
        if nid in blocks:
            row.update(blocks[nid])
        pr = production["blocks"].get(nid)
        if pr:
            row["prod"] = {"status": pr["status"], "changed": pr.get("changedLines", 0), "zzz": pr.get("zzzLines", 0), "prodFile": pr.get("prodFile")}
        if n["kind"] == "datastore":
            ent = nid.split(":", 1)[1]
            row["readers"], row["writers"] = len(readers[nid]), len(writers[nid])
            obj = data_objects.get(ent)
            if obj:
                row["fields"] = obj.get("fields", [])
                row["consumedBy"] = obj.get("consumedBy")
        out_nodes.append(row)

    default = cfg["defaultBlock"]
    if not default:
        cands = [r for r in out_nodes if r["hasCode"] and r["kind"] == "module"]
        default = max(cands, key=lambda r: (r["rules"]["total"], r["decisions"]))["id"]

    sources = ["topology.json", "topology_descriptions.json", "topology_descriptions_from_notes.json",
               "rules_result.json", "BUSINESS_RULES.md", "RULE_REVIEWS.json", "graph_validation.json", "kbase_links.json",
               "legislation_links.json"]
    system = {
        "slice": slice_id, "title": cfg["title"], "system": topo["system"],
        "legacyRoot": rel_path(legacy), "defaultBlock": default, "plumbing": cfg["plumbing"],
        "opengrok": dict(OPENGROK, snapshot=cfg["snapshot"]),
        "production": production["meta"] and {"checked": production["meta"]["checked"], "counts": production["meta"]["counts"]},
        "built": datetime.datetime.now().isoformat(timespec="seconds"),
        "sources": [rel_path(os.path.join(folder, f)) for f in sources if os.path.exists(os.path.join(folder, f))],
        "domains": domains, "nodes": out_nodes,
        "edges": [{"s": e["source"], "t": e["target"], "k": e["kind"]} for e in topo["edges"]],
        "flows": topo.get("flows", []), "observations": topo.get("observations", []),
        "business": {"records": len(business), "confirmed": sum(1 for b in business.values() if b.get("review", "").startswith("SME")),
                     "stale": sum(1 for b in business.values() if b["stale"])},
        "rules": [{k: r[k] for k in ("id", "name", "category", "priority", "refs", "review")}
                  | {"sme": bool(r["smeQuestion"]), "defect": bool(r["suspectedDefect"]), "kb": kb_counts(r), "leg": kb_counts(r, "legislation")} for r in rules],
        "knowledge": knowledge_index(kbase, rules, general),
        "legislation": knowledge_index(legislation, rules, leg_general, "legislation"),
        "validation": None if validation is None else {
            "calls": validation["calls"]["both"], "callsTopology": validation["calls"]["topology_in_slice"],
            "reads": validation["data"]["read"]["both"], "readsTopology": validation["data"]["read"]["topology"],
            "writes": validation["data"]["write"]["both"], "writesTopology": validation["data"]["write"]["topology"],
            "writesAssociateOrTransfer": validation["data"]["only_topology_from_associate_or_transfer"]},
    }
    with open(os.path.join(out_dir, "system.json"), "w", encoding="utf-8") as f:
        json.dump(system, f, separators=(",", ":"))

    print(f"[{slice_id}] nodes {len(out_nodes)}, edges {len(system['edges'])}, block files {len(blocks)}, "
          f"default block {default}")
    print(f"[{slice_id}] rules {len(rules)} (not matched to a RULE number: {unmatched_rules}), "
          f"rules with no block in the slice: {sum(1 for r in rules if not any(x['block'] in blocks for x in r['refs']))}")
    print(f"[{slice_id}] business records {len(business)} (out of date: {sum(1 for b in business.values() if b['stale'])}), "
          f"designer texts {len(designer)}")
    print(f"[{slice_id}] blocks with unbalanced markers: {len(unbalanced_blocks)} {unbalanced_blocks[:5]}")
    print(f"[{slice_id}] blocks that differ from topology.json: {len(mismatches)}")
    for m in mismatches[:10]:
        print("   ", m)
    return {"id": slice_id, "title": cfg["title"], "defaultBlock": default, "nodes": len(out_nodes),
            "blocks": len(blocks), "rules": len(rules)}, not (mismatches or unbalanced_blocks)


def main():
    wanted = pick(sys.argv[1:])
    index = {s["id"]: s for s in read_json(os.path.join(DATA, "slices.json"), {"slices": []})["slices"]}
    ok = True
    for s in wanted:
        row, good = build(s)
        index[s] = {**index.get(s, {}), **row}   # keep the "has" map until write_has() updates it
        ok = ok and good
    os.makedirs(DATA, exist_ok=True)
    with open(os.path.join(DATA, "slices.json"), "w", encoding="utf-8") as f:
        json.dump({"slices": [index[s] for s in SLICES if s in index]}, f, indent=1)
    write_has(wanted)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
