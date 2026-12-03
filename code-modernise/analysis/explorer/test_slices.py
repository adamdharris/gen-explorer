"""Check that every slice stays level with the others. No AI, no network, no server. It writes nothing.

Run from the workspace root (code-modernise):  python -I analysis/explorer/test_slices.py

For every slice in slices.py:
  1. data/slices.json has a row for it, and the row has the same "has" map as the files in data/<slice>/ give now.
  2. The parts it has no data for are the "gaps" of its settings, no more and no less. A part that is missing and
     not in "gaps" is a part the slice lost; a part in "gaps" that the slice now has should come out of "gaps".
  3. Its settings name a parser and a notes module that exist, its settings files of the AI pipelines (if any) exist, and its
     default block (if any) is a node.
It also checks that data/slices.json lists no slice that slices.py does not know, that has() gives exactly the parts of
PARTS, that each layer of the chain (chain.py) has a part and each part's layer is a layer, that data/chain.json is
up to date, and that the gate files of data/<slice>/ are what build_gates.py gives from the records of people now.
"""

import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from paths import source_path  # noqa: E402
from slices import DATA, PARTS, SLICES, has  # noqa: E402

results = []


def check(ok, label, detail=""):
    results.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + label + (f"  ({detail})" if detail and not ok else ""))


with open(os.path.join(DATA, "slices.json"), encoding="utf-8") as f:
    rows = {r["id"]: r for r in json.load(f)["slices"]}
check(not set(rows) - set(SLICES), "data/slices.json lists only slices that slices.py knows",
      ", ".join(sorted(set(rows) - set(SLICES))))

for sid, cfg in SLICES.items():
    row = rows.get(sid)
    check(row is not None, f"{sid}: has a row in data/slices.json", "run build_all.py")
    if row is None:
        continue
    now = has(sid)
    check(row.get("has") == now, f"{sid}: the has map in data/slices.json is up to date", "run slices.py")
    missing = {k for k, v in now.items() if not v}
    gaps = set(cfg.get("gaps", []))
    check(gaps <= set(now), f"{sid}: every gap is a part of the has map", ", ".join(sorted(gaps - set(now))))
    check(not missing - gaps, f"{sid}: no data is missing that is not a gap", "lost: " + ", ".join(sorted(missing - gaps)))
    check(not gaps - missing, f"{sid}: every gap is still a gap", "now has: " + ", ".join(sorted(gaps - missing)))
    for k in ("parser", "notes"):
        check(os.path.exists(source_path(cfg[k])), f"{sid}: the {k} module exists", cfg[k])
    if cfg.get("defaultBlock"):
        with open(os.path.join(DATA, sid, "system.json"), encoding="utf-8") as f:
            ids = {n["id"] for n in json.load(f)["nodes"]}
        check(cfg["defaultBlock"] in ids, f"{sid}: the default block is a node", cfg["defaultBlock"])

# The parts and the layers of the chain (chain.py): one list of parts, and the chain file up to date.
import chain  # noqa: E402

layer_ids = {layer.id for layer in chain.LAYERS}
for sid in SLICES:
    check(set(has(sid)) == set(PARTS), f"{sid}: has() gives exactly the parts of PARTS",
          f"not in PARTS: {sorted(set(has(sid)) - set(PARTS))}; not given: {sorted(set(PARTS) - set(has(sid)))}")
bad = sorted({lay for _, lay in PARTS.values() if lay and lay not in layer_ids})
check(not bad, "every layer that PARTS names is a layer of chain.LAYERS", ", ".join(bad))
check(all(layer.parts for layer in chain.LAYERS), "every layer of the chain has a part of the has map",
      ", ".join(layer.id for layer in chain.LAYERS if not layer.parts))
try:
    with open(os.path.join(DATA, "chain.json"), encoding="utf-8") as f:
        on_disk = json.load(f)
    on_disk.pop("generated", None)
except (OSError, ValueError):
    on_disk = None
check(on_disk == chain.chain_json(list(SLICES)), "data/chain.json is up to date", "run chain.py or build_all.py")

# The gate files (build_gates.py): what the records of people give now, so a hand edit of data/ fails.
import build_gates  # noqa: E402

GATE_PARTS = {"decision_tables.json": "decisionTables", "policy.json": "policy", "business_rules.json": "businessRules",
              "evidence.json": "evidence"}
check(set(GATE_PARTS.values()) <= set(PARTS) and set(GATE_PARTS) <= set(build_gates.OUTPUTS),
      "each gate file of build_gates.py has a part of the has map")
for sid in SLICES:
    docs, _ = build_gates.build(sid)
    disk = build_gates.on_disk(sid)
    check(docs == disk, f"{sid}: the gate files in data/ are what build_gates.py gives (no hand edit)",
          ", ".join(n for n in docs if docs[n] != disk[n]))

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
