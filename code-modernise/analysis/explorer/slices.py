"""The slices of the explorer: one list for every build script and for the pages. No AI, no network.

To add a slice, add an entry to SLICES. Every build script then builds it when you give no slice name, and
build_all.py runs every build for it. A build script imports this file; it never keeps its own list.

Run from the workspace root (code-modernise):  python -I analysis/explorer/slices.py
It writes the "has" map of each slice into data/slices.json (build_all.py and build_explorer_data.py also do this).

The "has" map says which parts of the explorer a slice has data for, from the files in data/<slice>/. The pages
read it: a page or a zone that the slice has no data for says so, and does not ask the server for the file.
"""

import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")

SLICES = {
    "sample_orders": {
        "title": "Sample order management (SO)",
        "parser": "sample_orders/extract_topology.py",
        "notes": "sample_orders/describe_from_notes.py",
        "using_is_call": True,
        "resolve": "slice",
        "phase": {},
        "plumbing": ["dom:external"],
        "defaultBlock": "ORD_ADD_ORDER-TR",
        "erdView": {"focus": "order_header"},
        "snapshot": "2024-01-01",
        "gaps": ["journeys", "processMap", "knowledge", "erd", "attributeUsage", "legislation", "procedureRules", "procedureSteps", "lifecycle",
                 "lifecycleZone", "landscape", "kbase", "legislationLinks", "production", "designer", "business",
                 "graphCheck", "phases", "tests", "decisionTables", "policy", "businessRules", "evidence"],
    },
}


# The parts of the "has" map: the one list. Each part has its label (the coverage page, build_docs.py) and the layer of
# the traceability chain that it is in (chain.py LAYERS), or None for a part that is a view and not a layer. has()
# gives exactly these keys (test_slices.py). A true value means only that a data file exists, never that a person
# approved it: the state of a layer (AI, draft, SME group confirmed, approved) is in data/chain.json (chain.py).
PARTS = {
    "system": ("System Explorer data", "code"), "erd": ("ERD", None), "attributeUsage": ("Attribute usage", None),
    "rules": ("Rule cards", "systemRule"), "legislation": ("Legislation rule cards (LRULE-)", "legislativeRule"),
    "procedureRules": ("Procedure rules (PRULE-)", "procedure"), "lifecycle": ("Life cycle or journeys", None),
    "journeys": ("Journeys (no procedure)", None), "processMap": ("Process maps (BPMN)", None),
    "procedureSteps": ("Procedure steps of the screens", None), "decisions": ("Decision review deck", "decisionRequirement"),
    "decisionTables": ("Decision tables (draft or approved)", "decisionTable"),
    "policy": ("Policy statements (a register that people write)", "policy"),
    "businessRules": ("Business rules (confirmed by an SME group, not approved)", "businessRule"),
    "tests": ("Prototype tests of the rules (fictional data)", "tests"), "city": ("System city", None),
    "knowledge": ("Legislation and rules zones of the city", None), "lifecycleZone": ("Life cycle zone of the city", None),
    "landscape": ("Integrations and data flows", None), "kbase": ("knowledge base links of the rules", "guidance"),
    "legislationLinks": ("Legislation links of the rules", "legislationLink"), "production": ("Production comparison", "code"),
    "designer": ("Designer descriptions", None), "business": ("Business descriptions", None),
    "graphCheck": ("Graph check", None), "phases": ("Strangler phases", None),
    "evidence": ("Operational evidence (aggregate counts only)", "evidence"),
    "rulesLinked": ("Rules assessed by the link passes", None),
}


def pick(names):
    """The slice IDs that a script was given, or every slice when it was given none. Stops on an unknown name."""
    unknown = [s for s in names if s not in SLICES]
    if unknown:
        raise SystemExit(f"Unknown slice: {', '.join(unknown)}. Known: {', '.join(SLICES)}")
    return list(names) or list(SLICES)


