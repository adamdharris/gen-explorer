"""The boundary for human records: turn what people decided into the gated layers of the chain. No AI, no network.

Run from the workspace root (code-modernise):  python -I analysis/explorer/build_gates.py [slice ...]
build_all.py runs it after build_decisions.py. It writes, in data/<slice>/, only the files that have items:
  decision_tables.json  the decision records that an SME group confirmed, and a table for each that has one agreed hit
                        policy (draft, or approved at its revision)
  policy.json           the positions of the policy register that pass the checks (draft, or approved at its revision)
  business_rules.json   the code rules that an SME group confirmed (never approved: that is not a gate of this layer)
  operations_plan.json  the query plan of fetch_operations.py, the target of the data owner's approval
  evidence.json         the aggregate counts of fetch_operations.py, of an approved plan
and removes a file that has no items any more. Inside data/ nothing checks these records again (layer-states-design.md,
"build_gates.py: the boundary for human records"). test_slices.py runs build(sid) and compares it with data/.

What it reads, from analysis/<slice>/ (paths.ANALYSIS) and service/people.json:
- The service's records: RULE_REVIEWS.json, DECISION_REVIEWS.json, APPROVALS.json and review_items.log.jsonl. An
  entry counts only when the item log has its decided item, and the votes of that item are of distinct people who
  have the step's role in people.json now, on the explorer page, at the quorum (2 for a group, 1 for an approval), and
  at the revision of the target for an approval. So a hand-made or downloaded entry counts for nothing.
- POLICY_POSITIONS.json, the register that people write. It holds no approval: a key such as "approved" refuses the
  row. A position needs an owner, its DEC and RULE IDs must exist, and a knowledge base source refuses it.
- operations_map.json and operations_counts.json (fetch_operations.py).
A refused row is left out and printed with its reason. Nothing here makes a state stronger than its records.
"""

import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from paths import ANALYSIS  # noqa: E402  the workspace analysis folder, or inputs/analysis in a clone (paths.py)
from slices import DATA, pick  # noqa: E402

PEOPLE = os.path.join(HERE, "service", "people.json")
PAGE = "explorer page"        # the via of a vote on the explorer page (service/review_items.py)
GROUP = 2                     # an SME group: 2 or more people who agree
SME, APPROVER, POLICY_OWNER, DATA_OWNER = "SME", "Approver", "Policy owner", "Data owner"
POSITION_KEYS = {"id", "title", "position", "owner", "decisions", "rules", "sources", "note"}
OUTPUTS = ("decision_tables.json", "policy.json", "business_rules.json", "operations_plan.json", "evidence.json")


def read_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def people():
    return (read_json(PEOPLE, {}) or {}).get("people", {})


