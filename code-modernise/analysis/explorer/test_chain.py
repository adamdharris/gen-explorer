"""Check the guards of chain.py: AI output can never read as approved. No AI, no network, no files written.

Run from the workspace root (code-modernise):  python -I analysis/explorer/test_chain.py

1. The state of a cell is its weakest state, and the words say every state with its count.
2. cell() stops on a state above the layer's ceiling, a state word in a rule's detail, items with no true part, and a
   state that needs a person without the signatures of the layer's role (an SME cannot approve; one SME is no group).
3. A signed cell of a person with the role passes.
4. The rules of the gated layers read the files of build_gates.py: an SME group's decisions, draft, approved and lapsed
   tables, policy positions, business rules and aggregate evidence; each still passes the guards only with the signers.
5. A No gives its next step in counts: the decisions an SME group confirmed, the policy questions, the operations map.
"""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from dataclasses import dataclass  # noqa: E402
from chain import LAYERS, Cell, Facts, Layer, Signature, State, cell  # noqa: E402

results = []


def check(ok, label, detail=""):
    results.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + label + (f"  ({detail})" if detail and not ok else ""))


def stops(layer, facts, people, word):
    try:
        cell(layer, facts, people)
        return False
    except SystemExit as e:
        return word in str(e)


TABLES = next(layer for layer in LAYERS if layer.id == "decisionTable")
on = Facts("sample_orders", {"decisionTables": True})
people = {"Ann": ["Approver"], "Bob": ["SME"]}


def layer(rule, base=TABLES):
    return Layer(base.id, base.label, base.holds, base.gate, base.ceiling, rule, base.signers)


# 1. The words
c = Cell({State.DRAFT: 3, State.APPROVED: 1}, "4 tables", signed=(Signature("Ann", "Approver", "2026-12-01"),))
check(c.state is State.DRAFT, "a cell with draft and approved items is draft (its weakest state)")
check(c.text(State.APPROVED) == "Yes: 4 tables (3 draft; 1 approved)", "the words give each state with its count", c.text(State.APPROVED))
check(Cell({State.AI: 5}, "5 cards").text(State.AI) == "Yes: 5 cards (AI, not SME-checked)", "one AI state has no count")
check(Cell({State.AI: 42}, "42 decisions").text(State.SME_GROUP) == "Yes: 42 decisions (42 AI, not SME-checked; 0 SME group confirmed, not approved)",
      "a gated layer says that no item has reached its ceiling")
check(Cell().text(State.APPROVED) == "No" and Cell(todo="2 questions").text() == "No (2 questions)", "a No, with its next step")

# 2. The stops
check(stops(layer(lambda f: Cell({State.AI: 2}, "2 tables")), Facts("x", {"decisionTables": True}), people, "")
      is False, "AI items on a layer whose ceiling is approved are allowed (they read as AI)")
BUSINESS = next(x for x in LAYERS if x.id == "businessRule")
check(stops(layer(lambda f: Cell({State.APPROVED: 1}, "1 rule", signed=(Signature("Ann", "Approver", "d"),)), BUSINESS),
            Facts("x", {"businessRules": True}), people, "above the ceiling"), "a business rule can never be approved")
check(stops(layer(lambda f: Cell({State.DRAFT: 1}, "1 approved table")), on, people, "only a state may"),
      "a rule's detail cannot say approved")
check(stops(layer(lambda f: Cell({State.APPROVED: 1}, "1 table")), on, people, "no signature"),
      "approved with no signature stops")
check(stops(layer(lambda f: Cell({State.APPROVED: 1}, "1 table", signed=(Signature("Bob", "Approver", "d"),))), on, people,
            "no signature"), "approved signed by a person without the role in people.json stops")
check(stops(layer(lambda f: Cell()), on, people, "no items"), "a true part with no items stops")
check(cell(layer(lambda f: Cell({State.AI: 1}, "1 table")), Facts("x", {}), people).state is None,
      "a layer with no true part is No, whatever the rule says")

check(stops(layer(lambda f: Cell({State.APPROVED: 1}, "1 table", signed=(Signature("Bob", "SME", "d"),))), on, people,
            "no signature"), "an SME's signature cannot approve a decision table")
DECS = next(x for x in LAYERS if x.id == "decisionRequirement")
one_sme = (Signature("Bob", "SME", "d"),)
check(stops(layer(lambda f: Cell({State.SME_GROUP: 1}, "1 decision", signed=one_sme), DECS), Facts("x", {"decisions": True}),
            people, "2 or more"), "one SME is not an SME group")
two = {"Bob": ["SME"], "Cy": ["SME"]}
check(cell(layer(lambda f: Cell({State.SME_GROUP: 1}, "1 decision", signed=one_sme + (Signature("Cy", "SME", "d"),)), DECS),
           Facts("x", {"decisions": True}), two).state is State.SME_GROUP, "two SMEs are an SME group")

# 3. A signed cell
ok = cell(layer(lambda f: Cell({State.APPROVED: 1}, "1 table", signed=(Signature("Ann", "Approver", "d", "ref 1"),))), on, people)
check(ok.state is State.APPROVED, "approved, signed by a person with the Approver role, passes")

