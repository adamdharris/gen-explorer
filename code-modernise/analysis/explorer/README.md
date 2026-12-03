# CA Gen explorer (prototype)

For: people who build, run or change the CA Gen System Explorer and Code Explorer.

The explorer is a set of static pages that read JSON files from `data/`. The data is built from CA Gen action diagram exports (`.pad` files) and from analysis files, one slice at a time. The repository ships one synthetic slice, `sample_orders`. Every block, entity and rule in it is invented.

## Slices

`slices.py` lists the slices. Each entry names the parser (`parser`), the notes module (`notes`), the title and the parts that the slice has no data for on purpose (`gaps`). Every build script reads this list. To add a slice, add an entry and put its inputs in `inputs/`.

### What goes in a slice folder

- `inputs/legacy/<slice>/src/*.pad` holds the action diagrams, one file for each block, named `<BLOCK>-TR_D1.pad`.
- `inputs/analysis/<slice>/` holds `extract_topology.py` (it writes `topology.json`), `topology_descriptions.json` (optional), `rules_result.json` and `BUSINESS_RULES.md` (the rule cards and their `RULE-NNN` numbers), and optionally `RULE_REVIEWS.json`.

`inputs/analysis/sample_orders/` is the working example.

## Build the data

Run from this folder:

```bash
python3 -I build_all.py
python3 -I build_all.py sample_orders
```

`build_all.py` runs, in order: `build_explorer_data.py`, `build_rules_index.py`, `build_tests.py`, `build_erd_data.py`, `build_city.py`, `build_decisions.py` and `build_gates.py`. Then it writes the "has" map (`data/slices.json`) and the state of each layer of the traceability chain (`data/chain.json`). A build with no input for a slice says so and goes on.

`paths.py` says where the inputs are. `GEN_EXPLORER_INPUTS` names another folder that holds `analysis/` and `legacy/`.

## Open the pages

The pages need a web server. They do not open from `file://`.

```bash
python3 -m http.server 8778 --bind 127.0.0.1 --directory .
```

Open `http://localhost:8778/index.html` (System Explorer), `code.html` (Code Explorer), `rules.html`, `erd.html`, `system-city.html` and `home.html` (docs).

## The explorer service

`service/server.py` serves the pages, REST routes and MCP tools, and it is the one writer of review files. Run it with `python3 -I service/server.py --port 8796`. Its tests are `service/test_*.py`.

## Tests

Each `test_*.py` file prints how many checks passed. `build_docs.py --check` lints the docs in `docs/`.
