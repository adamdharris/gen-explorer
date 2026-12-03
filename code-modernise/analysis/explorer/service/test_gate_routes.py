"""Test the gate routes of the explorer service: the item types, page_only, the approvals bound to a revision, and the
decision review adapter. No server, no network, no AI. It writes only to a temporary folder.

Run from the ca-gen-explorer folder:
  python -I code-modernise/analysis/explorer/service/test_gate_routes.py

The route table is the real routes.json (read only). The people file and the workspace are made in a temporary folder:
a fictional slice "sx" with two rules (P0 and P1), a decision deck, a decision table, a policy position and a query plan.
The people are fictional too. They are not a proposal for the real roles, which a person must name in people.json.
"""
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from explorer_read import BadRequest, ExplorerRead  # noqa: E402
from review_items import PAGE, ReviewItems  # noqa: E402
from decision_reviews import DecisionReviews  # noqa: E402

SL = "sx"
results = []


def check(ok, label, detail=""):
    results.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + label + (f"  ({str(detail)[:300]})" if detail and not ok else ""))


def dump(path, doc):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(doc, f)


def workspace():
    tmp = tempfile.mkdtemp(prefix="explorer_gate_routes_")
    data = os.path.join(tmp, "analysis", "explorer", "data")
    dump(os.path.join(data, "slices.json"), {"slices": [{"id": SL, "title": "Test slice"}]})
    dump(os.path.join(data, SL, "system.json"), {"nodes": [], "rules": [
        {"id": "RULE-001", "name": "A P0 rule", "priority": "P0"}, {"id": "RULE-002", "name": "A P1 rule", "priority": "P1"}]})
    dump(os.path.join(data, SL, "decisions.json"), {"stages": [{"id": "s1", "records": [
        {"id": "DEC-s1-a-1", "kind": "decision", "title": "Allow it", "p0": True}]}]})
    tables(tmp, "r1")
    dump(os.path.join(data, SL, "policy.json"), {"positions": [{"id": "POL-001", "title": "Renewal notice", "revision": "p1"}]})
    dump(os.path.join(data, SL, "operations_plan.json"), {"plans": [{"id": f"OPS-{SL}", "revision": "o1"}]})
    people = os.path.join(tmp, "people.json")
    dump(people, {"people": {"Sam": ["SME"], "Sue": ["SME"], "Ann": ["Approver"], "Pat": ["Policy owner"],
                             "Dee": ["Data owner"], "Bea": []}})
    return tmp, people


def tables(tmp, rev):
    dump(os.path.join(tmp, "analysis", "explorer", "data", SL, "decision_tables.json"),
         {"tables": [{"id": "TBL-DEC-s1-a-1", "title": "Allow it", "revision": rev}]})


def vote(ri, target, actor, outcome="confirmed", reason="Because of s 12.", via=PAGE, kind="rule_review", fields=None):
    return ri.record_now(target, SL, actor, outcome, reason, via, kind, fields)


