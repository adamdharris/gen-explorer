"""Test the explorer service, Phase 1 (reads). It writes nothing to data/ or analysis/<slice>/.
The Phase 2 review item writes have their own test on a temporary workspace: test_review_items.py.

Start the service first (launch entry "explorer-service"), then run from the ca-gen-explorer folder:
  python -I code-modernise/analysis/explorer/service/test_reads.py --base http://localhost:8796

Checks:
  1. For every rule and block of every slice, the MCP tool, the REST route and the page JSON
     (the files that the pages load) give the same answer.
  2. search, review_queue, status: MCP and REST give the same answer, and the counts match the page JSON.
  3. open_view sends the "open" command on /api/events.
  4. GET /api/health gives the workspace and the built time of each slice.
  5. A bad Host gives 421 or 403. A bad Origin gives 403. A text/plain POST gives 422.
  6. Reload: a second server runs on a temporary copy of system.json. A changed file and a changed mtime each make a
     reload, with no restart. The real data/ is not touched.
The MD5 hashes of the real system.json and RULE_REVIEWS.json files must be the same before and after.
"""
import argparse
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
DATA = os.path.join(WS, "analysis", "explorer", "data")
HEAVY = ("lines", "tree", "views")

ap = argparse.ArgumentParser()
ap.add_argument("--base", default="http://localhost:8796")
a = ap.parse_args()
BASE = a.base.rstrip("/")
PORT = int(BASE.rsplit(":", 1)[1])

results = []        # (ok, label, detail)
unmatched = []      # page JSON that the tools could not match


def check(ok, label, detail=""):
    results.append((bool(ok), label, detail))
    print(("PASS " if ok else "FAIL ") + label + (f"  ({detail})" if detail and not ok else ""))
    return ok


def load(*parts):
    with open(os.path.join(*parts), encoding="utf-8") as f:
        return json.load(f)


def md5(path):
    return hashlib.md5(open(path, "rb").read()).hexdigest() if os.path.exists(path) else None


def norm(x):
    return json.loads(json.dumps(x))


def body(result):
    return json.loads(result.content[0].text)


# ---------------------------------------------------------------- page JSON, read straight from the files

# Every built slice of data/slices.json (slices.py), so a new slice is tested with no edit here.
SLICE_IDS = [x["id"] for x in load(DATA, "slices.json")["slices"]]
page = {}
for sl in SLICE_IDS:
    sy = load(DATA, sl, "system.json")
    rv_path = os.path.join(WS, "analysis", sl, "RULE_REVIEWS.json")
    ri_path = os.path.join(DATA, sl, "rules_index.json")
    page[sl] = {"system": sy, "nodes": {n["id"]: n for n in sy["nodes"]}, "rules": {r["id"]: r for r in sy["rules"]},
                "reviews": load(rv_path)["reviews"] if os.path.exists(rv_path) else {},
                "index": {c["id"]: c for c in load(ri_path)["cards"]} if os.path.exists(ri_path) else {}}


def has_block(sl, bid):
    return os.path.exists(os.path.join(DATA, sl, "blocks", f"{bid}.json"))


def page_card(sl, rid):
    meta = page[sl]["rules"][rid]
    refs = meta.get("refs") or []
    main = next((x["block"] for x in refs if x.get("primary")), refs[0]["block"] if refs else None)
    for bid in [main] + [x["block"] for x in refs if x["block"] != main]:
        if bid and has_block(sl, bid):
            card = next((r for r in load(DATA, sl, "blocks", f"{bid}.json")["rules"] if r["id"] == rid), None)
            if card:
                return bid, card
    return main, None


def pick(seq, positions):
    return [seq[p] for p in positions]


def samples():
    out = []
    for sl in SLICE_IDS:
        rules = sorted(page[sl]["rules"], key=lambda r: int(r.split("-")[1]))
        blocks = [n for n in page[sl]["nodes"] if has_block(sl, n)]
        out += [(sl, "rule", r) for r in rules]
        out += [(sl, "block", b) for b in blocks]
    return out


