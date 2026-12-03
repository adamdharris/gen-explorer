// The Docs and learning page: the course, the handbooks, the how-tos and the glossary. build_docs.py renders the
// markdown in docs/ into data/docs.json; this page only shows it.
// Hash routes: #/ (home: the hero over the graph), #/map (the graph alone), #/n/<node id> (one node in focus, with its
// info card), #/read/<page id>[#heading] (the reader slides in over the graph), #/section/<id>, #/glossary[/<term id>].
// The graph is a 3D force graph (vendor/3d-force-graph-1.80.1, loaded after the first paint) of the sections, the pages,
// the glossary terms and the explorer items that the pages link to. With no WebGL, the home shows cards and the map is
// a 2D d3 map. The graph is aria-hidden: the Contents drawer, the cards and the search reach every page by keyboard.
// The same script runs the public site (build_docs.py --edition public): there body data-edition="public", with no
// side nav, no slices and no explorer links.
import { el, loadJSON, stateBlock, errorState, AI_FOOTER, navShell, pickSlice } from "./common.js";

const PUBLIC = document.body.dataset.edition === "public";
const $ = (id) => document.getElementById(id);
const main = $("main"), trail = $("trail"), wrap = $("wrap");
const AUDIENCE = { ba: "BA", sme: "SME", eng: "Engineer" };
const AUDIENCE_TITLE = { ba: "For business analysts", sme: "For subject matter experts", eng: "For engineers" };
const TYPE_LABEL = { path: "Path", lesson: "Lesson", handbook: "Handbook", howto: "How-to", reference: "Reference",
  decision: "Decision", "case-study": "Case study", resource: "Resource", index: "Index" };
const SECTION_VAR = ["--series-1", "--series-2", "--series-3", "--series-4", "--seq-300", "--seq-600", "--seq-700", "--neutral"];
const DRAFT_NOTE = "Draft: a person has not checked this page against its sources yet.";
const XKIND = { block: "Block", rule: "Rule", entity: "Entity type", page: "Explorer page" };
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)");
const DARK = matchMedia("(prefers-color-scheme: dark)");
const GRAPH_JS = "vendor/3d-force-graph-1.80.1/3d-force-graph.min.js";
const STORE = "explorer.docs";
const store = {
  get(k, d) { try { const v = localStorage.getItem(`${STORE}.${k}`); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`${STORE}.${k}`, JSON.stringify(v)); } catch { /* private mode */ } },
};

// The chosen slice (the explorer.slice / ?slice= of the other pages). It picks the examples, "This slice" and the case
// study; it does not filter the pages.
let SLICE = "";
if (!PUBLIC) {
  try {
    const { slices, slice } = await pickSlice();
    SLICE = slice;
    navShell({ page: "learn", slices, slice });
    // The nav picker of the other pages loads the page again with ?slice=. Here the load keeps the hash route, so
    // the open page stays open. A capture listener runs before the picker's own one.
    document.querySelector("nav.snav").addEventListener("change", (e) => {
      if (e.target.tagName !== "SELECT") return;
      e.stopPropagation();
      localStorage.setItem("explorer.slice", e.target.value);
      location.href = `${location.pathname}?slice=${encodeURIComponent(e.target.value)}${location.hash}`;
    }, true);
  } catch { /* no data/slices.json: the docs still open, with no side nav */ }
}
$("ai-note").textContent = PUBLIC
  ? "AI wrote parts of these pages. A page marked Draft has not been checked by a person."
  : `${AI_FOOTER} A page marked Draft has not been checked by a person.`;

let D = null;            // data/docs.json
const ix = {};           // indexes over D: built once by index()
let leaveRoute = null;   // the clean-up of the open route (the 2D map stops its simulation)
let lastGraphRoute = "#/";

async function load() {
  main.replaceChildren(stateBlock({ kind: "loading", title: "Loading the docs…", detail: "Reading data/docs.json." }));
  try {
    D = await loadJSON("data/docs.json");
  } catch (err) {
    main.replaceChildren(err.kind === "missing"
      ? stateBlock({ kind: "missing", title: "The docs are not built yet",
        detail: "Run  python -I build_docs.py  in the explorer folder (or  python -I analysis/explorer/build_docs.py  from "
          + "the workspace root). It writes data/docs.json from the markdown in docs/. Then reload this page." })
      : errorState(err, { what: "the docs", retry: load }));
    return;
  }
  index();
  setupSearch();
  setupContents();
  setupPanels();
  addEventListener("hashchange", route);
  route();
}
load();

function index() {
  ix.sectionColour = new Map(D.sections.map((s, i) => [s.id, `var(${SECTION_VAR[i % SECTION_VAR.length]})`]));
  ix.sectionVar = new Map(D.sections.map((s, i) => [s.id, SECTION_VAR[i % SECTION_VAR.length]]));
  ix.section = new Map(D.sections.map((s) => [s.id, s]));
  ix.term = new Map(D.glossary.map((t) => [t.id, t]));
  ix.planned = new Map(D.planned.map((p) => [p.id, p]));
  ix.backlinks = new Map();
  for (const e of D.edges) if (e.k === "link" && e.s !== e.t) push(ix.backlinks, e.t, e.s);
  ix.slice = new Map((D.slices || []).map((x) => [x.id, x]));
  ix.cur = ix.slice.get(SLICE) || null;
  ix.explorerOf = new Map();
  for (const e of D.edges) if (e.k === "explorer") push(ix.explorerOf, e.s, e.t);
}
const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); if (!m.get(k).includes(v)) m.get(k).push(v); };

// ---------------------------------------------------------------- routes
// Modes (classes on #wrap): m-overview (home), m-map, m-focus (a node and its info card), m-read (the reader),
// m-page (a page that covers the graph: a section or the glossary).
function route() {
  leaveRoute?.(); leaveRoute = null;
  hideTip();
  closeContents(false);
  const raw = location.hash.replace(/^#/, "") || "/";
  const cut = raw.indexOf("#");
  const path = cut < 0 ? raw : raw.slice(0, cut), anchor = cut < 0 ? "" : decodeURIComponent(raw.slice(cut + 1));
  const [, head = "", ...rest] = path.split("/");
  const arg = decodeURIComponent(rest.join("/"));
  const view = { "": "home", read: "read", section: "section", glossary: "glossary", map: "map", n: "node", coverage: "coverage" }[head] || "missing";
  for (const a of document.querySelectorAll(".docs-tabs a")) {
    const on = a.dataset.route === view || (a.dataset.route === "home" && ["read", "section", "node"].includes(view));
    a.setAttribute("aria-current", on ? "page" : "false");
  }
  if (view === "home" || view === "map") lastGraphRoute = view === "home" ? "#/" : "#/map";
  const mode = { home: "overview", map: "map", node: "focus", read: "read" }[view] || "page";
  setMode(mode);
  if (view !== "read") closeReader();
  if (view !== "node") closeInfo();
  if (view === "home") home();
  else if (view === "map") mapView();
  else if (view === "node") nodeView(arg);
  else if (view === "read") reader(arg, anchor);
  else if (view === "section") section(arg);
  else if (view === "glossary") glossary(arg);
  else if (view === "coverage" && D.coverage) coverage();
  else notFound(`There is no docs view "${path}".`);
  if (mode === "page") main.scrollTop = 0;
  G.route(view, arg);
}

function setMode(mode) {
  for (const m of ["overview", "map", "focus", "read", "page"]) wrap.classList.toggle(`m-${m}`, m === mode);
  wrap.dataset.mode = mode;
  wrap.classList.toggle("no-gl", !G.can);
}

function setTrail(items, title) {
  const parts = [el("a", { href: "#/" }, PUBLIC ? "Field guide" : "Docs")];
  for (const [label, href] of items) parts.push(" / ", href ? el("a", { href }, label) : el("span", { "aria-current": "page" }, label));
  trail.replaceChildren(...parts);
  document.title = `${title ? `${title} – ` : ""}${D.site.title}`;
}

function notFound(detail) {
  setMode("page");
  setTrail([["Not found"]], "Not found");
  main.replaceChildren(stateBlock({ kind: "missing", title: "Page not found", detail, actions: [el("a", { href: "#/" }, "Go to the docs home")] }));
}

const pageHref = (id) => `#/read/${id}`;
// A link to a page. A page about some slices only gets their codes after it.
const pageLink = (id, cls) => [el("a", { href: pageHref(id), class: cls || null }, D.pages[id]?.title || id), sliceChips(D.pages[id]?.slices)];
const codeOf = (sid) => ix.slice.get(sid)?.code || sid;
const titleOf = (sid) => ix.slice.get(sid)?.title || sid;
const sliceChips = (ids) => (ids?.length ? ids.map((sid) => [" ", el("span", { class: `docs-slice-chip${sid === SLICE ? " cur" : ""}`, title: `About ${titleOf(sid)} only` }, codeOf(sid))]) : null);
const dateText = (iso) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(+d) ? iso || "" : d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
};
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-AU")} ${n === 1 ? one : many}`;
const recentPages = (n) => Object.entries(D.pages).filter(([, p]) => p.reviewed).sort((a, b) => b[1].reviewed.localeCompare(a[1].reviewed)).slice(0, n);

