import collections
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
INPUTS = os.path.dirname(os.path.dirname(HERE))
ROOT = os.path.join(INPUTS, "legacy", "sample_orders")
OUT = HERE

STMT = re.compile(r"^\s*(\d+)\s+[!\s+\-<=>|]*(.*)$")
OPTS = re.compile(r"^\([^)]*\)\s*")
IDENT = re.compile(r"^[a-z][a-z0-9_]*$")
USING = re.compile(r"\bUSING\s+([a-z][a-z0-9_]*)")
READ_CONT = re.compile(r"^[a-z][a-z0-9_]*(?:\s+[a-z][a-z0-9_]*)?$")
FILE_RE = re.compile(r"^(?P<name>.+)-(?P<model>TR|TC)_D1\.pad$")

DOMAINS = [
    ("dom:orders", "Orders"),
    ("dom:inventory", "Inventory"),
    ("dom:payments", "Payments"),
    ("dom:shipping", "Shipping"),
    ("dom:customers", "Customers"),
    ("dom:external", "Outside the slice"),
    ("dom:data", "Data stores (entity types)"),
]

PREFIX_DOMAIN = {"ORD": "dom:orders", "INV": "dom:inventory", "PAY": "dom:payments", "SHP": "dom:shipping",
                 "CUS": "dom:customers"}


def classify(name):
    return PREFIX_DOMAIN.get(re.match(r"^[A-Z]+", name).group(0), "dom:orders")


def prefix(n):
    m = re.match(r"^([A-Z]+)", n)
    return m.group(1) if m else "OTHER"


def statements(lines):
    note_no = None
    for i, line in enumerate(lines):
        m = STMT.match(line)
        if not m:
            continue
        no, body = m.group(1), m.group(2).rstrip()
        if body.startswith("NOTE"):
            note_no = no
            continue
        if no == note_no:
            continue
        note_no = None
        yield i, body


def entity_of(rest):
    rest = OPTS.sub("", rest.strip())
    rest = re.split(r"\s+(WHERE|FROM|WITH|TO)\b", rest)[0]
    toks = [t.strip(",") for t in rest.split()]
    toks = [t for t in toks if IDENT.match(t)]
    return toks[-1] if toks else None


def main():
    nodes, by_name, parsed = {}, collections.defaultdict(dict), {}
    folder = os.path.join(ROOT, "src")
    for fn in sorted(os.listdir(folder)):
        m = FILE_RE.match(fn)
        if not m:
            continue
        name, model = m.group("name"), m.group("model")
        nid = f"{name}-{model}"
        text = open(os.path.join(folder, fn), encoding="latin-1").read().splitlines()
        nodes[nid] = {"id": nid, "name": name, "kind": "module", "language": "ca-gen", "loc": len(text),
                      "file": f"src/{fn}", "_domain": classify(name), "_model": model, "_bare": name}
        by_name[name][model] = nid
        parsed[nid] = text

    edges = collections.OrderedDict()
    ext_nodes, ds_nodes = {}, {}
    screens = set()

    def add_edge(s, t, kind):
        edges.setdefault((s, t, kind), {"source": s, "target": t, "kind": kind})

    def ext(pfx):
        eid = f"ext:{pfx}"
        ext_nodes.setdefault(eid, {"id": eid, "name": f"{pfx}* blocks outside the slice", "kind": "module",
                                   "language": "ca-gen", "loc": 1})
        return eid

    def ds(entity):
        did = f"ds:{entity}"
        ds_nodes.setdefault(did, {"id": did, "name": entity, "kind": "datastore"})
        return did

    def call(nid, model, tname):
        tgt = by_name.get(tname, {})
        if model in tgt:
            add_edge(nid, tgt[model], "call")
        elif tgt:
            add_edge(nid, next(iter(tgt.values())), "call")
        else:
            add_edge(nid, ext(prefix(tname)), "call")

    for nid, text in parsed.items():
        model = nodes[nid]["_model"]
        for i, s in statements(text):
            if s.startswith("COMMAND IS"):
                screens.add(nid)
            m = re.match(r"^USE\s+([a-z0-9_]+)", s)
            if m:
                call(nid, model, m.group(1).upper())
                continue
            for u in USING.finditer(s):
                call(nid, model, u.group(1).upper())
            m = re.match(r"^(READ EACH|READ)\s+(.*)$", s)
            if m:
                found = [entity_of(m.group(2))]
                no = STMT.match(text[i]).group(1)
                for nxt in text[i + 1:]:
                    c = STMT.match(nxt)
                    if not c or c.group(1) != no or not READ_CONT.match(c.group(2).strip()):
                        break
                    found.append(c.group(2).split()[-1])
                for entity in dict.fromkeys(e for e in found if e):
                    add_edge(nid, ds(entity), "read")
                continue
            m = re.match(r"^(CREATE|UPDATE|DELETE|TRANSFER|ASSOCIATE|DISASSOCIATE)\s+(.*)$", s)
            if m:
                entity = entity_of(m.group(2))
                if entity and IDENT.match(entity):
                    add_edge(nid, ds(entity), "write")

    has_in = collections.Counter(e["target"] for e in edges.values() if e["kind"] in ("call", "dispatch"))
    entry, dead = [], []
    for nid, n in nodes.items():
        is_job = n["_bare"].endswith("_JOB")
        if not has_in[nid] and (nid in screens or is_job):
            entry.append(nid)
        elif not has_in[nid]:
            dead.append(nid)
        if nid in screens:
            n["kind"] = "screen"
        elif is_job:
            n["kind"] = "job"

    children = collections.defaultdict(list)
    for n in nodes.values():
        children[n["_domain"]].append({k: v for k, v in n.items() if not k.startswith("_")})
    children["dom:external"] = sorted(ext_nodes.values(), key=lambda x: x["id"])
    children["dom:data"] = sorted(ds_nodes.values(), key=lambda x: x["id"])
    root = {"id": "sys", "name": "sample_orders", "kind": "system", "children": []}
    for did, dname in DOMAINS:
        if children[did]:
            root["children"].append({"id": did, "name": dname, "kind": "domain",
                                     "children": sorted(children[did], key=lambda x: x["id"])})

    topo = {"system": "sample_orders (synthetic sample)", "root": root, "edges": list(edges.values()),
            "entryPoints": sorted(entry), "deadEnds": sorted(dead),
            "observations": ["Synthetic sample: every block, entity and rule is invented."], "flows": []}
    desc_path = os.path.join(OUT, "topology_descriptions.json")
    if os.path.exists(desc_path):
        desc = json.load(open(desc_path, encoding="utf-8"))
        for dom in root["children"]:
            for leaf in dom["children"]:
                if leaf["id"] in desc:
                    leaf["description"] = desc[leaf["id"]]

    leaf_ids = {leaf["id"] for d in root["children"] for leaf in d["children"]}
    bad = [e for e in topo["edges"] if e["source"] not in leaf_ids or e["target"] not in leaf_ids]
    assert not bad, f"edges with unknown endpoints: {bad[:3]}"
    json.dump(topo, open(os.path.join(OUT, "topology.json"), "w", encoding="utf-8"), indent=1)
    kinds = collections.Counter(e["kind"] for e in topo["edges"])
    print(f"leaves: {len(leaf_ids)}  edges: {len(topo['edges'])} {dict(kinds)}  entry points: {len(entry)}")


if __name__ == "__main__":
    sys.exit(main())
