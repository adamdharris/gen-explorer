"""Build the ERD data of the explorer for one slice or all slices. No network access.

Run from the workspace root (code-modernise):  python -I analysis/explorer/build_erd_data.py [slice]
Reads analysis/<slice>/erd_graph.json (from fetch_erd_graph.py) and analysis/explorer/data/<slice>/system.json
(from build_explorer_data.py, for the blocks that read and write each entity type).
Writes analysis/explorer/data/<slice>/erd.json for erd.html. Then it runs build_attribute_usage.py for the slice,
which writes data/<slice>/attribute_usage.json (where each attribute is used in the block files).

Each entity keeps its graph attributes in designer order, with the column name, domain, length and optionality.
"pk" marks an attribute of the primary identifier. A relationship in the primary identifier of one side
is "identifying" (keyOfFrom, keyOfTo). The foreign key columns come from the DB2 table of the entity. The
target of a foreign key column comes from its name prefix; it is left empty when the prefix is not unique.
The sets are the analysis areas of the graph (ANALYSIS_AREA, for example "Orders Discovery"), then the
subject areas of the CA Gen model.
"""

import collections
import datetime
import importlib.util
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from paths import ANALYSIS  # noqa: E402  the workspace analysis folder, or inputs/analysis in a clone (paths.py)
from slices import SLICES, pick  # noqa: E402  the slices and their settings (slices.py)
# CA Gen attribute domains. The codes G, Y, Z and B are not decoded here: the page shows the code.
DOMAIN = {"T": "Text", "N": "Number", "D": "Date", "M": "Time", "Q": "Timestamp"}


def text(s):
    return " ".join((s or "").split())


