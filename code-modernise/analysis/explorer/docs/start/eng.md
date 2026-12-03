---
title: Start here as an engineer
summary: Day one for an engineer: get the repository, build the sample data, open the explorer and run the checks.
type: path
audience: [eng]
level: beginner
edition: internal
owner: gen-explorer
reviewed: 2026-12-04
status: draft
sources: [analysis/explorer/README.md, analysis/explorer/build_all.py, analysis/explorer/slices.py]
---

# Start here as an engineer

For: engineers who set up the explorer for the first time.

1. Clone the repository. The explorer is in `code-modernise/analysis/explorer/`.
2. [Build the data](../howto/build-from-a-clone.md) of the synthetic slice `sample_orders`.
3. [Open the explorer](../howto/open-the-explorer.md).
4. Run the checks. Each `test_*.py` file in the explorer folder prints how many checks passed.

To explore your own CA Gen source, add a slice to `slices.py`, put its `.pad` files in `inputs/legacy/<slice>/` and write a topology script in `inputs/analysis/<slice>/`. Use `inputs/analysis/sample_orders/extract_topology.py` as the model.
