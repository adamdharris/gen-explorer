---
name: open
description: Start the CA Gen explorer (System Explorer and Code Explorer) on this PC and give its links. Use when someone asks "open the explorer", "start the system explorer", "show me the code explorer", "open RULE-192", or "open the explorer at <block>".
---

# Open the explorer

For: anyone who wants to look at the CA Gen analysis in the browser.

This skill starts a local web server for existing files. It does not build data.

## Find the explorer

1. Find the workspace. It is the folder that holds `analysis/explorer/data/slices.json`. Look in the current folder, then in `code-modernise/` below it. If you find none, ask the person for the folder.
2. Resolve the plugin root `<plugin>` by ascending two levels (parent.parent) from the actual directory of this loaded `SKILL.md` file. The environment variable `${CLAUDE_PLUGIN_ROOT}` is optional and is not guaranteed in terminal executions. Never resolve `<plugin>` from the shell working directory. Always use quoted absolute script paths.

## Start the server

1. Check the port. Use `localhost` in every URL. Some corporate proxies list `localhost` in `NO_PROXY` but not `127.0.0.1`, so a link to `127.0.0.1` can go to the proxy.

   ```bash
   curl -s --noproxy '*' -o /dev/null -w '%{http_code}' http://localhost:8778/data/slices.json
   ```

2. If the answer is `200`, compare that file with `<workspace>/analysis/explorer/data/slices.json`. Reuse the server only if they are the same. If another service uses the port, choose a free port from 8778 to 8790.
3. If the session has a launch configuration `gen-explorer` (the Claude desktop app), start it with the preview tool. Else start the server as a background process:

   ```bash
   python3 -m http.server 8778 --bind 127.0.0.1 --directory "<workspace>/analysis/explorer"
   ```

   Use `python3`.
4. Check the page with `curl --noproxy '*'`. It must give `200`.

## Give the links

Get the slices and the links from the query script:

```bash
python "<plugin>/scripts/explorer_query.py" --workspace "<workspace>" --base http://localhost:<port> status
```

- For a block, get its link with `block <slice> <id>`. For a rule, get its link with `rule <slice> <RULE-NNN>`. For a name, use `find <slice> "<text>"` first.
- Give the System Explorer link and the Code Explorer link: `http://localhost:<port>/index.html` and `http://localhost:<port>/code.html`.
- If the browser tool is available, open the link.

## Answer

Write in ASD-STE100: short sentences, active voice, no contractions. Say which port the server uses, and whether you started it or reused it. Give the links. Say that the pages read files: a change shows only after `refresh` builds the data again.