def build(slice_):
    g = json.load(open(os.path.join(ANALYSIS, slice_, "erd_graph.json"), encoding="utf-8"))
    sys_ = json.load(open(os.path.join(HERE, "data", slice_, "system.json"), encoding="utf-8"))
    nodes = {n["id"]: n for n in sys_["nodes"]}
    readers, writers = collections.defaultdict(set), collections.defaultdict(set)
    for e in sys_["edges"]:
        if e["k"] in ("read", "write") and e["t"].startswith("ds:"):
            (readers if e["k"] == "read" else writers)[e["t"]].add(e["s"])

    attrs = collections.defaultdict(list)
    for a in sorted(g["attributes"], key=lambda a: (a["entity"], a["seq"] or 0)):
        attrs[a["entity"]].append(a)
    pk_attr, pk_rel = collections.defaultdict(set), collections.defaultdict(set)
    for i in g["identifiers"]:
        if i["primary"] == "Y":
            (pk_attr if i["memberKind"] == "attribute" else pk_rel)[i["entity"]].add(i["member"])
    cols = collections.defaultdict(list)
    for c in sorted(g["columns"], key=lambda c: (c["entity"], c["seq"] or 0)):
        cols[c["entity"]].append(c)

    name_of = {e["id"]: e["name"] for e in g["entities"]}
    in_slice = set(g["sliceEntities"])
    # A foreign key column is named <table prefix>_<column of the target>, for example TJ66_CD for TJ66MK.CD (MAKE.CODE).
    by_prefix = collections.defaultdict(list)
    for name, table in g["allTables"]:
        m = re.match(r"[A-Z]+\d+", table)
        if m:
            by_prefix[m.group(0)].append(name)
    id_of = {e["name"]: e["id"] for e in g["entities"]}
    attr_by_col = {(a["entity"], a["column"]): a["name"] for a in g["attributes"] if a["column"]}

    def target(col):
        pre, _, rest = col.partition("_")
        hit = by_prefix.get(pre, [])
        if len(hit) != 1:
            return None, None
        return hit[0], attr_by_col.get((id_of.get(hit[0]), rest))
    entities = []
    for e in sorted(g["entities"], key=lambda e: e["name"]):
        ds = f"ds:{e['name'].lower()}"
        node = nodes.get(ds) if e["name"] in in_slice else None
        designer = {a["name"].upper(): a["text"] for a in (node or {}).get("designer", {}).get("attributes", [])}
        col_names = {c["name"] for c in cols[e["id"]]}
        out_attrs = []
        for a in attrs[e["id"]]:
            desc = text(a["description"]) or designer.get(a["name"], "")
            out_attrs.append({
                "name": a["name"], "column": a["column"] or None, "domain": a["domain"],
                "domainName": DOMAIN.get(a["domain"]), "length": int(a["length"]) if (a["length"] or "0") != "0" else None,
                "decimals": int(a["decimals"]) if (a["decimals"] or "0") != "0" else None,
                "optional": a["optionality"] == "O", "pk": a["name"] in pk_attr[e["id"]],
                "derived": a["kind"] == "D", "varying": a["varying"] == "Y", "inTable": (a["column"] in col_names) if col_names else None,
                "description": desc,
            })
        entities.append({
            "name": e["name"], "ds": ds if node else None, "inSlice": e["name"] in in_slice,
            "table": e["table"] if e["subtype"] == "IMPLEMENTATION_ENTITY" else None,
            "stored": e["subtype"] == "IMPLEMENTATION_ENTITY", "subjectArea": e["subjectArea"],
            "description": text(e["description"]) or text((node or {}).get("designer", {}).get("entity")),
            "businessName": ((node or {}).get("business") or {}).get("businessName"),
            "attributes": out_attrs,
            "foreignKeys": [{"column": c["name"], "length": int(c["length"]) if c["length"] else None,
                             "optional": c["optionality"] == "O", "references": target(c["name"])[0],
                             "attribute": target(c["name"])[1]} for c in cols[e["id"]] if c["foreignKey"]],
            "readers": sorted(readers.get(ds, ())), "writers": sorted(writers.get(ds, ())),
        })

    rels = []
    for r in g["relationships"]:
        a, b = name_of[r["from"]], name_of[r["to"]]
        rels.append({
            "from": a, "to": b, "name": r["name"], "inverseName": r["inverseName"],
            # Each <from> <optionality: M always / O sometimes> <name> <cardinality: 1 one / M many> <to>.
            "card": r["cardinality"], "opt": r["optionality"], "inverseCard": r["inverseCardinality"],
            "inverseOpt": r["inverseOptionality"], "crossSubjectArea": bool(r["crossSubjectArea"]),
            # An entity names its side of a relationship: <from> holds "name", <to> holds "inverseName".
            # keyOfFrom: the primary identifier of <from> holds this relationship. keyOfTo: the same for <to>.
            "keyOfFrom": r["name"] in pk_rel[r["from"]], "keyOfTo": r["inverseName"] in pk_rel[r["to"]],
        })
    rels.sort(key=lambda r: (r["from"], r["to"], r["name"] or ""))

    known = {e["name"] for e in entities}
    areas = collections.Counter(e["subjectArea"] for e in entities if e["inSlice"] and e["subjectArea"])
    # The analysis areas that the analysis streams tagged in the graph, then the subject areas of the CA Gen model.
    sets = []
    for a in g.get("analysisAreas", []):
        have = [n for n in a["entities"] if n in known]
        if have:
            sets.append({"id": "aa:" + re.sub(r"[^a-z0-9]+", "-", a["name"].lower()).strip("-"),
                         "name": f"{a['name']} (analysis area, {len(have)})", "entities": have,
                         "note": f"Analysis area \"{a['name']}\" in the graph, project \"{a['project']}\": "
                                 "the entity types that the analysis stream tagged."})
    for area, n in areas.most_common():
        sets.append({"id": f"area:{area}", "name": f"Subject area {area} ({n} in the slice)", "kind": "subject",
                     "entities": sorted(e["name"] for e in entities if e["inSlice"] and e["subjectArea"] == area),
                     "note": "The entity types of the slice in this subject area of the CA Gen model."})

    src = g["source"]
    out = {
        "slice": slice_, "built": datetime.datetime.now().isoformat(timespec="seconds"),
        "source": {**{k: src[k] for k in ("graph", "host", "model", "label", "fetched", "script")},
                   "build": "analysis/explorer/build_erd_data.py",
                   "text": f"CA Gen encyclopaedia graph {src['graph']} ({src['host']}), model {src['model']}, "
                           f"read-only Cypher by fetch_erd_graph.py on {src['fetched'][:10]}. "
                           f"Readers and writers from topology.json of the slice."},
        "defaultView": SLICES[slice_].get("erdView", {}),
        "domains": DOMAIN,
        "sets": sets,
        "entities": entities,
        "relationships": rels,
    }
    path = os.path.join(HERE, "data", slice_, "erd.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    pk = sum(1 for e in entities if any(a["pk"] for a in e["attributes"]))
    print(f"{slice_}: {len(entities)} entity types ({len(in_slice)} in the slice), {len(rels)} relationships, "
          f"{sum(len(e['attributes']) for e in entities)} attributes, {pk} with a primary key attribute, "
          f"{len(sets)} sets. {os.path.getsize(path) // 1024} KB")


def attribute_usage():
    # Loaded from its path: "python -I" does not put this folder on sys.path.
    spec = importlib.util.spec_from_file_location("build_attribute_usage", os.path.join(HERE, "build_attribute_usage.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    usage = attribute_usage()
    for s in pick(sys.argv[1:]):
        if not os.path.exists(os.path.join(ANALYSIS, s, "erd_graph.json")):
            print(f"[{s}] no erd_graph.json (fetch_erd_graph.py), no ERD or attribute usage to build")
            continue
        build(s)
        usage.build(s)


if __name__ == "__main__":
    main()
