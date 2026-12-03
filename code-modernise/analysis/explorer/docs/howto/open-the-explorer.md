---
title: Open the explorer
summary: Start a local web server for the explorer pages, then open the pages at localhost.
type: howto
audience: [ba, sme, eng]
level: beginner
edition: internal
owner: gen-explorer
reviewed: 2026-12-04
status: draft
sources: [analysis/explorer/README.md, ../.claude/launch.json]
---

# Open the explorer

For: anyone who wants to see the explorer in a browser.

The explorer is a set of static pages that read JSON files from `data/`. They need a local web server. They do not open from `file://`.

From the repository folder, run:

```bash
python3 -m http.server 8778 --bind 127.0.0.1 --directory code-modernise/analysis/explorer
```

Open `http://localhost:8778/index.html` for the System Explorer and `http://localhost:8778/code.html` for the Code Explorer. Stop the server with Ctrl+C.

The Claude desktop app has the launch entry `gen-explorer` for the same command.