def revision_of(doc):
    """The first 12 characters of the sha256 of the content."""
    return hashlib.sha256(json.dumps(doc, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:12]


class Records:
    """The human records of one slice: what the service wrote, and the register that people write."""

    def __init__(self, slice_id, folder=None, ppl=None):
        self.sid = slice_id
        self.folder = folder or os.path.join(ANALYSIS, slice_id)
        self.people = people() if ppl is None else ppl
        self.items = {}
        try:
            with open(os.path.join(self.folder, "review_items.log.jsonl"), encoding="utf-8") as f:
                for line in f:
                    if line.strip():
                        ev = json.loads(line)
                        self.items[ev["item"]] = ev["after"]
        except OSError:
            pass

    def entries(self, name, key):
        return (read_json(os.path.join(self.folder, name), {}) or {}).get(key, {})

    def signed(self, entry, target, role, least, revision=None):
        """(signatures, why not): the people whose page votes on the decided item of a confirmed entry carry it."""
        if not entry or entry.get("verdict") != "confirmed":
            return [], "not confirmed"
        item = self.items.get(entry.get("item"))
        if not item or item.get("target") != target or item.get("state") != "decided" or item.get("outcome") != "confirmed":
            return [], "no decided item of the service for this entry"
        if revision is not None and (item.get("target_revision") != revision or entry.get("revision") != revision):
            return [], f"approved at revision {entry.get('revision')}, not {revision}"
        step = item["steps"][-1]
        if step.get("role") != role or step.get("quorum", 0) < least:
            return [], f"the route needs {step.get('quorum')} of {step.get('role')}, not {least} of {role}"
        sig, seen = [], set()
        for v in step.get("votes", []):
            if (v.get("outcome") == "confirmed" and v.get("via") == PAGE and (step.get("blind_counts") or not v.get("blind"))
                    and role in self.people.get(v.get("actor"), []) and v["actor"] not in seen):
                seen.add(v["actor"])
                sig.append({"person": v["actor"], "role": role, "at": v["at"], "ref": item["id"]})
        if len(sig) < least:
            return [], f"{len(sig)} of {least} page votes of people with the role {role} in people.json"
        return sig, ""

    def approval(self, target, revision, role):
        return self.signed(self.entries("APPROVALS.json", "approvals").get(target), target, role, 1, revision)


def approval(slice_id, target, revision, role):
    """(ok, signatures, why not) for an approval of the target at its revision (fetch_operations.py uses it)."""
    sig, why = Records(slice_id).approval(target, revision, role)
    return bool(sig), sig, why


def code_cards(slice_id):
    idx = read_json(os.path.join(DATA, slice_id, "rules_index.json"), {}) or {}
    return {c["id"]: c for c in idx.get("cards", [])}


def deck_records(slice_id):
    deck = read_json(os.path.join(DATA, slice_id, "decisions.json"), {}) or {}
    return {r["id"]: r for st in deck.get("stages", []) for r in st.get("records", [])}


def gate_decisions(rec, records, refused):
    """{DEC id: {"state", "signed"}} for the decision records that an SME group confirmed, and the items behind them."""
    out, items = {}, {}
    reviews = rec.entries("DECISION_REVIEWS.json", "reviews")
    for rid, entry in sorted(reviews.items()):
        r = records.get(rid)
        if r is None or r.get("kind") != "decision":
            if entry.get("verdict") == "confirmed" and r is None:
                refused.append(f"{rid}: not a record of the deck")
            continue
        sig, why = rec.signed(entry, rid, SME, GROUP)
        if sig:
            out[rid] = {"state": "sme-group", "signed": sig}
            items[rid] = rec.items[entry["item"]]
        elif entry.get("verdict") == "confirmed":
            refused.append(f"{rid}: confirmed, but {why}")
    return out, items


def hit_policy(item):
    """The hit policy that every counted confirming vote gave, or None."""
    step = item["steps"][-1]
    votes = [v for v in step["votes"] if v.get("outcome") == "confirmed" and v.get("via") == PAGE
             and (step.get("blind_counts") or not v.get("blind"))]
    got = {(v.get("fields") or {}).get("hit_policy") for v in votes}
    return got.pop() if len(got) == 1 and None not in got else None


def gate_tables(rec, records, decisions, items, cards, refused):
    """A table for each confirmed decision with one agreed hit policy: one row for each rule card of the record with a
    Given/When/Then. Draft, or approved when APPROVALS.json has its revision; a changed table lapses to draft."""
    tables = []
    for did in sorted(decisions):
        r, hp = records[did], hit_policy(items[did])
        if hp is None:
            refused.append(f"TBL-{did}: the SME group gave no single hit policy")
            continue
        rows = [{"rule": c["id"], "given": c["given"], "when": c["when"], "then": c["then"]}
                for c in (cards.get(x) for x in r.get("rules", []))
                if c and all((c.get(k) or "").strip() for k in ("given", "when", "then"))]
        if not rows:
            refused.append(f"TBL-{did}: no rule card of the record has a Given, a When and a Then")
            continue
        body = {"id": f"TBL-{did}", "decision": did, "title": r.get("title", ""), "hitPolicy": hp,
                "inputs": r.get("inputs", []), "outcomes": r.get("outcomes", []), "rows": rows}
        t = {**body, "revision": revision_of(body), "confirmedBy": decisions[did]["signed"]}
        sig, why = rec.approval(t["id"], t["revision"], APPROVER)
        t["state"], t["signed"] = ("approved", sig) if sig else ("draft", [])
        old = rec.entries("APPROVALS.json", "approvals").get(t["id"])
        if not sig and old and old.get("verdict") == "confirmed":
            t["lapsed"] = {"revision": old.get("revision"), "at": old.get("at"), "why": why}
        tables.append(t)
    return tables


def gate_policy(rec, records, cards, refused):
    """The positions of POLICY_POSITIONS.json that pass the checks. Draft, or approved by the policy owner role."""
    doc = read_json(os.path.join(rec.folder, "POLICY_POSITIONS.json"))
    if doc is None:
        return []
    out, seen = [], set()
    for n, p in enumerate(doc.get("positions", []) if isinstance(doc, dict) else [], 1):
        pid = p.get("id") if isinstance(p, dict) else None
        where = f"POLICY_POSITIONS.json position {pid or n}"
        bad = []
        if not isinstance(p, dict):
            refused.append(f"{where}: not an object")
            continue
        extra = set(p) - POSITION_KEYS
        if extra:
            bad.append(f"keys that people may not write here: {', '.join(sorted(extra))} (an approval is only in the "
                       "service's APPROVALS.json)")
        if not (isinstance(pid, str) and pid.startswith("POL-")) or pid in seen:
            bad.append("the id must be a new POL- ID")
        if not str(p.get("position") or "").strip():
            bad.append("no position")
        if not str(p.get("owner") or "").strip():
            bad.append("no owner")
        missing = [d for d in p.get("decisions", []) if d not in records] + [x for x in p.get("rules", []) if x not in cards]
        if missing:
            bad.append(f"IDs that do not exist: {', '.join(missing)}")
        if any("kbase" in json.dumps(s).lower() for s in p.get("sources", [])):
            bad.append("a knowledge base answer is not a policy source")
        if bad:
            refused.append(f"{where}: " + "; ".join(bad))
            continue
        seen.add(pid)
        body = {k: p[k] for k in sorted(POSITION_KEYS) if k in p}
        pos = {**body, "title": p.get("title") or p["position"][:80], "revision": revision_of(body)}
        sig, _ = rec.approval(pid, pos["revision"], POLICY_OWNER)
        pos["state"], pos["signed"] = ("approved", sig) if sig else ("draft", [])
        out.append(pos)
    return out


def gate_business_rules(rec, cards, refused):
    """The code rules whose RULE_REVIEWS.json entry is confirmed by an SME group (the P0 group route)."""
    out = []
    for rid, entry in sorted(rec.entries("RULE_REVIEWS.json", "reviews").items(),
                             key=lambda kv: (kv[0].split("-")[0], int(kv[0].split("-")[-1]) if kv[0].split("-")[-1].isdigit() else 0)):
        if entry.get("verdict") != "confirmed":
            continue
        sig, why = rec.signed(entry, rid, SME, GROUP)
        if not sig:
            continue          # one SME, or the plugin: a rule review, not a business rule (the SME group gate)
        if rid not in cards:
            refused.append(f"{rid}: confirmed by an SME group, but not a rule card of the slice")
            continue
        out.append({"id": rid, "title": entry.get("title") or cards[rid].get("name", ""), "state": "sme-group",
                    "signed": sig})
    return out


def gate_operations(rec, refused, stages=None):
    return None, []


def build(slice_id, write=False, folder=None, ppl=None, stages=None):
    """{file name: document or None} for data/<slice>/, and the refused rows. With write, write the documents and
    remove the files whose document is None."""
    rec = Records(slice_id, folder, ppl)
    records, cards, refused = deck_records(slice_id), code_cards(slice_id), []
    decisions, items = gate_decisions(rec, records, refused)
    tables = gate_tables(rec, records, decisions, items, cards, refused)
    positions = gate_policy(rec, records, cards, refused)
    rules = gate_business_rules(rec, cards, refused)
    the_plan, evidence = gate_operations(rec, refused, stages)
    src = "build_gates.py"
    docs = {
        "decision_tables.json": {"source": src, "decisions": decisions, "tables": tables} if decisions else None,
        "policy.json": {"source": src, "positions": positions} if positions else None,
        "business_rules.json": {"source": src, "rules": rules} if rules else None,
        "operations_plan.json": {"source": src, "plans": [the_plan]} if the_plan else None,
        "evidence.json": {"source": src, "period": the_plan["period"], "counts": evidence} if evidence else None,
    }
    if write:
        d = os.path.join(DATA, slice_id)
        for name, doc in docs.items():
            path = os.path.join(d, name)
            if doc is None:
                if os.path.exists(path):
                    os.remove(path)
                continue
            with open(path + ".part", "w", encoding="utf-8") as f:
                json.dump(doc, f, ensure_ascii=False, indent=1)
            os.replace(path + ".part", path)
    return docs, refused


def on_disk(slice_id):
    """The gate files as they are in data/<slice>/ (None for a missing file), for test_slices.py."""
    return {name: read_json(os.path.join(DATA, slice_id, name)) for name in OUTPUTS}


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    for sid in pick(sys.argv[1:]):
        if not os.path.isdir(os.path.join(DATA, sid)):
            print(f"{sid}: not built")
            continue
        docs, refused = build(sid, write=True)
        n = lambda name, key: len((docs[name] or {}).get(key) or [])  # noqa: E731
        print(f"{sid}: {n('decision_tables.json', 'decisions')} decisions confirmed by an SME group, "
              f"{n('decision_tables.json', 'tables')} tables, {n('policy.json', 'positions')} policy positions, "
              f"{n('business_rules.json', 'rules')} business rules, {n('evidence.json', 'counts')} evidence counts")
        for r in refused:
            print(f"  REFUSED {r}")
