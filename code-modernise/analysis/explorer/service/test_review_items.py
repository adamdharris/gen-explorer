"""Test the explorer service, Phase 2: rule review items on the one-SME route (rule-review-default), and the P0 group
route (rule-review-p0: 2 SMEs, a reason, the explorer page only, so an agent and the plugin script cannot vote).

Run from the ca-gen-explorer folder (no running service needed):
  python -I code-modernise/analysis/explorer/service/test_review_items.py

WARNING: this test must never write to the real analysis/<slice>/ files. It makes a temporary copy of a workspace
(sample_orders only), sets EXPLORER_OVERLAY_ROOT to the copy, and starts its own server on a free port. It checks the MD5 of
the real review files before and after. The route table and the people file are the real ones (read only).

The checks come from the spike 2 tests (.scratch/mcp_spike2/route_test.py and client_test.py), for a one-step route:
open, open again, queues, refused votes, dry run with effects, mismatch, confirm, repeat confirm, export format,
the RULE_REVIEWS.md rewrite, a plugin write after a dry run (conflict), history, review_changes and the live events.
"""
import asyncio
import hashlib
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time

os.environ["NO_PROXY"] = os.environ["no_proxy"] = "127.0.0.1,localhost"

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

HERE = os.path.dirname(os.path.abspath(__file__))
WS = os.path.normpath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, os.path.dirname(HERE))
from paths import ANALYSIS  # noqa: E402  the workspace analysis folder, or inputs/analysis in a clone (paths.py)
DATA = os.path.join(os.path.dirname(HERE), "data")
PLUGIN = os.path.normpath(os.path.join(WS, "..", "scripts", "record_review.py"))
SL = "sample_orders"
# P1 rules on the one-SME route. The temp copy gives 006 and 007 the bulk "discuss" entries of RULE-001 and RULE-002 (every
# real MM verdict is on a P0 rule); 008 has no entry. P0 is RULE-001, on the group route.
RULES = ("RULE-006", "RULE-007", "RULE-008")
P0 = "RULE-001"

results = []


def check(ok, label, detail=""):
    results.append((bool(ok), label))
    print(("PASS " if ok else "FAIL ") + label + (f"  ({str(detail)[:300]})" if detail and not ok else ""))
    return ok


def md5(path):
    return hashlib.md5(open(path, "rb").read()).hexdigest() if os.path.exists(path) else None


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def lines(path):
    return sum(1 for _ in open(path, encoding="utf-8")) if os.path.exists(path) else 0


def real_files():
    """Every real review file of every slice, and the item logs (which must not appear)."""
    out = []
    for name in sorted(os.listdir(ANALYSIS)):
        folder = os.path.join(ANALYSIS, name)
        if os.path.isdir(folder) and name != "explorer":
            out += [os.path.join(folder, f) for f in ("RULE_REVIEWS.json", "RULE_REVIEWS.md", "RULE_REVIEWS.log.jsonl",
                                                       "review_items.log.jsonl")]
    return out


