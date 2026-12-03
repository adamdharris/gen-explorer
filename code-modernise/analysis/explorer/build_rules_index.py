"""Write data/<slice>/rules_index.json for the Rules page (rules.html): the code rules, the legislation rules and the
procedure rules of a slice in one card shape, with the links between them. Also write data/<slice>/procedure_screens.json
for the System Explorer: the procedure steps of each screen. No AI, no graph access.

Run from the workspace root (code-modernise), after build_explorer_data.py, legislation_map.py report --publish and
procedure_map.py ingest2:
  python -I analysis/explorer/build_rules_index.py [slice]     # every slice in slices.py when you give none

Inputs: analysis/<slice>/rules_result.json (the code rules, through build_explorer_data.load_rules),
analysis/<slice>/legislation_links.json (the links of each code rule), explorer/data/<slice>/legislation_rules.json
(the legislation rule cards), analysis/<slice>/procedure_rules/rules_result.json (the client layer procedure rule cards) and
analysis/<slice>/_procmap/ (the screenshot checks and the screen calls). A slice with no map of a type has no cards of it.

Card shape (all types): id, type ("code", "legislation" or "procedure"), name, category, priority, plainEnglish, given,
when, then, parameters, edgeCases, confidence, smeQuestion, source {label, url, version}, links [{to, relation, linkType,
why}]. A link is "supports", "conflicts" or "context" (code to legislation or procedure, and back), or "depends on"
(legislation to legislation). The links are AI output, not legal advice.

A procedure step joins a screen in two ways, both with no AI: the card cites a screenshot whose title matches the screen
(procedure_map.py ingest1), or the card has a "supports" link to a code rule of the screen block or of a block that the
screen calls.
"""

import datetime
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from slices import pick  # noqa: E402  the slices (slices.py)
from paths import ANALYSIS  # noqa: E402  the workspace analysis folder, or inputs/analysis in a clone (paths.py)
CARD_KEYS = ("name", "category", "priority", "plainEnglish", "given", "when", "then", "parameters", "edgeCases",
             "confidence", "smeQuestion")


