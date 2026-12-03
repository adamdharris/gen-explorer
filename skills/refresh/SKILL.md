---
name: refresh
description: Build the CA Gen explorer data again. Use for "refresh the explorer", "rebuild the explorer data" or "the pills are out of date".
disable-model-invocation: true
---

# Refresh the explorer data

For: the person who keeps the explorer data current, for example a data engineer.

The scripts are in the workspace, in `analysis/explorer/`. They are not in this plugin. Run each script from the workspace folder. Run only the steps that the person asks for.

## Find the workspace

1. Find the workspace. It is the folder that holds `analysis/explorer/build_explorer_data.py`. Look in the current folder, then in `code-modernise/` below it. If you find none, ask the person for the folder.
2. Find the slice. The slices are in `analysis/explorer/slices.py`. If the person names no slice, ask, or build all slices.

## Build the data

This step reads local files only.

```bash
python3 analysis/explorer/build_explorer_data.py <slice>
```

- Check that each slice prints `blocks that differ from topology.json: 0` and `not matched to a RULE number: 0`.
- If it prints records that are out of date, the inputs of some business descriptions changed. If the change is white space only, run `python3 analysis/explorer/business_descriptions.py restamp <slice>`, then build again.
- A small slice builds in seconds. A large slice can take minutes.

## Business descriptions

This skill does not write business descriptions. AI writers write them from packets, and `business_descriptions.py check` and `merge` check them. See `analysis/explorer/README.md` in the workspace.

## Answer

Write in ASD-STE100: short sentences, active voice, no contractions. Say which steps ran, what each one printed, and what is still out of date. Say that an open explorer page shows the new data after a reload with Ctrl+Shift+R.
