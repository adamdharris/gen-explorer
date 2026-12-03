"""Write data/docs.json for the Docs and learning page (home.html) from the markdown in docs/. No AI, no network.

Run from the workspace root (code-modernise):
  python -I analysis/explorer/build_docs.py                               # writes analysis/explorer/data/docs.json
  python -I analysis/explorer/build_docs.py --check                       # lint only: it writes nothing
  python -I analysis/explorer/build_docs.py --edition public --out <dir>  # the public site, standalone

The contract for the pages is docs/CONTRIBUTING.md. Inputs:
  docs/README.md          the order of the sections (each "## Section" heading) and of the pages in each section (an
                          ordered list of links to the .md files). A comment "<!-- phase:N edition:X -->" after an
                          entry gives its phase and edition. An entry with no file yet is "planned".
  docs/**/*.md            the pages. Each starts with a header (frontmatter: plain values and inline lists only).
  docs/glossary.json      the terms: [{term, aliases, definition, edition, audience, sources}].
  data/slices.json, data/<slice>/system.json, rules_index.json, erd.json   to check each explorer: link.
  common.js               the NAV list, for explorer:page/<id> links (read only).

Each page is rendered to HTML (python-markdown: tables, fenced_code, toc). A relative link to a .md page becomes
"#/read/<page id>" (the page ID is the path in docs/ with no .md). An explorer: link becomes a link to the explorer page:
  explorer:block/<slice>/<id>     code.html?slice=..&block=..   (index.html?slice=..&select=.. for a node with no code)
  explorer:rule/<slice>/<id>      rules.html?slice=..&id=..     (RULE-, LRULE- and PRULE- cards)
  explorer:entity/<slice>/<name>  erd.html?slice=..&focus=..
  explorer:page/<id>[?query]      the href of the page in NAV, with the query
A target that does not exist renders as a "broken link" span and is a check error. The first mention of each glossary
term (or alias) in a page links to the glossary, with the definition as its tooltip; not in code, headings or links.

data/docs.json: built, edition, site, roles, stats, sections [{id, title, pages}], pages {id: {title, summary, type,
audience, level, edition, owner, reviewed, status, sources, section, prev, next, html, headings, words}}, glossary
[{id, term, aliases, definition, edition, audience, sources, pages}], edges [{s, t, k}] (k: link, term or explorer; t
is a page ID, "term:<id>" or an explorer key), targets {explorer key: {href, kind, label}}, byExplorer {explorer key:
[page IDs]} (for "Docs about this" on the explorer pages), planned [{id, title, section, phase, edition}].

One set of docs for all slices (CONTRIBUTING.md): a slice block ":::slice <slice id>" ... ":::" holds the example of
one slice. It renders to <div class="slice-ex" data-slice="<id>">, and the reader shows the block of the chosen slice.
An unknown slice ID is an error; an explorer: link in the block to another slice is a warning. The header field
"slices" (and the glossary field "slices") marks a page (or term) about some slices only. docs.json also gets "slices"
(for each slice: its title, code, blocks, rules, P0 rules, rule cards with a review entry, gaps, case studies and
follow-through lessons) and "coverage" (every slice by every part of the "has" map of data/slices.json, with the
"what fills it" text of the slice coverage table in README.md where a row names the part). The public edition has neither.

The public edition holds only the public pages and terms, and no explorer links. It fails (exit 1) if a public page or
term has an explorer: link or matches LEAK_PATTERNS, or if a file that it writes matches them. --check exits 1 on
errors only; warnings (a page not in README.md, a review older than 90 days) and planned pages do not fail it.
"""

import argparse
import datetime
import html as html_lib
import json
import os
import posixpath
import re
import shutil
import sys
import urllib.parse

import markdown

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from slices import PARTS  # noqa: E402  the parts of the has map (slices.py)
DOCS = os.path.join(HERE, "docs")
DATA = os.path.join(HERE, "data")
ROOT = os.path.dirname(os.path.dirname(HERE))   # code-modernise: the base of the "sources" paths

TYPES = ("path", "lesson", "handbook", "howto", "reference", "decision", "case-study", "resource", "index")
AUDIENCES = ("ba", "sme", "eng")
LEVELS = ("beginner", "intermediate", "advanced")
EDITIONS = ("internal", "public")
STATUSES = ("draft", "reviewed")
REQUIRED = ("title", "summary", "type", "audience", "level", "edition", "owner", "reviewed", "status", "sources")
STALE_DAYS = 90
# The edition of each folder (CONTRIBUTING.md). A page in another edition than its folder is a warning.
FOLDER_EDITION = {"start": "internal", "howto": "internal", "reference": "internal", "decisions": "internal",
                  "case-study": "internal", "learn": "internal", "guide": "public", "handbooks": "public",
                  "project": "public", "resources": "public"}
# Text that must not be in a public page, a public term or any file of the public site. One list: change it here.
LEAK_PATTERNS = ("C:/ProgramData", "localhost")
LEAK_RE = re.compile("|".join(f"(?<![A-Za-z0-9]){re.escape(p)}(?![A-Za-z0-9])" if p[-1].isalnum() else re.escape(p)
                              for p in LEAK_PATTERNS))
EXPLORER_RE = re.compile(r"explorer:(?:block|rule|entity|page)/")
# Arrow characters (the explorer UI uses words, not arrows: "Next", "Back to the map", "then"). A warning in a page.
ARROW_RE = re.compile(r"[\u2190-\u21ff\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff\u2039\u203a\u00ab\u00bb]|-->|->|<-|=>")
SITE = {
    "internal": {"title": "CA Gen explorer: docs and learning",
                 "tagline": "The course, the handbooks, the how-tos and the glossary for the BAs, SMEs and engineers "
                            "who work with the explorer."},
    "public": {"title": "Legacy modernisation: a field guide",
               "tagline": "The modernisation path, a handbook for each layer, a hands-on project and a glossary."},
}
ROLES = [
    {"id": "ba", "label": "Business analyst", "page": "start/ba",
     "blurb": "Read the rules and the processes, and turn them into requirements."},
    {"id": "sme", "label": "Subject matter expert", "page": "start/sme",
     "blurb": "Check what AI extracted from the code against how the business works."},
    {"id": "eng", "label": "Engineer", "page": "start/eng",
     "blurb": "Build the data, run the skills and extend the explorer."},
]
MD_EXTENSIONS = ["tables", "fenced_code", "toc"]


class FrontmatterError(ValueError):
    pass


class Report:
    """The messages of one build: errors fail --check, warnings and info do not."""

    def __init__(self):
        self.items = []
        self.leaks = []   # the errors that make the public build fail: internal content in public pages or terms

    def add(self, level, where, msg):
        self.items.append((level, where, msg))

    def error(self, where, msg):
        self.add("error", where, msg)

    def warn(self, where, msg):
        self.add("warning", where, msg)

    def info(self, where, msg):
        self.add("info", where, msg)

    def leak(self, where, msg):
        self.add("error", where, msg)
        if (where, msg) not in self.leaks:
            self.leaks.append((where, msg))

    def count(self, level):
        return sum(1 for i in self.items if i[0] == level)

    def print(self, show_info=False):
        for level, where, msg in sorted(self.items, key=lambda i: ("error", "warning", "info").index(i[0])):
            if level != "info" or show_info:
                print(f"{level.upper():8}{where}: {msg}")


# ---------------------------------------------------------------- header (frontmatter)
def _strip_comment(s):
    quote = None
    for i, c in enumerate(s):
        if quote:
            if c == quote:
                quote = None
        elif c in "'\"":
            quote = c
        elif c == "#" and (i == 0 or s[i - 1] in " \t"):
            return s[:i]
    return s


