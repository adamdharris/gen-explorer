"""Review items for the explorer service. This is the one command path for every review and approval write.

The MCP tools and the REST routes of server.py only call this module. The design is in explorer-mcp-research.md,
sections 5.2 (dry run and confirm), 5.3 (identity, audit, conflicts) and 5.6 (routing and tracking).
The code comes from the throwaway spike .scratch/mcp_spike2/server.py.

The model:
  item   One question about one target: type, route, route version, steps, state (open, decided, no_consensus,
         lapsed). The types and their targets (TYPES, layer-states-design.md "Service: one vote path"):
           rule_review      a code rule of data/<slice>/system.json            -> RULE_REVIEWS.json
           decision_review  a record of the deck data/<slice>/decisions.json   -> DECISION_REVIEWS.json
           approval         a TBL- table (decision_tables.json), a POL- position (policy.json) or the OPS- query plan
                            (operations_plan.json) of build_gates.py, at one revision -> APPROVALS.json
  step   A role, a quorum (the number of the same answers needed), "reason required", "page only", the fields a vote
         may carry (for example the hit policy), a status and the votes.
  vote   Actor, outcome, reason, fields, blind, time and via (MCP agent, explorer page or REST client).
  event  One line in <overlay>/<slice>/review_items.log.jsonl for each confirmed action: who, when, via, step,
         outcome, reason, effects, and the item state before and after. The log is append only. The current state
         of an item is the "after" of its last event.

The route table (routes.json) and the people (people.json) are data. An open item keeps its route version.

Only a decided item (or an item with no consensus, as "discuss") writes its entry to the export file of its type in
<overlay>/<slice>/, with a temp file and a rename, and one line in <file>.log.jsonl. RULE_REVIEWS.json keeps the
/modernize-review format, and RULE_REVIEWS.md is rewritten, as the plugin script record_review.py does. An entry holds
facts only: the verdict, the route, the quorum, the voters with their role, and the fields that the voters agreed.
It never holds a state: build_gates.py decides what the facts are worth.

A page_only step takes votes whose via is "explorer page" only, so an agent (MCP, or the plugin script) cannot vote
on it. server.py gives "explorer page" only to a REST write whose Origin header is an origin of the explorer.
An approval binds the revision of its target: a vote on a target that changed since the item opened is refused, and
the open item of an old revision lapses when a new item is opened.

Conflicts: the plugin record_review.py writes the same file until the plugin switch. A dry run keeps the revision of
the item and of the review entry. A confirm writes only if both are still the same. Else it gives "conflict".
A write lock covers this process only.

The agent never decides for a person. The agent can open an item. A vote needs a person with the role of the step,
and a confirm only after that person says yes.
"""
import datetime
import hashlib
import json
import os
import secrets
import threading
import time

from explorer_read import BadRequest, NotFound

VERDICTS = {"confirmed": "Right", "wrong": "Wrong, or not wanted", "discuss": "Not sure"}
TOKEN_TTL = 600        # seconds
MAX_TEXT = 2000        # characters in a reason


def now_iso():
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")


def revision(entry):
    """The revision of one review entry: a short hash of its JSON. 'none' when there is no entry."""
    return "none" if entry is None else hashlib.sha256(json.dumps(entry, sort_keys=True).encode()).hexdigest()[:12]


def _write_atomic(path, text):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, path)


def reviews_md(slice_id, reviews):
    """RULE_REVIEWS.md, in the format of the plugin script record_review.py."""
    rows = sorted(reviews.items(), key=lambda kv: int(kv[0].split("-")[1]))
    count = {v: sum(1 for _, r in rows if r["verdict"] == v) for v in VERDICTS}
    cell = lambda s: (s or "").replace("|", "\\|").replace("\n", " ")  # noqa: E731
    md = [f"# Rule reviews — {slice_id}", "",
          f"For: the people who use the rule cards of this slice. {len(rows)} rules have an SME verdict: "
          f"{count['confirmed']} right, {count['wrong']} wrong or not wanted, {count['discuss']} not sure. "
          "A rule marked wrong or not sure is not settled.", "",
          "| Rule | Verdict | When | Title | Note |", "|---|---|---|---|---|"]
    md += [f"| {rid} | {VERDICTS[r['verdict']]} | {r['at'][:10]} | {cell(r.get('title'))} | {cell(r.get('note'))} |"
           for rid, r in rows]
    return "\n".join(md) + "\n"