// ---------------------------------------------------------------- #/ home
// With the graph: a hero over it (title, the three start pages, the sections, recently checked, numbers). With no
// WebGL: the same content as cards on the page.
function home() {
  setTrail([], "");
  if (!G.can) return homeCards();
  const s = D.stats;
  main.replaceChildren(el("section", { class: "docs-hero", "aria-labelledby": "hero-h" },
    el("p", { class: "docs-kick" }, PUBLIC ? "The field guide, as one map" : "Docs and learning, as one map"),
    el("h2", { id: "hero-h" }, D.site.title),
    el("p", { class: "docs-lede" }, D.site.tagline),
    el("p", { class: "docs-lede2" }, "Each page, term and explorer item is a node. The lines are the links between them. Click a node to see what it links to."),
    D.roles.length ? el("div", { class: "docs-paths", role: "group", "aria-label": "Start here" }, D.roles.map(rolePath)) : null,
    thisSlice("docs-hero-h"),
    el("h3", { class: "docs-hero-h" }, "Sections"),
    D.sections.length ? el("ol", { class: "docs-hero-secs" }, D.sections.map((sec) => {
      const planned = D.planned.filter((p) => p.section === sec.id).length;
      return el("li", { style: `--dot: ${ix.sectionColour.get(sec.id)}` }, el("a", { href: `#/section/${sec.id}` }, el("span", { class: "d" }), sec.title),
        el("span", { class: "n" }, `${sec.pages.length}${planned ? ` + ${planned} planned` : ""}`));
    })) : el("p", { class: "muted" }, "No pages yet. Add markdown pages to docs/ and list them in docs/README.md."),
    recentPages(4).length ? [el("h3", { class: "docs-hero-h" }, "Recently checked"),
      el("ul", { class: "docs-hero-recent" }, recentPages(4).map(([id, p]) => el("li", {}, pageLink(id), " ", el("time", { datetime: p.reviewed }, dateText(p.reviewed)))))] : null,
    el("ul", { class: "docs-stats", "aria-label": "Docs in numbers" },
      stat(s.pages, "page"), stat(s.planned, "planned"), stat(s.terms, "term"),
      PUBLIC ? null : stat(s.explorerLinks, "explorer link"), stat(s.words, "word")),
    el("p", { class: "docs-hint", "aria-hidden": "true" }, el("span", {}, "drag"), " orbit ", el("span", {}, "scroll"), " zoom ",
      el("span", {}, "click"), " open ", el("span", {}, "esc"), " back ", el("span", {}, "/"), " search")));
}
// "This slice": the numbers of the chosen slice, its gaps, its case studies and follow-through lessons.
function thisSlice(hClass) {
  const x = ix.cur;
  if (!x) return null;
  const parts = new Map((D.coverage?.parts || []).map((q) => [q.key, q.label]));
  const pagesOr = (ids, planned, what) => el("ul", { class: "docs-ts-list" }, ids.length ? ids.map((id) => el("li", {}, pageLink(id)))
    : planned.length ? planned.map((id) => el("li", { class: "planned" }, ix.planned.get(id)?.title || id, " ", el("span", { class: "pill review" }, "planned")))
      : el("li", { class: "planned" }, `No ${what} yet: planned`));
  const pct = x.rules ? Math.round((100 * x.reviewed) / x.rules) : 0;
  return el("section", { class: "docs-ts", "aria-labelledby": "h-ts" },
    el("h3", { class: hClass, id: "h-ts" }, "This slice"),
    el("p", { class: "docs-ts-title" }, x.title, " ", el("span", { class: "docs-slice-chip cur" }, x.code)),
    el("ul", { class: "docs-stats docs-ts-stats" },
      x.blocks != null ? stat(x.blocks, "block") : null,
      x.rules != null ? stat(x.rules, "rule card") : null,
      x.p0 != null && x.rules ? stat(x.p0, "P0 rule") : null,
      x.reviewed != null && x.rules ? el("li", { title: "Code rule cards with an SME review entry in the rules index of the slice" },
        el("b", {}, x.reviewed.toLocaleString("en-AU")), ` with a review entry (${pct}%)`) : null),
    x.gaps.length ? el("p", { class: "docs-ts-gaps" }, el("b", {}, "No data yet: "), x.gaps.map((k) => parts.get(k) || k).join(", "), ". ",
      el("a", { href: "#/coverage" }, "Coverage of every slice")) : el("p", {}, "Data for every part. ", el("a", { href: "#/coverage" }, "Coverage of every slice")),
    el("p", { class: "docs-ts-h" }, "Case study"), pagesOr(x.caseStudies, x.plannedCaseStudies, "case study"),
    el("p", { class: "docs-ts-h" }, "Follow one thing through"), pagesOr(x.follow, x.plannedFollow, "follow-through lesson"));
}
const stat = (n = 0, one, many = `${one}s`) => el("li", {}, el("b", {}, n.toLocaleString("en-AU")), ` ${n === 1 ? one : many}`);
function rolePath(r) {
  const p = D.pages[r.page];
  const body = [el("b", {}, r.label), el("span", { class: "docs-path-sub" }, r.blurb), p ? null : el("span", { class: "docs-path-go" }, "planned")];
  return p ? el("a", { class: "docs-path", href: pageHref(r.page) }, body) : el("div", { class: "docs-path planned", "aria-disabled": "true" }, body);
}

// The home with no graph: cards.
function homeCards() {
  const s = D.stats;
  const recent = recentPages(8);
  main.replaceChildren(el("div", { class: "docs-home" },
    el("section", { class: "docs-hero-flat" },
      el("h2", {}, D.site.title),
      el("p", { class: "docs-tagline" }, D.site.tagline),
      el("ul", { class: "docs-stats", "aria-label": "Docs in numbers" },
        stat(s.pages, "page"), stat(s.planned, "planned page"), stat(s.terms, "glossary term"),
        PUBLIC ? null : stat(s.explorerLinks, "link into the explorer", "links into the explorer"), stat(s.words, "word"))),
    D.roles.length ? el("section", { class: "docs-block", "aria-labelledby": "h-roles" },
      el("h2", { id: "h-roles" }, "Start here"),
      el("div", { class: "docs-roles" }, D.roles.map(roleCard))) : null,
    ix.cur ? el("div", { class: "docs-block" }, thisSlice("docs-block-h")) : null,
    el("section", { class: "docs-block", "aria-labelledby": "h-sections" },
      el("h2", { id: "h-sections" }, "Sections"),
      D.sections.length ? el("div", { class: "docs-cards" }, D.sections.map(sectionCard))
        : stateBlock({ kind: "empty", title: "No pages yet", detail: "Add markdown pages to docs/ and list them in docs/README.md." })),
    recent.length ? el("section", { class: "docs-block", "aria-labelledby": "h-recent" },
      el("h2", { id: "h-recent" }, "Recently reviewed"),
      el("ul", { class: "docs-recent" }, recent.map(([id, p]) => el("li", {},
        el("time", { datetime: p.reviewed }, dateText(p.reviewed)), pageLink(id), statusPill(p))))) : null));
}
function roleCard(r) {
  const p = D.pages[r.page];
  const body = [el("h3", {}, r.label), el("p", {}, r.blurb),
    el("span", { class: "docs-card-foot" }, p ? p.title : "Planned: not written yet")];
  return p ? el("a", { class: "docs-card docs-role", href: pageHref(r.page) }, body)
    : el("div", { class: "docs-card docs-role planned", "aria-disabled": "true" }, body);
}
function sectionCard(sec) {
  const planned = D.planned.filter((p) => p.section === sec.id);
  return el("article", { class: "docs-card docs-section", style: `--sec: ${ix.sectionColour.get(sec.id)}` },
    el("h3", {}, el("a", { href: `#/section/${sec.id}` }, sec.title)),
    el("p", { class: "muted" }, plural(sec.pages.length, "page"), planned.length ? ` · ${planned.length} planned` : ""),
    el("ol", { class: "docs-list" },
      sec.pages.map((id) => el("li", {}, pageLink(id))),
      planned.map((p) => el("li", { class: "planned", title: "Planned: not written yet" }, p.title, " ", el("span", { class: "pill review" }, "planned")))));
}

// ---------------------------------------------------------------- #/map and #/n/<id>
function mapView() {
  setTrail([["Map"]], "Map");
  if (G.can) { main.replaceChildren(); return; }
  setMode("page");
  map2d();
}
function nodeView(id) {
  const n = graphNode(id);
  if (!n) return notFound(`There is no map node "${id}".`);
  setTrail([["Map", "#/map"], [n.label]], n.label);
  main.replaceChildren();
  if (!G.can) setMode("page");
  showInfo(n);
}

