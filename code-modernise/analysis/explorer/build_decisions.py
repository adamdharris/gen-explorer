"""Write data/<slice>/decisions.json for the decision review deck (decisions.html). No AI, no network.

Run from the workspace root (code-modernise), after mine_decisions.py and build_journeys.py:
  python -I analysis/explorer/build_decisions.py [slice]     # every slice in slices.py when you give none

Inputs: analysis/<slice>/decisions.json (mine_decisions.py: the decisions, the actions and every candidate with its
referee verdict), analysis/<slice>/decision_topics.json (the order of the topics), data/<slice>/journeys.json (the rule cards of each stage, with Given, When and Then),
data/<slice>/rules_index.json (a rule card that is not on the stage) and analysis/<slice>/DECISION_REVIEWS.json (the SME
verdicts so far, in the shape of RULE_REVIEWS.json). It never writes to analysis/. A slice with no decisions.json gets no
file. The design is decision-context-design.md, sections 6.1 and 6.2.

A stage that was mined by topic (keys "<stage>/<topic>") gives one deck of its topics. Then the whole-stage key
"<stage>" is an earlier run, kept for comparison, and is left out. A stage with no topics gives a deck of its own records.

The deck: one record for each decision and permitted action, and one for each candidate that the referee rejected.
An SME gives each one a verdict. For a reject, the verdict is on the referee: "confirmed" means that the referee was
right to leave the record out; "wrong" means that the referee was wrong and the record is real. The order of review:
  1. records with no business source (only the code supports them);
  2. doubtful referee rejects: the referee rejected the candidate on a judgement of scope or kind ("not this stage",
     "an officer check", "a field check, not a decision"), not because a quote failed. The referee can be wrong there;
  3. records on a P0 rule card;
  4. the rest: the other records, then the rejects where a quote did not hold or the record was the same as another.
In each group: by topic, then each decision is followed by its actions.
The blind sample (section 6.2) is BLIND_DECISIONS decisions and BLIND_ACTIONS actions, chosen with a fixed seed, so
the same build gives the same sample. The page shows them without the lenses, the referee and the agreement.
"""

import datetime
import json
import os
import random
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from paths import ANALYSIS  # noqa: E402  the workspace analysis folder, or inputs/analysis in a clone (paths.py)
from slices import pick  # noqa: E402  the slices (slices.py)

BLIND_DECISIONS, BLIND_ACTIONS = 10, 10
BLIND_SEED = "decision review blind sample 1"
GROUPS = {1: "No business source", 2: "Doubtful referee reject", 3: "On a P0 rule card", 4: "The rest"}
# A reject whose reason says that a quote failed, or that the record repeats another one, is a check of fact. The
# other rejects are a judgement of scope or kind, and go to group 2.
FACT_REJECT = re.compile(r"quotes? (do|does) not (say|support|mention)|do not support|has no business source|"
                         r"same (\w+ )?(decision|record) as|follows a rejected decision", re.I)
RULE_KEYS = ("name", "priority", "kind", "plainEnglish", "given", "when", "then", "smeQuestion", "confidence")


def read_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    for slice_id in pick(sys.argv[1:]):
        build_slice(slice_id)


def build_slice(slice_id):
    src = os.path.join(ANALYSIS, slice_id, "decisions.json")
    out = os.path.join(HERE, "data", slice_id, "decisions.json")
    mined = read_json(src, None)
    if not mined:
        print(f"{slice_id}: no analysis/{slice_id}/decisions.json, no decision deck")
        if os.path.exists(out):
            os.remove(out)
        return
    life = read_json(os.path.join(HERE, "data", slice_id, "journeys.json"), {"stages": []})
    index = {c["id"]: c for c in read_json(os.path.join(HERE, "data", slice_id, "rules_index.json"), {"cards": []})["cards"]}
    reviews = read_json(os.path.join(ANALYSIS, slice_id, "DECISION_REVIEWS.json"), {"reviews": {}})["reviews"]
    stages = {}
    for key, st in mined["stages"].items():
        if st.get("state") != "complete" and not st.get("decisions"):
            continue
        stages.setdefault(st.get("stage") or key.split("/")[0], []).append((key, st))
    # The topics in the order of decision_topics.json (the analyst's list), else in the order of decisions.json.
    named = read_json(os.path.join(ANALYSIS, slice_id, "decision_topics.json"), {"stages": {}})["stages"]
    decks = []
    for stage_id, runs in stages.items():
        rank = {f"{stage_id}/{t}": i for i, t in enumerate(named.get(stage_id, {}))}
        topics = sorted([(k, st) for k, st in runs if st.get("topic")], key=lambda kv: rank.get(kv[0], len(rank)))
        decks.append(deck(stage_id, topics or runs, life, index, mined))
    data = {"generated": datetime.datetime.now().astimezone().isoformat(timespec="seconds"), "slice": slice_id,
            "model": mined.get("model"), "promptVersion": mined.get("promptVersion"), "lenses": mined.get("lenses"),
            "groups": GROUPS, "stages": decks, "reviews": reviews}
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    for d in decks:
        n = {g: sum(1 for r in d["records"] if r["group"] == g) for g in GROUPS}
        print(f"{slice_id} {d['id']}: {len(d['topics'])} topics, {d['counts']['decisions']} decisions, "
              f"{d['counts']['actions']} actions, {d['counts']['rejects']} rejects; by group "
              + ", ".join(f"{g} {n[g]}" for g in GROUPS) + f"; blind sample {len(d['blind'])}")
    print(f"{slice_id}: {len(reviews)} SME verdicts in DECISION_REVIEWS.json")
    print(f"wrote {os.path.relpath(out, HERE)} ({os.path.getsize(out) // 1024} KB)")


