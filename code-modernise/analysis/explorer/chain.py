"""The layers of the traceability chain, and the state of each slice on each layer. No AI, no network.

Run from the workspace root (code-modernise):  python -I analysis/explorer/chain.py [slice ...]
It writes data/chain.json (build_all.py also does this, after the has map). The lesson table "Where each layer is in the
explorer" (docs/learn/ba/the-traceability-chain.md, :::chain) is rendered from that file by build_docs.py.

The has map (slices.py has()) says only that a data file exists. This module is the only place where a layer gets a
state and the words for it, so that AI output can never read as approved (layer-states-design.md):
- A rule gives the items of a layer by state, and a detail with no state words ("3 tables", "stage `j3-s4` only").
- cell() checks the rule: items only when a part of the layer is true, no state above the layer's ceiling, and a state
  that needs a person (SME group confirmed, approved) only with a signature of a person whose role is in
  service/people.json. A breach stops the build.
- The state of a cell is the WEAKEST state of its items: a Yes never says more than its weakest item.
"""

import datetime
import enum
import json
import os
import sys
from dataclasses import dataclass, field

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from slices import DATA, PARTS, SLICES, has, pick  # noqa: E402  the slices and the has map (slices.py)

PEOPLE = os.path.join(HERE, "service", "people.json")
GROUP_QUORUM = 2      # an SME group is 2 or more people who agree (the group routes of service/routes.json)


class State(enum.Enum):
    """The state of the items of a layer: (id, the words of the cell, rank). The rank orders the states, weakest
    first. Only SME_GROUP and APPROVED need a person, and they need a signature."""
    SOURCE = ("source", "", 0)                                  # the code or a build: no AI and no gate
    AI = ("ai", "AI, not SME-checked", 1)
    PROTOTYPE = ("prototype", "prototype tests, fictional data", 1)
    AGGREGATE = ("aggregate", "aggregate counts only", 1)
    DRAFT = ("draft", "draft", 2)
    SME_GROUP = ("sme-group", "SME group confirmed, not approved", 3)
    APPROVED = ("approved", "approved", 4)

    @property
    def id(self):
        return self.value[0]

    @property
    def words(self):
        return self.value[1]

    @property
    def rank(self):
        return self.value[2]

    @property
    def needs_person(self):
        return self in (State.SME_GROUP, State.APPROVED)


# Words that only a state may say. A rule's detail must not hold them (test_slices.py), so that a rule cannot write
# "approved" itself.
STATE_WORDS = ("approved", "validated", "confirmed", "SME", "signed")


@dataclass(frozen=True)
class Signature:
    """A person who decided, from a file that the service or build_gates.py wrote. The role is in people.json."""
    person: str
    role: str
    at: str
    ref: str = ""


@dataclass(frozen=True)
class Cell:
    """One slice on one layer. breakdown: the number of items in each state; none means No."""
    breakdown: dict = field(default_factory=dict)    # State -> int
    detail: str = ""        # from the rule, with no state words
    todo: str = ""          # for a No: what would fill it, for example "12 questions for the policy owner"
    signed: tuple = ()      # Signature, for the states that need a person

    @property
    def state(self):
        """The weakest state with items, or None for No."""
        have = [s for s, n in self.breakdown.items() if n]
        return min(have, key=lambda s: s.rank) if have else None

    def text(self, ceiling=None):
        """The words of the cell: "No[ (todo)]", "Yes[: detail]" for SOURCE, else "Yes[: detail] (words, ...)". With
        more than one state, each has its count. A gated ceiling that no item has reached is given as 0."""
        if self.state is None:
            return "No" + (f" ({self.todo})" if self.todo else "")
        head = "Yes" + (f": {self.detail}" if self.detail else "")
        have = sorted(((s, n) for s, n in self.breakdown.items() if n), key=lambda x: x[0].rank)
        if have == [(State.SOURCE, have[0][1])]:
            return head
        many = len(have) > 1
        if ceiling is not None and ceiling.needs_person and not self.breakdown.get(ceiling):
            have.append((ceiling, 0))
            many = True
        parts = [f"{n:,} {s.words}" if many else s.words for s, n in have if s is not State.SOURCE]
        return f"{head} ({'; '.join(parts)})"