// ---------------------------------------------------------------- #/section/<id>
function section(id) {
  const sec = ix.section.get(id);
  if (!sec) return notFound(`There is no section "${id}".`);
  setTrail([[sec.title]], sec.title);
  const planned = D.planned.filter((p) => p.section === id);
  main.replaceChildren(el("div", { class: "docs-page docs-sec-page", style: `--sec: ${ix.sectionColour.get(id)}` },
    el("h1", {}, sec.title),
    el("ol", { class: "docs-sec-list" },
      sec.pages.map((pid) => { const p = D.pages[pid];
        return el("li", {}, el("h2", {}, pageLink(pid)), el("p", {}, p.summary), el("div", { class: "docs-pills" }, pagePills(p))); }),
      planned.map((p) => el("li", { class: "planned" }, el("h2", {}, p.title), el("p", { class: "muted" },
        `Planned${p.phase ? ` for phase ${p.phase}` : ""}: not written yet.`))))));
}

// ---------------------------------------------------------------- #/read/<id>: the reader panel
function pagePills(p) {
  return [
    ...p.audience.map((a) => el("span", { class: "pill", title: AUDIENCE_TITLE[a] || a }, AUDIENCE[a] || a)),
    p.type ? el("span", { class: "pill", title: "Type of page" }, TYPE_LABEL[p.type] || p.type) : null,
    p.level ? el("span", { class: "pill", title: "Level" }, p.level[0].toUpperCase() + p.level.slice(1)) : null,
    PUBLIC ? null : el("span", { class: "pill", title: p.edition === "public" ? "Public edition: for readers outside the organisation" : "Internal edition" },
      p.edition === "public" ? "Public" : "Internal"),
    ...(p.slices || []).map((sid) => el("span", { class: "pill docs-slice-pill", title: `This page is about ${titleOf(sid)}` }, `Slice ${codeOf(sid)}`)),
    statusPill(p),
    p.reviewed ? el("span", { class: "pill review", title: "The date that a person or agent last checked the page against its sources" },
      `Checked ${dateText(p.reviewed)}`) : null,
  ];
}
const statusPill = (p) => el("span", { class: `pill review status-${p.status}`, title: p.status === "draft" ? DRAFT_NOTE : "A person checked this page." },
  p.status === "draft" ? "Draft" : "Reviewed");

const readerEl = $("reader"), rScroll = $("r-scroll"), rCrumb = $("r-crumb");
let readerOpenId = null;
function reader(id, anchor) {
  const p = D.pages[id];
  if (!p) {
    closeReader();
    setMode("page");
    const pl = ix.planned.get(id);
    if (pl) {
      setTrail([[ix.section.get(pl.section)?.title || "Planned", `#/section/${pl.section}`], [pl.title]], pl.title);
      main.replaceChildren(stateBlock({ kind: "empty", title: `${pl.title} is planned`, detail: "Nobody has written this page yet.",
        actions: [el("a", { href: `#/section/${pl.section}` }, "Open the section")] }));
      return;
    }
    return notFound(`There is no page "${id}".`);
  }
  if (G.can) main.replaceChildren();   // the graph is the backdrop of the reader
  else if (!main.querySelector(".docs-home")) homeCards();
  const sec = ix.section.get(p.section);
  setTrail([...(sec ? [[sec.title, `#/section/${sec.id}`]] : []), [p.title]], p.title);
  rCrumb.replaceChildren(...(sec ? [el("a", { href: `#/section/${sec.id}` }, sec.title), " / "] : []), el("span", {}, p.title));
  const body = el("div", { class: "docs-prose" });
  body.innerHTML = p.html;   // built by build_docs.py from the markdown in docs/
  for (const a of body.querySelectorAll("a.term")) { a.dataset.def = a.title; a.removeAttribute("title"); }
  sliceGroups(body);
  const toc = p.headings.filter((h) => h.level === 2);
  const backs = ix.backlinks.get(id) || [];
  const xs = ix.explorerOf.get(id) || [];
  rScroll.replaceChildren(el("article", { class: "docs-page", "aria-labelledby": "page-title", style: `--sec: ${ix.sectionColour.get(p.section) || "var(--neutral)"}` },
    el("header", { class: "docs-page-head" },
      el("h1", { id: "page-title", tabindex: "-1" }, p.title),
      p.summary ? el("p", { class: "docs-summary" }, p.summary) : null,
      el("div", { class: "docs-pills" }, pagePills(p)),
      p.status === "draft" ? el("p", { class: "docs-draft", role: "note" }, `${DRAFT_NOTE} ${PUBLIC ? "AI wrote parts of it." : AI_FOOTER}`) : null,
      toc.length > 1 ? el("details", { class: "docs-toc" }, el("summary", {}, "On this page"),
        el("ol", {}, toc.map((h) => el("li", {}, el("a", { href: `#/read/${id}#${h.id}` }, h.text))))) : null),
    body,
    el("footer", { class: "docs-page-foot" },
      sourcesBlock(p),
      backs.length ? el("section", {}, el("h2", {}, "Links here"), el("ul", {}, backs.map((s) => el("li", {}, pageLink(s))))) : null,
      xs.length ? el("section", {}, el("h2", {}, "In the explorer"), el("ul", {}, xs.map(explorerItem))) : null,
      el("nav", { class: "docs-prevnext", "aria-label": "Previous and next page" },
        p.prev ? el("a", { href: pageHref(p.prev), rel: "prev" }, el("small", {}, "Previous"), D.pages[p.prev].title) : el("span"),
        p.next ? el("a", { href: pageHref(p.next), rel: "next" }, el("small", {}, "Next"), D.pages[p.next].title) : el("span")))));
  openReader(id !== readerOpenId);
  readerOpenId = id;
  if (anchor) document.getElementById(anchor)?.scrollIntoView({ block: "start" });
  else rScroll.scrollTop = 0;
  if (document.activeElement !== $("q")) $("page-title").focus({ preventScroll: true });
}
function openReader() {
  readerEl.removeAttribute("inert");
  readerEl.setAttribute("aria-hidden", "false");
  wrap.classList.add("r-open");
}
function closeReader() {
  if (!wrap.classList.contains("r-open")) return;
  wrap.classList.remove("r-open");
  blurInside(readerEl);
  readerEl.setAttribute("inert", "");
  readerEl.setAttribute("aria-hidden", "true");
  readerOpenId = null;
}

// Slice blocks (build_docs.py: <div class="slice-ex" data-slice>): the consecutive ones are one example. The reader
// shows the block of the chosen slice; the others are behind a toggle.
function sliceGroups(body) {
  const seen = new Set();
  let n = 0;
  for (const first of body.querySelectorAll(".slice-ex")) {
    if (seen.has(first)) continue;
    const group = [first];
    for (let x = first.nextElementSibling; x?.classList.contains("slice-ex"); x = x.nextElementSibling) group.push(x);
    group.forEach((b) => seen.add(b));
    const box = el("div", { class: "slice-group" });
    first.before(box);
    const mine = group.find((b) => b.dataset.slice === SLICE);
    const others = group.filter((b) => b !== mine);
    if (mine) box.append(mine);
    else box.append(el("p", { class: "slice-none" }, `No example for ${titleOf(SLICE) || "this slice"} yet.`));
    if (!others.length) continue;
    const more = el("div", { class: "slice-others", hidden: true, id: `slice-others-${++n}` },
      others.map((b) => { b.prepend(el("p", { class: "slice-label" }, `Example for ${titleOf(b.dataset.slice)}`)); return b; }));
    const btn = el("button", { type: "button", class: "slice-toggle", "aria-expanded": "false", "aria-controls": more.id,
      onclick: () => { more.hidden = !more.hidden; btn.setAttribute("aria-expanded", String(!more.hidden)); } },
    `Same example for ${others.map((b) => codeOf(b.dataset.slice)).join(" / ")}`);
    box.append(btn, more);
  }
}

