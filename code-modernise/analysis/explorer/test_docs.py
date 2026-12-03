"""Unit tests of build_docs.py: the header parser, the README order, the link rewriting, the explorer: links on real
data (a known block, rule and entity type of the slices), the glossary links and the leak check of the public edition.
No AI, no network, no server. It writes only to a temporary folder: never to docs/ or data/.

Run from the workspace root (code-modernise):  python -I analysis/explorer/test_docs.py
or from the explorer folder:  python -I -m unittest discover -s . -p test_docs.py
(python -I -m unittest test_docs does not find the module: -I leaves the current folder off sys.path.)
"""

import contextlib
import datetime
import io
import json
import os
import shutil
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_docs as bd  # noqa: E402

TODAY = datetime.date(2026, 11, 6)
# Known items of the real explorer data. A test that needs one skips if the slice data is not built here.
BLOCK = ("sample_orders", "ORD_ADD_ORDER-TR")
RULE = ("sample_orders", "RULE-001")
ENTITY = ("sample_orders", "order_header")


def header(**kw):
    meta = {"title": "A page", "summary": "One sentence.", "type": "lesson", "audience": "[ba, sme]",
            "level": "beginner", "edition": "internal", "owner": "Platform team", "reviewed": "2026-11-01",
            "status": "draft", "sources": "[]", **kw}
    return "---\n" + "".join(f"{k}: {v}\n" for k, v in meta.items()) + "---\n\n"