# 4. The gated layers over the files of build_gates.py (no real files: a Facts that reads a dict)
@dataclass(frozen=True)
class Files(Facts):
    files: tuple = ()

    def json(self, name):
        return dict(self.files).get(name)


def facts(has, **files):
    return Files("x", has, tuple((k.replace("_json", ".json"), v) for k, v in files.items()))


L = {x.id: x for x in LAYERS}
team = {"Sam": ["SME"], "Sue": ["SME"], "Ann": ["Approver"], "Pat": ["Policy owner"]}
sig = lambda who, role: {"person": who, "role": role, "at": "2026-11-13", "ref": "ITEM-1"}  # noqa: E731
group = {"state": "sme-group", "signed": [sig("Sam", "SME"), sig("Sue", "SME")]}
deck = {"stages": [{"id": "j3-s4", "records": [{"id": "DEC-1", "kind": "decision"}, {"id": "DEC-2", "kind": "decision"},
                                                {"id": "ACT-1", "kind": "action", "noBusinessSource": True}]}]}
c = cell(L["decisionRequirement"], facts({"decisions": True}, decisions_json=deck,
                                          decision_tables_json={"decisions": {"DEC-1": group}}), team)
check(c.text(State.SME_GROUP) == "Yes: stage `j3-s4` only, 2 decisions (1 AI, not SME-checked; 1 SME group confirmed, not approved)",
      "a decision that an SME group confirmed (build_gates.py) reads as SME group confirmed; the rest stay AI", c.text(State.SME_GROUP))
one = {"state": "sme-group", "signed": [sig("Sam", "SME")]}
check(stops(L["decisionRequirement"], facts({"decisions": True}, decisions_json=deck,
                                            decision_tables_json={"decisions": {"DEC-1": one}}), team, "2 or more"),
      "a decision file that claims a group with one SME stops the build")
tabs = {"decisions": {"DEC-1": group}, "tables": [
    {"id": "TBL-DEC-1", "state": "approved", "signed": [sig("Ann", "Approver")]},
    {"id": "TBL-DEC-2", "state": "draft", "signed": [], "lapsed": {"revision": "abc"}}]}
c = cell(L["decisionTable"], facts({"decisionTables": True}, decision_tables_json=tabs), team)
check(c.text(State.APPROVED) == "Yes: 2 tables, 1 lapsed (1 draft; 1 approved)", "a draft, an approved and a lapsed table", c.text(State.APPROVED))
forged = {"tables": [{"id": "TBL-DEC-1", "state": "approved", "signed": [sig("Sam", "Approver")]}]}
check(stops(L["decisionTable"], facts({"decisionTables": True}, decision_tables_json=forged), team, "no signature"),
      "a table file that names an approver without the role in people.json stops the build")
pol = {"positions": [{"id": "POL-1", "state": "approved", "signed": [sig("Ann", "Approver")]}]}
check(stops(L["policy"], facts({"policy": True}, policy_json=pol), team, "no signature"),
      "an approver cannot approve a policy position: only the policy owner role")
pol = {"positions": [{"id": "POL-1", "state": "approved", "signed": [sig("Pat", "Policy owner")]}, {"id": "POL-2", "state": "draft"}]}
check(cell(L["policy"], facts({"policy": True}, policy_json=pol), team).text(State.APPROVED) == "Yes: 2 positions (1 draft; 1 approved)",
      "a policy position approved by the policy owner role")
br = {"rules": [{"id": "RULE-1", "state": "sme-group", "signed": group["signed"]}]}
check(cell(L["businessRule"], facts({"businessRules": True}, business_rules_json=br), team).text(State.SME_GROUP)
      == "Yes: 1 rule (SME group confirmed, not approved)", "a business rule that an SME group confirmed")
check(stops(L["businessRule"], facts({"businessRules": True}, business_rules_json={"rules": [{"id": "RULE-1", "state": "approved"}]}),
            team, "above the ceiling"), "a business rule file that says approved stops the build")
ev = {"counts": [{"stage": "j3-s4", "cases": 120, "state": "aggregate"}]}
check(cell(L["evidence"], facts({"evidence": True}, evidence_json=ev), team).text(State.AGGREGATE)
      == "Yes: 1 stage count (aggregate counts only)", "evidence reads as aggregate counts only")
check(stops(L["evidence"], facts({"evidence": True}, evidence_json={"counts": [{"stage": "j3-s4", "state": "sme-group"}]}),
            team, "above the ceiling"), "evidence can never read as confirmed")

# 5. The next step of a No, in counts
check(cell(L["decisionTable"], facts({}, decisions_json=deck, decision_tables_json={"decisions": {"DEC-1": group}}), team).text()
      == "No (1 decision confirmed by an SME group)", "a No table gives the decisions an SME group confirmed")
cards = {"cards": [{"id": "LRULE-1", "type": "legislation", "deontic": "may"}, {"id": "LRULE-2", "type": "legislation", "deontic": "must"}]}
check(cell(L["policy"], facts({}, decisions_json=deck, rules_index_json=cards), team).text()
      == "No (2 questions for the policy owner)", "a No policy gives the questions: no business source, and may")
check(cell(L["evidence"], facts({}), team).text().startswith("No (no operations map yet"), "a No evidence says the map comes first")

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