def deck(stage_id, runs, life, index, mined):
    """One deck: the topics of the stage, the rule cards that its records cite, and its records in review order."""
    lstage = next((s for s in life["stages"] if s["id"] == stage_id), None)
    steps = {s["card"]: s for s in (lstage or {}).get("steps", [])}
    topics, records, cited = [], [], set()
    for t_no, (key, st) in enumerate(runs):
        topic = st.get("topic") or ""
        sources = {s["sid"]: s for s in st.get("sources", [])}
        quote = lambda e: {"kind": sources.get(e["source"], {}).get("kind"), "title": sources.get(e["source"], {}).get("title", e["source"]),
                           "url": sources.get(e["source"], {}).get("url"), "ref": sources.get(e["source"], {}).get("ref"),
                           "quote": e["quote"], "holds": e.get("holds", True)}
        by_name = {d["name"]: d["id"] for d in st.get("decisions", [])}
        base = lambda r, kind: {
            "topic": key, "topicNo": t_no, "kind": kind, "rules": r.get("rules", []), "quotes": [quote(e) for e in r.get("evidence", [])],
            "lenses": r.get("lenses") or ([r["lens"]] if r.get("lens") else []), "origin": r.get("origin", []),
            "noBusinessSource": bool(r.get("noBusinessSource")), "note": r.get("note") or ""}
        for d in st.get("decisions", []):
            records.append({**base(d, "decision"), "id": d["id"], "title": d["name"], "question": d.get("question"),
                            "decider": d.get("decider"), "outcomes": d.get("outcomes", []), "inputs": d.get("inputs", []),
                            "agreement": d.get("agreement"), "referee": d.get("referee") or "", "refereeVerdict": "keep",
                            "decisionId": d["id"]})
        for a in st.get("actions", []):
            records.append({**base(a, "action"), "id": a["id"], "title": a["action"], "actor": a.get("actor"),
                            "limits": a.get("limits") or "", "decision": a.get("decision"), "decisionId": a.get("decisionId") or by_name.get(a.get("decision")),
                            "agreement": a.get("agreement"), "referee": a.get("referee") or "", "refereeVerdict": "keep"})
        rejects = [c for c in st.get("candidates", []) if (c.get("referee") or {}).get("verdict") == "reject"]
        for c in rejects:
            reason = c["referee"].get("reason") or ""
            records.append({**base(c, "reject"), "id": f"CAND-{key.replace('/', '-')}-{c['cid']}", "candidate": c["cid"],
                            "candidateKind": c["kind"], "title": c.get("name") or c.get("action"),
                            "question": c.get("question"), "decider": c.get("decider"), "outcomes": c.get("outcomes", []),
                            "inputs": c.get("inputs", []), "actor": c.get("actor"), "limits": c.get("limits") or "",
                            "decision": c.get("decision"), "round": c.get("round"), "referee": reason, "refereeVerdict": "reject",
                            "rejectKind": "fact" if FACT_REJECT.search(reason) else "judgement",
                            "agreement": None, "decisionId": None})
        topics.append({"key": key, "topic": topic, "title": st.get("topicTitle") or st.get("title"), "rules": st.get("rules"),
                       "decisions": len(st.get("decisions", [])), "actions": len(st.get("actions", [])), "rejects": len(rejects),
                       "noBusinessSource": sum(1 for r in st.get("decisions", []) + st.get("actions", []) if r.get("noBusinessSource")),
                       "stats": st.get("stats"), "usd": st.get("usd"), "at": st.get("at")})
    for r in records:
        cited.update(r["rules"])
    rules = {}
    for rid in sorted(cited):
        s = steps.get(rid)
        if s:
            rules[rid] = {**{k: s.get(k) for k in RULE_KEYS}, "block": (s.get("screens") or [None])[0], "onStage": True}
        elif rid in index:
            c = index[rid]
            rules[rid] = {**{k: c.get(k) for k in RULE_KEYS}, "kind": c.get("category"),
                          "block": (c.get("source") or {}).get("block"), "onStage": False}
    for r in records:
        p0 = any((rules.get(x) or {}).get("priority") == "P0" for x in r["rules"])
        r["p0"] = p0
        r["group"] = (1 if r["noBusinessSource"] and r["kind"] != "reject"
                      else 2 if r["kind"] == "reject" and r["rejectKind"] == "judgement"
                      else 3 if p0 and r["kind"] != "reject" else 4)
    # In a group: by topic; each decision, then its actions; the rejects of group 4 after the other records.
    dec_no = {r["id"]: i for i, r in enumerate(records) if r["kind"] == "decision"}
    order = {r["id"]: i for i, r in enumerate(records)}
    records.sort(key=lambda r: (r["group"], r["kind"] == "reject", r["topicNo"],
                                dec_no.get(r["decisionId"], len(records)), r["kind"] != "decision", order[r["id"]]))
    rng = random.Random(BLIND_SEED)
    pool = lambda kind: sorted(r["id"] for r in records if r["kind"] == kind)
    blind = rng.sample(pool("decision"), min(BLIND_DECISIONS, len(pool("decision")))) + \
        rng.sample(pool("action"), min(BLIND_ACTIONS, len(pool("action"))))
    rng.shuffle(blind)
    st0 = runs[0][1]
    return {"id": stage_id, "title": st0.get("title") or (lstage or {}).get("title"), "journey": st0.get("journey"),
            "journeyName": st0.get("journeyName"), "topics": topics, "rules": rules, "records": records, "blind": blind,
            "counts": {k: sum(1 for r in records if r["kind"] == k[:-1]) for k in ("decisions", "actions", "rejects")},
            "blindRule": f"{BLIND_DECISIONS} decisions and {BLIND_ACTIONS} actions, fixed seed"}


if __name__ == "__main__":
    main()