def errors(res):
    return " ".join(res[1].get("errors") or [])


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    tmp, people = workspace()
    try:
        ex = ExplorerRead(tmp)
        ri = ReviewItems(ex, os.path.join(HERE, "routes.json"), people)
        route = lambda kind, target: ri.open_item(target, SL, "Bea", PAGE, kind)[1]["item"]["route"]  # noqa: E731

        # 1. The routes: the first match wins
        check(route("rule_review", "RULE-001") == "rule-review-p0", "1 a P0 rule takes the SME group route")
        check(route("rule_review", "RULE-002") == "rule-review-default", "2 a P1 rule keeps the one-SME route")
        check(route("decision_review", "DEC-s1-a-1") == "decision-review-group", "3 a decision record takes the SME group route")
        check(route("approval", "TBL-DEC-s1-a-1") == "approval-table", "4 a TBL- target takes the approver route")
        check(route("approval", "POL-001") == "approval-policy", "5 a POL- target takes the policy owner route")
        check(route("approval", f"OPS-{SL}") == "approval-operations", "6 the OPS- query plan takes the data owner route")
        bad = ri.open_item("XYZ-1", SL, "Bea", PAGE, "approval")
        check(bad[0] == 400 and "no such approval target" in errors(bad), "7 an approval of an unknown target is refused", bad)

        # 2. page_only: an agent cannot vote
        r = vote(ri, "RULE-001", "Sam", via="MCP agent")
        check(r[0] == 400 and "explorer page only" in errors(r), "8 an MCP vote on a P0 rule is refused", r)
        r = vote(ri, "RULE-001", "Sam", via="Claude Code chat, explorer plugin review skill")
        check(r[0] == 400 and "explorer page only" in errors(r), "9 a plugin vote on a P0 rule is refused", r)
        r = vote(ri, "RULE-002", "Sam", reason="", via="MCP agent")
        check(r[0] == 200 and r[1]["state"] == "decided", "10 the one-SME route of a P1 rule is unchanged (MCP may vote)", r)
        for kind, target, who in (("decision_review", "DEC-s1-a-1", "Sam"), ("approval", "TBL-DEC-s1-a-1", "Ann"),
                                  ("approval", "POL-001", "Pat"), ("approval", f"OPS-{SL}", "Dee")):
            r = vote(ri, target, who, via="MCP agent", kind=kind)
            check(r[0] == 400 and "explorer page only" in errors(r), f"11 an MCP vote on {target} is refused", r)

        # 3. The group: 2 SMEs who agree, with a reason
        r = vote(ri, "RULE-001", "Sam", reason="")
        check(r[0] == 400 and "needs a reason" in errors(r), "12 a P0 vote with no reason is refused", r)
        r = vote(ri, "RULE-001", "Sam")
        check(r[0] == 200 and r[1]["state"] == "open" and r[1]["exported"] is None, "13 one SME is not a group: the item stays open", r)
        r = vote(ri, "RULE-001", "Sue")
        e = ri.current_entry(SL, "rule_review", "RULE-001")
        check(r[1]["state"] == "decided" and e["quorum"] == 2 and {v["person"] for v in e["voters"]} == {"Sam", "Sue"}
              and all(v["role"] == "SME" for v in e["voters"]), "14 two SMEs decide; the entry names both, with their role", e)
        words = json.dumps(e).lower()
        check("state" not in e and "approved" not in words and "sme-group" not in words,
              "15 the entry holds facts only: no state and no state words", e)

        # 4. Approvals: the role, the reason, and the revision of the target
        r = vote(ri, "TBL-DEC-s1-a-1", "Sam", kind="approval")
        check(r[0] == 400 and "role 'Approver'" in errors(r), "16 an SME cannot approve a table", r)
        r = vote(ri, "TBL-DEC-s1-a-1", "Ann", reason="", kind="approval")
        check(r[0] == 400 and "needs a reason" in errors(r), "17 an approval needs a reason (the reference)", r)
        r = vote(ri, "POL-001", "Ann", kind="approval")
        check(r[0] == 400 and "role 'Policy owner'" in errors(r), "18 an approver cannot approve a policy position", r)
        o = ri.open_item("TBL-DEC-s1-a-1", SL, "Bea", PAGE, "approval")[1]["item"]
        tables(tmp, "r22")  # another length too: the read cache keys on mtime and size
        d = ri.decide(o["id"], "approver", "confirmed", "Ref CAB-12", "Ann", SL, PAGE)
        check(d[0] == 400 and "changed after the item opened" in " ".join(d[1]["errors"]),
              "19 a vote on a table that changed after the item opened is refused", d)
        o2 = ri.open_item("TBL-DEC-s1-a-1", SL, "Bea", PAGE, "approval")
        items = ri.load_items(SL)[0]
        check(o2[1]["status"] == "opened" and items[o["id"]]["state"] == "lapsed" and o2[1]["item"]["target_revision"] == "r22",
              "20 a new item for the new revision; the item of the old one lapses", o2)
        r = vote(ri, "TBL-DEC-s1-a-1", "Ann", reason="Ref CAB-12", kind="approval")
        a = ri.current_entry(SL, "approval", "TBL-DEC-s1-a-1")
        check(r[1]["state"] == "decided" and a["verdict"] == "confirmed" and a["revision"] == "r22" and a["voters"][0]["role"] == "Approver"
              and os.path.basename(ri.export_path(SL, "approval")) == "APPROVALS.json",
              "21 the approval goes to APPROVALS.json with the revision of the target", a)

        # 5. The decision review adapter: the item path, a hit policy, page only
        dr = DecisionReviews(ri)
        try:
            dr.record(SL, "DEC-s1-a-1", "confirmed", "Fits s 12.", "Sam", hit_policy="UNIQUE", via="MCP agent")
            check(False, "22 the adapter refuses a vote that is not from a page")
        except BadRequest as e:
            check("explorer page only" in str(e), "22 the adapter refuses a vote that is not from a page", e)
        dr.record(SL, "DEC-s1-a-1", "confirmed", "Fits s 12.", "Sam", hit_policy="UNIQUE")
        st, body, change = dr.record(SL, "DEC-s1-a-1", "confirmed", "Fits s 12 too.", "Sue", hit_policy="UNIQUE")
        check(body["entry"]["agreed"] == {"hit_policy": "UNIQUE"} and change["itemType"] == "decision_review"
              and os.path.basename(dr.path(SL)) == "DECISION_REVIEWS.json",
              "23 the adapter writes DECISION_REVIEWS.json through the item path, with the agreed hit policy", body)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"\n{sum(results)} of {len(results)} checks passed")
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