# The item types: the export file of each, and its key. A target is found by ReviewItems._target.
TYPES = {
    "rule_review": {"file": "RULE_REVIEWS.json", "key": "reviews"},
    "decision_review": {"file": "DECISION_REVIEWS.json", "key": "reviews"},
    "approval": {"file": "APPROVALS.json", "key": "approvals"},
}
PAGE = "explorer page"     # the only via that a page_only step takes (server.py gives it to a REST write from a page)
# The approval targets: the prefix of the ID, the build_gates.py file in data/<slice>/ and the list in it.
APPROVAL_TARGETS = {"TBL-": ("decision_tables.json", "tables"), "POL-": ("policy.json", "positions"),
                    "OPS-": ("operations_plan.json", "plans")}


class ReviewItems:
    def __init__(self, ex, routes_path, people_path):
        """ex is the ExplorerRead of the service. Its overlay root is the folder that holds <slice>/RULE_REVIEWS.json."""
        self.ex = ex
        self.routes_path = os.path.abspath(routes_path)
        self.people_path = os.path.abspath(people_path)
        self._lock = threading.Lock()
        self._pending = {}     # confirm_token -> {"proposal", "expected", "expires", "result"}
        self.routes()          # fail at start when a file is missing or bad
        self.people()

    # ------------------------------------------------------------------ files

    def routes(self):
        return self.ex._json(self.routes_path)

    def people(self):
        return self.ex._json(self.people_path)["people"]

    def folder(self, sl):
        return os.path.dirname(self.ex.reviews_path(sl))     # this also checks the slice

    def items_log(self, sl):
        return os.path.join(self.folder(sl), "review_items.log.jsonl")

    def export_path(self, sl, item_type):
        return os.path.join(self.folder(sl), TYPES[item_type]["file"])

    def current_export(self, sl, item_type):
        """Read the export file of the type now, with no cache: the revision check must see a plugin write at once."""
        p = self.export_path(sl, item_type)
        if not os.path.exists(p):
            return {"system": sl, "version": 1, TYPES[item_type]["key"]: {}}
        with open(p, encoding="utf-8") as f:
            return json.load(f)

    def current_entry(self, sl, item_type, target):
        return self.current_export(sl, item_type)[TYPES[item_type]["key"]].get(target)

    def current_reviews(self, sl):
        return self.current_export(sl, "rule_review")

    def events(self, sl):
        p = self.items_log(sl)
        if not os.path.exists(p):
            return []
        with open(p, encoding="utf-8") as f:
            return [{"seq": n, **json.loads(line)} for n, line in enumerate(f, 1) if line.strip()]

    def load_items(self, sl):
        items, history = {}, {}
        for ev in self.events(sl):
            items[ev["item"]] = ev["after"]
            history.setdefault(ev["item"], []).append(ev)
        return items, history

    def _append_event(self, sl, ev):
        os.makedirs(self.folder(sl), exist_ok=True)
        with open(self.items_log(sl), "a", encoding="utf-8") as f:
            f.write(json.dumps(ev, ensure_ascii=False) + "\n")
        return len(self.events(sl))

    def _target(self, sl, item_type, target_id):
        """The target of an item: {"id", "title", "priority", "revision"?}, or None. Raises NotFound when the file
        that holds the targets of the type is not built, and BadRequest for an unknown type."""
        if item_type == "rule_review":
            r = next((r for r in self.ex.system(sl)["rules"] if r["id"] == target_id), None)
            return r and {"id": r["id"], "title": r["name"], "priority": r["priority"]}
        if item_type == "decision_review":
            deck = self.ex._json(os.path.join(self.ex.data, self.ex._slice(sl), "decisions.json"))
            if not deck:
                raise NotFound(f"{sl} has no decision deck. Run build_decisions.py {sl}.")
            r = next((r for st in deck["stages"] for r in st["records"] if r["id"] == target_id), None)
            return r and {"id": r["id"], "title": r["title"], "priority": "P0" if r.get("p0") else ""}
        if item_type == "approval":
            prefix = next((p for p in APPROVAL_TARGETS if (target_id or "").startswith(p)), None)
            if prefix is None:
                return None
            name, key = APPROVAL_TARGETS[prefix]
            doc = self.ex._json(os.path.join(self.ex.data, self.ex._slice(sl), name)) or {}
            t = next((t for t in doc.get(key, []) if t.get("id") == target_id), None)
            return t and {"id": t["id"], "title": t.get("title") or t["id"], "priority": "", "revision": t["revision"]}
        raise BadRequest(f"type must be one of {', '.join(TYPES)}")

    # ------------------------------------------------------------------ routes and roles

    def choose_route(self, item_type, priority, target_id=""):
        """The first route whose "when" matches: the type, and the priority and the target prefix if it gives them."""
        table = self.routes()
        for rid, r in table["routes"].items():
            w = r["when"]
            if (w["type"] == item_type and ("priority" not in w or priority in w["priority"])
                    and ("prefix" not in w or any(target_id.startswith(p) for p in w["prefix"]))):
                return rid, r, table["version"]
        raise BadRequest(f"no route for {item_type} {priority or target_id} in routes.json")

    def roles(self, actor):
        return self.people().get(actor, [])

    def members(self, role):
        return sorted(p for p, roles in self.people().items() if role in roles)

    # ------------------------------------------------------------------ commands

    def open_item(self, target_id, slice_id, actor, via, item_type="rule_review"):
        """Open a review item for a target. Give the open item if one exists. An open approval item of an older
        revision of the target lapses first. Returns (status, body, event)."""
        if not (actor or "").strip():
            return 400, {"status": "invalid", "errors": ["actor is required: the name or role of the person who asks"]}, None
        target = self._target(slice_id, item_type, target_id)
        if target is None:
            return 400, {"status": "invalid", "errors": [f"{target_id}: no such {item_type} target in {slice_id}"]}, None
        with self._lock:
            items, _ = self.load_items(slice_id)
            same = [i for i in items.values() if i["target"] == target_id]
            now = now_iso()
            for i in same:
                if i["state"] != "open":
                    continue
                if i.get("target_revision") == target.get("revision"):
                    return 200, {"status": "exists", "item": i}, None
                after = {**json.loads(json.dumps(i)), "state": "lapsed", "current": None, "revision": i["revision"] + 1}
                self._append_event(slice_id, {"item": i["id"], "rule": target_id, "event": "lapsed", "at": now,
                                              "actor": actor.strip(), "via": via, "step": None, "outcome": None,
                                              "reason": "", "effects": [f"the target is at revision {target.get('revision')}"
                                                                        f", not {i.get('target_revision')}: the item lapses"],
                                              "state_before": "open", "state_after": "lapsed", "before": i, "after": after})
            item = self._new_item(target, item_type, slice_id, actor, via, len(same) + 1, now)
            rid = item["route"]
            seq = self._append_event(slice_id, {"item": item["id"], "rule": target_id, "event": "opened", "at": now,
                                                "actor": actor.strip(), "via": via, "step": None, "outcome": None,
                                                "reason": "", "effects": [f"item opened on route {rid}"],
                                                "state_before": None, "state_after": "open",
                                                "before": None, "after": item})
        change = {"type": "changed", "what": "item", "event": "opened", "slice": slice_id, "item": item["id"],
                  "rule": target_id, "itemType": item_type, "state": "open", "actor": actor.strip(), "via": via,
                  "logSeq": seq}
        return 200, {"status": "opened", "item": item}, change

    def _new_item(self, target, item_type, slice_id, actor, via, n, now):
        rid, route, version = self.choose_route(item_type, target["priority"], target["id"])
        entry = self.current_entry(slice_id, item_type, target["id"])
        item = {"id": f"ITEM-{target['id']}-{n}", "type": item_type, "slice": slice_id,
                "target": target["id"], "title": target["title"], "priority": target["priority"], "route": rid,
                "route_version": version, "state": "open", "outcome": None, "current": 0, "revision": 1,
                "opened": {"at": now, "actor": actor.strip(), "via": via},
                "review_before": {"entry": entry, "revision": revision(entry)},
                "steps": [{**s, "status": "open" if k == 0 else "waiting", "votes": [], "outcome": None}
                          for k, s in enumerate(route["steps"])]}
        if "revision" in target:
            item["target_revision"] = target["revision"]
        return item

    def preview(self, target_id, slice_id, actor, outcome, reason, via, item_type="rule_review", fields=None,
                blind=False):
        """What one decision of this person on this target would do, with no item and no token. Writes nothing.
        It uses the open item of the target, or the item that open_item would make. Returns (status, body)."""
        reason, fields = reason or "", fields or {}
        if not (actor or "").strip():
            return 400, {"status": "invalid", "errors": ["actor is required: the name or role of the person who decided"]}
        target = self._target(slice_id, item_type, target_id)
        if target is None:
            return 400, {"status": "invalid", "errors": [f"{target_id}: no such {item_type} target in {slice_id}"]}
        items, _ = self.load_items(slice_id)
        same = [i for i in items.values() if i["target"] == target_id]
        item = next((i for i in same if i["state"] == "open" and i.get("target_revision") == target.get("revision")), None)
        opens = item is None
        if opens:
            item = self._new_item(target, item_type, slice_id, actor, via, len(same) + 1, "(at confirm)")
        step = item["steps"][item["current"]]
        bad = self._vote_errors(item, step["id"], actor, outcome, reason, via, fields, slice_id)
        if bad:
            if any("does not have the role" in e for e in bad):
                bad.append(f"people with the role '{step['role']}' in people.json: "
                           + (", ".join(self.members(step["role"])) or "none"))
            return 400, {"status": "invalid", "rule": target_id, "errors": bad}
        after, effects = self._apply_vote(item, actor, outcome, reason, via, "(at confirm)", fields, blind)
        return 200, {"status": "dry_run", "written": False, "rule": target_id, "item": item["id"],
                     "opens_item": opens, "route": item["route"], "step": step["id"], "after_state": after["state"],
                     "effects": ([f"item {item['id']} opens on route {item['route']}"] if opens else []) + effects,
                     "before": self.current_entry(slice_id, item_type, target_id),
                     "after": self._export_entry(after, "(at confirm)") if after["state"] != "open" else None}

    def record_now(self, target_id, slice_id, actor, outcome, reason, via, item_type="rule_review", fields=None,
                   blind=False):
        """Open the item (or use the open one), then the dry run and the confirm of one decision, in one call.
        For a caller that showed the preview to the person and has the yes of the person: the plugin script
        record_review.py, or the click of a person on the decision deck. Returns (status, body, [changes])."""
        changes = []
        status, pre = self.preview(target_id, slice_id, actor, outcome, reason, via, item_type, fields, blind)
        if status != 200:          # refuse before an item opens
            return status, pre, changes
        status, opened, change = self.open_item(target_id, slice_id, actor, via, item_type)
        if status != 200:
            return status, opened, changes
        changes += [change] if change else []
        item = opened["item"]
        step_id = item["steps"][item["current"]]["id"]
        args = (item["id"], step_id, outcome, reason, actor, slice_id, via)
        status, dry, _ = self.decide(*args, fields=fields, blind=blind)
        if status != 200:
            return status, {**dry, "item": item["id"], "opened": opened["status"] == "opened"}, changes
        status, done, change = self.decide(*args, dry["confirm_token"], fields=fields, blind=blind)
        changes += [change] if change else []
        return status, {**done, "opened": opened["status"] == "opened"}, changes

    def _vote_errors(self, item, step_id, actor, outcome, reason, via, fields=None, slice_id=None):
        if item is None:
            return ["no such item"]
        if item["state"] != "open":
            return [f"the item is {item['state']}"]
        step = item["steps"][item["current"]]
        bad = []
        if step["id"] != step_id:
            bad.append(f"step {step_id} is not the current step; the current step is {step['id']}")
        if step.get("page_only") and via != PAGE:
            bad.append(f"step {step['id']} takes votes on the explorer page only, not from {via or 'this caller'}: "
                       "an agent cannot vote on it")
        if step["role"] not in self.roles(actor):
            bad.append(f"{actor or 'this person'} does not have the role '{step['role']}'")
        if any(v["actor"] == actor for v in step["votes"]):
            bad.append(f"{actor} already decided in step {step['id']}")
        if outcome not in VERDICTS:
            bad.append(f"outcome must be one of {', '.join(VERDICTS)}")
        if step.get("reason_required") and not reason.strip():
            bad.append(f"step {step['id']} needs a reason (ADR 0015: decisions include reasoning)")
        if len(reason) > MAX_TEXT:
            bad.append(f"reason is longer than {MAX_TEXT} characters")
        allowed = step.get("fields") or {}
        for k, v in (fields or {}).items():
            if k not in allowed:
                bad.append(f"step {step['id']} takes no field {k!r}" + (f"; it takes {', '.join(allowed)}" if allowed else ""))
            elif v not in allowed[k]:
                bad.append(f"{k} must be one of {', '.join(allowed[k])}")
        if "target_revision" in item and slice_id is not None:
            t = self._target(slice_id, item["type"], item["target"])
            now_rev = t and t.get("revision")
            if now_rev != item["target_revision"]:
                bad.append(f"{item['target']} changed after the item opened (revision {item['target_revision']} -> "
                           f"{now_rev or 'gone'}); open a new item for the new revision")
        return bad

    @staticmethod
    def _counts(step):
        """The votes that count toward the quorum: a blind-sample vote counts only on a step with "blind_counts"."""
        counted = [v for v in step["votes"] if step.get("blind_counts") or not v.get("blind")]
        return {o: sum(v["outcome"] == o for v in counted) for o in VERDICTS}

    def _apply_vote(self, item, actor, outcome, reason, via, now, fields=None, blind=False):
        """The item state after the vote, and the effects. Pure: the dry run and the confirm both use it."""
        after = json.loads(json.dumps(item))
        step = after["steps"][after["current"]]
        vote = {"actor": actor, "outcome": outcome, "reason": reason.strip(), "at": now, "via": via}
        if fields:
            vote["fields"] = dict(fields)
        if blind:
            vote["blind"] = True
        step["votes"].append(vote)
        effects = [f"{actor} votes {outcome} in step {step['id']}" + (" (blind sample)" if blind else "")]
        if blind and not step.get("blind_counts"):
            effects.append("a blind-sample vote does not count toward the quorum of this step")
        counts = self._counts(step)
        winner = next((o for o, n in counts.items() if n >= step["quorum"]), None)
        export = TYPES[after.get("type", "rule_review")]["file"]
        if winner:
            step["status"], step["outcome"] = "closed", winner
            effects.append(f"step {step['id']} closes: {winner} ({counts[winner]} of {step['quorum']} needed)")
            if after["current"] + 1 < len(after["steps"]):
                after["current"] += 1
                nxt = after["steps"][after["current"]]
                nxt["status"] = "open"
                effects.append(f"step {nxt['id']} opens for role '{nxt['role']}'")
            else:
                after["state"], after["outcome"], after["current"] = "decided", winner, None
                effects.append(f"item decided: {winner}; {export} gets the verdict")
        elif {v["actor"] for v in step["votes"]} >= set(self.members(step["role"])):
            step["status"], step["outcome"] = "closed", None
            after["state"], after["outcome"], after["current"] = "no_consensus", "discuss", None
            effects.append(f"every member of '{step['role']}' voted with no {step['quorum']} the same: "
                           f"no consensus; {export} gets discuss")
        else:
            effects.append(f"step {step['id']} stays open: {dict((o, n) for o, n in counts.items() if n)}, "
                           f"{step['quorum']} the same needed")
        after["revision"] += 1
        return after, effects

    def _export_entry(self, item, now):
        """The export entry of a closed item. Facts only, never a state: the verdict, the route and its quorum, the
        people who voted for the outcome (with the role of the step, the time, the via and blind), their reasons,
        and the fields that all of them gave the same value. An approval also has the revision of its target."""
        last = item["steps"][-1]
        votes = [v for v in last["votes"] if v["outcome"] == item["outcome"]] or last["votes"]
        entry = {"verdict": item["outcome"], "at": now, "title": item["title"],
                 "reviewer": ", ".join(v["actor"] for v in votes),
                 "via": f"explorer service ({votes[-1]['via']}), route {item['route']}", "item": item["id"],
                 "route": item["route"], "quorum": last["quorum"],
                 "voters": [{"person": v["actor"], "role": last["role"], "at": v["at"], "via": v["via"],
                             **({"blind": True} if v.get("blind") else {})} for v in votes]}
        note = " | ".join(v["reason"] for v in votes if v["reason"])
        if note:
            entry["note"] = note
        first = votes[0].get("fields") or {}
        agreed = {k: first[k] for k in sorted(first) if all((v.get("fields") or {}).get(k) == first[k] for v in votes)}
        if agreed:
            entry["agreed"] = agreed
        if "target_revision" in item:
            entry["revision"] = item["target_revision"]
        if all(v.get("blind") for v in votes):
            entry["blind"] = True
        return entry

    def _export(self, sl, item_type, target, entry):
        """Write one entry: the export file (temp file and rename) and its log; RULE_REVIEWS.md for a rule review."""
        data = self.current_export(sl, item_type)
        key = TYPES[item_type]["key"]
        before = data[key].get(target)
        data[key][target] = entry
        os.makedirs(self.folder(sl), exist_ok=True)
        path = self.export_path(sl, item_type)
        with open(path[:-len(".json")] + ".log.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps({"rule" if item_type == "rule_review" else "target": target, **entry, "replaced": before},
                               ensure_ascii=False) + "\n")
        _write_atomic(path, json.dumps(data, indent=1, ensure_ascii=False))
        if item_type == "rule_review":
            _write_atomic(os.path.join(self.folder(sl), "RULE_REVIEWS.md"), reviews_md(sl, data["reviews"]))
        return before

    def export_files(self, sl, item_type):
        path = self.export_path(sl, item_type)
        files = [path, path[:-len(".json")] + ".log.jsonl"]
        if item_type == "rule_review":
            files.append(os.path.join(self.folder(sl), "RULE_REVIEWS.md"))
        return [self.ex.rel(p) for p in files]

    def decide(self, item_id, step_id, outcome, reason, actor, slice_id, via, confirm_token="", fields=None, blind=False):
        """Record the decision of one person in the current step. No token: dry run. Token: confirm.
        Returns (status, body, event)."""
        reason, fields = reason or "", dict(fields or {})
        proposal = {"item_id": item_id, "step_id": step_id, "outcome": outcome, "reason": reason, "actor": actor,
                    "slice_id": slice_id, "via": via, "fields": fields, "blind": bool(blind)}
        now_s = time.time()
        with self._lock:
            for t in [t for t, p in self._pending.items() if p["expires"] < now_s and not p["result"]]:
                del self._pending[t]
            item = self.load_items(slice_id)[0].get(item_id)
            kind = (item or {}).get("type", "rule_review")
            if not confirm_token:
                bad = self._vote_errors(item, step_id, actor, outcome, reason, via, fields, slice_id)
                if bad:
                    return (404 if item is None else 400), {"status": "invalid", "written": False, "errors": bad}, None
                after, effects = self._apply_vote(item, actor, outcome, reason, via, "(at confirm)", fields, blind)
                entry = self.current_entry(slice_id, kind, item["target"])
                closes = after["state"] != "open"
                token = secrets.token_urlsafe(16)
                self._pending[token] = {"proposal": proposal, "expires": now_s + TOKEN_TTL, "result": None,
                                        "expected": {"item": item["revision"], "entry": revision(entry)}}
                return 200, {"status": "dry_run", "written": False, "item": item_id, "rule": item["target"],
                             "type": kind, "item_revision": item["revision"], "after_state": after["state"],
                             "effects": effects, "before": entry,
                             "after": self._export_entry(after, "(at confirm)") if closes else None,
                             "expected_revision": revision(entry), "confirm_token": token,
                             "message": "Nothing written. Show the effects, the before and the after to the person. "
                                        "Call again with the same arguments and confirm_token only after the person "
                                        f"says yes. The token expires in {TOKEN_TTL // 60} minutes."}, None
            p = self._pending.get(confirm_token)
            if p is None:
                return 404, {"status": "unknown_token", "written": False,
                             "errors": ["no such confirm_token, or it expired"]}, None
            if p["proposal"] != proposal:
                return 400, {"status": "mismatch", "written": False,
                             "errors": ["the confirm call must repeat the proposal unchanged"]}, None
            if p["result"]:
                return 200, {**p["result"], "repeat": True}, None
            bad = self._vote_errors(item, step_id, actor, outcome, reason, via, fields, slice_id)
            if not bad and item["revision"] != p["expected"]["item"]:
                bad = [f"the item changed after the dry run (revision {p['expected']['item']} -> {item['revision']})"]
            entry = self.current_entry(slice_id, kind, item["target"]) if item else None
            now = now_iso()
            after, effects = (None, None) if bad else self._apply_vote(item, actor, outcome, reason, via, now, fields, blind)
            if not bad and after["state"] != "open" and revision(entry) != p["expected"]["entry"]:
                bad = ["someone changed the entry of this target after the dry run (for example the plugin "
                       "record_review.py); propose again"]
            if bad:
                del self._pending[confirm_token]
                return 409, {"status": "conflict", "written": False, "errors": bad, "current": entry,
                             "expected_revision": p["expected"]["entry"], "current_revision": revision(entry),
                             "current_state": item and item["state"], "item_revision": item and item["revision"]}, None
            exported = self._export_entry(after, now) if after["state"] != "open" else None
            seq = self._append_event(slice_id, {"item": item_id, "rule": item["target"], "event": "vote", "at": now,
                                                "actor": actor, "via": via, "step": step_id, "outcome": outcome,
                                                "reason": reason.strip(), "effects": effects,
                                                "state_before": item["state"], "state_after": after["state"],
                                                "review_before": entry if exported else None,
                                                "review_after": exported, "before": item, "after": after})
            if exported:
                self._export(slice_id, kind, item["target"], exported)
            result = {"status": "written", "written": True, "item": item_id, "rule": item["target"], "type": kind,
                      "item_revision": after["revision"], "state": after["state"], "effects": effects,
                      "before": entry if exported else None, "exported": exported,
                      "revision": revision(exported) if exported else None, "logSeq": seq,
                      "files": [self.ex.rel(self.items_log(slice_id))] + (self.export_files(slice_id, kind) if exported else [])}
            p["result"] = result
        change = {"type": "changed", "what": "item", "event": "vote", "slice": slice_id, "item": item_id,
                  "rule": item["target"], "itemType": kind, "state": after["state"], "actor": actor, "via": via,
                  "logSeq": seq, "verdict": exported and exported["verdict"]}
        return 200, result, change

    # ------------------------------------------------------------------ reads

    def open_votes(self, slice_id, item_type):
        """The open items of one type, by target: the item, its current step, the role, the quorum and the votes so
        far (who, outcome, reason, fields, blind). For a page that shows how far a group vote has come."""
        out = {}
        for i in self.load_items(slice_id)[0].values():
            if i["state"] == "open" and i.get("type", "rule_review") == item_type:
                s = i["steps"][i["current"]]
                out[i["target"]] = {"item": i["id"], "step": s["id"], "role": s["role"], "quorum": s["quorum"],
                                    "reasonRequired": bool(s.get("reason_required")), "pageOnly": bool(s.get("page_only")),
                                    "votes": [{k: v[k] for k in ("actor", "outcome", "reason", "at", "fields", "blind")
                                               if k in v} for v in s["votes"]]}
        return out

    def get_item(self, item_id, slice_id):
        items, history = self.load_items(slice_id)
        if item_id not in items:
            raise NotFound(f"{item_id} not found in {slice_id}")
        return {"item": items[item_id],
                "history": [{k: e[k] for k in e if k not in ("before", "after")} for e in history[item_id]]}

    def queue(self, actor, slice_id):
        """The open items whose current step needs this person (by role), and that the person has not decided."""
        roles = self.roles(actor)
        out = []
        for i in self.load_items(slice_id)[0].values():
            if i["state"] == "open":
                s = i["steps"][i["current"]]
                if s["role"] in roles and not any(v["actor"] == actor for v in s["votes"]):
                    out.append({"item": i["id"], "type": i.get("type", "rule_review"), "rule": i["target"], "title": i["title"], "priority": i["priority"],
                                "step": s["id"], "role": s["role"], "votes": len(s["votes"]), "quorum": s["quorum"]})
        return {"slice": slice_id, "actor": actor, "roles": roles, "items": out}

    def changes(self, slice_id, since_seq=0, limit=50):
        """The item events after since_seq (the line number in review_items.log.jsonl), oldest first."""
        rows = [{k: e.get(k) for k in ("seq", "item", "rule", "event", "at", "actor", "via", "step", "outcome",
                                       "reason", "state_before", "state_after", "review_before", "review_after")}
                for e in self.events(slice_id) if e["seq"] > since_seq]
        last = rows[-1]["seq"] if rows else since_seq
        rows = rows[:limit]
        return {"slice": slice_id, "events": rows, "last_seq": rows[-1]["seq"] if rows else since_seq,
                "more": bool(rows) and rows[-1]["seq"] < last,
                "sourceFiles": [self.ex.rel(self.items_log(slice_id))]}