// The sources of a page. Web sources are links. The file paths go to the explorer UI ("See it in the explorer",
// build_docs.py sourceLinks), grouped by slice with the chosen slice first; the paths themselves are plain text under
// "Technical sources (for engineers)", with no link to a file.
function sourcesBlock(p) {
  const web = p.sources.filter((s) => /^https?:\/\//.test(s));
  const tech = p.techSources || p.sources.filter((s) => !/^https?:\/\//.test(s));
  const withSlice = (href, sid) => (sid ? `${href}${href.includes("?") ? "&" : "?"}slice=${encodeURIComponent(sid)}` : href);
  // A link for every slice keeps its slice; a slice-neutral page opens in the chosen slice (unless the same page of
  // that slice is already in the list).
  const links = p.sourceLinks || [];
  const groups = new Map();
  const add = (sid, item) => { if (!groups.has(sid)) groups.set(sid, []); groups.get(sid).push(item); };
  const have = new Set(links.filter((l) => l.slice).map((l) => `${l.href}|${l.slice}`));
  for (const l of links) {
    if (l.kind === "docs") add("", el("a", { href: l.href }, l.label));
    else if (l.slice) add(l.slice, el("a", { href: withSlice(l.href, l.slice) }, l.kind === "block" ? `Block ${l.label}` : l.label));
    else if (!have.has(`${l.href}|${SLICE}`)) add(SLICE, el("a", { href: withSlice(l.href, SLICE) }, l.label));
  }
  const order = [...groups.keys()].sort((a, b) => (a === SLICE ? -1 : b === SLICE ? 1 : a === "" ? 1 : b === "" ? -1 : codeOf(a).localeCompare(codeOf(b))));
  return [
    groups.size ? el("section", {}, el("h2", {}, "See it in the explorer"),
      order.map((sid) => el("div", { class: "docs-src-group" },
        el("p", { class: "docs-src-h" }, sid ? [el("span", { class: `docs-slice-chip${sid === SLICE ? " cur" : ""}` }, codeOf(sid)), " ", titleOf(sid)] : "In these docs"),
        el("ul", { class: "docs-src-links" }, groups.get(sid).map((a) => el("li", {}, a)))))) : null,
    web.length ? el("section", {}, el("h2", {}, "Sources"), el("ul", { class: "docs-sources" }, web.map((s) => el("li", {}, el("a", { href: s, rel: "noopener" }, s))))) : null,
    tech.length ? el("details", { class: "docs-tech" }, el("summary", {}, `Technical sources (for engineers): ${tech.length}`),
      el("ul", { class: "docs-sources" }, tech.map((s) => el("li", {}, el("code", {}, s))))) : null,
  ];
}
function explorerItem(key) {
  const t = D.targets[key];
  if (!t) return el("li", {}, key);
  // A page target has no query (one key for each page): open it in the chosen slice.
  if (t.kind === "page") return el("li", {}, el("a", { href: SLICE ? `${t.href}?slice=${encodeURIComponent(SLICE)}` : t.href }, `The ${t.label} page`));
  return el("li", {}, el("a", { href: t.href }, `${XKIND[t.kind]} ${t.label}`), " ", el("span", { class: "muted" }, key.split("/")[1]));
}

// ---------------------------------------------------------------- the info card of a node (#/n/<id>)
const infoEl = $("info");
function showInfo(n) {
  const close = el("button", { type: "button", class: "docs-x", "aria-label": "Close (Esc)", title: "Close (Esc)", onclick: back }, "×");
  const kids = [close, el("p", { class: "docs-info-k", style: `--dot: ${n.css}` }, el("span", { class: "d" }), n.kindLabel)];
  const pagesOf = (ids) => el("ul", { class: "docs-info-list" }, ids.map((id) => el("li", {}, pageLink(id))));
  if (n.type === "section") {
    const sec = ix.section.get(n.ref);
    const planned = D.planned.filter((p) => p.section === n.ref);
    kids.push(el("h2", {}, sec.title), el("p", { class: "muted" }, plural(sec.pages.length, "page"), planned.length ? ` · ${planned.length} planned` : ""),
      pagesOf(sec.pages), planned.length ? el("ul", { class: "docs-info-list" }, planned.map((p) => el("li", { class: "planned" }, p.title, " ", el("span", { class: "pill review" }, "planned")))) : null,
      el("p", {}, el("a", { href: `#/section/${n.ref}` }, "Open the section")));
  } else if (n.type === "term") {
    const t = ix.term.get(n.ref);
    kids.push(el("h2", {}, t.term), el("p", { class: "docs-info-desc" }, t.definition),
      t.aliases.length ? el("p", { class: "muted" }, `Also: ${t.aliases.join(", ")}`) : null,
      t.pages.length ? [el("h3", {}, "Used in"), pagesOf(t.pages)] : null,
      el("p", {}, el("a", { href: `#/glossary/${t.id}` }, "Open in the glossary")));
  } else if (n.type === "explorer") {
    const t = D.targets[n.ref] || {};
    const [, slice] = n.ref.split("/");
    kids.push(el("h2", { class: "mono" }, t.label || n.ref), t.kind !== "page" ? el("p", { class: "muted" }, `Slice ${slice}`) : null,
      el("p", {}, el("a", { class: "tb-btn docs-open-x", href: t.href, title: `Opens ${t.href.split("?")[0]} of the explorer` }, "Open in the explorer")),
      el("h3", {}, "Docs about this"), pagesOf(D.byExplorer[n.ref] || []));
  } else if (n.type === "page") {
    const p = D.pages[n.ref];
    kids.push(el("h2", {}, p.title), el("p", { class: "docs-info-desc" }, p.summary), el("div", { class: "docs-pills" }, pagePills(p)),
      el("p", {}, el("a", { class: "tb-btn", href: pageHref(n.ref) }, "Read the page")));
  } else {
    kids.push(el("h2", {}, D.site.title), el("p", { class: "docs-info-desc" }, D.site.tagline));
  }
  infoEl.replaceChildren(...kids.flat());
  infoEl.removeAttribute("inert");
  infoEl.setAttribute("aria-hidden", "false");
  wrap.classList.add("i-open");
}
function closeInfo() {
  wrap.classList.remove("i-open");
  blurInside(infoEl);
  infoEl.setAttribute("inert", "");
  infoEl.setAttribute("aria-hidden", "true");
}
// A panel that closes must not keep the focus: aria-hidden on a focused element hides it from assistive technology.
function blurInside(panel) { if (panel.contains(document.activeElement)) main.focus({ preventScroll: true }); }
// Esc and the close buttons: the reader or the focus goes back to the graph view it came from.
function back() { location.hash = lastGraphRoute; }

// ---------------------------------------------------------------- Contents drawer
const contentsEl = $("contents"), contentsBtn = $("btn-contents");
let contentsReturn = null;
function setupContents() {
  const groups = D.sections.map((sec) => {
    const planned = D.planned.filter((p) => p.section === sec.id);
    return el("section", { class: "docs-cg", style: `--dot: ${ix.sectionColour.get(sec.id)}` },
      el("h3", {}, el("span", { class: "d" }), el("a", { href: `#/section/${sec.id}` }, sec.title),
        el("span", { class: "n" }, `${sec.pages.length}${planned.length ? ` + ${planned.length}` : ""}`)),
      el("ol", {}, sec.pages.map((id) => el("li", {}, pageLink(id))),
        planned.map((p) => el("li", { class: "planned", title: "Planned: not written yet" }, p.title))));
  });
  contentsEl.replaceChildren(el("div", { class: "docs-c-head" }, el("h2", {}, "Contents"),
    el("button", { type: "button", class: "docs-x", "aria-label": "Close the contents (Esc)", onclick: () => closeContents(true) }, "×")),
  ...groups,
  el("section", { class: "docs-cg" }, el("h3", {}, el("a", { href: "#/glossary" }, "Glossary"), el("span", { class: "n" }, String(D.glossary.length)))),
  el("section", { class: "docs-cg" }, el("h3", {}, el("a", { href: "#/map" }, "Map of the docs"))),
  D.coverage ? el("section", { class: "docs-cg" }, el("h3", {}, el("a", { href: "#/coverage" }, "Slice coverage"))) : null);
  contentsBtn.addEventListener("click", () => (wrap.classList.contains("c-open") ? closeContents(true) : openContents()));
}
function openContents() {
  contentsReturn = document.activeElement;
  wrap.classList.add("c-open");
  contentsEl.removeAttribute("inert");
  contentsEl.setAttribute("aria-hidden", "false");
  contentsBtn.setAttribute("aria-expanded", "true");
  contentsEl.querySelector("a")?.focus();
}
function closeContents(refocus) {
  if (!wrap.classList.contains("c-open")) return;
  wrap.classList.remove("c-open");
  if (!refocus) blurInside(contentsEl);
  else (contentsReturn?.isConnected && contentsReturn !== document.body ? contentsReturn : contentsBtn).focus();
  contentsEl.setAttribute("inert", "");
  contentsEl.setAttribute("aria-hidden", "true");
  contentsBtn.setAttribute("aria-expanded", "false");
}

function setupPanels() {
  $("r-close").addEventListener("click", back);
  $("r-back").addEventListener("click", back);
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    if (e.target.closest?.(".docs-search")) return;
    hideTip();
    if (wrap.classList.contains("c-open")) closeContents(true);
    else if (wrap.classList.contains("r-open") || wrap.classList.contains("m-focus")) back();
    else if (wrap.classList.contains("m-overview") || wrap.classList.contains("m-map")) G.whole();
  });
}

// ---------------------------------------------------------------- glossary tooltips in the reader
const tip = el("div", { class: "tooltip docs-tip", role: "tooltip", id: "docs-tip" });
document.body.append(tip);
function showTip(a) {
  const t = ix.term.get(a.dataset.term);
  if (!t) return;
  tip.replaceChildren(el("b", {}, t.term), el("span", {}, t.definition));
  tip.style.display = "block";
  const r = a.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  tip.style.top = `${r.bottom + h + 12 > innerHeight ? r.top - h - 6 : r.bottom + 6}px`;
  a.setAttribute("aria-describedby", "docs-tip");
}
function hideTip() { tip.style.display = "none"; }
document.addEventListener("mouseover", (e) => { const a = e.target.closest?.("a.term"); if (a) showTip(a); });
document.addEventListener("mouseout", (e) => { if (e.target.closest?.("a.term")) hideTip(); });
document.addEventListener("focusin", (e) => { const a = e.target.closest?.("a.term"); if (a) showTip(a); else hideTip(); });