def load_build():
    spec = importlib.util.spec_from_file_location("build_explorer_data", os.path.join(HERE, "build_explorer_data.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def text(v):
    return "; ".join(v) if isinstance(v, list) else (v or "")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    for slice_id in pick(sys.argv[1:]):
        build_slice(slice_id)


def build_slice(slice_id):
    build = load_build()
    folder = os.path.join(ANALYSIS, slice_id)
    rules, _ = build.load_rules(folder)
    links = build.read_json(os.path.join(folder, "legislation_links.json"), {"rules": {}})
    leg = build.read_json(os.path.join(HERE, "data", slice_id, "legislation_rules.json"), {"cards": []})
    version3 = links.get("version") == 3
    cards = []
    for r in rules:
        main_ref = next((x for x in r["refs"] if x["primary"]), r["refs"][0] if r["refs"] else None)
        out = []
        for x in (links["rules"].get(r["id"], {}).get("links", []) if version3 else []):
            out.append({"to": x["answerId"], "relation": x["relation"], "linkType": x.get("linkType", ""), "why": x.get("why", "")})
        cards.append({"id": r["id"], "type": "code", **{k: text(r.get(k)) for k in CARD_KEYS},
                      "review": r.get("review"),
                      "source": {"label": f"{main_ref['block']}:{main_ref['from']}-{main_ref['to']}" if main_ref else r["source"],
                                 "block": main_ref["block"] if main_ref else None, "version": None},
                      "links": out})
    by_code = {c["id"]: c for c in cards}
    for c in leg["cards"]:
        out = [{"to": x["rule"], "relation": x["relation"], "linkType": x["linkType"], "why": x["why"]} for x in c.get("implementedBy") or []]
        out += [{"to": rid, "relation": "context", "linkType": "", "why": ""} for rid in c.get("contextFor") or [] if rid in by_code]
        out += [{"to": t, "relation": "depends on", "linkType": d["type"], "why": d.get("quote", "")}
                for d in c.get("dependsOn") or [] for t in d.get("lruleIds") or []]
        out += [{"to": t, "relation": "depended on by", "linkType": "", "why": ""} for t in c.get("dependedOnBy") or []]
        cards.append({"id": c["id"], "type": "legislation", **{k: text(c.get(k)) for k in CARD_KEYS},
                      "kind": c.get("kind"), "ruleType": c.get("ruleType"), "deontic": c.get("deontic"), "quote": c.get("quote"),
                      "suspectedSourceDefect": c.get("suspectedSourceDefect") or "",
                      "source": {"label": f"{c['provision']} ({c['source']})", "url": c["url"], "version": c["version"]},
                      "links": out})
    proc, screens = procedure_cards(build, folder, rules, by_code)
    cards += proc
    out = {"generated": datetime.datetime.now().isoformat(timespec="seconds"), "slice": slice_id,
           "types": {"code": "Code rules (from the CA Gen code)", "legislation": "Legislation rules (from the law)",
                     "procedure": "Procedure rules (from the client layer procedure)"},
           "legislationModel": leg.get("model"), "cards": cards}
    write(os.path.join(HERE, "data", slice_id, "rules_index.json"), out)
    write(os.path.join(HERE, "data", slice_id, "procedure_screens.json"),
          {"generated": out["generated"], "source": "client layer procedure for sample orders", "screens": screens})
    n = sum(len(c["links"]) for c in cards)
    print(f"[{slice_id}] wrote rules_index.json: {len(rules)} code rules, {len(leg['cards'])} legislation rules, "
          f"{len(proc)} procedure rules, {n} links (both ways)")
    print(f"[{slice_id}] wrote procedure_screens.json: {len(screens)} screens, "
          f"{sum(len(v) for v in screens.values())} procedure steps")


# An exact EDM name counts only in the packages for orders and inventory. Elsewhere it is often another thing with
# the same word, for example "year" of a payment card or "line" of a log file (the debate rejected it).
EDM_PACKAGES = ("orders/", "inventory/")


def edm_name(e):
    """The EDM name of a card term: the one that the debate settled, or an exact match in an order package."""
    if e.get("debated"):
        return {"term": e["term"], "path": e["debated"].get("edmPath"), "match": "debated"}
    hit = e["candidates"][0] if e["match"] == "normalised" and e["candidates"] else None
    ok = hit and (hit.get("path") or "").startswith(EDM_PACKAGES)
    return {"term": e["term"], "path": hit["path"] if ok else None, "match": e["match"] if ok or not hit else "other domain"}


def write(path, obj):
    with open(path + ".part", "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(path + ".part", path)


def procedure_cards(build, folder, rules, by_code):
    """The procedure rule cards in the card shape, the back links on the code cards, and the steps of each screen."""
    res = build.read_json(os.path.join(folder, "procedure_rules", "rules_result.json"), None)
    if not res:
        return [], {}
    s1 = build.read_json(os.path.join(folder, "_procmap", "stage1.json"), {"screens": []})
    anc = build.read_json(os.path.join(folder, "_procmap", "anchors.json"), {"calls": {}, "screens": {}})
    calls = {sid: anc["calls"].get(sid, []) for sid in anc["screens"]}
    shot_screens = {s["image"].rsplit("\\", 1)[-1].rsplit("/", 1)[-1]: s["screenMatch"] for s in s1["screens"]}
    blocks_of_rule = {r["id"]: {x["block"] for x in r["refs"]} for r in rules}
    screens = {}
    cards = []
    for c in res["confirmedRules"]:
        c = dict(c, section=(c.get("section") or "").strip("* "))   # some section titles are bold lines with ** marks
        links = [x for x in c["links"] if x["rule"] in by_code]
        out = [{"to": x["rule"], "relation": x["relation"], "linkType": x.get("linkType", ""), "why": x.get("why", "")}
               for x in links]
        for x in links:
            by_code[x["rule"]]["links"].append({"to": c["id"], "relation": x["relation"], "linkType": x.get("linkType", ""),
                                                "why": x.get("why", "")})
        joins = {}
        for img in c.get("screens") or []:
            for sid in shot_screens.get(img.rsplit("\\", 1)[-1], []):
                joins.setdefault(sid, []).append(f"screenshot {img.rsplit('.', 1)[0]}")
        for sid, reach in calls.items():
            reach = {sid} | set(reach)
            for x in links:
                if x["relation"] == "supports" and blocks_of_rule.get(x["rule"], set()) & reach:
                    joins.setdefault(sid, []).append(f"code rule {x['rule']}")
        for sid, ev in joins.items():
            screens.setdefault(sid, []).append({"id": c["id"], "name": c["name"], "priority": c["priority"],
                                                "section": c["section"], "evidence": sorted(set(ev))})
        v = (c.get("debate") or {}).get("verdict") or {}
        cards.append({"id": c["id"], "type": "procedure", **{k: text(c.get(k)) for k in CARD_KEYS},
                      "quote": c.get("quote"),
                      "source": {"label": f"client layer procedure, {c['section']}, {c['paragraph']}", "url": None, "version": None},
                      "screens": sorted(joins),
                      "edm": [edm_name(e) for e in c.get("edm") or []],
                      "debate": {"decision": v.get("decision"), "reason": v.get("reason")} if v else None,
                      "links": out})
    return cards, {k: sorted(v, key=lambda x: (x["priority"], x["id"])) for k, v in sorted(screens.items())}


if __name__ == "__main__":
    main()
