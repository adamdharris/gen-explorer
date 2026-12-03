---
name: explain
description: Answer a question about the CA Gen explorer data in plain ASD-STE100, with the ID and the source of each statement. Use when someone asks "what does ORD_ADD_ORDER do", "tell me about RULE-192", "which P0 rules are not reviewed", "what reads order_header", or "find the block that cancels an order".
---

# Explain the explorer data

For: SMEs, business analysts and engineers who ask about a block, a table, a rule card or a slice.

The answer comes only from the explorer data. Do not edit a file. Do not record a verdict.

## Find the data

1. Find the workspace. It is the folder that holds `analysis/explorer/data/slices.json`. Look in the current folder, then in `code-modernise/` below it. If you find none, ask the person for the folder.
2. Find the slice. If the person names no slice and the question names a block, try each slice. Read the slice IDs from `status`.
3. Resolve the plugin root `<plugin>` by ascending two levels (parent.parent) from the actual directory of this loaded `SKILL.md` file. The environment variable `${CLAUDE_PLUGIN_ROOT}` is optional and is not guaranteed in terminal executions. Never resolve `<plugin>` from the shell working directory. Always use quoted absolute script paths.

## Get the facts

Run the query script. Add `--json` when you must read many fields.

```bash
python "<plugin>/scripts/explorer_query.py" --workspace "<workspace>" <command>
```

| Question | Command |
|---|---|
| A name, a business word or a part of a code name | `find <slice> "<text>"` |
| One block or table | `block <slice> <id>` |
| One rule card | `rule <slice> <RULE-NNN>` |
| Which rules are open | `queue <slice> --priority P0 --unreviewed` (also `--sme`, `--defect`, `--block <id>`) |
| Which screens, batch jobs and entry points reach a block, at any depth | `reach <slice> <block id>` |
| How one node gets to another (the call chain) | `path <slice> <from id> <to id>` |
| What a change to a table (`ds:...`) or a block touches: users, screens, jobs, rules, legislation | `impact <slice> <id>` |
| The state of the slices | `status` |

`reach`, `path` and `impact` leave out the framework (plumbing) by default, as the Code Explorer does. Add `--plumbing` to include it. The rules in `impact` are the rules on the node and its direct users only.

## Answer

Write in ASD-STE100: short sentences, active voice, no contractions.

1. Start with one or two sentences that answer the question.
2. Then give the details as bullets. Put the ID in brackets after each statement, for example "It rolls models forward to the next year (CO52_REPLICATE_MODELS-TR)."
3. Say where each text comes from. Use the words of the explorer pills:
   - "Designer text" is quoted from the CA Gen encyclopaedia. Quote it as written.
   - "AI summary, not reviewed" is AI text that passed automatic checks. Say that no SME has confirmed it.
   - "AI extracted" rule cards are not settled until an SME marks them right. "SME: not sure" is still open.
   - "Code comment" text can be old. The code wins when a comment and a rule card disagree.
4. Give the production state when it helps, for example "Same as production except zzz_ calls". Do not explain why `zzz_` names differ. The data does not say why.
5. Use the business name first and give the code name once, in code format.
6. Give the explorer link from the script output.
7. If the data does not hold the answer, say so. Name what would find it, for example "the review skill" or "an SME". Do not guess.