def _split_commas(s):
    parts, cur, quote = [], "", None
    for c in s:
        if quote:
            quote = None if c == quote else quote
        elif c in "'\"":
            quote = c
        elif c == ",":
            parts.append(cur)
            cur = ""
            continue
        cur += c
    parts.append(cur)
    return parts


def _scalar(s):
    s = s.strip()
    if len(s) >= 2 and s[0] == s[-1] and s[0] in "'\"":
        return s[1:-1]
    return s


def parse_value(raw):
    """A plain value or an inline list. Values stay strings: "2026-11-06" is not turned into a date."""
    s = _strip_comment(raw).strip()
    if s.startswith("["):
        if not s.endswith("]"):
            raise FrontmatterError(f"list with no closing ]: {s}")
        inner = s[1:-1].strip()
        return [_scalar(x) for x in _split_commas(inner) if x.strip()] if inner else []
    return _scalar(s)


def parse_frontmatter(text):
    """(header dict or None, body). Raises FrontmatterError for a line that is not "key: value"."""
    text = text.lstrip("\ufeff")
    m = re.match(r"---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)", text, re.S)
    if not m:
        return None, text
    meta = {}
    for n, line in enumerate(m.group(1).splitlines(), 2):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        km = re.match(r"([A-Za-z_][\w-]*)[ \t]*:(.*)$", line)
        if not km:
            raise FrontmatterError(f"line {n} is not 'key: value': {line.strip()}")
        meta[km.group(1)] = parse_value(km.group(2))
    return meta, text[m.end():]


def check_header(meta, where, report, today):
    """Report the missing and invalid header fields of a page."""
    for k in REQUIRED:
        if k not in meta or meta[k] in ("", None):
            if k == "sources" and meta.get(k) == []:
                continue
            report.error(where, f"header: no {k}")
    t = meta.get("type")
    if t and t not in TYPES:
        report.error(where, f"header: type '{t}' is not one of {', '.join(TYPES)}")
    aud = meta.get("audience")
    if aud not in (None, ""):
        aud = aud if isinstance(aud, list) else [aud]
        bad = [a for a in aud if a not in AUDIENCES]
        if bad or not aud:
            report.error(where, f"header: audience {bad or '[]'} is not a list of {', '.join(AUDIENCES)}")
    for k, allowed in (("level", LEVELS), ("edition", EDITIONS), ("status", STATUSES)):
        v = meta.get(k)
        if v and v not in allowed:
            report.error(where, f"header: {k} '{v}' is not one of {', '.join(allowed)}")
    if not isinstance(meta.get("sources", []), list):
        report.error(where, "header: sources is not a list")
    r = meta.get("reviewed")
    if r:
        d = parse_date(r)
        if d is None:
            report.error(where, f"header: reviewed '{r}' is not a date YYYY-MM-DD")
        elif (today - d).days > STALE_DAYS:
            report.warn(where, f"reviewed {r}: more than {STALE_DAYS} days ago")
        elif d > today:
            report.warn(where, f"reviewed {r} is in the future")


