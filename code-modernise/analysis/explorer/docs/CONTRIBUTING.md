---
title: Write a docs page
summary: The header and the writing rules of a docs page.
type: reference
audience: [eng]
level: beginner
edition: internal
owner: gen-explorer
reviewed: 2026-12-04
status: draft
sources: [analysis/explorer/build_docs.py]
---

# Write a docs page

For: engineers who add or change a docs page.

## Folders

Pages are in `start/`, `howto/`, `learn/`, `reference/`, `decisions/` and `case-study/`. The order of the sections and the pages is in `README.md`. Terms are in `glossary.json`.

## Page header

Each page starts with a header. Use only plain values and inline lists.

```yaml
---
title: Open the explorer
summary: One sentence that says what the page is for.
type: howto
audience: [eng]
level: beginner
edition: internal
owner: gen-explorer
reviewed: 2026-12-04
status: draft
sources: [analysis/explorer/README.md]
---
```

`type` is one of path, lesson, handbook, howto, reference, decision, case-study, resource or index. `audience` is one or more of ba, sme and eng. `level` is beginner, intermediate or advanced. `status` is draft until a person has checked the page, then reviewed.

After the header, give a `For:` line.

## Links

A relative link to a `.md` page becomes a link inside the docs. A link of the form `explorer:block/<slice>/<id>`, `explorer:rule/<slice>/<id>`, `explorer:entity/<slice>/<name>` or `explorer:page/<id>` opens the explorer. A target that does not exist is an error.

## Check before you commit

```bash
python -I build_docs.py --check
```