def meta_ok(sl, ans, label):
    good = ans.get("slice") == sl and ans.get("built") == page[sl]["system"].get("built") and ans.get("sourceFiles")
    if not good:
        unmatched.append(f"{label}: slice, built or sourceFiles")
    return good


def expect_review(entry):
    return {"verdict": None, "label": "Not reviewed"} if not entry else entry


def compare_rule(sl, rid, m, r):
    label = f"{sl} rule {rid}"
    bad = []
    if m != r:
        bad.append("MCP and REST differ")
    bid, card = page_card(sl, rid)
    if m.get("card") != norm(card):
        bad.append(f"card differs from blocks/{bid}.json")
    if m.get("mainBlock") != bid:
        bad.append("main block")
    if m.get("summary") != norm(page[sl]["rules"][rid]):
        bad.append("summary differs from system.json rules")
    live = {k: v for k, v in (m.get("review") or {}).items() if k != "label"} if (m.get("review") or {}).get("verdict") else None
    if (live or None) != (norm(page[sl]["reviews"].get(rid)) or None):
        bad.append("review differs from RULE_REVIEWS.json")
    if m.get("links") != norm((page[sl]["index"].get(rid) or {}).get("links", [])):
        bad.append("links differ from rules_index.json")
    if not meta_ok(sl, m, label):
        bad.append("meta")
    unmatched.extend(f"{label}: {b}" for b in bad)
    check(not bad, f"{label}: MCP = REST = page JSON", "; ".join(bad))


def compare_block(sl, bid, m, r, slim):
    label = f"{sl} block {bid}"
    bad = []
    if m != r:
        bad.append("MCP and REST differ")
    file = norm(load(DATA, sl, "blocks", f"{bid}.json"))
    if m.get("block") != file:
        bad.append(f"block differs from blocks/{bid}.json")
    if slim.get("block") != {k: v for k, v in file.items() if k not in HEAVY}:
        bad.append("default answer differs from the page JSON without lines, tree, views")
    if m.get("node") != norm(page[sl]["nodes"][bid]):
        bad.append("node differs from system.json nodes")
    want = {x["id"]: expect_review(page[sl]["reviews"].get(x["id"])) for x in file.get("rules", [])}
    got = {k: ({kk: vv for kk, vv in v.items() if kk != "label"} if v.get("verdict") else v) for k, v in m.get("ruleReviews", {}).items()}
    if got != norm(want):
        bad.append("rule reviews differ from RULE_REVIEWS.json")
    if not meta_ok(sl, m, label):
        bad.append("meta")
    unmatched.extend(f"{label}: {b}" for b in bad)
    check(not bad, f"{label}: MCP = REST = page JSON", "; ".join(bad))


# ---------------------------------------------------------------- the checks against the running service

async def listen(seen, ready):
    async with httpx.AsyncClient(timeout=None, trust_env=False) as c:
        async with c.stream("GET", f"{BASE}/api/events") as r:
            event = None
            async for line in r.aiter_lines():
                if line.startswith("event:"):
                    event = line[6:].strip()
                    if event == "hello":
                        ready.set()
                elif line.startswith("data:") and event == "command":
                    seen.append(json.loads(line[5:]))


