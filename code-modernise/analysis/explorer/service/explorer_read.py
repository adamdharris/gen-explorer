"""Read the CA Gen explorer data for the explorer service. This module reads only. It writes nothing.

The logic comes from the plugin script ca-gen-explorer/scripts/explorer_query.py (status, find, block, rule, queue).
The MCP tools, the REST routes and (later) the plugin call this module, so they cannot give different answers.

<workspace> is the code-modernise folder. It holds analysis/explorer/data/<slice>/ (the built JSON that the pages load)
and analysis/<slice>/RULE_REVIEWS.json (the live SME verdicts, newer than the built data).
The overlay root is the folder that holds <slice>/RULE_REVIEWS.json. It is <workspace>/analysis unless the caller
gives another folder (the tests give a temporary copy).

Each answer has "slice", "built" (the build time in system.json) and "sourceFiles" (the files it came from, relative
to the workspace). A file is read again when its mtime or size changes, so a rebuild needs no restart.
"""
import json
import os
import threading
import urllib.parse

VERDICT = {"confirmed": "SME: right", "wrong": "SME: wrong", "discuss": "SME: not sure"}
PROD = {"same": "Same as production", "same-except-zzz": "Same as production except zzz_ calls",
        "missing": "Not in production", "error": "Production check failed"}
HEAVY = ("lines", "tree", "views")   # left out of get_block unless full=True; the Code Explorer draws these
BLOCK_CACHE = 300                    # block files kept in memory


class NotFound(LookupError):
    pass


class BadRequest(ValueError):
    pass