// ---------------------------------------------------------------- #/coverage (generated by build_docs.py from data/slices.json)
function coverage() {
  setMode("page");
  setTrail([["Slice coverage"]], "Slice coverage");
  const C = D.coverage;
  const yes = (on) => el("td", { class: on ? "cov-yes" : "cov-no" }, on ? "Yes" : "No");
  main.replaceChildren(el("div", { class: "docs-page docs-cov" },
    el("h1", {}, "Slice coverage"),
    el("p", { class: "muted" }, `The parts of the explorer that each slice has data for. The docs build makes this page from ${C.source} (slices.py). Nobody writes it by hand.`),
    el("div", { class: "docs-cov-wrap" }, el("table", { class: "docs-cov-table" },
      el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Part"), C.slices.map((x) => el("th", { scope: "col", class: x.id === SLICE ? "cur" : null, title: x.title }, x.code)))),
      el("tbody", {}, C.parts.map((q) => el("tr", {}, el("th", { scope: "row" }, q.label), C.slices.map((x) => yes(x.has[q.key]))))))),
    C.slices.map((x) => el("section", { class: "docs-cov-gaps" },
      el("h2", {}, x.title, " ", el("span", { class: `docs-slice-chip${x.id === SLICE ? " cur" : ""}` }, x.code)),
      x.rulesLinked?.of ? el("p", { class: "muted" }, `Rules assessed by the link passes: knowledge base ${x.rulesLinked.kbase} and legislation ${x.rulesLinked.legislation} of ${x.rulesLinked.of}.`) : null,
      x.gaps.length ? el("ul", {}, x.gaps.map((k) => {
        const li = el("li", {}, el("b", {}, C.parts.find((q) => q.key === k)?.label || k));
        if (x.fills[k]) { const f = el("span", { class: "docs-cov-fill" }); f.innerHTML = x.fills[k]; li.append(". What fills it: ", f); }
        return li;
      })) : el("p", {}, "No gaps."),
      Object.keys(x.fills).length ? el("p", { class: "muted" }, `"What fills it" is from ${C.fillsSource}.`) : null))));
}

// ---------------------------------------------------------------- #/glossary
function glossary(focusId) {
  setTrail([["Glossary"]], "Glossary");
  const find = el("input", { type: "search", placeholder: "Filter the terms", "aria-label": "Filter the glossary terms" });
  const list = el("div", { class: "docs-gloss-list" });
  const letters = el("nav", { class: "docs-letters", "aria-label": "Jump to a letter" });
  // "This slice": the terms for every slice and the terms of the chosen slice (a term with no slices is for all).
  let mine = false;
  const scope = ix.cur ? el("span", { class: "docs-scope", role: "group", "aria-label": "Which terms" },
    [["All", false], [`This slice (${ix.cur.code})`, true]].map(([label, v]) => el("button", { type: "button", class: "tb-btn", "aria-pressed": String(v === mine),
      onclick: (e) => { mine = v; for (const b of scope.children) b.setAttribute("aria-pressed", String(b === e.currentTarget)); draw(); } }, label))) : null;
  const draw = () => {
    const f = find.value.trim().toLowerCase();
    const terms = D.glossary.filter((t) => (!mine || !t.slices || t.slices.includes(SLICE))
      && (!f || [t.term, ...t.aliases, t.definition].some((x) => x.toLowerCase().includes(f))));
    const groups = d3.groups(terms, (t) => (/[a-z]/i.test(t.term[0]) ? t.term[0].toUpperCase() : "#"));
    const have = new Set(groups.map((g) => g[0]));
    letters.replaceChildren(..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((L) => have.has(L)
      ? el("a", { href: "#", onclick: (e) => { e.preventDefault(); document.getElementById(`L-${L}`)?.scrollIntoView(); } }, L)
      : el("span", { "aria-hidden": "true" }, L)));
    list.replaceChildren(...(terms.length ? groups.map(([L, ts]) => el("section", { "aria-labelledby": `L-${L}` },
      el("h2", { id: `L-${L}`, class: "docs-letter" }, L), ts.map(termEntry)))
      : [stateBlock({ kind: "empty", title: D.glossary.length ? "No term matches" : "No glossary yet",
        detail: D.glossary.length ? "Try a shorter word." : "Add terms to docs/glossary.json and build again." })]));
  };
  find.addEventListener("input", draw);
  main.replaceChildren(el("div", { class: "docs-page docs-gloss" },
    el("h1", {}, "Glossary"),
    el("p", { class: "muted" }, `${plural(D.glossary.length, "term")}. A page links the first mention of each term to its entry here.`),
    el("div", { class: "docs-gloss-bar" }, find, scope, letters), list));
  draw();
  if (focusId) {
    const t = document.getElementById(`term-${focusId}`);
    if (t) { t.classList.add("docs-hit"); t.scrollIntoView({ block: "center" }); t.focus({ preventScroll: true }); }
  }
}
function termEntry(t) {
  return el("article", { class: "docs-term", id: `term-${t.id}`, tabindex: "-1" },
    el("h3", {}, t.term, t.aliases.length ? el("span", { class: "muted" }, ` (also ${t.aliases.join(", ")})`) : null, sliceChips(t.slices)),
    el("p", {}, t.definition),
    el("div", { class: "docs-pills" }, t.audience.map((a) => el("span", { class: "pill" }, AUDIENCE[a] || a)),
      PUBLIC ? null : el("span", { class: "pill" }, t.edition === "public" ? "Public" : "Internal")),
    t.pages.length ? el("p", { class: "docs-used" }, "Used in: ", t.pages.flatMap((id, i) => [i ? ", " : "", pageLink(id)])) : null,
    t.sources.length ? el("p", { class: "docs-used muted" }, "Sources: ", t.sources.flatMap((s, i) => [i ? ", " : "",
      /^https?:/.test(s) ? el("a", { href: s, rel: "noopener" }, s) : el("code", {}, s)])) : null);
}

// ---------------------------------------------------------------- the graph data (shared by the 3D and 2D maps)
// Node IDs: "root", "sec:<section id>", "p:<page id>", "term:<term id>" (as in the edges), "x:<explorer key>".
// Layers: what the chips at the bottom show and hide.
const LAYERS = [
  { key: "section", label: "Sections" },
  { key: "page", label: "Pages" },
  { key: "term", label: "Terms" },
  ...(PUBLIC ? [] : [{ key: "explorer", label: "Explorer items" }]),
];
let graphData = null;
function graphNode(id) { return buildGraph().byId.get(id); }
function buildGraph() {
  if (graphData) return graphData;
  const nodes = [], links = [], byId = new Map();
  const add = (n) => { byId.set(n.id, n); nodes.push(n); return n; };
  add({ id: "root", type: "root", layer: "section", label: PUBLIC ? "Field guide" : "Docs", kindLabel: "Home", cssVar: "--text-primary" });
  for (const s of D.sections) {
    add({ id: `sec:${s.id}`, type: "section", layer: "section", ref: s.id, label: s.title, kindLabel: "Section", cssVar: ix.sectionVar.get(s.id) });
    links.push({ source: "root", target: `sec:${s.id}`, k: "contains" });
    for (const pid of s.pages) links.push({ source: `sec:${s.id}`, target: `p:${pid}`, k: "contains" });
  }
  for (const [pid, p] of Object.entries(D.pages)) {
    add({ id: `p:${pid}`, type: "page", layer: "page", ref: pid, label: p.title, kindLabel: TYPE_LABEL[p.type] || "Page",
      cssVar: ix.sectionVar.get(p.section) || "--neutral", section: p.section, desc: p.summary });
  }
  for (const e of D.edges) {
    const s = `p:${e.s}`;
    if (!byId.has(s)) continue;
    let t;
    if (e.k === "link") t = `p:${e.t}`;
    else if (e.k === "term") {
      t = e.t;
      const term = ix.term.get(e.t.slice(5));
      if (term && !byId.has(t)) add({ id: t, type: "term", layer: "term", ref: term.id, label: term.term, kindLabel: "Glossary term", cssVar: "--neutral", desc: term.definition });
    } else if (e.k === "explorer") {
      t = `x:${e.t}`;
      const x = D.targets[e.t];
      if (x && !byId.has(t)) add({ id: t, type: "explorer", layer: "explorer", ref: e.t, label: x.kind === "page" ? `${x.label} page` : x.label,
        kindLabel: XKIND[x.kind] || "Explorer item", cssVar: "--text-muted", desc: x.kind === "page" ? "" : `Slice ${e.t.split("/")[1]}` });
    }
    if (t && byId.has(t) && t !== s) links.push({ source: s, target: t, k: e.k === "term" ? "mentions" : e.k === "explorer" ? "cites" : "link" });
  }
  const nbr = new Map(nodes.map((n) => [n.id, new Set()]));
  for (const l of links) { nbr.get(l.source).add(l.target); nbr.get(l.target).add(l.source); }
  for (const n of nodes) {
    n.deg = nbr.get(n.id).size;
    n.css = `var(${n.cssVar})`;
    n.val = { root: 26, section: 11, page: 2.6 + Math.min(n.deg, 14) * 0.45, term: 1.3, explorer: 1.1 }[n.type];
  }
  graphData = { nodes, links, byId, nbr };
  return graphData;
}