async def main_checks():
    async with httpx.AsyncClient(base_url=BASE, timeout=60, trust_env=False) as http, \
            streamablehttp_client(f"{BASE}/mcp-app/mcp") as (rd, wr, _), ClientSession(rd, wr) as mcp:
        await mcp.initialize()
        tools = {t.name for t in (await mcp.list_tools()).tools}
        need = {"search", "get_rule", "get_block", "review_queue", "open_view"}
        check(need <= tools, "MCP lists the P1 tools", f"missing {need - tools}")
        # Phase 2 adds the review item tools (tested in test_review_items.py). No other write tool, and no direct
        # record_rule_review: a verdict comes from a decided item only.
        writes = {"open_review_item", "decide_step"}
        check(not any(w in t for t in tools - writes for w in ("record", "decide", "write")),
              "MCP has no write tools other than the review item tools", str(tools))

        async def tool(name, **kw):
            return body(await mcp.call_tool(name, kw))

        # 1. 20 sample IDs
        s = samples()
        check(len(s) > 0 and all(x[0] in page for x in s),
              "every rule and block of every slice", str(len(s)))
        for sl, kind, i in s:
            if kind == "rule":
                m = await tool("get_rule", rule_id=i, slice_id=sl)
                r = (await http.get(f"/api/rules/{i}", params={"slice_id": sl})).json()
                compare_rule(sl, i, m, r)
            else:
                m = await tool("get_block", block_id=i, slice_id=sl, full=True)
                r = (await http.get(f"/api/blocks/{i}", params={"slice_id": sl, "full": "true"})).json()
                slim = (await http.get(f"/api/blocks/{i}", params={"slice_id": sl})).json()
                compare_block(sl, i, m, r, slim)

        # Not found and bad slice
        r = await http.get("/api/rules/RULE-99999")
        check(r.status_code == 404 and "error" in await tool("get_rule", rule_id="RULE-99999"), "Unknown rule: 404 and an error")
        r = await http.get("/api/blocks/..%2F..%2Fslices", params={"slice_id": "sample_orders"})
        check(r.status_code == 404, "Block ID with a path gives 404", str(r.status_code))
        r = await http.get("/api/rules/RULE-001", params={"slice_id": "nope"})
        check(r.status_code == 400, "Unknown slice: 400", str(r.status_code))

        # 2. search, review_queue, status
        m = await tool("search", text="order")
        r = (await http.get("/api/search", params={"text": "order"})).json()
        want = 0
        for n in page["sample_orders"]["system"]["nodes"]:
            b = n.get("business") or {}
            want += "order" in " ".join([n["name"], n["id"], b.get("businessName", ""), b.get("summary", ""),
                                        " ".join(b.get("searchWords", []))]).lower()
        check(m == r and m["blocksFound"] == want and any(x["id"] == "ORD_ADD_ORDER-TR" for x in m["blocks"]),
              "search 'order': MCP = REST, block count = page JSON", f"{m.get('blocksFound')} vs {want}")
        m = await tool("search", text="credit limit", slice_id="sample_orders")
        check(m["slice"] == "sample_orders" and m["rulesFound"] > 0, "search in sample_orders finds rules")

        for sl in SLICE_IDS:
            m = await tool("review_queue", slice_id=sl, priority="P0", unreviewed=True, limit=1000)
            r = (await http.get("/api/review-queue", params={"slice_id": sl, "priority": "P0", "unreviewed": "true", "limit": 1000})).json()
            live = page[sl]["reviews"]
            want = sum(1 for x in page[sl]["system"]["rules"] if x["priority"] == "P0"
                       and not (x["id"] in live and live[x["id"]].get("verdict") != "discuss"))
            check(m == r and m["found"] == want, f"{sl} review_queue P0 open: MCP = REST = page JSON", f"{m.get('found')} vs {want}")

        m = await tool("status")
        r = (await http.get("/api/status")).json()
        check(m == r and [x["built"] for x in m["slices"]] == [page[x]["system"]["built"] for x in SLICE_IDS],
              "status: MCP = REST, built = system.json")

        # Graph walks: reach, path and impact. MCP = REST, and the direct users of a data store = the page JSON edges.
        # The match with the Code Explorer walks (code.js reachEnds and findPath) was checked in the browser.
        check({"reach", "path", "impact"} <= tools, "MCP lists the graph walk tools")
        for sl in SLICE_IDS:
            sy = page[sl]["system"]
            ds = next((n["id"] for n in sy["nodes"] if n["kind"] == "datastore"
                       and any(e["t"] == n["id"] for e in sy["edges"])), None)
            blk = next(n["id"] for n in sy["nodes"] if n.get("hasCode") and n.get("callersIn"))
            m = await tool("reach", node_id=blk, slice_id=sl)
            r = (await http.get(f"/api/reach/{blk}", params={"slice_id": sl})).json()
            check(m == r and m["endsFound"] == sum(m["endsByKind"].values()), f"{sl} reach {blk}: MCP = REST")
            if ds:
                m = await tool("impact", node_id=ds, slice_id=sl, limit=100000)
                r = (await http.get(f"/api/impact/{ds}", params={"slice_id": sl, "limit": 100000})).json()
                want = len({e["s"] for e in sy["edges"] if e["t"] == ds and e["k"] in ("read", "write")})
                check(m == r and m["directFound"] == want == len(m["direct"]), f"{sl} impact {ds}: MCP = REST, direct users = page JSON",
                      f"{m.get('directFound')} vs {want}")
                user = m["direct"][0]["id"]
                m = await tool("path", source=user, target=ds, slice_id=sl, plumbing=True)
                r = (await http.get("/api/path", params={"source": user, "target": ds, "slice_id": sl, "plumbing": "true"})).json()
                check(m == r and m["found"] and m["length"] == 1 and m["steps"][0]["kind"] in ("read", "write"),
                      f"{sl} path {user} > {ds}: one read or write step")
        r = await http.get("/api/reach/nope")
        check(r.status_code == 404, "reach of an unknown node: 404", str(r.status_code))

        # 3. open_view on the live channel
        seen, ready = [], asyncio.Event()
        task = asyncio.create_task(listen(seen, ready))
        await asyncio.wait_for(ready.wait(), 10)
        m = await tool("open_view", block="ORD_ADD_ORDER-TR", rule="RULE-010")
        r = await http.post("/api/open-view", json={"block": "ORD_ADD_ORDER-TR"})
        for _ in range(50):
            if len(seen) >= 2:
                break
            await asyncio.sleep(0.1)
        task.cancel()
        check(m.get("pagesReached", 0) >= 1 and r.status_code == 200 and len(seen) >= 2
              and seen[0] == {"type": "open", "url": m["url"]} and "code.html" in m["url"],
              "open_view (MCP and REST) sends the open command on /api/events", f"{m} {seen}")
        r = await http.post("/api/open-view", json={"block": "nope"})
        check(r.status_code == 404, "open_view of an unknown block: 404", str(r.status_code))


