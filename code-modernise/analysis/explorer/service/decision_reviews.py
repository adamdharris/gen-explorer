"""SME votes on decision records for the explorer service: the REST adapter of the decision review deck (decisions.html).

The deck is in decision-context-design.md, section 6.1. A record is a decision (DEC-), a permitted action (ACT-) or a
candidate that the referee rejected (CAND-). For a CAND- record the verdict is on the referee: "confirmed" means that the
referee was right to leave the record out, "wrong" that the referee was wrong.

This module keeps no store and no quorum rule of its own (layer-states-design.md, "Service: one vote path"). A vote is
a decision_review item of review_items.py, on the route decision-review-group of routes.json: 2 SMEs who agree, with a
reason, on the explorer page only. A vote may carry a hit policy (the field of the step). When the item is decided,
review_items.py writes <overlay>/<slice>/DECISION_REVIEWS.json:
  {"system", "version": 1, "reviews": {"<record id>": {"verdict", "at", "title", "note", "reviewer", "via", "item",
                                                        "route", "quorum", "voters", "agreed"?, "blind"?}}}
with a temp file and a rename, and one line for each write in DECISION_REVIEWS.log.jsonl. A vote from the blind sample
(section 6.2) is marked blind. It does not count toward the quorum unless the step says "blind_counts" (an open question).

This is a REST route for a person at the page, not an MCP tool, and the step is page only: an agent cannot vote. The
reviewer must have the SME role in people.json. The record must be in the built deck (data/<slice>/decisions.json).
decisions.json in analysis/ is never written.
"""
from explorer_read import BadRequest, NotFound
from review_items import PAGE, VERDICTS

TYPE = "decision_review"


class DecisionReviews:
    def __init__(self, ri):
        """ri is the ReviewItems of the service: the one vote path."""
        self.ri = ri
        self.ex = ri.ex

    def path(self, sl):
        return self.ri.export_path(sl, TYPE)          # this checks the slice

    def reviewers(self):
        return self.ri.members("SME")

    def get(self, sl):
        """The decided entries, the open votes, and the step of the route (role, quorum, reason, fields)."""
        rid, route, version = self.ri.choose_route(TYPE, "")
        step = route["steps"][0]
        return {"slice": sl, "file": self.ex.rel(self.path(sl)),
                "reviews": self.ri.current_export(sl, TYPE)["reviews"], "open": self.ri.open_votes(sl, TYPE),
                "reviewers": self.reviewers(), "verdicts": VERDICTS,
                "route": {"id": rid, "version": version, "role": step["role"], "quorum": step["quorum"],
                          "reasonRequired": bool(step.get("reason_required")), "pageOnly": bool(step.get("page_only")),
                          "fields": step.get("fields") or {}}}

    def record(self, sl, record_id, verdict, note, actor, blind=False, hit_policy="", via=PAGE):
        """One vote of one person, through the item path. Gives (status, body, change) as the review items do. The
        entry is the DECISION_REVIEWS.json entry when the vote decided the item, else None."""
        if self.ri._target(sl, TYPE, record_id) is None:
            raise NotFound(f"{record_id} is not a record of the {sl} decision deck.")
        if verdict not in VERDICTS:
            raise BadRequest(f"verdict must be one of {', '.join(VERDICTS)}.")
        if actor not in self.reviewers():
            raise BadRequest(f"{actor or 'The reviewer'} does not have the SME role in people.json.")
        fields = {"hit_policy": hit_policy} if hit_policy else {}
        status, body, changes = self.ri.record_now(record_id, sl, actor, verdict, note or "", via, TYPE, fields, blind)
        if status != 200 or not body.get("written"):
            raise BadRequest("; ".join(body.get("errors") or [body.get("status", "not written")]))
        votes = self.ri.open_votes(sl, TYPE).get(record_id)
        return 200, {"record": record_id, "item": body["item"], "state": body["state"], "effects": body["effects"],
                     "entry": body["exported"], "replaced": body["before"], "open": votes,
                     "file": self.ex.rel(self.path(sl))}, (changes[-1] if changes else None)