// ---------------------------------------------------------------- the 3D graph
// G is the graph controller. Before the library loads (or with no WebGL) every call is a no-op.
const G = (() => {
  const canWebGL = (() => { try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; } })();
  const stage = $("stage"), labelBox = $("labels"), ring = $("ring"), boot = $("boot"), dock = $("dock");
  const S = { graph: null, loading: null, sel: null, hover: null, focus: null, view: "", spin: store.get("spin", true),
    layers: { section: true, page: true, term: true, explorer: true, ...store.get("layers", {}) }, colours: {}, labels: new Map(),
    want: [], offset: { x: 0, tx: 0 }, live: false, firstStop: true };
  const api = { can: canWebGL, route, whole, refreshColours };

  function route(view, arg) {
    S.view = view;
    const graphView = ["home", "map", "node", "read"].includes(view);
    if (!api.can) return;
    if (!graphView) { pause(); return; }
    if (!S.graph) { start().then(() => route(S.view, arg)); return; }
    resume();
    renderLayers();
    dock.hidden = false;
    if (view === "node") select(buildGraph().byId.get(arg), true);
    else if (view === "read") select(buildGraph().byId.get(`p:${arg}`), true);
    else { select(null); if (!S.firstStop) whole(); }
    spinState();
  }

  // Load the library after the first paint, then build the graph.
  function start() {
    if (S.loading) return S.loading;
    stage.parentElement.classList.add("booting");
    boot.hidden = false;
    // After the first paint (a timer too: a window in the background gets no animation frames).
    S.loading = new Promise((ok) => { const t = setTimeout(ok, 250); requestAnimationFrame(() => setTimeout(() => { clearTimeout(t); ok(); }, 30)); })
      .then(() => (window.ForceGraph3D ? null : new Promise((ok, fail) => document.head.append(el("script", { src: GRAPH_JS, onload: ok,
        onerror: () => fail(new Error(`Could not load ${GRAPH_JS}`)) })))))
      .then(build)
      .catch((err) => { console.warn("Docs map: no 3D graph.", err); api.can = false; boot.hidden = true; stage.parentElement.classList.remove("booting"); dock.hidden = true; route2d(); });
    return S.loading;
  }
  function route2d() { // the library failed: show the no-WebGL views
    if (S.view === "home") home();
    else if (S.view === "map") mapView();
  }

  function build() {
    const { nodes, links } = buildGraph();
    refreshColours(false);
    const g = ForceGraph3D({ controlType: "orbit", rendererConfig: { antialias: true, alpha: true, powerPreference: "high-performance" } })(stage);
    S.graph = g;
    g.renderer().setPixelRatio(Math.min(devicePixelRatio, 2));
    size();
    new ResizeObserver(size).observe(stage);
    // Each layer settles near its own anchor: the sections in a ring, their pages around them.
    const secIds = D.sections.map((s) => s.id);
    const anchorOf = (n) => {
      const i = secIds.indexOf(n.type === "section" ? n.ref : n.section);
      if (i < 0) return null;
      const a = (i / Math.max(1, secIds.length)) * Math.PI * 2;
      return [Math.cos(a) * 120, Math.sin(a * 0.5) * 40, Math.sin(a) * 120];
    };
    for (const n of nodes) { const a = anchorOf(n) || [0, 0, 0]; n.x = a[0] + (Math.random() - 0.5) * 30; n.y = a[1] + (Math.random() - 0.5) * 30; n.z = a[2] + (Math.random() - 0.5) * 30; }
    const root = nodes[0]; root.fx = 0; root.fy = 0; root.fz = 0;
    g.backgroundColor("rgba(0,0,0,0)")
      .showNavInfo(false)
      .nodeId("id")
      .nodeVal("val")
      .nodeRelSize(3.2)
      .nodeOpacity(0.92)
      .nodeResolution(24)
      .nodeLabel((n) => (innerWidth < 760 ? "" : tipHTML(n)))
      .nodeVisibility((n) => visible(n))
      .linkVisibility((l) => visible(l.source) && visible(l.target))
      .linkOpacity(0.55)
      .linkResolution(5)
      .enableNodeDrag(false)
      .warmupTicks(60)
      .cooldownTicks(260)
      .d3AlphaDecay(0.02)
      .d3VelocityDecay(0.35)
      .onNodeHover((n) => { S.hover = n || null; stage.style.cursor = n ? "pointer" : ""; pickLabels(); })
      .onNodeClick(pick)
      .onBackgroundClick(() => { if (S.view === "node") back(); })
      .onEngineStop(() => { if (S.firstStop) { S.firstStop = false; whole(REDUCED.matches ? 0 : 1600); booted(); } })
      .graphData({ nodes, links });
    paint();
    const DIST = { contains: 34, link: 60, mentions: 46, cites: 40 };
    g.d3Force("link").distance((l) => (l.k === "contains" && l.source.type === "root" ? 120 : DIST[l.k] || 50))
      .strength((l) => (l.k === "contains" ? 0.6 : l.k === "link" ? 0.12 : 0.08));
    g.d3Force("charge").strength((n) => ({ root: -500, section: -160, page: -60, term: -25, explorer: -20 }[n.type])).distanceMax(320);
    g.d3Force("anchor", (() => {
      let ns = [];
      const f = (alpha) => { for (const n of ns) { const a = anchorOf(n); if (!a) continue; const k = (n.type === "section" ? 0.08 : 0.01) * alpha;
        n.vx += (a[0] - n.x) * k; n.vy += (a[1] - n.y) * k; n.vz += (a[2] - n.z) * k; } };
      f.initialize = (x) => { ns = x; };
      return f;
    })());
    const c = g.controls();
    c.enableDamping = true; c.dampingFactor = 0.09; c.rotateSpeed = 0.55; c.zoomSpeed = 0.9; c.minDistance = 20; c.maxDistance = 2400;
    c.autoRotateSpeed = 0.45;
    let spinTimer = 0;
    c.addEventListener("start", () => { clearTimeout(spinTimer); c.autoRotate = false; });
    c.addEventListener("end", () => { clearTimeout(spinTimer); spinTimer = setTimeout(spinState, 5000); });
    $("btn-spin").addEventListener("click", () => { S.spin = !S.spin; store.set("spin", S.spin); spinState(); });
    $("btn-whole").addEventListener("click", () => { if (S.view === "node" || S.view === "read") back(); else whole(); });
    REDUCED.addEventListener?.("change", spinState);
    DARK.addEventListener?.("change", () => refreshColours(true));
    S.live = true;
    requestAnimationFrame(frame);
    // A fallback if the engine never stops (a hidden tab): show the graph after 4 s anyway.
    setTimeout(() => { if (S.firstStop) { S.firstStop = false; whole(0); booted(); } }, 4000);
  }
  function booted() { boot.hidden = true; stage.parentElement.classList.remove("booting"); }

  function size() {
    if (!S.graph) return;
    const w = stage.clientWidth, h = stage.clientHeight;
    if (w && h) S.graph.width(w).height(h);
  }

  // ---- colours: from the explorer.css tokens, so light and dark follow the page
  function tok(name) { return getComputedStyle(document.body).getPropertyValue(name).trim() || "#888"; }
  function refreshColours(repaint) {
    const C = S.colours;
    C.page = tok("--page");
    for (const v of [...SECTION_VAR, "--text-primary", "--text-muted", "--neutral", "--axis"]) C[v] = tok(v);
    for (const n of buildGraph().nodes) { n.col = C[n.cssVar] || C["--neutral"]; n.dim = d3.interpolateRgb(n.col, C.page)(0.86); }
    if (repaint) paint();
  }
  function paint() {
    const g = S.graph;
    if (!g) return;
    const F = S.focus, sel = S.sel;
    g.nodeColor((n) => (F && !F.has(n.id) ? n.dim : n.col));
    g.linkColor((l) => {
      const on = !F || (F.has(l.source.id) && F.has(l.target.id));
      const hot = sel && (l.source === sel || l.target === sel);
      return hot ? l.source.col : d3.interpolateRgb(l.source.col, S.colours.page)(on ? (l.k === "contains" ? 0.5 : 0.62) : 0.93);
    });
    g.linkWidth((l) => (sel && (l.source === sel || l.target === sel) ? 1.3 : l.k === "contains" ? 0.7 : 0.4));
    g.nodeVal((n) => n.val * (n === sel ? 1.6 : 1));
  }
  const visible = (n) => {
    const node = typeof n === "object" ? n : buildGraph().byId.get(n);
    return node.type === "root" || !!S.layers[node.layer];
  };

  // ---- selection
  function select(n, fly) {
    if (n && !visible(n)) { S.layers[n.layer] = true; store.set("layers", S.layers); renderLayers(); S.graph.nodeVisibility(S.graph.nodeVisibility()); }
    S.sel = n || null;
    S.focus = n ? new Set([n.id, ...[...buildGraph().nbr.get(n.id)].filter((id) => visible(id))]) : null;
    wrap.classList.toggle("g-focus", !!n);
    paint();
    pickLabels();
    if (n && fly) flyTo(n);
  }
  function pick(n) {
    if (!n) return;
    if (n.type === "root") { location.hash = "#/"; return; }
    if (n.type === "page") { location.hash = pageHref(n.ref); return; }
    location.hash = `#/n/${n.id}`;
  }
  function flyTo(n) {
    const g = S.graph, cam = g.camera().position;
    const F = [...(S.focus || [])].map((id) => buildGraph().byId.get(id)).filter((m) => m !== n && m.x !== undefined);
    const ds = F.map((m) => Math.hypot(m.x - n.x, m.y - n.y, m.z - n.z)).sort((a, b) => a - b);
    const r = ds.length ? ds[Math.floor((ds.length - 1) * 0.8)] : 30;
    const dist = Math.max(60, Math.min(700, r * 2.6 + 40));
    const dx = cam.x - n.x, dy = cam.y - n.y, dz = cam.z - n.z, len = Math.hypot(dx, dy, dz) || 1;
    g.cameraPosition({ x: n.x + (dx / len) * dist, y: n.y + (dy / len) * dist, z: n.z + (dz / len) * dist }, { x: n.x, y: n.y, z: n.z }, REDUCED.matches ? 0 : 1400);
  }
  function whole(ms = REDUCED.matches ? 0 : 900) {
    if (!S.graph) return;
    if (S.view === "node" || S.view === "read") return;
    S.graph.zoomToFit(ms, 60, (n) => visible(n));
  }
  function spinState() {
    if (!S.graph) return;
    const c = S.graph.controls();
    c.autoRotate = S.spin && !REDUCED.matches && (S.view === "home" || S.view === "map");
    c.autoRotateSpeed = S.view === "home" ? 0.45 : 0.3;
    const b = $("btn-spin");
    b.title = REDUCED.matches ? "No rotation: your system asks for reduced motion" : S.spin ? "Pause the rotation" : "Rotate the map";
    b.disabled = REDUCED.matches;
    b.textContent = S.spin && !REDUCED.matches ? "Pause" : "Rotate";
  }
  function pause() { if (S.graph && S.live) { S.graph.pauseAnimation(); S.live = false; labelBox.replaceChildren(); S.labels.clear(); ring.classList.remove("on"); dock.hidden = true; } }
  function resume() { if (S.graph && !S.live) { S.graph.resumeAnimation(); S.live = true; pickLabels(); requestAnimationFrame(frame); } }

  // ---- layer chips
  function renderLayers() {
    const { nodes } = buildGraph();
    $("layers").replaceChildren(...LAYERS.map((L) => el("button", { type: "button", class: "docs-lyr", "aria-pressed": String(!!S.layers[L.key]),
      style: `--dot: ${L.key === "section" || L.key === "page" ? "var(--series-1)" : L.key === "term" ? "var(--neutral)" : "var(--text-muted)"}`,
      onclick: () => { S.layers[L.key] = !S.layers[L.key]; store.set("layers", S.layers); renderLayers();
        S.graph.nodeVisibility((n) => visible(n)).linkVisibility((l) => visible(l.source) && visible(l.target));
        if (S.sel) select(visible(S.sel) ? S.sel : null); else pickLabels(); } },
    el("span", { class: "d" }), L.label, el("span", { class: "n" }, String(nodes.filter((n) => n.layer === L.key && n.type !== "root").length)))));
  }

  // ---- HTML labels over the graph: the most important ~60, placed each frame
  const MAX_LABELS = 60;
  const PRIO = { root: 6, section: 5, page: 3, term: 2, explorer: 1 };
  const prio = (n) => (n === S.sel ? 9 : n === S.hover ? 8 : (PRIO[n.type] || 1) + (S.focus?.has(n.id) ? 3 : 0) + Math.min(n.deg, 10) / 20);
  function pickLabels() {
    if (!S.graph) return;
    const { nodes } = buildGraph();
    const pool = nodes.filter((n) => visible(n) && (n.type === "root" || n.type === "section" || n.type === "page" || S.focus?.has(n.id) || n === S.hover));
    S.want = pool.sort((a, b) => prio(b) - prio(a)).slice(0, MAX_LABELS);
    const keep = new Set(S.want.map((n) => n.id));
    for (const [id, d] of S.labels) if (!keep.has(id)) { d.remove(); S.labels.delete(id); }
    for (const n of S.want) {
      let d = S.labels.get(n.id);
      if (!d) {
        d = el("div", { class: `docs-lb t-${n.type}`, "data-id": n.id, style: `--dot: ${n.css}` }, n.type === "section" ? [el("span", { class: "d" }), n.label] : n.label);
        d._n = n;
        labelBox.append(d);
        S.labels.set(n.id, d);
      }
      d.classList.toggle("sel", n === S.sel);
      d._p = prio(n);
      d._w = d.offsetWidth; d._h = d.offsetHeight;
    }
  }
  labelBox.addEventListener("click", (e) => { const d = e.target.closest(".docs-lb"); if (d) pick(d._n); });
  labelBox.addEventListener("mouseover", (e) => { const d = e.target.closest(".docs-lb"); if (d && S.hover !== d._n) { S.hover = d._n; pickLabels(); } });
  labelBox.addEventListener("mouseout", (e) => { if (e.target.closest(".docs-lb")) { S.hover = null; pickLabels(); } });

  function frame() {
    if (!S.live) return;
    requestAnimationFrame(frame);
    const g = S.graph, cam = g.camera();
    // The reader and the info card cover the right of the graph: shift the view so the focus stays in the free part.
    const panelW = wrap.classList.contains("r-open") ? readerEl.offsetWidth : wrap.classList.contains("i-open") ? infoEl.offsetWidth + 16 : 0;
    const heroW = S.view === "home" ? (main.querySelector(".docs-hero")?.offsetWidth || 0) + 28 : 0;
    const w = stage.clientWidth, h = stage.clientHeight;
    S.offset.tx = w > 760 ? (panelW ? panelW / 2 : -heroW * 0.42) : 0;
    if (Math.abs(S.offset.x - S.offset.tx) > 0.3 || cam.view?.fullWidth !== w) {
      S.offset.x = Math.abs(S.offset.x - S.offset.tx) < 0.3 || REDUCED.matches ? S.offset.tx : S.offset.x + (S.offset.tx - S.offset.x) * 0.08;
      cam.setViewOffset(w, h, S.offset.x, 0, w, h);
    }
    const P = cam.position, dir = cam.getWorldDirection(cam.position.clone());
    const placed = [];
    const fov = Math.tan((cam.fov * Math.PI) / 360);
    const sorted = [...S.labels.values()].sort((a, b) => b._p - a._p);
    for (const d of sorted) {
      const n = d._n;
      if (n.x === undefined) continue;
      const vx = n.x - P.x, vy = n.y - P.y, vz = n.z - P.z, dist = Math.hypot(vx, vy, vz);
      const front = vx * dir.x + vy * dir.y + vz * dir.z > 0;
      const p = g.graph2ScreenCoords(n.x, n.y, n.z);
      const rPx = (Math.cbrt(n.val * (n === S.sel ? 1.6 : 1)) * 3.2 * (h / 2)) / (dist * fov);
      const x0 = p.x - d._w / 2, y0 = p.y + rPx + 3;
      let o = front && p.x > -50 && p.x < w + 50 && p.y > -20 && p.y < h + 20 ? 1 : 0;
      if (o && S.focus && !S.focus.has(n.id)) o = 0.35;
      if (o) {
        const hit = placed.some((r) => x0 < r[2] && x0 + d._w > r[0] && y0 < r[3] && y0 + d._h > r[1]);
        if (hit && d._p < 8) o = 0;
        else placed.push([x0 - 4, y0 - 1, x0 + d._w + 4, y0 + d._h + 1]);
      }
      d.style.opacity = String(o);
      d.style.visibility = o ? "visible" : "hidden";
      d.style.transform = `translate3d(${x0.toFixed(1)}px,${y0.toFixed(1)}px,0)`;
    }
    const R = S.hover || S.sel;
    if (R && R.x !== undefined && visible(R)) {
      const p = g.graph2ScreenCoords(R.x, R.y, R.z), dist = Math.hypot(R.x - P.x, R.y - P.y, R.z - P.z);
      const sizePx = (2 * Math.cbrt(R.val * (R === S.sel ? 1.6 : 1)) * 3.2 * (h / 2)) / (dist * fov) + 14;
      ring.style.transform = `translate3d(${p.x}px,${p.y}px,0)`;
      ring.style.width = ring.style.height = `${sizePx}px`;
      ring.style.setProperty("--dot", R.css);
      ring.classList.add("on");
    } else ring.classList.remove("on");
  }

  function tipHTML(n) {
    const e = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const sec = n.section ? ix.section.get(n.section)?.title : "";
    return `<span class="docs-tt-k" style="--dot:${n.css}">${e(n.kindLabel)}${sec ? ` · ${e(sec)}` : ""}</span>`
      + `<span class="docs-tt-t">${e(n.label)}</span>${n.desc ? `<span class="docs-tt-d">${e(n.desc.length > 120 ? `${n.desc.slice(0, 118)}…` : n.desc)}</span>` : ""}`;
  }

  return api;
})();