def health_and_refusals():
    with httpx.Client(timeout=30, trust_env=False) as c:
        h = c.get(f"{BASE}/api/health")
        j = h.json()
        check(h.status_code == 200 and os.path.normcase(j["workspace"]) == os.path.normcase(WS)
              and {x["slice"]: x["built"] for x in j["slices"]} == {sl: page[sl]["system"]["built"] for sl in page}
              and j["writes"] == ["review items", "decision reviews", "approvals"], "health: workspace and built time of each slice", json.dumps(j)[:300])

        for host in ("evil.example", f"evil.example:{PORT}", "localhost", f"localhost:{PORT + 1}"):
            for path, method in (("/api/health", "GET"), ("/api/rules/RULE-001", "GET"), ("/code.html", "GET"),
                                 ("/data/slices.json", "GET"), ("/api/open-view", "POST"), ("/mcp-app/mcp", "POST")):
                r = c.request(method, f"{BASE}{path}", headers={"Host": host}, json={})
                check(r.status_code in (421, 403), f"Host {host} {method} {path}: refused", str(r.status_code))
        for origin in ("http://evil.example", "null", f"http://localhost:{PORT + 1}", f"https://localhost:{PORT}"):
            for path, method in (("/api/health", "GET"), ("/api/events", "GET"), ("/api/open-view", "POST"), ("/mcp-app/mcp", "POST")):
                r = c.request(method, f"{BASE}{path}", headers={"Origin": origin}, json={})
                check(r.status_code == 403, f"Origin {origin} {method} {path}: 403", str(r.status_code))
        for host in (f"localhost:{PORT}", f"127.0.0.1:{PORT}"):
            r = c.get(f"{BASE}/api/health", headers={"Host": host, "Origin": f"http://{host}"})
            check(r.status_code == 200, f"Host and Origin {host}: allowed", str(r.status_code))
        r = c.get(f"http://[::1]:{PORT}/api/health")
        check(r.status_code == 200, "IPv6 [::1] answers", str(r.status_code))
        r = c.post(f"{BASE}/api/open-view", content='{"block": "ORD_ADD_ORDER-TR"}', headers={"Content-Type": "text/plain"})
        check(r.status_code == 422, "text/plain POST (a cross-site form): 422", str(r.status_code))
        r = c.get(f"{BASE}/code.html")
        check(r.status_code == 200 and "<html" in r.text.lower(), "Static page code.html is served")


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