def _json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def has(slice_id):
    """Which parts of the explorer the slice has data for. Each value is true or false, but "rulesLinked": the number
    of rule cards that the knowledge base and the legislation link passes have assessed (with a link or not), of all the cards.
    link_rules.py assesses the rest."""
    d = os.path.join(DATA, slice_id)
    exists = lambda f: os.path.exists(os.path.join(d, f))
    sys_ = _json(os.path.join(d, "system.json")) or {}
    nodes = sys_.get("nodes", [])
    screens = (_json(os.path.join(d, "procedure_screens.json")) or {}).get("screens") or {}
    know = _json(os.path.join(d, "knowledge.json")) or {}
    places = {z.get("place") for z in know.get("zones", [])}
    cards = (_json(os.path.join(d, "rules_index.json")) or {}).get("cards", [])
    rules = sys_.get("rules", [])
    return {
        "system": bool(sys_),
        "erd": exists("erd.json"),
        "attributeUsage": exists("attribute_usage.json"),
        "rules": bool(cards),
        "legislation": exists("legislation_rules.json"),            # legislation rule cards (LRULE-)
        "procedureRules": any(c.get("type") == "procedure" for c in cards),
        "lifecycle": exists("lifecycle.json"),                      # a procedure life cycle (build_lifecycle.py)
        "journeys": bool((_json(os.path.join(d, "journeys.json")) or {}).get("journeys")),   # build_journeys.py
        "processMap": os.path.isdir(os.path.join(d, "bpmn")) and any(f.endswith(".json") for f in os.listdir(os.path.join(d, "bpmn"))),
        "procedureSteps": bool(screens),
        "decisions": exists("decisions.json"),                      # the decision review deck (build_decisions.py)
        # The human-gated layers (build_gates.py writes the first three from the records of people; evidence is
        # fetch_operations.py's aggregate counts). True means a file with items, not approval (chain.py gives the state).
        "decisionTables": bool((_json(os.path.join(d, "decision_tables.json")) or {}).get("tables")),
        "policy": bool((_json(os.path.join(d, "policy.json")) or {}).get("positions")),
        "businessRules": bool((_json(os.path.join(d, "business_rules.json")) or {}).get("rules")),
        "tests": exists("tests.json"),                              # prototype tests that name a rule (build_tests.py)
        "city": exists("city.json"),
        "knowledge": "left" in places,                              # the legislation and rules zones of the System city
        "lifecycleZone": "back" in places,                          # the life cycle zone of the System city
        "landscape": exists("landscape.json"),
        "kbase": bool(sys_.get("knowledge")),                       # knowledge base links of the rule cards
        "legislationLinks": bool(sys_.get("legislation")),          # legislation links of the rule cards
        "production": bool(sys_.get("production")),
        "designer": any(n.get("designer") for n in nodes),
        "business": bool((sys_.get("business") or {}).get("records")),
        "graphCheck": bool(sys_.get("validation")),
        "phases": any(d_.get("phase") for d_ in sys_.get("domains", [])),
        "evidence": bool((_json(os.path.join(d, "evidence.json")) or {}).get("counts")),
        # kb and leg are None on a rule that the pass has not assessed (build_explorer_data.py, kb_counts)
        "rulesLinked": {"kbase": sum(1 for r in rules if r.get("kb") is not None),
                        "legislation": sum(1 for r in rules if r.get("leg") is not None), "of": len(rules)},
    }


def linked_line(h):
    """The rules that the link passes have assessed, as one line (for build_all.py and this script)."""
    n = h.get("rulesLinked") or {}
    return f"rules assessed: knowledge base {n.get('kbase', 0)}, legislation {n.get('legislation', 0)}, of {n.get('of', 0)}"


def write_has(slice_ids=None):
    """Put the "has" map of each slice into data/slices.json. A slice with no row there (not built) is left out."""
    path = os.path.join(DATA, "slices.json")
    index = _json(path) or {"slices": []}
    for row in index["slices"]:
        if slice_ids is None or row["id"] in slice_ids:
            row["has"] = has(row["id"])
    with open(path, "w", encoding="utf-8") as f:
        json.dump(index, f, indent=1)
    return index


if __name__ == "__main__":
    for row in write_has(pick(sys.argv[1:]))["slices"]:
        missing = [k for k, v in row.get("has", {}).items() if not v]
        print(f"{row['id']}: has no {', '.join(missing)}" if missing else f"{row['id']}: has every part")
        print(f"  {linked_line(row.get('has', {}))}")