// ---------------------------------------------------------------- the 2D map (no WebGL)
function map2d() {
  const { nodes: all, links: allLinks } = buildGraph();
  const opts = { terms: true, explorer: !PUBLIC };
  const colourOf = (n) => (n.type === "page" || n.type === "section" ? n.css : n.type === "term" ? "var(--surface-1)" : "var(--text-muted)");
  const legend = el("div", { class: "legend" }, D.sections.map((s) => el("span", {},
    el("span", { class: "sw", style: `background: ${ix.sectionColour.get(s.id)}` }), s.title)),
  el("span", {}, el("span", { class: "sw docs-sw-term" }), "Glossary term"),
  PUBLIC ? null : el("span", {}, el("span", { class: "sw docs-sw-x" }), "Explorer item"));
  const toggle = (k, label) => el("label", {}, el("input", { type: "checkbox", checked: opts[k] ? true : null,
    onchange: (e) => { opts[k] = e.target.checked; draw(); } }), ` ${label}`);
  const stage = el("div", { class: "docs-map-stage" });
  main.replaceChildren(el("div", { class: "docs-map" },
    el("div", { class: "filters docs-map-bar" }, el("span", { class: "muted" }, "Pages, the terms they use and the explorer items they link to. Click a node to open it. (2D map: this browser has no WebGL.)"),
      el("span", { class: "spacer" }), toggle("terms", "Terms"), PUBLIC ? null : toggle("explorer", "Explorer items")),
    stage, el("div", { class: "docs-map-legend" }, legend)));
  let sim = null;
  leaveRoute = () => sim?.stop();
  const draw = () => {
    sim?.stop();
    const nodes = all.filter((n) => n.type !== "root" && (n.type !== "term" || opts.terms) && (n.type !== "explorer" || opts.explorer)).map((n) => ({ ...n }));
    const have = new Set(nodes.map((n) => n.id));
    const links = allLinks.filter((l) => have.has(id(l.source)) && have.has(id(l.target))).map((l) => ({ source: id(l.source), target: id(l.target), k: l.k }));
    const w = stage.clientWidth || 800, h = stage.clientHeight || 600;
    const svg = d3.create("svg").attr("viewBox", [0, 0, w, h]).attr("role", "img").attr("aria-label", "Map of the docs");
    const g = svg.append("g");
    const zoom = d3.zoom().scaleExtent([0.2, 6]).on("zoom", (ev) => g.attr("transform", ev.transform));
    svg.call(zoom);
    const fit = () => {
      const b = g.node().getBBox();
      if (!b.width || !b.height) return;
      const k = Math.min(2, 0.9 * Math.min(w / b.width, h / b.height));
      svg.transition().duration(REDUCED.matches ? 0 : 400).call(zoom.transform, d3.zoomIdentity.translate(w / 2, h / 2).scale(k).translate(-(b.x + b.width / 2), -(b.y + b.height / 2)));
    };
    const line = g.append("g").attr("class", "docs-map-links").selectAll("line").data(links).join("line").attr("class", (d) => `k-${d.k}`);
    const node = g.append("g").selectAll("g").data(nodes).join("g").attr("class", (d) => `docs-node n-${d.type}`)
      .attr("tabindex", 0).attr("role", "link").attr("aria-label", (d) => `${d.kindLabel}: ${d.label}`)
      .on("click", (ev, d) => open2d(d)).on("keydown", (ev, d) => { if (ev.key === "Enter") open2d(d); });
    node.append("title").text((d) => d.label);
    node.filter((d) => d.type === "page" || d.type === "section").append("circle").attr("r", (d) => (d.type === "section" ? 9 : 6)).attr("fill", colourOf);
    node.filter((d) => d.type === "term").append("circle").attr("r", 4);
    node.filter((d) => d.type === "explorer").append("rect").attr("x", -4).attr("y", -4).attr("width", 8).attr("height", 8);
    node.filter((d) => d.type === "page" || d.type === "section").append("text").attr("x", 10).attr("dy", "0.35em").text((d) => d.label);
    sim = d3.forceSimulation(nodes)
      .force("link", d3.forceLink(links).id((d) => d.id).distance((d) => (d.k === "link" ? 70 : 40)))
      .force("charge", d3.forceManyBody().strength((d) => (d.type === "page" || d.type === "section" ? -220 : -40)))
      .force("center", d3.forceCenter(w / 2, h / 2)).force("collide", d3.forceCollide(12))
      .on("tick", () => {
        line.attr("x1", (d) => d.source.x).attr("y1", (d) => d.source.y).attr("x2", (d) => d.target.x).attr("y2", (d) => d.target.y);
        node.attr("transform", (d) => `translate(${d.x},${d.y})`);
      })
      .on("end", fit);
    if (REDUCED.matches) { sim.stop(); sim.tick(300); sim.on("tick")(); fit(); }
    stage.replaceChildren(nodes.length ? svg.node() : stateBlock({ kind: "empty", title: "No pages yet" }));
  };
  const id = (x) => (typeof x === "object" ? x.id : x);
  requestAnimationFrame(draw);
}
function open2d(d) {
  if (d.type === "page") location.hash = pageHref(d.ref);
  else if (d.type === "section") location.hash = `#/section/${d.ref}`;
  else if (d.type === "term") location.hash = `#/glossary/${d.ref}`;
  else if (D.targets[d.ref]) location.href = D.targets[d.ref].href;
}