def write(root, rel, text):
    path = os.path.join(root, *rel.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def have(slice_id, name):
    return os.path.exists(os.path.join(bd.DATA, slice_id, name))


class Frontmatter(unittest.TestCase):
    def test_scalars_lists_and_comments(self):
        meta, body = bd.parse_frontmatter(
            "---\ntitle: Run an SME review: the steps\ntype: howto            # a comment\n"
            "audience: [sme, 'ba']\nsources: []\nreviewed: 2026-11-06\nquoted: \"a # not a comment\"\n---\n\n# Body\n")
        self.assertEqual(meta["title"], "Run an SME review: the steps")
        self.assertEqual(meta["type"], "howto")
        self.assertEqual(meta["audience"], ["sme", "ba"])
        self.assertEqual(meta["sources"], [])
        self.assertEqual(meta["reviewed"], "2026-11-06")   # a string, not a date
        self.assertEqual(meta["quoted"], "a # not a comment")
        self.assertTrue(body.startswith("\n# Body"))

    def test_no_header_and_bad_lines(self):
        self.assertEqual(bd.parse_frontmatter("# Just a page\n"), (None, "# Just a page\n"))
        with self.assertRaises(bd.FrontmatterError):
            bd.parse_frontmatter("---\ntitle: x\n  - a block list\n---\n")
        with self.assertRaises(bd.FrontmatterError):
            bd.parse_frontmatter("---\naudience: [ba, sme\n---\n")

    def test_header_check(self):
        r = bd.Report()
        meta, _ = bd.parse_frontmatter(header(type="essay", audience="[ba, cio]", reviewed="6 Nov 2026") + "x")
        del meta["owner"]
        bd.check_header(meta, "p.md", r, TODAY)
        msgs = " | ".join(m for _, _, m in r.items)
        self.assertEqual(r.count("error"), 4, msgs)
        for part in ("no owner", "type 'essay'", "audience", "reviewed '6 Nov 2026'"):
            self.assertIn(part, msgs)
        r = bd.Report()
        meta, _ = bd.parse_frontmatter(header(reviewed="2026-01-02") + "x")
        bd.check_header(meta, "p.md", r, TODAY)
        self.assertEqual((r.count("error"), r.count("warning")), (0, 1))   # older than 90 days: a warning only


class Index(unittest.TestCase):
    def test_readme_sections_and_comments(self):
        idx = bd.parse_index("# Docs\n\n## Start here\n\n1. [BA](start/ba.md) <!-- phase:1 edition:internal -->\n"
                             "2. [SME](start/sme.md)\n\n### Not a section\n\n## The guide <!-- edition:public -->\n\n"
                             "1. [Assess](guide/assess.md) <!-- phase:2 -->\n")
        self.assertEqual([s["id"] for s in idx], ["start-here", "the-guide"])
        self.assertEqual([e["path"] for e in idx[0]["entries"]], ["start/ba.md", "start/sme.md"])
        self.assertEqual(idx[0]["entries"][0]["phase"], "1")
        self.assertEqual(idx[1]["entries"][0], {"path": "guide/assess.md", "title": "Assess", "phase": "2", "edition": "public"})


class Links(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.docs = os.path.join(self.tmp, "docs")
        write(self.docs, "start/ba.md", "x")
        write(self.docs, "howto/build.md", "x")
        self.ctx = bd.PageContext(self.docs, ["start/ba", "howto/build"], planned=["howto/later"],
                                  explorer=bd.Explorer(), public_ids=[])

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def test_md_links_become_routes(self):
        html, edges, problems = bd.rewrite_links(
            '<p><a href="../howto/build.md#step-2">b</a> <a href="#here">h</a> <a href="https://example.org">e</a> '
            '<a href="../howto/later.md">l</a> <a href="nope.md">n</a></p>', "start/ba", self.ctx)
        self.assertIn('href="#/read/howto/build#step-2"', html)
        self.assertIn('href="#/read/start/ba#here"', html)
        self.assertIn('href="https://example.org"', html)
        self.assertIn('class="planned-link"', html)
        self.assertIn('class="broken-link"', html)
        self.assertEqual(edges, [{"s": "start/ba", "t": "howto/build", "k": "link"}])
        self.assertEqual([lvl for lvl, _ in problems], ["info", "error"])

    def test_explorer_links_on_real_data(self):
        if not (have(BLOCK[0], "system.json") and have(RULE[0], "rules_index.json") and have(ENTITY[0], "erd.json")):
            self.skipTest("the slice data is not built here")
        ex = bd.Explorer()
        key, href, kind, _ = ex.resolve(f"explorer:block/{BLOCK[0]}/{BLOCK[1]}")
        self.assertEqual((key, href, kind), (f"block/{BLOCK[0]}/{BLOCK[1]}", f"code.html?slice={BLOCK[0]}&block={BLOCK[1]}", "block"))
        self.assertEqual(ex.resolve(f"explorer:rule/{RULE[0]}/{RULE[1]}")[1], f"rules.html?slice={RULE[0]}&id={RULE[1]}")
        self.assertEqual(ex.resolve(f"explorer:entity/{ENTITY[0]}/{ENTITY[1].lower()}")[1], f"erd.html?slice={ENTITY[0]}&focus={ENTITY[1]}")
        self.assertEqual(ex.resolve("explorer:page/rules?types=code")[1], "rules.html?types=code")
        for bad in (f"block/{BLOCK[0]}/NO_SUCH_BLOCK", f"rule/{RULE[0]}/RULE-999999", "rule/no_slice/RULE-001",
                    "page/nowhere", "widget/x/y", f"entity/{ENTITY[0]}/NO_SUCH_ENTITY"):
            with self.assertRaises(bd.LinkError, msg=bad):
                ex.resolve(f"explorer:{bad}")
        html, edges, problems = bd.rewrite_links(
            f'<a href="explorer:block/{BLOCK[0]}/{BLOCK[1]}">b</a> <a href="explorer:rule/{RULE[0]}/RULE-999999">r</a>',
            "start/ba", self.ctx)
        self.assertIn(f'href="code.html?slice={BLOCK[0]}&amp;block={BLOCK[1]}" class="xlink"', html)
        self.assertIn('class="broken-link"', html)
        self.assertEqual([e["k"] for e in edges], ["explorer"])
        self.assertEqual([lvl for lvl, _ in problems], ["error"])

    def test_public_page_cannot_link_the_explorer(self):
        html, edges, problems = bd.rewrite_links('<a href="explorer:page/rules">r</a>', "guide/a", self.ctx, "public")
        self.assertIn("broken-link", html)
        self.assertEqual(edges, [])
        self.assertEqual([lvl for lvl, _ in problems], ["leak"])

    def test_terms_first_mention_not_in_code_headings_or_links(self):
        terms = [{"id": "action-block", "term": "Action block", "aliases": ["AB"]}, {"id": "slice", "term": "Slice", "aliases": []}]
        rx, names = bd.term_matcher(terms)
        html, used = bd.link_terms('<h2>Action block</h2><p><code>action block</code> <a href="#x">slice</a> an AB, '
                                   'then an action block and a slice.</p>', rx, names, {"action-block": "A unit of logic."})
        self.assertEqual(used, ["action-block", "slice"])
        self.assertEqual(html.count('class="term"'), 2)
        self.assertIn('<h2>Action block</h2>', html)
        self.assertIn('<code>action block</code>', html)
        self.assertIn('title="A unit of logic.">AB</a>', html)
        self.assertIn('then an action block', html)   # the second mention is not linked


class Slices(unittest.TestCase):
    BODY = ("Intro.\n\n:::slice sample_orders\nOpen [B](explorer:block/sample_orders/X).\n:::\n:::slice sample_two\nCO text with "
            "[a rule](explorer:rule/sample_orders/RULE-001).\n:::\n\n```text\n:::slice not_parsed\n:::\n```\n\nEnd.\n")

    def test_slice_blocks_parse_and_render(self):
        body, blocks, problems = bd.split_slice_blocks(self.BODY)
        self.assertEqual([b["slice"] for b in blocks], ["sample_orders", "sample_two"])
        self.assertEqual(problems, [])
        self.assertIn(":::slice not_parsed", body)                 # a fence shows the syntax: not a block
        self.assertIn("<!--SLICE-0-->", body)
        import markdown
        html = bd.render_slice_blocks(markdown.markdown(body, extensions=["fenced_code"]), blocks)
        self.assertEqual(html.count('<div class="slice-ex"'), 2)
        self.assertIn('<div class="slice-ex" data-slice="sample_orders">', html)
        self.assertIn('href="explorer:block/sample_orders/X"', html)  # the links are rewritten after this, as for the page
        self.assertNotIn("<!--SLICE", html)
        # The MM block links to an RG rule: a warning. An unknown slice: an error.
        levels = [lvl for lvl, _ in bd.check_slice_blocks(blocks, {"sample_two", "sample_orders"})]
        self.assertEqual(levels, ["warning"])
        _, blocks, _ = bd.split_slice_blocks(":::slice sample_xx\nx\n:::\n")
        self.assertEqual([lvl for lvl, _ in bd.check_slice_blocks(blocks, {"sample_two"})], ["error"])
        _, _, problems = bd.split_slice_blocks(":::slice sample_two\nno end\n")
        self.assertEqual([lvl for lvl, _ in problems], ["error"])

    def test_unknown_slice_in_a_page_is_a_check_error(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        write(tmp, "start/x.md", header(slices="[sample_zz]") + "# X\n\n:::slice no_such_slice\nHello.\n:::\n")
        _, report = bd.build("internal", docs_dir=tmp, today=TODAY)
        errors = [m for lvl, _, m in report.items if lvl == "error"]
        self.assertTrue(any("unknown slice sample_zz" in m for m in errors), errors)
        self.assertTrue(any("unknown slice 'no_such_slice'" in m for m in errors), errors)

    def test_coverage_is_generated(self):
        slices = {"a": {"title": "Slice A (AA)", "has": {"rules": True, "legislation": False, "phases": False,
                                                         "rulesLinked": {"kbase": 1, "legislation": 2, "of": 3}}},
                  "b": {"title": "Slice B (BB)", "has": {"rules": False, "legislation": True, "phases": True}}}
        readme = ("Intro.\n\n| Gap in AA | Where it shows | What fills it |\n|---|---|---|\n"
                  "| Legislation rule cards (LRULE-) | Legislation page | `legislation_map.py a`, then [report](#x) |\n"
                  "| Strangler phases | colour | A brief |\n\n| Gap in ZZ | x | y |\n")
        cov = bd.coverage(slices, readme)
        self.assertEqual([p["key"] for p in cov["parts"]], ["rules", "legislation", "phases"])
        a, b = cov["slices"]
        self.assertEqual((a["code"], a["gaps"], b["gaps"]), ("AA", ["legislation", "phases"], ["rules"]))
        self.assertEqual(a["fills"]["legislation"], "<code>legislation_map.py a</code>, then report")   # no README link
        self.assertEqual(a["fills"]["phases"], "A brief")
        self.assertEqual(b["fills"], {})
        self.assertEqual(a["rulesLinked"]["of"], 3)
        self.assertEqual(bd.slice_code("Sample orders (SO)", "sample_orders"), "SO")
        self.assertEqual(bd.slice_code("No code here", "x"), "x")

    def test_real_slices_in_docs_json(self):
        if not os.path.exists(os.path.join(bd.DATA, "slices.json")):
            self.skipTest("no data/slices.json here")
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        write(tmp, "case-study/rg.md", header(type="case-study", slices="[sample_orders]") + "# RG\n")
        docs, _ = bd.build("internal", docs_dir=tmp, today=TODAY)
        rg = next(s for s in docs["slices"] if s["id"] == "sample_orders")
        self.assertEqual(rg["code"], "SO")
        self.assertEqual(rg["caseStudies"], ["case-study/rg"])
        self.assertEqual(docs["pages"]["case-study/rg"]["slices"], ["sample_orders"])
        self.assertEqual({s["id"] for s in docs["coverage"]["slices"]}, {s["id"] for s in docs["slices"]})
        pub, _ = bd.build("public", docs_dir=tmp, today=TODAY)
        self.assertEqual((pub["slices"], pub["coverage"]), ([], None))   # the public edition has no slices


class Sources(unittest.TestCase):
    def setUp(self):
        if not (have(BLOCK[0], "system.json") and have(RULE[0], "rules_index.json")):
            self.skipTest("the slice data is not built here")
        self.ex = bd.Explorer()
        self.pages = {"case-study/rg": {"title": "RG case study", "sources": [], "slices": ["sample_orders"]},
                      "decisions/d1": {"title": "A decision", "sources": ["analysis/explorer/decision-context-design.md"], "slices": []}}

    def r(self, path):
        return bd.resolve_source(path, self.ex, self.pages)

    def test_block_file_opens_the_block(self):
        d = self.r(f"analysis/explorer/data/{BLOCK[0]}/blocks/{BLOCK[1]}.json")
        self.assertEqual((d["kind"], d["slice"], d["href"], d["code"]), ("block", BLOCK[0], f"code.html?block={BLOCK[1]}", "SO"))

    def test_data_and_analysis_files_open_their_page(self):
        self.assertEqual(self.r(f"analysis/explorer/data/{RULE[0]}/rules_index.json")["href"], "rules.html")
        self.assertEqual(self.r(f"analysis/explorer/data/{RULE[0]}/rules_index.json")["slice"], RULE[0])
        self.assertEqual(self.r("analysis/sample_orders/legislation_rules/BUSINESS_RULES.md")["href"], "legislation.html")
        self.assertEqual(self.r("analysis/explorer/data/slices.json")["href"], "#/coverage")
        self.assertEqual(self.r("analysis/sample_orders/ASSESSMENT.md")["href"], "#/read/case-study/rg")   # the case study
        self.assertIsNone(self.r("analysis/sample_two/ASSESSMENT.md"))                                    # none for MM here
        self.assertEqual(self.r("analysis/explorer/decision-context-design.md")["href"], "#/read/decisions/d1")

    def test_page_script_and_technical_only(self):
        d = self.r("analysis/explorer/code.js")
        self.assertEqual((d["href"], d["slice"]), ("code.html", None))   # the page adds the reader's slice
        self.assertEqual(self.r("analysis/explorer/index.html")["label"], "System Explorer")
        for tech in ("analysis/explorer/common.js", "analysis/explorer/explorer.css", "analysis/explorer/build_all.py",
                     "../skills/review/SKILL.md", "analysis/explorer/no-decision-cites-this.md"):
            self.assertIsNone(self.r(tech), tech)

    def test_dedupe(self):
        s = RULE[0]
        links = bd.source_links([f"analysis/explorer/data/{s}/system.json", f"analysis/explorer/data/{s}/rules_index.json",
                                 f"analysis/{s}/RULE_REVIEWS.md", f"analysis/{s}/BUSINESS_RULES.md",
                                 f"analysis/explorer/data/{BLOCK[0]}/blocks/{BLOCK[1]}.json", "analysis/explorer/common.js"],
                                self.ex, self.pages)
        self.assertEqual([(l["kind"], l["href"]) for l in links],
                         [("page", "index.html"), ("page", "rules.html"), ("block", f"code.html?block={BLOCK[1]}")])


class Leaks(unittest.TestCase):
    def test_arrows_are_flagged(self):
        self.assertEqual(sorted(set(bd.ARROW_RE.findall("Next → then <- back, A -> B, x ↗"))), ["->", "<-", "→", "↗"])
        self.assertEqual(bd.ARROW_RE.findall("Use words: then, calls, references."), [])

    def test_patterns(self):
        self.assertEqual(bd.find_leaks("Data in C:\\ProgramData\\x and http://localhost:8778/"), ["C:/ProgramData", "localhost"])
        self.assertEqual(bd.find_leaks("Notes, a free text, plainly typed, localhostname"), [])
        self.assertEqual(bd.find_leaks("see http://localhost:8778/"), ["localhost"])

    def build_site(self, leaking):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        docs, out = os.path.join(tmp, "docs"), os.path.join(tmp, "site")
        write(docs, "README.md", "## The guide\n\n1. [Assess](guide/assess.md) <!-- phase:1 edition:public -->\n"
                                 "2. [Plan](guide/plan.md) <!-- phase:2 edition:public -->\n\n## Inside\n\n"
                                 "1. [BA](start/ba.md) <!-- edition:internal -->\n")
        body = "# Assess\n\nFor: everyone.\n\nAssess the system first. Then [plan](plan.md).\n"
        if leaking:
            body += "\nThe localhost team says hello. See [rules](explorer:page/rules).\n"
        write(docs, "guide/assess.md", header(title="Assess", edition="public", type="path") + body)
        write(docs, "start/ba.md", header(title="BA", type="path") + "# BA\n\nlocalhost is internal: fine here. [Assess](../guide/assess.md).\n")
        write(docs, "glossary.json", json.dumps([
            {"term": "Strangler fig", "aliases": [], "definition": "Replace a system one piece at a time.",
             "edition": "public", "audience": ["eng"], "sources": []},
            {"term": "Slice", "aliases": [], "definition": "A part of localhost.", "edition": "internal", "audience": ["ba"], "sources": []}]))
        with contextlib.redirect_stdout(io.StringIO()) as log:
            code = bd.main(["--edition", "public", "--out", out, "--docs", docs])
        return code, out, log.getvalue()

    def test_public_build_passes_on_public_pages(self):
        code, out, log = self.build_site(leaking=False)
        self.assertEqual(code, 0, log)
        with open(os.path.join(out, "data", "docs.json"), encoding="utf-8") as f:
            docs = json.load(f)
        self.assertEqual(list(docs["pages"]), ["guide/assess"])            # no internal page
        self.assertEqual([t["term"] for t in docs["glossary"]], ["Strangler fig"])
        self.assertEqual([p["id"] for p in docs["planned"]], ["guide/plan"])
        for name in ("home.html", "home.js", "home.css", "docs-base.css", "common.js", "vendor/d3.v7.9.0.min.js",
                     "vendor/3d-force-graph-1.80.1/3d-force-graph.min.js", "vendor/3d-force-graph-1.80.1/LICENSE"):
            self.assertTrue(os.path.exists(os.path.join(out, *name.split("/"))), name)
        for name in ("home.html", "home.js", "home.css", "docs-base.css", "common.js", "data/docs.json"):
            with open(os.path.join(out, *name.split("/")), encoding="utf-8") as f:
                self.assertEqual(bd.find_leaks(f.read()), [], name)
        with open(os.path.join(out, "home.html"), encoding="utf-8") as f:
            html = f.read()
        self.assertNotIn('class="snav"', html)                 # no explorer side nav
        self.assertNotIn("explorer.css", html)
        self.assertIn('data-edition="public"', html)

    def test_public_build_fails_on_a_leak(self):
        code, out, log = self.build_site(leaking=True)
        self.assertEqual(code, 1, log)
        self.assertIn("localhost", log)
        self.assertIn("explorer", log)
        self.assertFalse(os.path.exists(out), "a failed public build must write nothing")

    def test_check_flags_a_public_term_leak(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        write(tmp, "glossary.json", json.dumps([
            {"term": "Gate", "aliases": [], "definition": "A localhost gate.", "edition": "public", "audience": ["eng"], "sources": []},
            {"term": "gate", "aliases": [], "definition": "Twice.", "edition": "public", "audience": ["eng"], "sources": []},
            {"term": "Bare", "definition": "", "edition": "secret", "audience": ["eng"]}]))
        _, report = bd.build("internal", docs_dir=tmp, today=TODAY)
        errors = [m for lvl, _, m in report.items if lvl == "error"]
        self.assertTrue(any("internal text: localhost" in m for m in errors), errors)
        self.assertTrue(any("duplicate term" in m for m in errors), errors)
        self.assertTrue(any("no definition" in m for m in errors), errors)
        self.assertTrue(any("edition 'secret'" in m for m in errors), errors)
        self.assertEqual(len(report.leaks), 1)


if __name__ == "__main__":
    unittest.main()
