---
title: Build the explorer data from a clone
summary: Build the data files of the synthetic sample from the inputs in the repository.
type: howto
audience: [eng]
level: beginner
edition: internal
owner: gen-explorer
reviewed: 2026-12-04
status: draft
sources: [analysis/explorer/build_all.py, analysis/explorer/paths.py]
---

# Build the explorer data from a clone

For: engineers who build the data files.

A clone reads its inputs from `inputs/analysis/` and `inputs/legacy/`. The repository holds one synthetic slice, `sample_orders`: invented blocks, entities and rules, with no real source.

```bash
cd code-modernise/analysis/explorer
python3 -I build_all.py
```

The build writes `data/<slice>/` and `data/slices.json`. A build with no input for a slice says so and goes on. The last lines say which parts of the explorer the slice has no data for.

Set `GEN_EXPLORER_INPUTS` to another folder that holds `analysis/` and `legacy/` to build from your own source.
