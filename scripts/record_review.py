"""Record SME verdicts on rule cards, through the review items of the explorer service. Use only answers a person gave.

  python record_review.py --workspace <code-modernise> <slice> --reviewer "<name or role>" --check '<json>'   # dry run
  python record_review.py --workspace <code-modernise> <slice> --reviewer "<name or role>" '<json>'           # record
  (The answers can also be @path to a JSON file.)

Answers: {"RULE-192": {"verdict": "confirmed", "note": "..."}, ...}. The verdict is confirmed (Right),
wrong (Wrong, or not wanted) or discuss (Not sure), as in the code-modernization /modernize-review command.

The script calls the service module <workspace>/analysis/explorer/service/review_items.py. It writes nothing itself.
For each rule, the module opens a review item (or uses the open item), and the reviewer decides the current step of
the route (rule-review-default: one SME). A P0 rule is on rule-review-p0 (2 SMEs, on the explorer page only), so this
script cannot vote on it: the dry run says so. The reviewer must have the role of the step in service/people.json.
--check is the dry run: it shows the before, the after and the effects, and writes nothing.
Without --check, the script does the dry run and the confirm of each decision. Run it only after the person saw the
dry run and said yes. A decided item writes analysis/<slice>/RULE_REVIEWS.json (format of /modernize-review, with
"reviewer", "via" and "item"), appends to RULE_REVIEWS.log.jsonl and review_items.log.jsonl, and rewrites
RULE_REVIEWS.md. If someone changed the entry of a rule after the dry run, that rule gives "conflict" and is not written.
The overlay root is --overlay, else EXPLORER_OVERLAY_ROOT, else <workspace>/analysis, as in the service.
"""

import argparse
import json
import os
import sys

VERDICTS = {"confirmed": "Right", "wrong": "Wrong, or not wanted", "discuss": "Not sure"}


def load_items(workspace, overlay):
    """The ReviewItems of the service module in the workspace. Stop if the workspace has none: one writer only."""
    service = os.path.join(os.path.abspath(workspace), "analysis", "explorer", "service")
    if not os.path.exists(os.path.join(service, "review_items.py")):
        sys.exit(f"Nothing written. No service module in {service}. The plugin no longer writes RULE_REVIEWS.json "
                 "itself (one writer only). Use a workspace that has the explorer service.")
    sys.dont_write_bytecode = True      # write no __pycache__ into the service folder
    sys.path.insert(0, service)
    import explorer_read                 # noqa: E402
    import review_items                  # noqa: E402
    ex = explorer_read.ExplorerRead(workspace, overlay=overlay)
    return review_items, review_items.ReviewItems(ex, os.path.join(service, "routes.json"),
                                                  os.path.join(service, "people.json"))


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--workspace", required=True)
    ap.add_argument("slice")
    ap.add_argument("answers", help="JSON text, or @path to a JSON file")
    ap.add_argument("--reviewer", help="the name or role of the person who gave the answers (as in service/people.json)")
    ap.add_argument("--via", default="Claude Code chat, explorer plugin review skill")
    ap.add_argument("--overlay", default=os.environ.get("EXPLORER_OVERLAY_ROOT") or None)
    ap.add_argument("--check", action="store_true", help="dry run: show the before, the after and the effects; write nothing")
    a = ap.parse_args()

    system = os.path.join(os.path.abspath(a.workspace), "analysis", "explorer", "data", a.slice, "system.json")
    if not os.path.exists(system):
        sys.exit(f"No explorer data for slice {a.slice} ({system}).")
    raw = open(a.answers[1:], encoding="utf-8").read() if a.answers.startswith("@") else a.answers
    answers = json.loads(raw)
    reviewer = (a.reviewer or "").strip()
    if not reviewer:
        sys.exit("Nothing written.\n  --reviewer is required: the name or role of the person who decided")
    mod, ri = load_items(a.workspace, a.overlay)

    # The dry run of every answer first. If one is refused, nothing is written.
    bad, previews = [], {}
    for rid, ans in answers.items():
        if not isinstance(ans, dict) or ans.get("verdict") not in VERDICTS:
            bad.append(f"{rid}: verdict must be one of {', '.join(VERDICTS)}")
            continue
        try:
            status, pre = ri.preview(rid, a.slice, reviewer, ans["verdict"], ans.get("note") or "", a.via)
        except (mod.BadRequest, mod.NotFound) as e:
            sys.exit(f"Nothing written. {e}")
        if status != 200:
            bad += [f"{rid}: {e}" for e in pre["errors"]]
        previews[rid] = pre
    if bad:
        sys.exit("Nothing written.\n  " + "\n  ".join(dict.fromkeys(bad)))

    for rid, pre in previews.items():
        was = (pre["before"] or {}).get("verdict")
        print(f"{rid}: {VERDICTS.get(was, 'Not reviewed')} -> {VERDICTS[answers[rid]['verdict']]}"
              f"  ({pre['item']}, route {pre['route']}, step {pre['step']})")
        for e in pre["effects"]:
            print(f"    {e}")
    if a.check:
        print(f"{len(answers)} answers are valid. Nothing written (--check). Show this to the person before you record.")
        return

    written, failed = [], []
    for rid, ans in answers.items():
        status, body, _ = ri.record_now(rid, a.slice, reviewer, ans["verdict"], ans.get("note") or "", a.via)
        if status == 200 and body.get("written"):
            written.append(f"{rid} {VERDICTS[ans['verdict']]} ({body['item']})")
        else:
            failed.append(f"{rid}: {body.get('status')}: {'; '.join(body.get('errors') or [])}")
    if written:
        print(f"Recorded {len(written)} verdicts for {a.slice} by {reviewer}: " + ", ".join(written))
        folder = os.path.dirname(ri.ex.reviews_path(a.slice))
        print(f"Files: {os.path.join(folder, 'RULE_REVIEWS.json')}, RULE_REVIEWS.md, RULE_REVIEWS.log.jsonl, "
              "review_items.log.jsonl. Build the explorer data again to show the pills.")
    if failed:
        sys.exit("Not written:\n  " + "\n  ".join(failed) + "\nRun --check again, show the new state to the person, "
                 "and ask again.")


if __name__ == "__main__":
    main()