def make_workspace():
    tmp = tempfile.mkdtemp(prefix="explorer_service_items_")
    data = os.path.join(tmp, "analysis", "explorer", "data", SL)
    os.makedirs(os.path.join(data, "blocks"))
    for f in ("system.json", "rules_index.json"):
        if os.path.exists(os.path.join(DATA, SL, f)):
            shutil.copy(os.path.join(DATA, SL, f), data)
    sy = load(os.path.join(DATA, SL, "system.json"))
    for r in sy["rules"]:
        if r["id"] in RULES + (P0,):
            for ref in r.get("refs", []):
                src = os.path.join(DATA, SL, "blocks", f"{ref['block']}.json")
                if os.path.exists(src):
                    shutil.copy(src, os.path.join(data, "blocks"))
    sl = load(os.path.join(DATA, "slices.json"))
    sl["slices"] = [x for x in sl["slices"] if x["id"] == SL]
    json.dump(sl, open(os.path.join(tmp, "analysis", "explorer", "data", "slices.json"), "w", encoding="utf-8"))
    # The plugin record_review.py finds the service module in the workspace, so the copy gets the service files.
    os.makedirs(os.path.join(tmp, "analysis", "explorer", "service"))
    for f in ("explorer_read.py", "review_items.py", "routes.json", "people.json"):
        shutil.copy(os.path.join(HERE, f), os.path.join(tmp, "analysis", "explorer", "service"))
    overlay = os.path.join(tmp, "analysis", SL)
    os.makedirs(overlay)
    shutil.copy(os.path.join(ANALYSIS, SL, "RULE_REVIEWS.json"), overlay)
    rv = load(os.path.join(overlay, "RULE_REVIEWS.json"))
    names = {r["id"]: r["name"] for r in sy["rules"]}
    for src, dst in (("RULE-001", "RULE-006"), ("RULE-002", "RULE-007")):
        rv["reviews"][dst] = {**rv["reviews"][src], "title": names[dst]}
    json.dump(rv, open(os.path.join(overlay, "RULE_REVIEWS.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    return tmp


def free_port():
    for p in range(8797, 8899):
        ok = True
        for fam, h in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
            sk = socket.socket(fam, socket.SOCK_STREAM)
            try:
                sk.bind((h, p))
            except OSError:
                ok = False
            finally:
                sk.close()
        if ok:
            return p
    raise RuntimeError("no free port")


def body(result):
    return json.loads(result.content[0].text)


async def listen(base, seen, ready):
    async with httpx.AsyncClient(timeout=None, trust_env=False) as c:
        async with c.stream("GET", f"{base}/api/events") as r:
            event = None
            async for line in r.aiter_lines():
                if line.startswith("event:"):
                    event = line[6:].strip()
                    if event == "hello":
                        ready.set()
                elif line.startswith("data:") and event == "changed":
                    seen.append(json.loads(line[5:]))


async def checks(base, tmp, port):
    overlay = os.path.join(tmp, "analysis", SL)
    rv_path, md_path = os.path.join(overlay, "RULE_REVIEWS.json"), os.path.join(overlay, "RULE_REVIEWS.md")
    items_log, rv_log = os.path.join(overlay, "review_items.log.jsonl"), os.path.join(overlay, "RULE_REVIEWS.log.jsonl")
    original = load(rv_path)["reviews"]
    seen, ready = [], asyncio.Event()
    listener = asyncio.create_task(listen(base, seen, ready))
    await asyncio.wait_for(ready.wait(), 10)

    async with httpx.AsyncClient(base_url=base, timeout=60, trust_env=False) as rest, \
            streamablehttp_client(f"{base}/mcp-app/mcp") as (rd, wr, _), ClientSession(rd, wr) as s:
        await s.initialize()

        async def mcp(tool, **kw):
            return body(await s.call_tool(tool, kw))

        h = (await rest.get("/api/health")).json()
        check(h.get("phase") == 2 and os.path.normcase(h["overlay"]) == os.path.normcase(os.path.join(tmp, "analysis"))
              and h.get("routesVersion"), "1 health: phase 2, overlay from EXPLORER_OVERLAY_ROOT (the temp copy)", h)
        tools = {t.name: t.description or "" for t in (await s.list_tools()).tools}
        need = {"open_review_item", "decide_step", "get_item", "my_queue", "review_changes"}
        check(need <= set(tools) and not any("record" in t for t in tools),
              "2 MCP lists the item tools; no direct record_rule_review", sorted(tools))
        check(all("never decides for a person" in tools[t] for t in ("open_review_item", "decide_step", "my_queue")),
              "3 tool text: the agent never decides for a person")

        # --- open, open again, refusals of open
        o = await mcp("open_review_item", rule_id="RULE-006", actor="Business analyst")
        iid = (o.get("item") or {}).get("id")
        it = o.get("item") or {}
        check(o.get("status") == "opened" and it.get("route") == "rule-review-default" and len(it.get("steps", [])) == 1
              and it.get("route_version") == h.get("routesVersion")
              and (it.get("review_before", {}).get("entry") or {}).get("verdict") == "discuss",
              "4 open RULE-006: one-SME route, route version, before = the bulk discuss entry", o)
        o2 = await mcp("open_review_item", rule_id="RULE-006", actor="Credit SME")
        check(o2.get("status") == "exists" and o2["item"]["id"] == iid, "5 open again: the same open item", o2)
        bad1 = await mcp("open_review_item", rule_id="RULE-99999", actor="Business analyst")
        bad2 = (await rest.post("/api/items", json={"rule_id": "RULE-006", "actor": " "}))
        check(bad1.get("status") == "invalid" and bad2.status_code == 400, "6 open: unknown rule and no actor refused",
              [bad1, bad2.text])

        # --- queues
        q1 = await mcp("my_queue", actor="Stock SME")
        q2 = (await rest.get("/api/queue", params={"actor": "Business analyst"})).json()
        check(any(x["item"] == iid and x["step"] == "sme" for x in q1["items"]) and not q2["items"],
              "7 queues: the SME sees the item, a person with no role does not", [q1, q2])

        # --- refused votes
        a = {"item_id": iid, "step_id": "sme", "outcome": "confirmed", "reason": "Matches the credit policy table",
             "actor": "Stock SME"}
        r = await mcp("decide_step", **{**a, "actor": "Business analyst"})
        check(r.get("status") == "invalid" and "role" in " ".join(r["errors"]), "8 refused: person with no role", r)
        r = await mcp("decide_step", **{**a, "step_id": "group"})
        check(r.get("status") == "invalid" and "not the current step" in " ".join(r["errors"]), "9 refused: wrong step", r)
        r = await mcp("decide_step", **{**a, "outcome": "approved"})
        check(r.get("status") == "invalid" and "outcome" in " ".join(r["errors"]), "10 refused: bad outcome", r)
        r = await mcp("decide_step", **{**a, "confirm_token": "no-such-token"})
        check(r.get("status") == "unknown_token", "11 refused: unknown confirm token", r)

        # --- dry run, mismatch, confirm, repeat
        m0, n0 = md5(rv_path), lines(items_log)
        d = await mcp("decide_step", **a)
        check(d.get("status") == "dry_run" and any("item decided" in e for e in d.get("effects", []))
              and (d.get("before") or {}).get("verdict") == "discuss" and (d.get("after") or {}).get("verdict") == "confirmed"
              and md5(rv_path) == m0 and lines(items_log) == n0,
              "12 dry run: effects, before and after; nothing written", d)
        mm = await mcp("decide_step", **{**a, "outcome": "wrong", "confirm_token": d.get("confirm_token", "")})
        check(mm.get("status") == "mismatch" and md5(rv_path) == m0, "13 confirm with a changed outcome: mismatch", mm)
        c = await mcp("decide_step", **a, confirm_token=d.get("confirm_token", ""))
        ex = c.get("exported") or {}
        check(c.get("status") == "written" and c.get("state") == "decided" and ex.get("verdict") == "confirmed"
              and ex.get("reviewer") == "Stock SME" and c.get("listenersReached", 0) >= 1,
              "14 confirm: written, item decided, verdict exported", c)
        n1, m1 = lines(items_log), md5(rv_path)
        c2 = await mcp("decide_step", **a, confirm_token=d.get("confirm_token", ""))
        check(c2.get("repeat") is True and c2.get("status") == "written" and lines(items_log) == n1 and md5(rv_path) == m1,
              "15 repeat confirm: the first result, no second write", c2)
        r = await mcp("decide_step", **a)
        check(r.get("status") == "invalid" and "decided" in " ".join(r["errors"]),
              "16 refused: the same person again (the item is decided)", r)

        # --- export format, log line, .md rewrite
        rv = load(rv_path)
        e1 = rv["reviews"].get("RULE-006", {})
        others_same = all(rv["reviews"].get(k) == v for k, v in original.items() if k != "RULE-006")
        check(rv.get("system") == SL and rv.get("version") == 1 and set(e1) >= {"verdict", "at", "title", "reviewer", "via"}
              and e1["verdict"] == "confirmed" and e1.get("note") == a["reason"] and e1.get("item") == iid
              and others_same and len(rv["reviews"]) == len(original),
              "17 RULE_REVIEWS.json: /modernize-review format; only RULE-006 changed", e1)
        last = json.loads(open(rv_log, encoding="utf-8").read().splitlines()[-1]) if os.path.exists(rv_log) else {}
        check(last.get("rule") == "RULE-006" and last.get("verdict") == "confirmed" and last.get("replaced") == original["RULE-006"]
              and last.get("reviewer") == "Stock SME",
              "18 RULE_REVIEWS.log.jsonl: plugin format, replaced = the bulk entry", last)
        md = open(md_path, encoding="utf-8").read()
        check(md.startswith(f"# Rule reviews — {SL}") and "| RULE-006 | Right |" in md and "1 right," in md
              and md.count("\n| RULE-") == len(rv["reviews"]), "19 RULE_REVIEWS.md rewritten in the plugin format", md[:300])

        # --- the read tools show the new verdict at once
        gr = await mcp("get_rule", rule_id="RULE-006")
        rr = (await rest.get("/api/rules/RULE-006")).json()
        rq = await mcp("review_queue", unreviewed=True, priority="P0", limit=500)
        check((gr.get("review") or {}).get("verdict") == "confirmed" and (rr.get("review") or {}).get("verdict") == "confirmed"
              and not any(x["id"] == "RULE-006" for x in rq.get("rules", [])),
              "20 reads show the new verdict at once (get_rule MCP and REST, review_queue)", [gr.get("review"), rr.get("review")])

        # --- conflict: a plugin write after a dry run. The plugin script runs in its own process, through the same
        # module, and decides the open item. The service confirm then gives conflict.
        o = (await rest.post("/api/items", json={"rule_id": "RULE-007", "actor": "Business analyst"})).json()
        iid2 = o["item"]["id"]
        b = {"step_id": "sme", "outcome": "wrong", "reason": "Old band table", "actor": "Credit SME"}
        d = (await rest.post(f"/api/items/{iid2}/decide", json=b)).json()
        n2 = lines(items_log)
        p = subprocess.run([sys.executable, "-I", PLUGIN, "--workspace", tmp, SL, "--reviewer", "Stock SME",
                            json.dumps({"RULE-007": {"verdict": "discuss", "note": "Plugin write in the test"}})],
                           capture_output=True, text=True, timeout=60)
        cf = await rest.post(f"/api/items/{iid2}/decide", json={**b, "confirm_token": d.get("confirm_token", "")})
        cur = load(rv_path)["reviews"].get("RULE-007", {})
        check(p.returncode == 0 and cf.status_code == 409 and cf.json().get("status") == "conflict"
              and cur.get("reviewer") == "Stock SME" and cur.get("item") == iid2 and lines(items_log) == n2 + 1,
              "21 plugin write after a dry run: 409 conflict, nothing written", [p.stdout, p.stderr, cf.text])
        page = {"Origin": base}       # a write from a page of the explorer has an Origin header: via "explorer page"
        o = (await rest.post("/api/items", json={"rule_id": "RULE-007", "actor": "Credit SME"}, headers=page)).json()
        iid2b = o["item"]["id"]
        d = (await rest.post(f"/api/items/{iid2b}/decide", json=b, headers=page)).json()
        c = (await rest.post(f"/api/items/{iid2b}/decide", json={**b, "confirm_token": d.get("confirm_token", "")},
                             headers=page)).json()
        e2 = load(rv_path)["reviews"].get("RULE-007", {})
        check(iid2b != iid2 and c.get("status") == "written" and "plugin" in (c.get("before") or {}).get("via", "")
              and e2.get("verdict") == "wrong" and "explorer page" in e2.get("via", ""),
              "22 a new item by REST: written, before = the plugin entry, via explorer page", c)

        # --- a rule with no review entry
        o = await mcp("open_review_item", rule_id="RULE-008", actor="Business analyst")
        iid3 = o["item"]["id"]
        x = {"item_id": iid3, "step_id": "sme", "outcome": "discuss", "actor": "Stock SME"}
        d = await mcp("decide_step", **x)
        c = await mcp("decide_step", **x, confirm_token=d.get("confirm_token", ""))
        check(o["item"]["review_before"]["entry"] is None and d.get("before") is None and c.get("state") == "decided"
              and load(rv_path)["reviews"].get("RULE-008", {}).get("verdict") == "discuss",
              "23 rule with no entry: before is none; no reason needed on this route", c)

        # --- history and review_changes
        g = await mcp("get_item", item_id=iid)
        gr2 = (await rest.get(f"/api/items/{iid}")).json()
        hist = [(e["event"], e["actor"], e["via"], e.get("step"), e.get("outcome"), e.get("state_before"), e.get("state_after"))
                for e in g.get("history", [])]
        check(hist == [("opened", "Business analyst", "MCP agent", None, None, None, "open"),
                       ("vote", "Stock SME", "MCP agent", "sme", "confirmed", "open", "decided")]
              and g == gr2 and g["item"]["state"] == "decided", "24 history: opened and one vote, MCP = REST", hist)
        ch = await mcp("review_changes", since_seq=0)
        ch_rest = (await rest.get("/api/review-changes", params={"since_seq": 0})).json()
        tail = await mcp("review_changes", since_seq=ch["last_seq"] - 2)
        votes = [e for e in ch["events"] if e["event"] == "vote"]
        check(len(ch["events"]) == 8 and len(votes) == 4 and ch == ch_rest and len(tail["events"]) == 2
              and all(e["review_after"] for e in votes) and votes[0]["review_before"] == original["RULE-006"]
              and sum("plugin" in e["via"] for e in votes) == 1,
              "25 review_changes: 4 opened and 4 votes (1 by the plugin), since_seq works, MCP = REST", ch)
        # --- the P0 group route: page only, a reason, 2 SMEs who agree
        o = await mcp("open_review_item", rule_id=P0, actor="Business analyst")
        ip = o["item"]["id"]
        st = o["item"]["steps"][0]
        check(o["item"]["route"] == "rule-review-p0" and st["quorum"] == 2 and st.get("page_only") and st.get("reason_required"),
              "25a a P0 rule opens on the group route (quorum 2, reason, page only)", o)
        v = {"step_id": "sme-group", "outcome": "confirmed", "reason": "Matches the credit policy table", "actor": "Stock SME"}
        r = await mcp("decide_step", item_id=ip, **v)
        r2 = (await rest.post(f"/api/items/{ip}/decide", json=v)).json()
        check(r.get("status") == "invalid" and "explorer page only" in " ".join(r["errors"])
              and r2.get("status") == "invalid" and "explorer page only" in " ".join(r2["errors"]),
              "25b refused: an MCP agent, and a REST call with no Origin, cannot vote on a page-only step", [r, r2])
        r = (await rest.post(f"/api/items/{ip}/decide", json={**v, "reason": ""}, headers=page)).json()
        check(r.get("status") == "invalid" and "needs a reason" in " ".join(r["errors"]), "25c refused: no reason", r)
        d = (await rest.post(f"/api/items/{ip}/decide", json=v, headers=page)).json()
        c = (await rest.post(f"/api/items/{ip}/decide", json={**v, "confirm_token": d.get("confirm_token", "")}, headers=page)).json()
        check(c.get("status") == "written" and c.get("state") == "open" and c.get("exported") is None
              and load(rv_path)["reviews"][P0] == original[P0], "25d one SME: the vote is saved, the rule is not decided", c)
        p = subprocess.run([sys.executable, "-I", PLUGIN, "--workspace", tmp, SL, "--reviewer", "Credit SME",
                            json.dumps({P0: {"verdict": "confirmed", "note": "Plugin vote in the test"}})],
                           capture_output=True, text=True, timeout=60)
        check(p.returncode != 0 and "explorer page only" in p.stderr + p.stdout, "25e refused: the plugin script cannot vote on it",
              [p.stdout, p.stderr])
        v2 = {**v, "actor": "Credit SME", "reason": "Same as the credit table of 2025"}
        d = (await rest.post(f"/api/items/{ip}/decide", json=v2, headers=page)).json()
        c = (await rest.post(f"/api/items/{ip}/decide", json={**v2, "confirm_token": d.get("confirm_token", "")}, headers=page)).json()
        e0 = load(rv_path)["reviews"].get(P0, {})
        check(c.get("state") == "decided" and e0.get("verdict") == "confirmed" and e0.get("quorum") == 2
              and e0.get("route") == "rule-review-p0" and "state" not in e0
              and sorted((x["person"], x["role"], x["via"]) for x in e0.get("voters", [])) ==
              [("Credit SME", "SME", "explorer page"), ("Stock SME", "SME", "explorer page")],
              "25f two SMEs: decided; the entry has the route, the quorum and the voters, and no state", e0)

        q = await mcp("my_queue", actor="Stock SME")
        check(not q["items"], "26 queue is empty after the decisions", q)
        r = await rest.post("/api/items", json={"rule_id": "RULE-004", "actor": "x"}, headers={"Origin": "http://evil.example"})
        check(r.status_code == 403, "27 a write with a bad Origin: 403", r.status_code)

    await asyncio.sleep(0.5)
    listener.cancel()
    kinds = [(e.get("event"), e.get("item"), e.get("state")) for e in seen]
    # The plugin vote ran in another process, so it sends no live event. The reads show it at once.
    check(len(seen) == 10 and sum(e.get("event") == "vote" for e in seen) == 5 and all(e.get("type") == "changed" for e in seen)
          and [e["seq"] for e in seen] == sorted(e["seq"] for e in seen),
          "28 live events: 10 'changed' events from the service (5 opened, 5 votes), in order", kinds)


def main():
    watched = real_files()
    before = {p: md5(p) for p in watched}
    tmp = make_workspace()
    overlay_root = os.path.join(tmp, "analysis")
    assert not os.path.normcase(os.path.realpath(overlay_root)).startswith(os.path.normcase(os.path.realpath(WS))), overlay_root
    port = free_port()
    env = {**os.environ, "EXPLORER_OVERLAY_ROOT": overlay_root}
    # The server log goes to a file: the MCP library logs each call, and a full pipe would block the server.
    errlog = os.path.join(tmp, "server.err.log")
    errf = open(errlog, "w", encoding="utf-8")
    proc = subprocess.Popen([sys.executable, "-I", os.path.join(HERE, "server.py"), "--port", str(port), "--workspace", tmp],
                            env=env, stdout=subprocess.DEVNULL, stderr=errf)
    base = f"http://localhost:{port}"
    try:
        with httpx.Client(timeout=10, trust_env=False) as c:
            for _ in range(150):
                try:
                    if c.get(f"{base}/api/health").status_code == 200:
                        break
                except httpx.TransportError:
                    time.sleep(0.2)
        asyncio.run(checks(base, tmp, port))
    finally:
        proc.terminate()
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()
        errf.close()
        err = open(errlog, encoding="utf-8", errors="replace").read()
        shutil.rmtree(tmp, ignore_errors=True)
    check(proc.poll() is not None, "29 the test server is stopped")
    after = {p: md5(p) for p in watched}
    check(before == after, "30 the real review files did not change (MD5), and no real review_items.log.jsonl",
          {p: (before[p], after[p]) for p in watched if before[p] != after[p]})
    passed = sum(ok for ok, _ in results)
    print(f"\n{passed} of {len(results)} checks passed.")
    if passed != len(results) and err.strip():
        print("Server stderr (last 2000 characters):\n" + err[-2000:])
    sys.exit(0 if passed == len(results) else 1)


if __name__ == "__main__":
    main()
