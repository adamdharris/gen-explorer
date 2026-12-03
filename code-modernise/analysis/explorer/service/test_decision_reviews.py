"""Test the decision review votes of the explorer service (decision_reviews.py, the REST adapter of decisions.html onto
the item path of review_items.py, route decision-review-group: 2 SMEs who agree, a reason, the explorer page only).

Run from the ca-gen-explorer folder (no running service needed), after build_decisions.py sample_orders:
  python -I code-modernise/analysis/explorer/service/test_decision_reviews.py

WARNING: this test must never write to the real analysis/<slice>/ files. The server reads the real built data, but its
overlay root (--overlay) is a temporary folder, so DECISION_REVIEWS.json goes there. The test checks the MD5 of the real
files before and after. The people file is the real one (read only).
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

os.environ["NO_PROXY"] = os.environ["no_proxy"] = "127.0.0.1,localhost"

import httpx

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from test_review_items import free_port  # noqa: E402

WS = os.path.normpath(os.path.join(HERE, "..", "..", ".."))
ANALYSIS = os.path.join(WS, "analysis")
SL = "sample_orders"
results = []


def check(ok, label, detail=""):
    results.append((bool(ok), label))
    print(("PASS " if ok else "FAIL ") + label + (f"  ({str(detail)[:300]})" if detail and not ok else ""))
    return ok


def md5(path):
    return hashlib.md5(open(path, "rb").read()).hexdigest() if os.path.exists(path) else None


def checks(base, overlay):
    deck = json.load(open(os.path.join(ANALYSIS, "explorer", "data", SL, "decisions.json"), encoding="utf-8"))
    recs = deck["stages"][0]["records"]
    decs = [r for r in recs if r["kind"] == "decision"]
    dec, dec2 = decs[0], decs[1]
    rej = next(r for r in recs if r["kind"] == "reject")
    path = os.path.join(overlay, SL, "DECISION_REVIEWS.json")
    items_log = os.path.join(overlay, SL, "review_items.log.jsonl")
    page = {"Origin": base}          # a page of the explorer sends an Origin header: via "explorer page"
    sme1, sme2 = "Credit SME", "Stock SME"
    with httpx.Client(base_url=base, timeout=20) as c:
        h = c.get("/api/health").json()
        check({"decision reviews", "approvals"} <= set(h.get("writes", [])), "1 health lists the decision review and approval writes", h)
        g = c.get("/api/decision-reviews", params={"slice_id": SL}).json()
        rt = g.get("route", {})
        check(g["reviews"] == {} and g["open"] == {} and sme1 in g["reviewers"] and "Business analyst" not in g["reviewers"]
              and rt.get("id") == "decision-review-group" and rt.get("quorum") == 2 and rt.get("reasonRequired")
              and rt.get("pageOnly") and "UNIQUE" in rt.get("fields", {}).get("hit_policy", []),
              "2 no votes yet; the reviewers are the SMEs; the route is the SME group route", g)
        put = lambda rid, headers=page, **b: c.put(f"/api/decision-reviews/{rid}", json={"slice_id": SL, **b}, headers=headers)
        why = {"note": "Matches s 42."}
        r = put(dec["id"], verdict="maybe", actor=sme1, **why)
        check(r.status_code == 400, "3 an unknown verdict is refused", r.text)
        r = put(dec["id"], verdict="confirmed", actor="Business analyst", **why)
        check(r.status_code == 400 and "SME role" in r.text, "4 a person without the SME role is refused", r.text)
        r = put("DEC-nothing", verdict="confirmed", actor=sme1, **why)
        check(r.status_code == 404, "5 a record that is not in the deck is refused", r.text)
        r = put(dec["id"], verdict="confirmed", actor=sme1, slice_id="../x", **why)
        check(r.status_code == 400, "6 an unknown slice is refused", r.text)
        r = put(dec["id"], headers={}, verdict="confirmed", actor=sme1, **why)
        check(r.status_code == 400 and "explorer page only" in r.text, "7 a call that is not from a page (an agent) is refused", r.text)
        r = put(dec["id"], verdict="confirmed", actor=sme1)
        check(r.status_code == 400 and "needs a reason" in r.text, "8 a vote with no reason is refused", r.text)
        r = put(dec["id"], verdict="confirmed", actor=sme1, hit_policy="BEST", **why)
        check(r.status_code == 400 and "hit_policy" in r.text, "9 an unknown hit policy is refused", r.text)
        check(not os.path.exists(path) and not os.path.exists(items_log), "10 a refused vote writes nothing")

        r = put(dec["id"], verdict="confirmed", actor=sme1, hit_policy="UNIQUE", **why)
        b = r.json()
        check(r.status_code == 200 and b["entry"] is None and b["state"] == "open" and len(b["open"]["votes"]) == 1
              and not os.path.exists(path), "11 one SME's vote is saved; the record is not decided, nothing in DECISION_REVIEWS.json", r.text)
        r = put(dec["id"], verdict="confirmed", actor=sme1, **why)
        check(r.status_code == 400 and "already decided" in r.text, "12 the same SME cannot vote twice", r.text)
        r = put(dec["id"], verdict="confirmed", actor=sme2, hit_policy="UNIQUE", note="Agree: s 42 settles it.")
        b = r.json()
        f = json.load(open(path, encoding="utf-8")) if os.path.exists(path) else {}
        e = f.get("reviews", {}).get(dec["id"], {})
        check(r.status_code == 200 and b["state"] == "decided" and e.get("verdict") == "confirmed" and e.get("quorum") == 2
              and e.get("route") == "decision-review-group" and e.get("agreed") == {"hit_policy": "UNIQUE"}
              and sorted(v["person"] for v in e.get("voters", [])) == sorted([sme1, sme2])
              and all(v["role"] == "SME" and v["via"] == "explorer page" for v in e["voters"])
              and e.get("title") == dec["title"] and "Matches s 42." in e.get("note", "") and "state" not in e,
              "13 two SMEs agree: DECISION_REVIEWS.json has the verdict, quorum, voters and agreed hit policy, and no state", f)

        r = put(rej["id"], verdict="wrong", actor=sme1, blind=True, note="The referee missed s 12.")
        b = r.json()
        check(r.status_code == 200 and b["entry"] is None and any("does not count" in x for x in b["effects"]),
              "14 a blind-sample vote is saved and marked, but does not count toward the quorum", r.text)
        r = put(rej["id"], verdict="wrong", actor=sme2, note="Agree with the blind vote.")
        e = json.load(open(path, encoding="utf-8"))["reviews"].get(rej["id"], {})
        check(r.status_code == 200 and r.json()["state"] == "no_consensus" and e.get("verdict") == "discuss",
              "15 with the blind vote not counted, the group has no 2 the same: discuss", e)

        put(dec2["id"], verdict="confirmed", actor=sme1, hit_policy="FIRST", **why)
        r = put(dec2["id"], verdict="confirmed", actor=sme2, hit_policy="UNIQUE", **why)
        e = json.load(open(path, encoding="utf-8"))["reviews"].get(dec2["id"], {})
        check(e.get("verdict") == "confirmed" and "agreed" not in e, "16 two hit policies: confirmed, with no agreed hit policy", e)
        log = [json.loads(x) for x in open(os.path.join(overlay, SL, "DECISION_REVIEWS.log.jsonl"), encoding="utf-8")]
        check(len(log) == 3 and all(x["replaced"] is None for x in log), "17 the log has one line for each decided record", log)
        r = put(dec["id"], verdict="discuss", actor=sme1, **why)
        b = r.json()
        check(r.status_code == 200 and b["item"].endswith("-2") and b["entry"] is None,
              "18 a new vote on a decided record opens a new item; the verdict stays until it is decided", r.text)
        g = c.get("/api/decision-reviews", params={"slice_id": SL}).json()
        check(len(g["reviews"]) == 3 and g["reviews"][dec["id"]]["verdict"] == "confirmed" and list(g["open"]) == [dec["id"]],
              "19 the read gives the decided verdicts and the open votes", g)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    watched = [os.path.join(ANALYSIS, SL, f) for f in ("DECISION_REVIEWS.json", "DECISION_REVIEWS.log.jsonl", "review_items.log.jsonl", "decisions.json")]
    before = {p: md5(p) for p in watched}
    overlay = tempfile.mkdtemp(prefix="explorer_decision_reviews_")
    port = free_port()
    base = f"http://localhost:{port}"
    proc = subprocess.Popen([sys.executable, "-I", os.path.join(HERE, "server.py"), "--port", str(port), "--workspace", WS,
                             "--overlay", overlay], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    try:
        with httpx.Client(timeout=2) as c:
            for _ in range(150):
                try:
                    if c.get(f"{base}/api/health").status_code == 200:
                        break
                except httpx.TransportError:
                    time.sleep(0.2)
        checks(base, overlay)
    finally:
        proc.terminate()
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()
        shutil.rmtree(overlay, ignore_errors=True)
    after = {p: md5(p) for p in watched}
    check(before == after, "20 the real files did not change (MD5)", {p: (before[p], after[p]) for p in watched if before[p] != after[p]})
    passed = sum(ok for ok, _ in results)
    print(f"\n{passed} of {len(results)} checks passed.")
    sys.exit(0 if passed == len(results) else 1)


if __name__ == "__main__":
    main()