@dataclass(frozen=True)
class Facts:
    """What a rule may read for one slice: the has map and the data files of data/<slice>/."""
    slice_id: str
    has: dict

    def json(self, name):
        try:
            with open(os.path.join(DATA, self.slice_id, name), encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    def cards(self, kind):
        return [c for c in (self.json("rules_index.json") or {}).get("cards", []) if c.get("type") == kind]


# ---------------------------------------------------------------- the rules of the layers

def n_word(n, one, many):
    return f"{n:,} {one if n == 1 else many}"


def rule_cards(kind, one="card", many="cards"):
    def rule(f):
        n = len(f.cards(kind))
        return Cell({State.AI: n}, n_word(n, one, many))
    return rule


def rule_links(source):
    """A link pass: AI links, with the number of rules it has assessed."""
    def rule(f):
        n = (f.has.get("rulesLinked") or {})
        done, of = n.get(source, 0), n.get("of", 0)
        return Cell({State.AI: done}, f"{done:,} of {of:,} rules assessed") if done else Cell({State.AI: 1})
    return rule


def rule_code(f):
    detail = "" if f.has.get("production") else "blocks only, no production comparison"
    return Cell({State.SOURCE: 1}, detail)


def group_confirmed(f):
    """{DEC id: {"state", "signed"}}: the decision records that an SME group confirmed (build_gates.py)."""
    return (f.json("decision_tables.json") or {}).get("decisions") or {}


def rule_decisions(f):
    """The decision records of the deck. A record is AI until an SME group confirms it (build_gates.py lists it in
    decision_tables.json, with the signatures of the group)."""
    deck = f.json("decisions.json") or {}
    recs = [r for st in deck.get("stages", []) for r in st.get("records", []) if r.get("kind") == "decision"]
    gates = group_confirmed(f)
    group = [gates[r["id"]] for r in recs if (gates.get(r["id"]) or {}).get("state") == State.SME_GROUP.id]
    stages = [st["id"] for st in deck.get("stages", [])]
    where = ("stage " if len(stages) == 1 else "stages ") + ", ".join(f"`{s}`" for s in stages) + " only"
    return Cell({State.AI: len(recs) - len(group), State.SME_GROUP: len(group)},
                f"{where}, {n_word(len(recs), 'decision', 'decisions')}", signed=signatures(group))


def rule_gated(name, key, one, many, todo=""):
    """A file of build_gates.py: its items, each with a "state" and its signatures. An item whose approval no longer
    holds (its content changed) is a draft again, and the detail counts it as lapsed."""
    def rule(f):
        items = (f.json(name) or {}).get(key, [])
        by = {}
        for it in items:
            s = state_of(it.get("state"))
            by[s] = by.get(s, 0) + 1
        lapsed = sum(1 for it in items if it.get("lapsed"))
        detail = n_word(len(items), one, many) + (f", {lapsed:,} lapsed" if lapsed else "")
        return Cell(by, detail, todo, signatures(items))
    return rule


# ---------------------------------------------------------------- the next step of a No (counts only, no state)

def todo_tables(f):
    n = len(group_confirmed(f))
    return f"{n_word(n, 'decision', 'decisions')} confirmed by an SME group" if f.json("decisions.json") else ""


def todo_policy(f):
    """The policy questions: the records with no business source, and the "may" legislation rule cards."""
    deck = f.json("decisions.json") or {}
    n = sum(1 for st in deck.get("stages", []) for r in st.get("records", []) if r.get("noBusinessSource"))
    n += sum(1 for c in f.cards("legislation") if c.get("deontic") == "may")
    return f"{n_word(n, 'question', 'questions')} for the policy owner" if n else ""


def todo_evidence(f):
    plans = (f.json("operations_plan.json") or {}).get("plans") or []
    if not plans:
        return "no operations map yet; the data owner approves the queries first"
    return "the data owner has not approved the query plan, or its counts are not fetched"


def rule_tests(f):
    t = f.json("tests.json") or {}
    n = len(t.get("rules") or {})
    return Cell({State.PROTOTYPE: n}, n_word(n, "rule", "rules"))


def state_of(value):
    for s in State:
        if s.id == value:
            return s
    raise SystemExit(f"chain.py: unknown state {value!r}")


def signatures(items):
    """The signatures of the items: every person in their "signed" lists."""
    return tuple(Signature(p["person"], p["role"], p["at"], p.get("ref", "")) for it in items for p in it.get("signed", []))


@dataclass(frozen=True)
class Layer:
    id: str
    label: str
    holds: str          # the "What the explorer holds" cell
    gate: str           # who has to decide before the layer is more than AI or a draft
    ceiling: State      # the highest state that the layer can show
    rule: object        # Facts -> Cell
    signers: tuple = () # (State, role): the role that a signature of that state needs on this layer
    todo: object = None # Facts -> str: the next step of a No, in counts (never a state)

    @property
    def parts(self):
        """The has map parts of the layer (slices.py PARTS): one list, so the two cannot differ."""
        return tuple(k for k, (_, layer) in PARTS.items() if layer == self.id)


# In the order of the chain, from the law to the evidence.
LAYERS = (
    Layer("legislationLink", "Legislation", "Links from code rule cards to provisions, with a quote", "none", State.AI,
          rule_links("legislation")),
    Layer("legislativeRule", "Legislative rule", "Legislation rule cards (`LRULE-`)", "none", State.AI,
          rule_cards("legislation")),
    Layer("decisionRequirement", "Decision requirement", "Decision records of a journey stage, on the Decision review page",
          "an SME group", State.SME_GROUP, rule_decisions, ((State.SME_GROUP, "SME"),)),
    Layer("decisionTable", "Decision table", "Tables drafted from decisions that an SME group confirmed",
          "an approver", State.APPROVED, rule_gated("decision_tables.json", "tables", "table", "tables"),
          ((State.APPROVED, "Approver"),), todo_tables),
    Layer("policy", "Policy statement", "Positions that people wrote in the policy register",
          "the policy owner", State.APPROVED, rule_gated("policy.json", "positions", "position", "positions"),
          ((State.APPROVED, "Policy owner"),), todo_policy),
    Layer("businessRule", "Business rule", "Code rules that an SME group confirmed. Not approved rules",
          "an SME group", State.SME_GROUP, rule_gated("business_rules.json", "rules", "rule", "rules"),
          ((State.SME_GROUP, "SME"),)),
    Layer("procedure", "Procedure", "Procedure rule cards (`PRULE-`) from an officer procedure", "none", State.AI,
          rule_cards("procedure")),
    Layer("guidance", "Operational guidance", "Links from code rule cards to knowledge base answers", "none", State.AI,
          rule_links("kbase")),
    Layer("systemRule", "System rule", "Code rule cards (`RULE-`)", "none", State.AI, rule_cards("code")),
    Layer("code", "Code", "The blocks, and the comparison with production", "none", State.SOURCE, rule_code),
    Layer("tests", "Test cases", "Tests of the reimagined prototype that name a code rule card (`build_tests.py`)",
          "tests of the real system", State.PROTOTYPE, rule_tests),
    Layer("evidence", "Operational evidence", "Counts of real cases by stage, never a case row (`fetch_operations.py`)",
          "the data owner", State.AGGREGATE, rule_gated("evidence.json", "counts", "stage count", "stage counts"),
          todo=todo_evidence),
)


def roles():
    try:
        with open(PEOPLE, encoding="utf-8") as f:
            return json.load(f)["people"]
    except (OSError, ValueError, KeyError):
        return {}


def cell(layer, facts, people=None):
    """The rule's cell, checked. Stops on a breach: items with no true part (or no items with one), a state above the
    layer's ceiling, a state word in the detail, or a state that needs a person without the signatures of the layer's
    role for it (signers) in people.json: 2 or more different people for SME_GROUP, 1 for APPROVED."""
    people = roles() if people is None else people
    present = any(facts.has.get(p) for p in layer.parts)
    if not present:
        return Cell(todo=layer.todo(facts) if layer.todo else "")
    c = layer.rule(facts)
    where = f"chain.py: {facts.slice_id}, {layer.label}"
    if c.state is None:
        raise SystemExit(f"{where}: a part is true but the rule found no items")
    over = [s.id for s, n in c.breakdown.items() if n and s.rank > layer.ceiling.rank]
    if over:
        raise SystemExit(f"{where}: {', '.join(over)} is above the ceiling of the layer ({layer.ceiling.id})")
    words = [w for w in STATE_WORDS if w.lower() in c.detail.lower()]
    if words:
        raise SystemExit(f"{where}: the detail {c.detail!r} says {', '.join(words)}; only a state may")
    need = dict(layer.signers)
    for s, n in c.breakdown.items():
        if not (n and s.needs_person):
            continue
        role = need.get(s)
        who = {sig.person for sig in c.signed if sig.role == role and role in people.get(sig.person, [])}
        least = GROUP_QUORUM if s is State.SME_GROUP else 1
        if role is None or len(who) < least:
            raise SystemExit(f"{where}: {n} items are {s.id} with no signature of {least} or more people with the "
                             f"role {role or '(none for this layer)'} in people.json")
    return c


def derive(slice_id, people=None):
    """{layer id: Cell} for one slice, from its has map and data/<slice>/."""
    facts = Facts(slice_id, has(slice_id))
    return {layer.id: cell(layer, facts, people) for layer in LAYERS}


def to_json(layer, c):
    return {"state": c.state.id if c.state else None, "breakdown": {s.id: n for s, n in c.breakdown.items() if n},
            "detail": c.detail, "text": c.text(layer.ceiling),
            "signed": [{"person": s.person, "role": s.role, "at": s.at, "ref": s.ref} for s in c.signed]}


def chain_json(slice_ids=None):
    """The document of data/chain.json, with no "generated" (test_slices.py compares it)."""
    ids = pick(slice_ids or [])
    people = roles()
    return {"source": "chain.py over the has map (data/slices.json) and data/<slice>/",
            "states": {s.id: s.words for s in State},
            "layers": [{"id": l.id, "label": l.label, "holds": l.holds, "parts": list(l.parts), "gate": l.gate,
                        "ceiling": l.ceiling.id} for l in LAYERS],
            "slices": {sid: {l.id: to_json(l, c) for l, c in zip(LAYERS, derive(sid, people).values())} for sid in ids}}


def write_chain(slice_ids=None):
    """Write data/chain.json for every slice (a temp file and a rename). slice_ids is accepted for build_all.py, but
    the file always holds every slice, so that a build of one slice cannot drop the others."""
    doc = {"generated": datetime.datetime.now().astimezone().isoformat(timespec="seconds"), **chain_json(list(SLICES))}
    path = os.path.join(DATA, "chain.json")
    with open(path + ".part", "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    os.replace(path + ".part", path)
    return doc


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    doc = write_chain(pick(sys.argv[1:]))
    for sid, cells in doc["slices"].items():
        print(sid)
        for l in doc["layers"]:
            print(f"  {l['label']}: {cells[l['id']]['text']}")
