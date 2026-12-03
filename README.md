# CA Gen explorer and code modernisation

For: people who use the CA Gen System Explorer and Code Explorer through Claude Code or GitHub Copilot CLI. Also for the people who keep the plugin.

The plugin has skills only. It has no MCP server, no hooks and no agents. The explorer pages, data and build scripts are in `code-modernise/analysis/explorer/`. The plugin points to them with `--workspace`.

## Workspace

- `code-modernise/analysis/explorer/` holds the explorer pages, the build scripts, the explorer service and its tests.
- `code-modernise/analysis/explorer/inputs/` holds the inputs of the builds. The repository ships one synthetic slice, `sample_orders`: invented CA Gen blocks, entities and rules. It holds no real source. Put your own source in `inputs/legacy/<slice>/` and add the slice to `slices.py`.
- `code-modernise/analysis/explorer/data/` holds the built data files. `build_all.py` writes them from the inputs.
- `.scratch/` holds local helper files and configuration. Do not commit credentials.

## Run locally

The `open` skill starts the static explorer. From this folder, the equivalent command is:

```bash
python3 -m http.server 8778 --bind 127.0.0.1 --directory code-modernise/analysis/explorer
```

Open `http://localhost:8778/index.html`. The launch entries in `.claude/launch.json` include the explorer and the explorer service.

The explorer service provides REST and MCP tools on port 8796. It needs its Python service dependencies:

```bash
python3 -I code-modernise/analysis/explorer/service/server.py --port 8796
```

Build the data of the sample again with:

```bash
python3 -I code-modernise/analysis/explorer/build_all.py
```

## Skills

| Skill | What it does | Writes |
|---|---|---|
| `open` | Starts the explorer web server and gives the links | Nothing |
| `explain` | Answers a question about a block, a table, a rule card or a slice. It gives the IDs and the source of each text. | Nothing |
| `review` | Runs an SME review session. A person gives each verdict: Right, Wrong or not wanted, or Not sure. | Through the explorer service: `RULE_REVIEWS.json`, `RULE_REVIEWS.md`, `RULE_REVIEWS.log.jsonl` and `review_items.log.jsonl` in `analysis/<slice>/` |
| `refresh` | Builds the explorer data again. | The explorer data |

`review` and `refresh` start only when a person calls them (`disable-model-invocation`).

## Scripts

| Script | Use |
|---|---|
| [scripts/explorer_query.py](scripts/explorer_query.py) | Reads the explorer data: `status`, `find`, `block`, `rule`, `queue`, and the graph walks `reach`, `path` and `impact` (the same walks as the Code Explorer Reach and Graph tabs). Read-only. |
| [scripts/record_review.py](scripts/record_review.py) | Records verdicts through the review items of the explorer service module (`analysis/explorer/service/review_items.py` in the workspace), in the format of the code-modernization `/modernize-review` command. It keeps the reviewer and an append-only log. `--check` is the dry run and writes nothing. |
| [GEN extract queries](scripts/gen_extract/README.md) | Reconstructed Oracle queries, unverified SQL Server templates, export cautions and offline contract checks. |

## Install

Claude Code, in an interactive terminal session:

```text
/plugin marketplace add <path to this folder>
/plugin install ca-gen-explorer@ca-gen-explorer-marketplace
```

GitHub Copilot CLI:

```bash
copilot plugin marketplace add "<path to this folder>"
copilot plugin install ca-gen-explorer@ca-gen-explorer-marketplace
```

An installed plugin runs from a cached copy. After you change a skill or a script, increase `version` in `.claude-plugin/plugin.json` and update the plugin. Sessions that are open keep the old copy until they restart.

## Changes

| Version | Date | Change |
|---|---|---|
| 0.2.0 | 2 Nov 2026 | `record_review.py` writes through the review items of the explorer service (`open_review_item`, then `decide_step`). It does not write the review files itself. The workspace must have `analysis/explorer/service/review_items.py`, and the reviewer must have a role in `service/people.json`. A changed rule entry after the dry run gives "conflict". `explorer_query.py` uses the service read module. |
| 0.1.0 | 28 Oct 2026 | First version: the skills `open`, `explain`, `review` and `refresh`. |

## Limits

- Rule verdicts go to the review files of the workspace. They are not shared with any other review store.
- The links use `localhost`. Some corporate proxies send `127.0.0.1` to the proxy, so use `localhost`.
- The skills need Python (`python3`). They need no other packages.

## Licence and contributing

The code is released under the [MIT licence](LICENSE). The third-party libraries in `code-modernise/analysis/explorer/vendor/` keep their own licences, which sit beside them. The bpmn.io licence of bpmn-js requires its watermark to stay visible. The Code Explorer Graph tab uses the Neo4j Visualization Library, which this repository does not include; see the notice on that tab for how to add it.

See [CONTRIBUTING](code-modernise/analysis/explorer/docs/CONTRIBUTING.md), the [code of conduct](CODE_OF_CONDUCT.md) and the [security policy](SECURITY.md). Never put real client code or data in this repository.