def parse_date(s):
    if not isinstance(s, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        return None
    try:
        return datetime.date.fromisoformat(s)
    except ValueError:
        return None


# ---------------------------------------------------------------- docs/README.md: the order
def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", str(s).lower()).strip("-") or "section"


def parse_index(text):
    """[{id, title, entries: [{path, title, phase, edition}]}] from README.md, in order."""
    sections, cur = [], None
    for line in text.splitlines():
        h = re.match(r"##\s+(.+?)\s*(<!--.*-->)?\s*$", line)
        if h and not line.startswith("###"):
            title = h.group(1).strip()
            cur = {"id": slug(title), "title": title, "entries": [], **_comment(h.group(2) or "")}
            sections.append(cur)
            continue
        e = re.match(r"\s*(?:\d+[.)]|[-*])\s+\[([^\]]+)\]\(([^)\s]+)\)(.*)$", line)
        if e and cur is not None:
            meta = _comment(e.group(3))
            sl = meta.get("slices") or meta.get("slice")
            cur["entries"].append({"path": e.group(2).split("#")[0], "title": e.group(1).strip(),
                                   "phase": meta.get("phase", cur.get("phase")),
                                   "edition": meta.get("edition", cur.get("edition")),
                                   **({"slices": sl.split(",")} if sl else {})})
    return sections


def _comment(s):
    m = re.search(r"<!--(.*?)-->", s or "")
    return dict(re.findall(r"(\w+)\s*:\s*([\w,-]+)", m.group(1))) if m else {}


# ---------------------------------------------------------------- explorer: links
def nav_hrefs(common_js):
    """{page id: href} from the NAV list of common.js."""
    return dict(re.findall(r'\{\s*id:\s*"([\w-]+)",\s*label:\s*"[^"]*",\s*href:\s*"([^"]+)"', common_js))


class LinkError(ValueError):
    pass


class Explorer:
    """Resolves explorer:<kind>/<...> targets against the explorer data, and remembers what it loaded."""

    def __init__(self, data_dir=DATA, common_js=os.path.join(HERE, "common.js")):
        self.data_dir = data_dir
        try:
            with open(os.path.join(data_dir, "slices.json"), encoding="utf-8") as f:
                self.slices = {s["id"]: s for s in json.load(f)["slices"]}
        except (OSError, ValueError):
            self.slices = {}
        try:
            with open(common_js, encoding="utf-8") as f:
                self.nav = nav_hrefs(f.read())
        except OSError:
            self.nav = {}
        self._cache = {}

    def _load(self, slice_id, name):
        key = (slice_id, name)
        if key not in self._cache:
            try:
                with open(os.path.join(self.data_dir, slice_id, name), encoding="utf-8") as f:
                    self._cache[key] = json.load(f)
            except (OSError, ValueError):
                self._cache[key] = None
        return self._cache[key]

    def _slice(self, s):
        if s not in self.slices:
            raise LinkError(f"no slice '{s}' in data/slices.json")
        return s

    def resolve(self, target):
        """(key, href, kind, label) for "explorer:<kind>/..." (the "explorer:" is optional). Raises LinkError."""
        t = target[len("explorer:"):] if target.startswith("explorer:") else target
        kind, _, rest = t.partition("/")
        q = urllib.parse.quote
        if kind == "page":
            pid, _, query = rest.partition("?")
            if pid not in self.nav:
                raise LinkError(f"no explorer page '{pid}' in NAV (common.js)")
            return f"page/{pid}", self.nav[pid] + (f"?{query}" if query else ""), "page", PAGE_LABEL.get(pid, pid)
        s, _, item = rest.partition("/")
        if not s or not item:
            raise LinkError(f"explorer:{kind} needs <slice>/<id>: '{target}'")
        if kind == "block":
            sys_ = self._load(self._slice(s), "system.json")
            node = next((n for n in (sys_ or {}).get("nodes", []) if n["id"] == item), None)
            if node is None:
                raise LinkError(f"no node '{item}' in data/{s}/system.json")
            href = (f"code.html?slice={q(s)}&block={q(item)}" if node.get("hasCode")
                    else f"index.html?slice={q(s)}&select={q(item)}")
            return f"block/{s}/{item}", href, "block", item
        if kind == "rule":
            idx = self._load(self._slice(s), "rules_index.json")
            if idx is None:
                raise LinkError(f"no data/{s}/rules_index.json")
            if not any(c["id"] == item for c in idx.get("cards", [])):
                raise LinkError(f"no rule card '{item}' in data/{s}/rules_index.json")
            return f"rule/{s}/{item}", f"rules.html?slice={q(s)}&id={q(item)}", "rule", item
        if kind == "entity":
            erd = self._load(self._slice(s), "erd.json")
            if erd is None:
                raise LinkError(f"no data/{s}/erd.json")
            name = item.upper()
            if not any(e["name"] == name for e in erd.get("entities", [])):
                raise LinkError(f"no entity type '{item}' in data/{s}/erd.json")
            return f"entity/{s}/{name}", f"erd.html?slice={q(s)}&focus={q(name)}", "entity", name
        raise LinkError(f"unknown explorer link kind '{kind}' (block, rule, entity or page)")


# ---------------------------------------------------------------- leaks
def find_leaks(text):
    """The leak patterns in a text (backslashes count as slashes), each once, in order."""
    seen = []
    for m in LEAK_RE.finditer(str(text).replace("\\", "/")):
        if m.group(0) not in seen:
            seen.append(m.group(0))
    return seen


# ---------------------------------------------------------------- HTML: links and glossary terms
A_RE = re.compile(r'<a href="([^"]*)"([^>]*)>(.*?)</a>', re.S)
TAG_SPLIT = re.compile(r"(<[^>]+>)")
SKIP_TAGS = {"code", "pre", "a", "h1", "h2", "h3", "h4", "h5", "h6", "script", "style", "span"}


def _attr(s):
    return s.replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;")


class PageContext:
    """What link rewriting needs to know about the build: the pages, the planned pages and the edition."""

    def __init__(self, docs_dir, page_ids, planned=(), edition="internal", explorer=None, public_ids=None):
        self.docs_dir = os.path.abspath(docs_dir)
        self.page_ids = set(page_ids)
        self.planned = set(planned)
        self.edition = edition
        self.explorer = explorer
        self.public_ids = set(public_ids) if public_ids is not None else None


def rewrite_links(html, page_id, ctx, page_edition="internal"):
    """Rewrite the links of one rendered page. Returns (html, edges, problems): problems are (level, message)."""
    edges, problems = [], []
    page_dir = os.path.dirname(os.path.join(ctx.docs_dir, *page_id.split("/")))
    explorer_dir = os.path.dirname(ctx.docs_dir)
    public = page_edition == "public"

    def broken(text, why, cls="broken-link"):
        return f'<span class="{cls}" title="{_attr(why)}">{text}</span>'

    def sub(m):
        href, rest, text = m.group(1), m.group(2), m.group(3)
        raw = href.replace("&amp;", "&")
        if raw.startswith("explorer:"):
            if public:
                problems.append(("leak", f"public page has an explorer link: {raw}"))
                return broken(text, "Explorer links are not allowed in a public page")
            try:
                key, url, kind, label = ctx.explorer.resolve(raw)
            except LinkError as e:
                problems.append(("error", f"broken explorer link {raw}: {e}"))
                return broken(text, f"Broken link: {e}")
            edges.append({"s": page_id, "t": key, "k": "explorer", "href": url, "kind": kind, "label": label})
            return f'<a href="{_attr(url)}" class="xlink" data-explorer="{_attr(key)}"{rest}>{text}</a>'
        if re.match(r"[a-z][a-z0-9+.-]*:", raw, re.I):   # http:, https:, mailto: ...
            if public and re.match(r"https?://(localhost|127\.)", raw):
                problems.append(("leak", f"public page links a local URL: {raw}"))
            return m.group(0)
        if raw.startswith("#"):
            return f'<a href="#/read/{_attr(page_id)}{_attr(raw)}"{rest}>{text}</a>'
        path, _, frag = raw.partition("#")
        path = urllib.parse.unquote(path)
        target = os.path.normpath(os.path.join(page_dir, *path.split("/")))
        anchor = f"#{frag}" if frag else ""
        if _inside(target, ctx.docs_dir) and target.lower().endswith(".md"):
            tid = os.path.relpath(target, ctx.docs_dir).replace(os.sep, "/")[:-3]
            if tid in ctx.page_ids:
                edges.append({"s": page_id, "t": tid, "k": "link"})
                return f'<a href="#/read/{_attr(tid)}{_attr(anchor)}" class="dlink"{rest}>{text}</a>'
            if public and ctx.public_ids is not None and os.path.exists(target) and tid not in ctx.public_ids:
                problems.append(("leak", f"public page links an internal page: {path}"))
                return broken(text, "An internal page: not in the public edition")
            if tid in ctx.planned:
                problems.append(("info", f"links a planned page: {path}"))
                return broken(text, "Planned page: not written yet", "planned-link")
            problems.append(("error", f"broken link: {path}"))
            return broken(text, f"Broken link: {path}")
        if not os.path.exists(target):
            problems.append(("error", f"broken link: {path}"))
            return broken(text, f"Broken link: {path}")
        if public:
            problems.append(("leak", f"public page links a local file: {path}"))
            return broken(text, "Local files are not in the public edition")
        if _inside(target, explorer_dir):
            url = os.path.relpath(target, explorer_dir).replace(os.sep, "/")
            return f'<a href="{_attr(urllib.parse.quote(url) + anchor)}" class="flink"{rest}>{text}</a>'
        # A file outside the explorer folder: the static server cannot send it. Show its path.
        shown = os.path.relpath(target, ROOT).replace(os.sep, "/") if _inside(target, ROOT) else path
        return f'<span class="src-path" title="{_attr(shown)}">{text}</span>'

    return A_RE.sub(sub, html), edges, problems


def _inside(path, folder):
    path, folder = os.path.normcase(os.path.abspath(path)), os.path.normcase(os.path.abspath(folder))
    return path == folder or path.startswith(folder.rstrip(os.sep) + os.sep)


def term_matcher(terms):
    """(regex, {lower text: term id}) for a list of glossary entries; longest names first."""
    names = {}
    for t in terms:
        for n in [t["term"], *t.get("aliases", [])]:
            n = str(n).strip()
            if n:
                names.setdefault(n.lower(), t["id"])
    if not names:
        return None, {}
    alts = sorted(names, key=len, reverse=True)
    rx = re.compile(r"(?<![\w-])(" + "|".join(re.escape(_attr(n)) for n in alts) + r")(?![\w-])", re.I)
    return rx, {_attr(k).lower(): v for k, v in names.items()}


def link_terms(html, rx, names, defs):
    """Link the first mention of each term in the text of a page (not in code, headings or links). (html, term ids)."""
    if rx is None:
        return html, []
    used, out, depth = [], [], 0
    for part in TAG_SPLIT.split(html):
        if part.startswith("<"):
            m = re.match(r"<(/?)([a-zA-Z0-9]+)", part)
            if m and m.group(2).lower() in SKIP_TAGS and not part.endswith("/>"):
                depth += -1 if m.group(1) else 1
            out.append(part)
            continue
        if depth > 0 or not part:
            out.append(part)
            continue

        def sub(m):
            tid = names.get(m.group(1).lower())
            if tid is None or tid in used:
                return m.group(0)
            used.append(tid)
            return (f'<a href="#/glossary/{_attr(tid)}" class="term" data-term="{_attr(tid)}" '
                    f'title="{_attr(defs.get(tid, ""))}">{m.group(1)}</a>')

        out.append(rx.sub(sub, part))
    return "".join(out), used


# ---------------------------------------------------------------- glossary
def load_glossary(docs_dir, report):
    path = os.path.join(docs_dir, "glossary.json")
    if not os.path.exists(path):
        report.info("docs/glossary.json", "no glossary yet")
        return []
    try:
        with open(path, encoding="utf-8") as f:
            raw = json.load(f)
    except ValueError as e:
        report.error("docs/glossary.json", f"not valid JSON: {e}")
        return []
    if isinstance(raw, dict):
        raw = raw.get("terms", [])
    terms, seen, alias_of = [], {}, {}
    for i, t in enumerate(raw):
        where = f"docs/glossary.json [{i}] {t.get('term', '?') if isinstance(t, dict) else '?'}"
        if not isinstance(t, dict):
            report.error(where, "not an object")
            continue
        for k in ("term", "definition", "edition", "audience"):
            if not t.get(k):
                report.error(where, f"no {k}")
        if t.get("edition") and t["edition"] not in EDITIONS:
            report.error(where, f"edition '{t['edition']}' is not one of {', '.join(EDITIONS)}")
        aud = t.get("audience") or []
        aud = aud if isinstance(aud, list) else [aud]
        if any(a not in AUDIENCES for a in aud):
            report.error(where, f"audience {aud} is not a list of {', '.join(AUDIENCES)}")
        for k in ("aliases", "sources"):
            if k not in t:
                report.warn(where, f"no {k} (use [])")
            elif not isinstance(t[k], list):
                report.error(where, f"{k} is not a list")
        if not t.get("term"):
            continue
        key = t["term"].strip().lower()
        if key in seen:
            report.error(where, f"duplicate term (also entry {seen[key]})")
            continue
        seen[key] = i
        tid = slug(t["term"])
        terms.append({"id": tid, "term": t["term"].strip(), "aliases": [a for a in t.get("aliases") or [] if a],
                      "definition": t.get("definition", ""), "edition": t.get("edition", "internal"),
                      "audience": aud, "sources": t.get("sources") or [], "pages": [],
                      **({"slices": list(t["slices"])} if isinstance(t.get("slices"), list) and t["slices"] else {})})
        if "slices" in t and not isinstance(t["slices"], list):
            report.error(where, "slices is not a list")
        for a in t.get("aliases") or []:
            alias_of.setdefault(str(a).strip().lower(), []).append(t["term"])
    for name, owners in alias_of.items():
        if name in seen or len(owners) > 1:
            report.warn("docs/glossary.json", f"'{name}' names more than one term: {', '.join(sorted(set(owners)))}")
    return terms


# ---------------------------------------------------------------- slices
# The parts of the "has" map of slices.py, in words (the coverage page and the gaps of "This slice").
HAS_LABEL = {k: label for k, (label, _) in PARTS.items()}   # the labels of the has map parts (slices.py PARTS)
# The rows of the slice coverage table in README.md ("Gap in <code> | Where it shows | What fills it"): the start of
# the first cell, and the parts of the "has" map that the row is about.
GAP_ROWS = (("Legislation rule cards", ("legislation",)),
            ("A case life cycle", ("procedureRules", "procedureSteps", "lifecycleZone")),
            ("Integrations and data flows", ("landscape",)), ("Business descriptions", ("business",)),
            ("Graph check", ("graphCheck",)), ("Strangler phases", ("phases",)))
SLICE_OPEN = re.compile(r"^:::slice\s+(\S+)\s*$")
SLICE_CLOSE = re.compile(r"^:::\s*$")
SLICE_REF = re.compile(r"explorer:(?:block|rule|entity)/([\w-]+)/")


def slice_code(title, sid):
    """The short code of a slice: "SO" from "Sample order management (SO)", else the ID."""
    m = re.search(r"\(([A-Z0-9]+)\)\s*$", title or "")
    return m.group(1) if m else sid


def split_slice_blocks(body):
    """(body, blocks, problems). Each slice block becomes a placeholder paragraph "<!--SLICE-n-->"; blocks are
    {slice, md, line}. Fenced code is left alone, so a fence can show the syntax. problems are (level, message)."""
    out, blocks, problems, cur, fence = [], [], [], None, None
    for n, line in enumerate(body.splitlines(), 1):
        st = line.strip()
        dest = cur["lines"] if cur else out
        if fence:
            if st.startswith(fence):
                fence = None
            dest.append(line)
            continue
        fm = re.match(r"(```+|~~~+)", st)
        if fm:
            fence = fm.group(1)
            dest.append(line)
            continue
        opened = SLICE_OPEN.match(st)
        if opened and cur is None:
            cur = {"slice": opened.group(1), "lines": [], "line": n}
            continue
        if opened:
            problems.append(("error", f"line {n}: a slice block inside the slice block of line {cur['line']}"))
            continue
        if cur is not None and SLICE_CLOSE.match(st):
            out += ["", f"<!--SLICE-{len(blocks)}-->", ""]
            blocks.append({"slice": cur["slice"], "md": "\n".join(cur["lines"]), "line": cur["line"]})
            cur = None
            continue
        dest.append(line)
    if cur is not None:
        problems.append(("error", f"line {cur['line']}: slice block {cur['slice']} has no closing :::"))
        out += ["", f"<!--SLICE-{len(blocks)}-->", ""]
        blocks.append({"slice": cur["slice"], "md": "\n".join(cur["lines"]), "line": cur["line"]})
    return "\n".join(out) + "\n", blocks, problems


def check_slice_blocks(blocks, known):
    """The problems of the slice blocks of one page: an unknown slice ID, an explorer link to another slice."""
    problems = []
    for b in blocks:
        if b["slice"] not in known:
            problems.append(("error", f"line {b['line']}: unknown slice '{b['slice']}' in a slice block (data/slices.json)"))
        other = sorted({s for s in SLICE_REF.findall(b["md"]) if s != b["slice"]})
        if other:
            problems.append(("warning", f"line {b['line']}: the {b['slice']} slice block links to slice {', '.join(other)}"))
    return problems


CHAIN_LINE = re.compile(r"^:::chain\s*$")


def chain_table(chain, slices):
    """The lesson table "Where each layer is in the explorer", from data/chain.json (chain.py): one row for each layer
    and one column for each slice. The cells are the words of chain.py, never typed."""
    ids = [sid for sid in slices if sid in chain["slices"]]
    head = ["Layer", "What the explorer holds", "Has map part"] + [slice_code(slices[s].get("title"), s) for s in ids]
    rows = ["| " + " | ".join(head) + " |", "|" + "---|" * len(head)]
    for layer in chain["layers"]:
        parts = ", ".join(f"`{x}`" for x in layer["parts"])
        cells = [chain["slices"][s][layer["id"]]["text"].replace("|", "/") for s in ids]
        rows.append("| " + " | ".join([layer["label"], layer["holds"], parts] + cells) + " |")
    return rows


def expand_chain(body, data_dir, slices):
    """(body, problems): each line ":::chain" (not in a fence) becomes the table of chain_table()."""
    lines, out, fence, problems = body.split("\n"), [], None, []
    chain = None
    for n, line in enumerate(lines, 1):
        st = line.strip()
        if st.startswith("```"):
            fence = None if fence else st
        if fence or not CHAIN_LINE.match(st):
            out.append(line)
            continue
        if chain is None:
            try:
                with open(os.path.join(data_dir, "chain.json"), encoding="utf-8") as f:
                    chain = json.load(f)
            except (OSError, ValueError):
                problems.append(("error", f"line {n}: :::chain needs data/chain.json (run chain.py or build_all.py)"))
                out.append(line)
                continue
        out += ["", *chain_table(chain, slices), ""]
    return "\n".join(out), problems


def render_slice_blocks(html, blocks):
    """Put the rendered slice blocks in place of their placeholders."""
    def sub(m):
        b = blocks[int(m.group(1))]
        inner = markdown.markdown(b["md"], extensions=["tables", "fenced_code"])
        return f'<div class="slice-ex" data-slice="{_attr(b["slice"])}">\n{inner}\n</div>'
    return re.sub(r"(?:<p>)?<!--SLICE-(\d+)-->(?:</p>)?", sub, html)


def parse_fills(readme_text, slices):
    """{slice id: {has key: html}} from the slice coverage table of README.md ("| Gap in RG | ... | What fills it |")."""
    out, sid = {}, None
    code_of = {slice_code(s.get("title"), k): k for k, s in slices.items()}
    for line in readme_text.splitlines():
        h = re.match(r"\|\s*Gap in (\w+)\s*\|", line)
        if h:
            sid = code_of.get(h.group(1))
            continue
        if not line.startswith("|"):
            sid = None
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if sid is None or len(cells) < 3 or set(cells[0]) <= set("-: "):
            continue
        for start, keys in GAP_ROWS:
            if cells[0].startswith(start):
                html = re.sub(r"</?p>", "", markdown.markdown(cells[-1])).strip()
                html = re.sub(r"<a [^>]*>(.*?)</a>", r"\1", html)   # README links do not work from the docs page
                for k in keys:
                    out.setdefault(sid, {})[k] = html
    return out


def coverage(slices, readme_text=""):
    """The coverage matrix: every slice by every part of its "has" map (rulesLinked apart), with the gaps."""
    keys = []
    for s in slices.values():
        for k in (s.get("has") or {}):
            if k != "rulesLinked" and k not in keys:
                keys.append(k)
    fills = parse_fills(readme_text, slices) if readme_text else {}
    rows = []
    for sid, s in slices.items():
        has = {k: bool((s.get("has") or {}).get(k)) for k in keys}
        gaps = [k for k in keys if not has[k]]
        rows.append({"id": sid, "title": s.get("title", sid), "code": slice_code(s.get("title"), sid), "has": has,
                     "gaps": gaps, "fills": {k: v for k, v in fills.get(sid, {}).items() if k in gaps},
                     "rulesLinked": (s.get("has") or {}).get("rulesLinked")})
    return {"source": "data/slices.json", "fillsSource": "README.md, Slice coverage",
            "parts": [{"key": k, "label": HAS_LABEL.get(k, k)} for k in keys], "slices": rows}


def slice_facts(explorer, pages, planned):
    """For each slice: the numbers and the pages of the "This slice" panel. A missing file gives null, not a guess."""
    out = []
    for sid, s in explorer.slices.items():
        idx = explorer._load(sid, "rules_index.json")
        code = [c for c in (idx or {}).get("cards", []) if c.get("type") == "code"]
        about = lambda p: sid in (p.get("slices") or [])
        code_word = slice_code(s.get("title"), sid).lower()
        # A planned page has no header yet: its README comment "slices:<id>", else its file name has the slice code
        # as a word (case-study/gen-dev-rg.md, case-study/rg-transfer-decisions.md).
        planned_about = lambda p: about(p) or (not p.get("slices") and code_word in p["id"].rsplit("/", 1)[-1].split("-"))
        out.append({
            "id": sid, "title": s.get("title", sid), "code": slice_code(s.get("title"), sid),
            "blocks": s.get("blocks"), "nodes": s.get("nodes"),
            "rules": len(code) if idx is not None else None,
            "p0": sum(1 for c in code if c.get("priority") == "P0") if idx is not None else None,
            "reviewed": sum(1 for c in code if c.get("review")) if idx is not None else None,
            # "journeys" is the kind of life cycle, not a part: a slice with a procedure life cycle does not miss it.
            "gaps": [k for k, v in (s.get("has") or {}).items()
                     if v is False and not (k == "journeys" and (s.get("has") or {}).get("lifecycle"))],
            "caseStudies": [pid for pid, p in pages.items() if pid.startswith("case-study/") and about(p)],
            "follow": [pid for pid, p in pages.items() if pid.startswith("learn/follow/") and about(p)],
            "plannedCaseStudies": [p["id"] for p in planned if p["id"].startswith("case-study/") and planned_about(p)],
            "plannedFollow": [p["id"] for p in planned if p["id"].startswith("learn/follow/") and planned_about(p)],
        })
    return out


# ---------------------------------------------------------------- the build
def read_pages(docs_dir, report, today):
    """{page id: {meta, body, file}} for every .md in docs/ except README.md."""
    pages = {}
    for dirpath, dirs, files in os.walk(docs_dir):
        dirs.sort()
        for fn in sorted(files):
            if not fn.lower().endswith(".md"):
                continue
            full = os.path.join(dirpath, fn)
            pid = os.path.relpath(full, docs_dir).replace(os.sep, "/")[:-3]
            if pid == "README":
                continue
            where = f"docs/{pid}.md"
            with open(full, encoding="utf-8") as f:
                text = f.read()
            try:
                meta, body = parse_frontmatter(text)
            except FrontmatterError as e:
                report.error(where, f"header: {e}")
                continue
            if meta is None:
                report.error(where, "no header (frontmatter between --- lines)")
                continue
            check_header(meta, where, report, today)
            folder = pid.split("/")[0]
            want = FOLDER_EDITION.get(folder)
            if want and meta.get("edition") in EDITIONS and meta["edition"] != want:
                report.warn(where, f"edition {meta['edition']} in {folder}/, a {want} folder")
            pages[pid] = {"meta": meta, "body": body, "file": full, "raw": text}
    return pages


def build(edition="internal", docs_dir=DOCS, data_dir=DATA, today=None, report=None, explorer=None):
    """(docs dict, report). The docs dict is the content of data/docs.json for the edition."""
    today = today or datetime.date.today()
    report = report or Report()
    explorer = explorer or Explorer(data_dir)
    all_pages = read_pages(docs_dir, report, today)
    glossary = load_glossary(docs_dir, report)

    readme = os.path.join(docs_dir, "README.md")
    if os.path.exists(readme):
        with open(readme, encoding="utf-8") as f:
            index = parse_index(f.read())
    else:
        report.warn("docs/README.md", "no README.md: the sections follow the folders")
        index = []

    # The order: README sections, then the pages that README does not list.
    listed, planned, sections = {}, [], []
    for sec in index:
        ids = []
        for e in sec["entries"]:
            target = os.path.normpath(os.path.join(docs_dir, *e["path"].split("/")))
            pid = os.path.relpath(target, docs_dir).replace(os.sep, "/")
            pid = pid[:-3] if pid.lower().endswith(".md") else pid
            if pid in listed:
                report.warn("docs/README.md", f"{e['path']} is listed twice")
                continue
            listed[pid] = sec["id"]
            if pid in all_pages:
                ids.append(pid)
            else:
                planned.append({"id": pid, "title": e["title"], "section": sec["id"], "phase": e["phase"],
                                "edition": e["edition"], **({"slices": e["slices"]} if e.get("slices") else {})})
                report.info("docs/README.md", f"planned: {e['path']}")
        sections.append({"id": sec["id"], "title": sec["title"], "pages": ids})
    unlisted = [pid for pid in all_pages if pid not in listed]
    for pid in unlisted:
        if pid != "CONTRIBUTING":
            report.warn(f"docs/{pid}.md", "not listed in docs/README.md")
    if unlisted:
        by_folder = {}
        for pid in unlisted:
            by_folder.setdefault(pid.split("/")[0] if "/" in pid else "other", []).append(pid)
        for folder, ids in by_folder.items():
            sid = f"other-{slug(folder)}" if folder != "other" else "other"
            title = "Other pages" if folder == "other" else f"Other pages: {folder}"
            sections.append({"id": sid, "title": title, "pages": ids})
            for pid in ids:
                listed[pid] = sid

    # The edition filter.
    in_ed = lambda m: edition == "internal" or m.get("edition") == "public"
    public_ids = {pid for pid, p in all_pages.items() if p["meta"].get("edition") == "public"}
    page_ids = [pid for s in sections for pid in s["pages"] if in_ed(all_pages[pid]["meta"])]
    for s in sections:
        s["pages"] = [pid for pid in s["pages"] if pid in page_ids]
    planned = [p for p in planned if edition == "internal" or p["edition"] == "public"]
    planned_by_section = {}
    for p in planned:
        planned_by_section.setdefault(p["section"], []).append(p["id"])
    sections = [s for s in sections if s["pages"] or planned_by_section.get(s["id"])]
    terms = [t for t in glossary if edition == "internal" or t["edition"] == "public"]
    public_terms = [t for t in terms if t["edition"] == "public"]
    for t in public_terms:
        text = " ".join([t["term"], *t["aliases"], t["definition"], *map(str, t["sources"])])
        if EXPLORER_RE.search(text):
            report.leak(f"docs/glossary.json {t['term']}", "public term has an explorer: link")
        leaks = find_leaks(text)
        if leaks:
            report.leak(f"docs/glossary.json {t['term']}", f"public term contains internal text: {', '.join(leaks)}")

    known = set(explorer.slices)
    for t in terms:
        bad = [x for x in t.get("slices", []) if x not in known]
        if bad:
            report.error(f"docs/glossary.json {t['term']}", f"unknown slice {', '.join(bad)} (data/slices.json)")
    ctx = PageContext(docs_dir, page_ids, [p["id"] for p in planned], edition, explorer, public_ids)
    all_rx = term_matcher(terms)
    pub_rx = term_matcher(public_terms)
    defs = {t["id"]: t["definition"] for t in terms}
    term_by_id = {t["id"]: t for t in terms}
    pages, edges, targets, by_explorer = {}, [], {}, {}
    for i, pid in enumerate(page_ids):
        p = all_pages[pid]
        meta, where = p["meta"], f"docs/{pid}.md"
        page_ed = meta.get("edition", "internal")
        if page_ed == "public":
            if EXPLORER_RE.search(p["raw"]):
                report.leak(where, "public page has an explorer: link")
            leaks = find_leaks(p["raw"])
            if leaks:
                report.leak(where, f"public page contains internal text: {', '.join(leaks)}")
        arrows = sorted(set(ARROW_RE.findall(re.sub(r"```.*?```|`[^`]*`|<!--.*?-->", "", p["body"], flags=re.S))))
        if arrows and pid != "CONTRIBUTING":   # the contract names the arrows that it bans
            report.warn(where, f"arrow characters in the text ({' '.join(arrows)}): use words")
        page_slices = meta.get("slices") or []
        page_slices = page_slices if isinstance(page_slices, list) else [page_slices]
        bad = [x for x in page_slices if x not in known]
        if bad:
            report.error(where, f"header: unknown slice {', '.join(bad)} (data/slices.json)")
        body, chain_problems = expand_chain(p["body"], explorer.data_dir, explorer.slices)
        body, blocks, problems = split_slice_blocks(body)
        for level, msg in chain_problems + problems + check_slice_blocks(blocks, known):
            report.add(level, where, msg)
        md = markdown.Markdown(extensions=MD_EXTENSIONS)
        html = render_slice_blocks(md.convert(body), blocks)
        html = re.sub(r"^\s*<h1[^>]*>.*?</h1>\s*", "", html, count=1, flags=re.S)
        html, page_edges, problems = rewrite_links(html, pid, ctx, page_ed)
        for level, msg in problems:
            report.leak(where, msg) if level == "leak" else report.add(level, where, msg)
        rx, names = pub_rx if page_ed == "public" else all_rx
        html, used = link_terms(html, rx, names, defs)
        seen_t = set()
        for e in page_edges:
            if (e["t"], e["k"]) in seen_t:
                continue
            seen_t.add((e["t"], e["k"]))
            edges.append({"s": e["s"], "t": e["t"], "k": e["k"]})
            if e["k"] == "explorer":
                href = e["href"].split("?")[0] if e["kind"] == "page" else e["href"]   # one key for each page
                targets[e["t"]] = {"href": href, "kind": e["kind"], "label": e["label"]}
                by_explorer.setdefault(e["t"], []).append(pid)
        for tid in used:
            edges.append({"s": pid, "t": f"term:{tid}", "k": "term"})
            term_by_id[tid]["pages"].append(pid)
        aud = meta.get("audience", [])
        pages[pid] = {
            "title": meta.get("title", pid), "summary": meta.get("summary", ""), "type": meta.get("type", ""),
            "audience": aud if isinstance(aud, list) else [aud], "level": meta.get("level", ""),
            "edition": page_ed, "owner": meta.get("owner", ""), "reviewed": meta.get("reviewed", ""),
            "status": meta.get("status", "draft"), "sources": meta.get("sources", []), "slices": page_slices,
            "sliceBlocks": sorted({b["slice"] for b in blocks}),
            "section": listed.get(pid), "prev": page_ids[i - 1] if i else None,
            "next": page_ids[i + 1] if i + 1 < len(page_ids) else None, "html": html,
            "headings": _headings(md.toc_tokens), "words": len(re.findall(r"[A-Za-z0-9']+", p["body"])),
        }

    # Sources: a UI destination for each path (sourceLinks), and the paths themselves (techSources) for engineers.
    for pid, pg in pages.items():
        paths = [x for x in pg["sources"] if isinstance(x, str) and x and not re.match(r"https?://", x)]
        for x in paths:
            if not os.path.exists(os.path.normpath(os.path.join(ROOT, *x.split("/")))):
                report.warn(f"docs/{pid}.md", f"source {x} does not exist (paths are relative to code-modernise/)")
        pg["techSources"] = paths
        pg["sourceLinks"] = source_links(paths, explorer, pages) if edition == "internal" else []
    if edition == "public":   # the public site has no slices: their IDs are internal names
        for x in [*terms, *pages.values()]:
            x.pop("slices", None)
            x.pop("sliceBlocks", None)
    count = lambda key: {v: sum(1 for p in pages.values() if p[key] == v) for v in sorted({p[key] for p in pages.values()})}
    docs = {
        "built": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
        "edition": edition,
        "site": SITE[edition],
        "roles": ROLES if edition == "internal" else [],
        "stats": {"pages": len(pages), "planned": len(planned), "sections": len(sections),
                  "words": sum(p["words"] for p in pages.values()), "terms": len(terms),
                  "explorerLinks": sum(1 for e in edges if e["k"] == "explorer"),
                  "byEdition": count("edition"), "byStatus": count("status"), "byType": count("type"),
                  "errors": report.count("error"), "warnings": report.count("warning")},
        "sections": sections,
        "pages": pages,
        "glossary": sorted(terms, key=lambda t: t["term"].lower()),
        "edges": edges,
        "targets": targets,
        "byExplorer": by_explorer,
        "planned": planned,
        "slices": slice_facts(explorer, pages, planned) if edition == "internal" else [],
        "coverage": coverage(explorer.slices, _read(os.path.join(os.path.dirname(os.path.abspath(data_dir)), "README.md")))
        if edition == "internal" else None,
    }
    return docs, report


# ---------------------------------------------------------------- sources: from file paths to the explorer UI
# The page of each explorer page script or HTML file (a file with no page, such as common.js or a CSS file, is
# technical only). The value is the NAV page ID, or "#/" for this page.
PAGE_FILES = {"code": "code", "index": "system", "system": "system", "rules": "rules", "erd": "erd", "lifecycle": "lifecycle",
              "legislation": "legislation", "decisions": "decisions", "system-city": "city", "home": "#/"}
# The explorer page of each data file of a slice (data/<slice>/<file>).
DATA_FILES = {"system.json": "system", "rules_index.json": "rules", "legislation_rules.json": "legislation",
              "erd.json": "erd", "attribute_usage.json": "erd", "lifecycle.json": "lifecycle", "procedure_screens.json": "lifecycle",
              "decisions.json": "decisions", "city.json": "city", "knowledge.json": "city", "landscape.json": "city"}
# The explorer page of each analysis file of a slice (analysis/<slice>/<file>).
ANALYSIS_FILES = {"BUSINESS_RULES.md": "rules", "RULE_REVIEWS.md": "rules", "RULE_REVIEWS.json": "rules",
                  "kbase_links.json": "rules", "legislation_links.json": "legislation",
                  "legislation_rules/BUSINESS_RULES.md": "legislation", "procedure_rules/BUSINESS_RULES.md": "rules"}
PAGE_LABEL = {"system": "System Explorer", "code": "Code Explorer", "erd": "ERD", "city": "System city", "rules": "Rules",
              "legislation": "Legislation", "lifecycle": "Life cycle", "decisions": "Decision review"}


def resolve_source(path, explorer, pages):
    """The UI destination of one source path: {key, label, href, kind, slice} or None (technical only). `href` has no
    ?slice=; the page adds the slice (`slice`, or the reader's slice when it is null). kind: block, page or docs."""
    p = path.replace("\\", "/")
    rel = p[len("analysis/explorer/"):] if p.startswith("analysis/explorer/") else None
    slices = explorer.slices

    def page(nav_id, sid=None, query=""):
        if nav_id == "#/":
            return {"key": "docs:#/", "label": "Docs and learning home", "href": "#/", "kind": "docs", "slice": None}
        href = explorer.nav.get(nav_id)
        if not href:
            return None
        code = slice_code(slices.get(sid, {}).get("title"), sid) if sid else ""
        return {"key": f"page:{nav_id}:{sid or ''}", "label": PAGE_LABEL.get(nav_id, nav_id), "href": href + query,
                "kind": "page", "slice": sid, **({"code": code} if sid else {})}

    def docs_page(pid):
        return {"key": f"docs:{pid}", "label": pages[pid]["title"], "href": f"#/read/{pid}", "kind": "docs", "slice": None}

    def cited_by(prefix):
        return next((pid for pid, pg in pages.items() if pid.startswith(prefix) and path in pg.get("sources", [])), None)

    if rel is not None:
        m = re.fullmatch(r"data/([\w-]+)/blocks/(.+)\.json", rel)
        if m and m.group(1) in slices:
            sid, bid = m.groups()
            node = next((n for n in (explorer._load(sid, "system.json") or {}).get("nodes", []) if n["id"] == bid), None)
            if node is None:
                return None
            # The rule of explorer:block links: the Code Explorer for a node with code, else the System Explorer.
            q = urllib.parse.quote(bid)
            href = f"code.html?block={q}" if node.get("hasCode") else f"index.html?select={q}"
            return {"key": f"block:{sid}:{bid}", "label": node.get("name") or bid, "href": href,
                    "kind": "block", "slice": sid, "code": slice_code(slices[sid].get("title"), sid)}
        m = re.fullmatch(r"data/([\w-]+)/(.+)", rel)
        if m and m.group(1) in slices:
            sid, f = m.groups()
            nav_id = DATA_FILES.get(f) or ("lifecycle" if f.startswith("bpmn/") else None)
            return page(nav_id, sid) if nav_id else None
        if rel == "data/slices.json":
            return {"key": "docs:#/coverage", "label": "Slice coverage", "href": "#/coverage", "kind": "docs", "slice": None}
        if rel == "data/platform.json":
            return page("city")
        m = re.fullmatch(r"([\w-]+)\.(js|html)", rel)
        if m and m.group(1) in PAGE_FILES:
            return page(PAGE_FILES[m.group(1)])
        if rel.startswith("docs/") and rel.endswith(".md") and rel[5:-3] in pages:
            return docs_page(rel[5:-3])
        if re.fullmatch(r"[\w.-]+\.md", rel):   # a design or research note: the decision record that cites it
            pid = cited_by("decisions/")
            return docs_page(pid) if pid else None
        return None
    if re.fullmatch(r"\.\./skills/[\w-]+/SKILL\.md", p):
        pid = cited_by("reference/")
        return docs_page(pid) if pid else None
    m = re.fullmatch(r"analysis/([\w-]+)/(.+)", p)
    if m and m.group(1) in slices:
        sid, f = m.groups()
        if f in ANALYSIS_FILES:
            return page(ANALYSIS_FILES[f], sid)
        if f.endswith(".md"):   # an analysis document of the slice (ASSESSMENT.md, MODERNIZATION_BRIEF.md, ...): its case study
            pid = next((q for q, pg in pages.items() if q.startswith("case-study/") and sid in (pg.get("slices") or [])), None)
            return docs_page(pid) if pid else None
    return None


def source_links(paths, explorer, pages):
    """The UI destinations of the sources of one page, with no two links to the same place."""
    out, seen = [], set()
    for x in paths:
        d = resolve_source(x, explorer, pages)
        if d and d["key"] not in seen:
            seen.add(d["key"])
            out.append(d)
    return out


def _read(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except OSError:
        return ""


def _headings(tokens, out=None):
    out = [] if out is None else out
    for t in tokens:
        if t["level"] in (2, 3):
            out.append({"id": t["id"], "text": html_lib.unescape(re.sub(r"<[^>]+>", "", t["name"])), "level": t["level"]})
        _headings(t.get("children", []), out)
    return out


# ---------------------------------------------------------------- the public site
# The public home.html is made from home.html, so the two cannot drift: no side nav, docs-base.css in place of
# explorer.css, and data-edition="public" (home.js then shows no explorer links and loads no slices).
PUBLIC_HTML_EDITS = [
    ('<link rel="stylesheet" href="explorer.css">', '<link rel="stylesheet" href="docs-base.css">'),
    ('<nav class="snav"></nav>\n', ''),
    ('class="viz-root docs-root" data-edition="internal"', 'class="viz-root docs-root docs-public" data-edition="public"'),
]


def public_html(html, title):
    for a, b in PUBLIC_HTML_EDITS:
        if a not in html:
            raise SystemExit(f"home.html: '{a.strip()}' is not where build_docs.py expects it")
        html = html.replace(a, b)
    html = re.sub(r"<title>.*?</title>", f"<title>{title}</title>", html, count=1)
    return re.sub(r'(<a href="#/" class="docs-home-link">).*?(</a>)', rf"\g<1>{title}\g<2>", html, count=1)


# The rules of explorer.css that home.css needs, for the public site (it has no explorer.css). The colour tokens
# themselves are copied from explorer.css, so they cannot drift.
PUBLIC_BASE_CSS = """
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body.viz-root { font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--page); color: var(--text-primary); }
a { color: var(--link); }
a:focus-visible, button:focus-visible, select:focus-visible, input:focus-visible, summary:focus-visible,
[tabindex]:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.content { display: flex; flex-direction: column; min-width: 0; height: 100%; }
header.top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; padding: 6px 16px; min-height: 42px;
  background: var(--surface-1); border-bottom: 1px solid var(--border); }
header.top h1 { font-size: 15px; margin: 0; font-weight: 600; white-space: nowrap; }
.spacer { flex: 1; }
input[type=search], select { font: inherit; padding: 3px 8px; border: 1px solid var(--axis); border-radius: 6px;
  background: var(--surface-1); color: var(--text-primary); }
nav.trail { padding: 4px 16px; font-size: 12px; color: var(--text-secondary); background: var(--surface-1);
  border-bottom: 1px solid var(--border); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
nav.trail a { color: var(--link); text-decoration: none; }
.muted { color: var(--text-muted); }
.pill { display: inline-flex; align-items: center; height: 18px; padding: 0 8px; margin: 0 4px 0 0; border-radius: 9px;
  border: 1px solid transparent; background: var(--surface-2); color: var(--text-secondary); font-size: 11px;
  font-weight: 500; line-height: 1; white-space: nowrap; vertical-align: middle; }
.pill.review { background: transparent; border-color: var(--axis); }
.tb-btn { font: inherit; border: 1px solid var(--axis); background: var(--surface-1); color: var(--text-primary);
  border-radius: 6px; padding: 2px 10px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.tb-btn:hover { background: var(--surface-2); }
.state { margin: 16px; padding: 12px 14px; max-width: 640px; border: 1px solid var(--border); border-left: 3px solid var(--axis);
  border-radius: 0 6px 6px 0; background: var(--surface-1); color: var(--text-secondary); }
.state p { margin: 0; }
.state .state-title { color: var(--text-primary); font-weight: 600; }
.state .state-detail { margin-top: 4px; }
footer.ai-note { padding: 4px 16px; font-size: 11px; color: var(--text-muted); background: var(--surface-1); border-top: 1px solid var(--border); }
.filters { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 8px 16px;
  border-bottom: 1px solid var(--border); background: var(--surface-1); }
.filters label { color: var(--text-secondary); display: inline-flex; align-items: center; gap: 4px; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: center; font-size: 12px; color: var(--text-secondary); }
.legend .sw { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 4px; vertical-align: -1px; }
.tooltip { position: fixed; pointer-events: none; z-index: 50; max-width: 360px; background: var(--surface-1);
  color: var(--text-primary); border: 1px solid var(--border); box-shadow: 0 4px 16px rgba(0, 0, 0, .12);
  border-radius: 6px; padding: 6px 8px; font-size: 12px; display: none; }
.tooltip b { display: block; }
"""
# The vendored libraries of the public site (third-party files: not scanned for leaks).
VENDOR = ("d3.v7.9.0.min.js", "3d-force-graph-1.80.1/3d-force-graph.min.js", "3d-force-graph-1.80.1/LICENSE",
          "3d-force-graph-1.80.1/VERSIONS.txt")
# The helpers of common.js that home.js imports, for the public site. navShell and pickSlice are stubs: no explorer.
COMMON_PICK = ("el", "loadJSON", "stateBlock", "errorState", "AI_FOOTER")
COMMON_STUBS = """
// The public site has no explorer: no side nav and no slices.
export function navShell() { return { foot() {}, setView() {}, disable() {} }; }
export async function pickSlice() { throw new Error("The public site has no slices."); }
"""


def extract_tokens(css):
    """The colour token blocks of explorer.css: the first .viz-root rule and the dark scheme media rule."""
    light = re.search(r"^\.viz-root \{.*?^\}", css, re.S | re.M)
    dark = re.search(r"^@media \(prefers-color-scheme: dark\) \{.*?^\}", css, re.S | re.M)
    if not light or not dark:
        raise SystemExit("explorer.css: the colour tokens are not where build_docs.py expects them")
    return f"{light.group(0)}\n{dark.group(0)}\n"


def extract_common(js, names=COMMON_PICK):
    """The source of the named exports of common.js (functions and one-line constants)."""
    parts = []
    for n in names:
        m = (re.search(rf"^export (?:async )?function {n}\(.*?^\}}\n", js, re.S | re.M)
             or re.search(rf"^export const {n} = .*$", js, re.M))
        if not m:
            raise SystemExit(f"common.js: no export {n} for the public site")
        parts.append(m.group(0).rstrip())
    return "// Copied from the explorer's common.js by build_docs.py. Do not edit: build again.\n" + "\n".join(parts) + "\n" + COMMON_STUBS


def write_public(docs, out):
    """Write the standalone public site to `out`. Returns the leaks found in the written files: [(file, patterns)]."""
    with open(os.path.join(HERE, "explorer.css"), encoding="utf-8") as f:
        tokens = extract_tokens(f.read())
    with open(os.path.join(HERE, "common.js"), encoding="utf-8") as f:
        common = extract_common(f.read())
    with open(os.path.join(HERE, "home.html"), encoding="utf-8") as f:
        home_html = f.read()
    files = {
        "home.html": public_html(home_html, docs["site"]["title"]),
        "docs-base.css": "/* Colour tokens copied from explorer.css by build_docs.py. Do not edit: build again. */\n"
                         + tokens + PUBLIC_BASE_CSS,
        "common.js": common,
        "data/docs.json": json.dumps(docs, ensure_ascii=False, indent=1),
    }
    for name in ("home.js", "home.css"):
        with open(os.path.join(HERE, name), encoding="utf-8") as f:
            files[name] = f.read()
    leaks = [(name, find_leaks(text)) for name, text in files.items()]
    leaks = [x for x in leaks if x[1]]
    if leaks:
        return leaks
    os.makedirs(os.path.join(out, "data"), exist_ok=True)
    os.makedirs(os.path.join(out, "vendor"), exist_ok=True)
    for name, text in files.items():
        with open(os.path.join(out, *name.split("/")), "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
    for name in VENDOR:
        os.makedirs(os.path.dirname(os.path.join(out, "vendor", *name.split("/"))), exist_ok=True)
        shutil.copyfile(os.path.join(HERE, "vendor", *name.split("/")), os.path.join(out, "vendor", *name.split("/")))
    return []


# ---------------------------------------------------------------- main
def summary(docs, report):
    s = docs["stats"]
    return (f"{s['pages']} pages ({', '.join(f'{v} {k}' for k, v in s['byEdition'].items()) or 'none'}), "
            f"{s['planned']} planned, {s['terms']} terms, {s['explorerLinks']} explorer links, {s['words']:,} words. "
            f"{report.count('error')} errors, {report.count('warning')} warnings.")


def main(argv=None):
    ap = argparse.ArgumentParser(description="Build data/docs.json from docs/ (see the docstring).")
    ap.add_argument("--check", action="store_true", help="lint only; write nothing; exit 1 on errors")
    ap.add_argument("--edition", choices=EDITIONS, default="internal")
    ap.add_argument("--out", help="the folder of the public site (with --edition public)")
    ap.add_argument("--docs", default=DOCS, help=argparse.SUPPRESS)
    ap.add_argument("--verbose", action="store_true", help="also print the info lines (planned pages)")
    a = ap.parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="backslashreplace")   # a Windows console (cp1252) cannot print every character
    if a.edition == "public" and not a.check and not a.out:
        ap.error("--edition public needs --out <folder>")
    docs, report = build(a.edition if not a.check else "internal", docs_dir=a.docs)
    if a.check:
        # Lint the public edition too: it finds the links from public pages to internal pages.
        build("public", docs_dir=a.docs, report=report)
        report.items = list(dict.fromkeys(report.items))
        report.print(a.verbose)
        print(f"build_docs.py --check: {summary(docs, report)}")
        return 1 if report.count("error") else 0
    report.print(a.verbose)
    if a.edition == "public":
        if report.leaks:
            print(f"Public build failed: {len(report.leaks)} problems with internal content in public pages or terms. "
                  "Nothing written.")
            return 1
        leaks = write_public(docs, a.out)
        if leaks:
            for name, pats in leaks:
                print(f"ERROR   {name}: contains {', '.join(pats)}")
            print("Public build failed: a file of the public site has internal text. Nothing written.")
            return 1
        print(f"Wrote the public site to {a.out}: {summary(docs, report)}")
        return 0
    out = os.path.join(DATA, "docs.json")
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        json.dump(docs, f, ensure_ascii=False, indent=1)
    print(f"Wrote {os.path.relpath(out, ROOT)}: {summary(docs, report)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