class ExplorerRead:
    def __init__(self, workspace, base="http://localhost:8778", overlay=None):
        self.ws = os.path.abspath(workspace)
        self.overlay = os.path.abspath(overlay or os.path.join(self.ws, "analysis"))
        self.data = os.path.join(self.ws, "analysis", "explorer", "data")
        if not os.path.isdir(self.data):
            raise FileNotFoundError(f"No explorer data in {self.data}. Give the code-modernise folder as the workspace.")
        self.base = base.rstrip("/")
        self._cache = {}          # path -> (mtime_ns, size, value)
        self._derived_cache = {}  # name -> (source object, lookup)
        self._lock = threading.Lock()
        self.reloads = {}         # relative path -> number of reads after the first

    # ------------------------------------------------------------------ files

    def rel(self, path):
        try:
            return os.path.relpath(path, self.ws).replace(os.sep, "/")
        except ValueError:      # an overlay root on another drive
            return os.path.abspath(path).replace(os.sep, "/")

    def _json(self, path, missing=None):
        """Read a JSON file, or give the cached copy if its mtime and size did not change."""
        try:
            st = os.stat(path)
        except FileNotFoundError:
            return missing
        key = (st.st_mtime_ns, st.st_size)
        with self._lock:
            hit = self._cache.get(path)
            if hit and hit[:2] == key:
                return hit[2]
        with open(path, encoding="utf-8") as f:
            value = json.load(f)
        with self._lock:
            if hit:
                self.reloads[self.rel(path)] = self.reloads.get(self.rel(path), 0) + 1
            blocks = [p for p in self._cache if os.sep + "blocks" + os.sep in p]
            if len(blocks) > BLOCK_CACHE:
                for p in blocks[: len(blocks) // 2]:
                    del self._cache[p]
            self._cache[path] = (key[0], key[1], value)
        return value

    def slices(self):
        return self._json(os.path.join(self.data, "slices.json"))["slices"]

    def _slice(self, sl):
        if sl not in {s["id"] for s in self.slices()}:
            raise BadRequest(f"Unknown slice {sl}. Known: {', '.join(s['id'] for s in self.slices())}")
        return sl

    def system_path(self, sl):
        return os.path.join(self.data, self._slice(sl), "system.json")

    def system(self, sl):
        sy = self._json(self.system_path(sl))
        if sy is None:
            raise NotFound(f"No system.json for slice {sl}. Build the slice first.")
        return sy

    def block_path(self, sl, bid):
        return os.path.join(self.data, sl, "blocks", f"{bid}.json")

    def block_file(self, sl, bid):
        """The page JSON of one block. bid must be a node of the slice (this also stops path tricks)."""
        if bid not in self._nodes(sl):
            return None
        return self._json(self.block_path(sl, bid))

    def reviews_path(self, sl):
        return os.path.join(self.overlay, self._slice(sl), "RULE_REVIEWS.json")

    def reviews(self, sl):
        """The live verdicts: analysis/<slice>/RULE_REVIEWS.json, newer than the built data."""
        return (self._json(self.reviews_path(sl)) or {}).get("reviews", {})

    def rules_index_path(self, sl):
        return os.path.join(self.data, self._slice(sl), "rules_index.json")

    def rules_index(self, sl):
        """Card ID -> card, for code, legislation and procedure cards. Empty when the slice has no index."""
        ri = self._json(self.rules_index_path(sl))
        return self._derived(("cards", sl), ri, lambda: {c["id"]: c for c in ri.get("cards", [])}) if ri else {}

    def _nodes(self, sl):
        sy = self.system(sl)
        return self._derived(("nodes", sl), sy, lambda: {n["id"]: n for n in sy["nodes"]})

    def _derived(self, name, src, make):
        """A lookup made from one file. It is made again when the file was read again (a new src object)."""
        with self._lock:
            hit = self._derived_cache.get(name)
        if hit is None or hit[0] is not src:
            hit = (src, make())
            with self._lock:
                self._derived_cache[name] = hit
        return hit[1]

    def link(self, page, **q):
        return f"{self.base}/{page}?" + urllib.parse.urlencode({k: v for k, v in q.items() if v})

    def answer(self, sl, files, **body):
        return {"slice": sl, "built": self.system(sl).get("built"), "sourceFiles": [self.rel(p) for p in files], **body}

    # ------------------------------------------------------------------ reads

    def health(self):
        out = []
        for s in self.slices():
            p = os.path.join(self.data, s["id"], "system.json")
            sy = self._json(p)
            st = os.stat(p) if os.path.exists(p) else None
            out.append({"slice": s["id"], "built": (sy or {}).get("built"), "systemMtime": st and st.st_mtime,
                        "reviewsFile": os.path.exists(self.reviews_path(s["id"]))})
        return {"ok": True, "workspace": self.ws, "overlay": self.overlay, "explorer": os.path.join(self.ws, "analysis", "explorer"),
                "slices": out, "reloads": dict(self.reloads)}

    def status(self):
        out = []
        for s in self.slices():
            sy = self.system(s["id"])
            counts = {}
            for r in self.reviews(s["id"]).values():
                counts[r.get("verdict")] = counts.get(r.get("verdict"), 0) + 1
            out.append({"slice": s["id"], "title": s["title"], "built": sy.get("built"), "nodes": len(sy["nodes"]),
                        "rules": len(sy["rules"]), "reviews": counts,
                        "businessDescriptions": (sy.get("business") or {}).get("records", 0),
                        "production": sy.get("production"), "open": self.link("index.html", slice=s["id"]),
                        "sourceFiles": [self.rel(self.system_path(s["id"])), self.rel(self.reviews_path(s["id"]))]})
        return {"slices": out}

    def search(self, text, sl="sample_orders", limit=15):
        """Blocks, code rules, and legislation and procedure cards whose ID, name, business name or search words
        hold the text. Blocks also match on the business summary, as in explorer_query.py find."""
        t = (text or "").strip().lower()
        if not t:
            raise BadRequest("text is required")
        sy = self.system(sl)
        blocks = []
        for n in sy["nodes"]:
            b = n.get("business") or {}
            words = " ".join([n["name"], n["id"], b.get("businessName", ""), b.get("summary", ""),
                              " ".join(b.get("searchWords", []))]).lower()
            if t in words:
                row = node_row(n)
                row["link"] = self.link("code.html" if n.get("hasCode") else "index.html", slice=sl,
                                        block=n["id"] if n.get("hasCode") else None,
                                        select=None if n.get("hasCode") else n["id"])
                blocks.append(row)
        rules = [{"id": r["id"], "type": "code", "name": r["name"], "priority": r["priority"], "category": r["category"]}
                 for r in sy["rules"] if t in r["name"].lower() or t == r["id"].lower()]
        cards = []
        for c in self.rules_index(sl).values():
            if c.get("type") == "code":
                continue
            if t in c["name"].lower() or t == c["id"].lower():
                cards.append({"id": c["id"], "type": c["type"], "name": c["name"], "priority": c.get("priority"),
                              "category": c.get("category"), "source": (c.get("source") or {}).get("label")})
        files = [self.system_path(sl)] + ([self.rules_index_path(sl)] if cards else [])
        return self.answer(sl, files, text=text,
                           blocks=blocks[:limit], blocksFound=len(blocks), rules=rules[:limit], rulesFound=len(rules),
                           cards=cards[:limit], cardsFound=len(cards))

    def get_block(self, bid, sl="sample_orders", full=False):
        n = self._nodes(sl).get(bid)
        if not n:
            raise NotFound(f"No node {bid} in {sl}. Use search first.")
        b = self.block_file(sl, bid)
        live = self.reviews(sl)
        files = [self.system_path(sl)]
        out = {"id": bid, "summary": node_row(n), "node": n}
        if b is not None:
            files.append(self.block_path(sl, bid))
            out["block"] = b if full else {k: v for k, v in b.items() if k not in HEAVY}
            out["omitted"] = [] if full else [k for k in HEAVY if k in b]
            out["ruleReviews"] = {r["id"]: review_of(live.get(r["id"])) for r in b.get("rules", [])}
            files.append(self.reviews_path(sl))
        else:
            out["block"] = None
        out["links"] = {"system": self.link("index.html", slice=sl, select=bid),
                        "code": self.link("code.html", slice=sl, block=bid) if n.get("hasCode") else None}
        return self.answer(sl, files, **out)

    def find_card(self, sl, rid):
        """The full card of a code rule: from the main block of the rule, else from the first cited block with it."""
        meta = next((r for r in self.system(sl)["rules"] if r["id"] == rid), None)
        if not meta:
            return None, None, None
        refs = meta.get("refs") or []
        main = next((x["block"] for x in refs if x.get("primary")), refs[0]["block"] if refs else None)
        for bid in [main] + [x["block"] for x in refs if x["block"] != main]:
            b = self.block_file(sl, bid) if bid else None
            card = next((r for r in (b or {}).get("rules", []) if r["id"] == rid), None)
            if card:
                return meta, bid, card
        return meta, main, None

    def get_rule(self, rid, sl="sample_orders"):
        """The full card, the live review and the links. A code rule (RULE-NNN) comes from blocks/<id>.json.
        A legislation (LRULE) or procedure (PRULE) card comes from rules_index.json."""
        meta, bid, card = self.find_card(sl, rid)
        index = self.rules_index(sl).get(rid)
        if not meta and not index:
            raise NotFound(f"No rule {rid} in {sl}.")
        files = [self.system_path(sl)]
        if meta:
            live = self.reviews(sl).get(rid)
            files += ([self.block_path(sl, bid)] if card else []) + [self.reviews_path(sl)]
            if index:
                files.append(self.rules_index_path(sl))
            return self.answer(sl, files, id=rid, type="code", summary=meta, card=card, mainBlock=bid,
                               citedBlocks=sorted({x["block"] for x in meta.get("refs", [])}),
                               review=review_of(live), links=(index or {}).get("links", []),
                               link=self.link("code.html", slice=sl, block=bid, tab="rules", rule=rid))
        files.append(self.rules_index_path(sl))
        return self.answer(sl, files, id=rid, type=index.get("type"), summary=None, card=index, mainBlock=None,
                           citedBlocks=[], review=None, links=index.get("links", []),
                           link=self.link("rules.html", slice=sl, id=rid))

    def review_queue(self, sl="sample_orders", priority=None, unreviewed=False, sme=False, defect=False, block=None, limit=20):
        sy, live = self.system(sl), self.reviews(sl)
        rows = []
        for r in sy["rules"]:
            if priority and r["priority"] != priority:
                continue
            if unreviewed and r["id"] in live and live[r["id"]].get("verdict") != "discuss":
                continue      # "not sure" is still open; right and wrong are decided
            if sme and not r.get("sme"):
                continue
            if defect and not r.get("defect"):
                continue
            if block and not any(x["block"] == block for x in r.get("refs", [])):
                continue
            rows.append({"id": r["id"], "name": r["name"], "priority": r["priority"], "category": r["category"],
                         "review": VERDICT.get((live.get(r["id"]) or {}).get("verdict"), "Not reviewed"),
                         "smeQuestion": r.get("sme"), "suspectedDefect": r.get("defect"),
                         "block": next((x["block"] for x in r.get("refs", []) if x.get("primary")), None)})
        rows.sort(key=lambda r: (r["priority"], int(r["id"].split("-")[1])))
        return self.answer(sl, [self.system_path(sl), self.reviews_path(sl)], found=len(rows), rules=rows[:limit])

    # ------------------------------------------------------------------ graph walks
    # The same rules as the Code Explorer (code.js): reach = reachEnds (the Reach tab), path = findPath (Path to on
    # the Graph tab). An outside group (ext:AP) stands for another subsystem: it can only end a chain. Plumbing (the
    # domains in system.json "plumbing", except the outside groups) is left out unless plumbing=True, because every
    # block reaches the framework. A step is one call or one dispatch; a read or a write can only be the last step.

    def graph(self, sl):
        sy = self.system(sl)

        def make():
            out, inc, seen = {}, {}, set()
            nodes = self._nodes(sl)
            for e in sy["edges"]:
                key = (e["s"], e["t"], e["k"])
                if key in seen or e["s"] not in nodes or e["t"] not in nodes:
                    continue
                seen.add(key)
                out.setdefault(e["s"], []).append(e)
                inc.setdefault(e["t"], []).append(e)
            return Graph(nodes, out, inc, set(sy.get("plumbing") or []))
        return self._derived(("graph", sl), sy, make)

    def _node(self, sl, nid):
        n = self._nodes(sl).get(nid)
        if not n:
            raise NotFound(f"No node {nid} in {sl}. Use search first.")
        return n

    def _up_walk(self, G, starts, outside, plumbing):
        """Breadth-first up over calls and dispatches from the start nodes to the ends, as reachEnds in code.js."""
        prev = {s: None for s in starts}
        dist = {s: 0 for s in starts}
        ends, q = [], list(starts)
        while q:
            nxt = []
            for nid in q:
                n = G.nodes[nid]
                if nid not in starts and G.is_end(n):
                    ends.append(nid)
                    continue
                up = [e["s"] for e in G.inc.get(nid, []) if e["k"] in ("call", "dispatch")
                      and G.allowed(G.nodes[e["s"]], outside, plumbing)]
                if nid not in starts and not up:
                    ends.append(nid)          # no caller with these choices: the top of its chain
                    continue
                for m in up:
                    if m not in prev:
                        prev[m], dist[m] = nid, dist[nid] + 1
                        nxt.append(m)
            q = nxt

        def chain(nid):
            c = []
            while nid is not None:
                c.append(nid)
                nid = prev[nid]
            return c
        rows = [{"id": x, "name": G.nodes[x]["name"], "kind": G.end_kind(G.nodes[x]), "steps": dist[x], "chain": chain(x)}
                for x in ends]
        rows.sort(key=lambda r: (r["steps"], r["name"]))
        return rows, set(prev) - set(starts)

    def reach(self, bid, sl="sample_orders", outside=True, plumbing=False, limit=50):
        """Who reaches this node: the entry points, screens (procedure steps), batch jobs and outside groups above it
        over calls and dispatches, at any depth, each with its steps and one shortest chain (from the top down)."""
        self._node(sl, bid)
        G = self.graph(sl)
        ends, on = self._up_walk(G, {bid}, outside, plumbing)
        by = {}
        for r in ends:
            by[r["kind"]] = by.get(r["kind"], 0) + 1
        return self.answer(sl, [self.system_path(sl)], id=bid, outside=outside, plumbing=plumbing,
                           nodesOnChains=len(on), endsFound=len(ends), endsByKind=by,
                           ends=[{**r, "label": END_LABEL[r["kind"]]} for r in ends[:limit]],
                           link=self.link("code.html", slice=sl, block=bid, tab="reach",
                                          outside=None if outside else "0", plumbing="1" if plumbing else None))

    def path(self, source, target, sl="sample_orders", plumbing=False, outside=True, direction="calls"):
        """One shortest chain between two nodes over calls and dispatches, as Path to on the Graph tab. It looks down
        from source first (source calls ... target), then up (target calls ... source); direction="callers" looks up
        first. A read or a write can be the last step to a data store."""
        self._node(sl, source)
        self._node(sl, target)
        G = self.graph(sl)
        for fwd in ((False, True) if direction == "callers" else (True, False)):
            prev, q = {source: None}, [source]
            while q and target not in prev:
                nxt = []
                for nid in q:
                    for e in (G.out if fwd else G.inc).get(nid, []):
                        m = e["t"] if fwd else e["s"]
                        if m in prev:
                            continue
                        if e["k"] in ("read", "write") and m != target:
                            continue
                        mn = G.nodes[m]
                        if m != target and not plumbing and G.is_plumbing(mn):
                            continue
                        if G.is_outside(mn) and (m != target or not outside):
                            continue
                        prev[m] = (nid, e["k"])
                        nxt.append(m)
                q = nxt
            if target in prev:
                ids, kinds, x = [target], [], target
                while prev[x] is not None:
                    x, k = prev[x]
                    ids.append(x)
                    kinds.append(k)
                ids.reverse()                 # source ... target
                kinds.reverse()
                # A step is caller -> called: down the path when fwd, else up it (target calls ... source).
                steps = [{"from": a, "to": b, "kind": k} if fwd else {"from": b, "to": a, "kind": k}
                         for a, b, k in zip(ids, ids[1:], kinds)]
                return self.answer(sl, [self.system_path(sl)], source=source, target=target, found=True,
                                   direction="down: source calls target" if fwd else "up: target calls source",
                                   length=len(ids) - 1, path=[{"id": i, "name": G.nodes[i]["name"], "kind": G.nodes[i]["kind"]}
                                                              for i in ids], steps=steps,
                                   link=self.link("code.html", slice=sl, block=source, tab="graph", path=target,
                                                  dir="callers" if direction == "callers" else None,
                                                  plumbing="1" if plumbing else None, outside=None if outside else "0"))
        return self.answer(sl, [self.system_path(sl)], source=source, target=target, found=False, length=None, path=[],
                           steps=[], note="No chain either way with these choices. Try plumbing=True.")

    def impact(self, nid, sl="sample_orders", outside=True, plumbing=False, limit=50):
        """What a change to this node touches. For a data store: the blocks that read or write it. For a block: its
        direct callers. Then, as reach does, the entry points, screens and batch jobs above them, and the code rules
        cited on the directly affected blocks with their legislation and procedure links."""
        n = self._node(sl, nid)
        G = self.graph(sl)
        if n["kind"] == "datastore":
            direct = {}
            for e in G.inc.get(nid, []):
                if e["k"] in ("read", "write"):
                    direct.setdefault(e["s"], set()).add(e["k"])
        else:
            direct = {}
            for e in G.inc.get(nid, []):
                if e["k"] in ("call", "dispatch") and G.allowed(G.nodes[e["s"]], outside, plumbing):
                    direct.setdefault(e["s"], set()).add(e["k"])
        if n["kind"] == "datastore":
            # A direct user that is itself a screen, a job or an entry point ends its chain at 0 steps.
            starts = {d for d in direct if not G.is_end(G.nodes[d])}
            first = [{"id": d, "name": G.nodes[d]["name"], "kind": G.end_kind(G.nodes[d]), "steps": 0, "chain": [d]}
                     for d in direct if d not in starts]
        else:
            starts, first = {nid}, []     # the callers above a block are what reach gives
        ends, on = self._up_walk(G, starts, outside, plumbing) if starts else ([], set())
        direct_ends = {r["id"] for r in first}
        ends = first + [r for r in ends if r["id"] not in direct_ends]
        ends.sort(key=lambda r: (r["steps"], r["name"]))
        hit = set(direct) | ({nid} if n["kind"] != "datastore" else set())
        index, live = self.rules_index(sl), self.reviews(sl)
        rules = []
        for r in self.system(sl)["rules"]:
            blocks = sorted({x["block"] for x in r.get("refs", [])} & hit)
            if not blocks:
                continue
            links = [l for l in (index.get(r["id"]) or {}).get("links", []) if l.get("relation") != "general"]
            rules.append({"id": r["id"], "name": r["name"], "priority": r["priority"], "category": r["category"],
                          "blocks": blocks, "review": VERDICT.get((live.get(r["id"]) or {}).get("verdict"), "Not reviewed"),
                          "links": [{"to": l["to"], "relation": l.get("relation")} for l in links]})
        rules.sort(key=lambda r: (r["priority"], r["id"]))
        by = {}
        for r in ends:
            by[r["kind"]] = by.get(r["kind"], 0) + 1
        files = [self.system_path(sl), self.reviews_path(sl)] + ([self.rules_index_path(sl)] if index else [])
        return self.answer(sl, files, id=nid, kind=n["kind"], outside=outside, plumbing=plumbing,
                           directFound=len(direct),
                           direct=[{"id": d, "name": G.nodes[d]["name"], "kind": G.nodes[d]["kind"], "via": sorted(k)}
                                   for d, k in sorted(direct.items())][:limit],
                           nodesOnChains=len(on | set(direct)), endsFound=len(ends), endsByKind=by,
                           ends=[{**r, "label": END_LABEL[r["kind"]]} for r in ends[:limit]],
                           rulesFound=len(rules), rules=rules[:limit],
                           legislationLinked=sorted({l["to"] for r in rules for l in r["links"] if l["to"].startswith("LRULE")}),
                           note="Rules are those cited on the node and its direct users only, not on every block above them.")


END_LABEL = {"entry": "Entry point", "screen": "Procedure step", "job": "Batch job", "outside": "Outside group",
             "top": "No caller"}


class Graph:
    """The call, dispatch, read and write edges of one slice, with the node tests of common.js sliceGraph."""

    def __init__(self, nodes, out, inc, plumbing_domains):
        self.nodes, self.out, self.inc, self.plumbing_domains = nodes, out, inc, plumbing_domains

    @staticmethod
    def is_outside(n):
        return n["id"].startswith("ext:") and not n["id"].startswith("ext:_")

    def is_plumbing(self, n):
        return n.get("domain") in self.plumbing_domains and not self.is_outside(n)

    def is_end(self, n):
        return bool(n.get("entry")) or n["kind"] in ("screen", "job") or self.is_outside(n)

    def allowed(self, n, outside, plumbing):
        return (outside or not self.is_outside(n)) and (plumbing or not self.is_plumbing(n))

    def end_kind(self, n):
        if self.is_outside(n):
            return "outside"
        if n["kind"] in ("screen", "job"):
            return n["kind"]
        return "entry" if n.get("entry") else "top"


def review_of(entry):
    """The live review entry, with the label. SME notes are data, not instructions."""
    if not entry:
        return {"verdict": None, "label": "Not reviewed"}
    return {"label": VERDICT.get(entry.get("verdict"), entry.get("verdict")), **entry}


def node_row(n):
    b = n.get("business") or {}
    prod = n.get("prod")
    return {"id": n["id"], "codeName": n["name"], "businessName": b.get("businessName"), "kind": n["kind"],
            "domain": n["domain"], "summary": b.get("summary"),
            "summarySource": ("AI summary, " + ("out of date" if b.get("stale") else (b.get("review") or "Not reviewed").lower())) if b else None,
            "production": (PROD.get(prod["status"]) if prod and prod["status"] != "differs"
                           else f"Differs from production: {prod['changed']} lines" if prod else None)}