// ---------------------------------------------------------------- search
function setupSearch() {
  const q = $("q"), box = $("results");
  const items = [
    ...Object.entries(D.pages).map(([id, p]) => ({ kind: "page", href: pageHref(id), title: p.title, sub: p.summary,
      heads: p.headings.map((h) => h.text).join(" "), section: ix.section.get(p.section)?.title || "" })),
    ...D.glossary.map((t) => ({ kind: "term", href: `#/glossary/${t.id}`, title: t.term, sub: t.definition, heads: t.aliases.join(" "), section: "Glossary" })),
  ].map((it) => ({ ...it, T: it.title.toLowerCase(), S: it.sub.toLowerCase(), H: it.heads.toLowerCase() }));
  let hits = [], active = -1;
  const score = (it, words) => {
    let s = 0;
    for (const w of words) {
      const k = it.T.startsWith(w) ? 8 : it.T.includes(w) ? 5 : it.H.includes(w) ? 3 : it.S.includes(w) ? 1 : 0;
      if (!k) return 0;
      s += k;
    }
    return s + (it.kind === "page" ? 0.5 : 0);
  };
  const close = () => { box.hidden = true; q.setAttribute("aria-expanded", "false"); q.removeAttribute("aria-activedescendant"); active = -1; };
  const go = (it) => { close(); q.value = ""; location.hash = it.href; };
  const mark = () => {
    [...box.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === active)));
    if (active >= 0) { q.setAttribute("aria-activedescendant", `res-${active}`); box.children[active]?.scrollIntoView({ block: "nearest" }); }
  };
  const draw = () => {
    const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return close();
    hits = items.map((it) => [score(it, words), it]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, 12).map((x) => x[1]);
    active = hits.length ? 0 : -1;
    box.replaceChildren(...(hits.length ? hits.map((it, i) => el("li", { id: `res-${i}`, role: "option",
      onmousedown: (e) => { e.preventDefault(); go(it); } },
    el("span", { class: "docs-res-title" }, it.title), el("span", { class: "docs-res-kind" }, it.kind === "term" ? "Term" : it.section),
    el("span", { class: "docs-res-sub" }, it.sub)))
      : [el("li", { class: "docs-res-none", role: "option", "aria-disabled": "true" }, "No page or term matches.")]));
    box.hidden = false; q.setAttribute("aria-expanded", "true");
    mark();
  };
  q.addEventListener("input", draw);
  q.addEventListener("focus", () => { if (q.value.trim()) draw(); });
  q.addEventListener("blur", () => setTimeout(close, 100));
  q.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (box.hidden) draw();
      if (!hits.length) return;
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
      mark();
    } else if (e.key === "Enter") {
      if (hits[active] && !box.hidden) { e.preventDefault(); go(hits[active]); }
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (!box.hidden) close(); else { q.value = ""; q.blur(); }
    }
  });
  addEventListener("keydown", (e) => {
    const t = e.target;
    if (e.key !== "/" || e.ctrlKey || e.altKey || e.metaKey || /INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable) return;
    e.preventDefault();
    q.focus(); q.select();
  });
}
