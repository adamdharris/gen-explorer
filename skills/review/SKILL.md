---
name: review
description: Run an SME review session on the explorer rule cards. The skill shows each card, the person gives each verdict (Right, Wrong or not wanted, Not sure), and the skill records only those answers. Use for "review the P0 rules", "SME review of CO_VAL_COMMON_FLDS_VEH_MODEL", "confirm RULE-192", or "start a rule review session".
disable-model-invocation: true
---

# Review rule cards with an SME

For: the SME who decides each rule, and the person who runs the session.

AI agents extracted the rule cards. A person decides each verdict. You show the cards and record the answers. You never choose a verdict, and you never record a verdict that the person did not give.

## Prepare

1. Find the workspace. It is the folder that holds `analysis/explorer/data/slices.json`. Look in the current folder, then in `code-modernise/` below it. If you find none, ask the person for the folder.
2. Resolve the plugin root `<plugin>` by ascending two levels (parent.parent) from the actual directory of this loaded `SKILL.md` file. The environment variable `${CLAUDE_PLUGIN_ROOT}` is optional and is not guaranteed in terminal executions. Never resolve `<plugin>` from the shell working directory. Always use quoted absolute script paths.
3. Ask who decides: a name or a role, for example "Stock SME". Record it as the person gives it. Do not guess it. The reviewer must have the role of the route step (`SME`) in `<workspace>/analysis/explorer/service/people.json`. If the dry run refuses the reviewer, show the people that it lists, and ask the person. Do not add a person to `people.json` yourself.
4. Get the queue. Use the scope that the person asked for. If the person names no scope, propose the P0 rules that are not reviewed.

   ```bash
   python "<plugin>/scripts/explorer_query.py" --workspace "<workspace>" queue <slice> --priority P0 --unreviewed
   ```

   `--unreviewed` keeps "SME: not sure" rules, because they are still open. Other filters: `--sme`, `--defect`, `--block <id>`, `--limit <n>`.
5. Tell the person the number of rules, and ask how many to review now.

## Each round

1. Get each card: `python "<plugin>/scripts/explorer_query.py" --workspace "<workspace>" rule <slice> <RULE-NNN>`.
2. Ask with the AskUserQuestion tool, never in chat text. Ask up to four rules in one call, one question for each rule:
   - header: the rule ID;
   - question: the name and the plain-English statement. Then the Given, When and Then in one line, and the cited lines. Add the SME question or the suspected defect, if the card has one;
   - three options. **Right**: the rule is correct and wanted. **Wrong, or not wanted**: it misdescribes the code, or the code does it today but should not. **Not sure**: it needs a discussion.
3. The person can type a note in place of an option. Record a note with no option as "Not sure" with the note, and tell the person that you did.
4. Put the answers in a JSON object. The verdict is `confirmed` (Right), `wrong` (Wrong, or not wanted) or `discuss` (Not sure):

   ```json
   {"RULE-192": {"verdict": "confirmed", "note": "<the words of the person, if any>"}}
   ```

5. Do the dry run. This writes nothing. For each rule, it shows the review item, the route step, the verdict before and after, and the effects:

   ```bash
   python "<plugin>/scripts/record_review.py" --workspace "<workspace>" <slice> --reviewer "<name or role>" --check '<json>'
   ```

6. Show the dry run to the person. Ask with the AskUserQuestion tool: "Record these verdicts?", with the options **Yes, record** and **No, change**. The person decides. You never choose a verdict, and you never confirm for the person.

**Warning:** a verdict changes later work. The code-modernization commands read `RULE_REVIEWS.json`. They do not build on a rule marked wrong. They stop on a P0 rule that is not sure. Record only the answers of this round, and only after the person says yes.

7. Record the answers, with the same reviewer and the same JSON as the dry run:

   ```bash
   python "<plugin>/scripts/record_review.py" --workspace "<workspace>" <slice> --reviewer "<name or role>" '<json>'
   ```

   The script calls the explorer service module `analysis/explorer/service/review_items.py`. For each rule, it opens a review item (or uses the open item) on the route `rule-review-default` (one SME). Then it records the decision of the reviewer, with a dry run and a confirm. The decided item writes `analysis/<slice>/RULE_REVIEWS.json` and `RULE_REVIEWS.md`. It appends to `RULE_REVIEWS.log.jsonl` and `review_items.log.jsonl`. A new answer replaces the earlier verdict of that rule. The logs keep the earlier verdict.
8. If a rule gives `conflict`, someone changed its review after the dry run. Nothing was written for that rule. Run the dry run again, show the new state to the person, and ask again.
9. Ask whether to continue with the next rules.

## Finish

1. Build the explorer data of the slice again, so that the pills show the new verdicts. It takes seconds for a small slice and longer for a large one:

   ```bash
   python3 "<workspace>/analysis/explorer/build_explorer_data.py" <slice>
   ```

   Run it from the workspace folder. Check that it prints `blocks that differ from topology.json: 0`.
2. Write in ASD-STE100: short sentences, active voice, no contractions. Give the counts: right, wrong or not wanted, not sure. List the rules marked wrong or not sure, with their notes. Say that they are not settled. Give the explorer link of each rule (`rule <slice> <RULE-NNN>`).