def reload_check():
    """A second server on a temporary copy. Change the file, then only the mtime. Each must make a reload."""
    tmp = tempfile.mkdtemp(prefix="explorer_service_reload_")
    data = os.path.join(tmp, "analysis", "explorer", "data", "sample_orders")
    os.makedirs(data)
    shutil.copy(os.path.join(DATA, "sample_orders", "system.json"), data)
    sl = load(DATA, "slices.json")
    sl["slices"] = [x for x in sl["slices"] if x["id"] == "sample_orders"]
    json.dump(sl, open(os.path.join(tmp, "analysis", "explorer", "data", "slices.json"), "w", encoding="utf-8"))
    port = free_port()
    proc = subprocess.Popen([sys.executable, "-I", os.path.join(HERE, "server.py"), "--port", str(port), "--workspace", tmp],
                            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    url = f"http://localhost:{port}"
    try:
        with httpx.Client(timeout=30, trust_env=False) as c:
            for _ in range(100):
                try:
                    if c.get(f"{url}/api/health").status_code == 200:
                        break
                except httpx.TransportError:
                    time.sleep(0.2)
            sysfile = os.path.join(data, "system.json")
            h0 = c.get(f"{url}/api/health").json()
            r0 = c.get(f"{url}/api/rules/RULE-001").json()

            sy = load(sysfile)
            sy["built"] = "2099-01-01T00:00:00"
            sy["rules"][0]["name"] = "Changed by the reload test"
            json.dump(sy, open(sysfile, "w", encoding="utf-8"))
            st = os.stat(sysfile)
            os.utime(sysfile, (st.st_atime, st.st_mtime + 5))
            h1 = c.get(f"{url}/api/health").json()
            r1 = c.get(f"{url}/api/rules/RULE-001").json()
            key = "analysis/explorer/data/sample_orders/system.json"
            check(h0["slices"][0]["built"] == page["sample_orders"]["system"]["built"] and h1["slices"][0]["built"] == "2099-01-01T00:00:00"
                  and r1["built"] == "2099-01-01T00:00:00" and r1["summary"]["name"] == "Changed by the reload test"
                  and r0["summary"]["name"] != r1["summary"]["name"] and h1["reloads"].get(key, 0) >= 1,
                  "Reload: a rebuilt system.json shows with no restart", json.dumps(h1)[:300])

            n1 = h1["reloads"].get(key, 0)
            st = os.stat(sysfile)
            os.utime(sysfile, (st.st_atime, st.st_mtime + 5))
            h2 = c.get(f"{url}/api/health").json()
            check(h2["reloads"].get(key, 0) == n1 + 1, "Reload: a changed mtime alone makes a reload", f"{n1} -> {h2['reloads']}")
            h3 = c.get(f"{url}/api/health").json()
            check(h3["reloads"].get(key, 0) == n1 + 1, "No reload when nothing changed")
    finally:
        proc.terminate()
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    watched = [os.path.join(DATA, sl, "system.json") for sl in page] + \
              [os.path.join(WS, "analysis", sl, "RULE_REVIEWS.json") for sl in page]
    before = {p: md5(p) for p in watched}
    health_and_refusals()
    asyncio.run(main_checks())
    reload_check()
    after = {p: md5(p) for p in watched}
    check(before == after, "The real system.json and RULE_REVIEWS.json files did not change (MD5)")
    passed = sum(ok for ok, _, _ in results)
    print(f"\n{passed} of {len(results)} checks passed.")
    print("Page JSON that the tools could not match: " + ("none" if not unmatched else ""))
    for u in unmatched:
        print("  " + u)
    sys.exit(0 if passed == len(results) else 1)


if __name__ == "__main__":
    main()
