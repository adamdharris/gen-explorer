// Code Explorer: one CA Gen action diagram at the code and syntax level.
import {
  css, el, esc, fmt, tooltip, loadJSON, seqColour, legendSwatches, legendRamp, textWidth, fitText, loadSlice, navShell, zoomable,
  viewPanel, vpGroup, vpRow, markChanged, segmented, flowButtons, moreMenu, infoIcon, tbChip, keyOverlay,
  attributeUsage, usageTable,
  KIND_LABEL, NODE_VAR, sliceGraph, nvlNode, nvlRel, CATEGORIES, CATEGORY_VAR, DESC_SOURCE, pill, businessPills, reviewPill, productionPill, techOrigin, AI_FOOTER, KB_RELATION, voteChips, ruleClauses,
  stateBlock, errorState, REVIEW_PROVENANCE_NOTE, LINK_STATUS_NOTE,
  panelHead, facts, panelLinks,
} from "./common.js";

const params = new URLSearchParams(location.search);
const body = document.getElementById("body");
// The block loads with a loading state. A failure shows which load failed (missing, server, network or invalid).
body.replaceChildren(stateBlock({ kind: "loading", title: "Loading the block", detail: "The page reads the slice and the code of the block." }));
let slices, slice, sys, byId, blockId, b, loadStep = "the slice list";
try {
  ({ slices, slice, sys } = await loadSlice());
  byId = new Map(sys.nodes.map((n) => [n.id, n]));
  // A block from another slice (an old link) falls back to the default block of this slice.
  blockId = byId.get(params.get("block"))?.hasCode ? params.get("block") : sys.defaultBlock;
  loadStep = `the code of block ${blockId}`;
  b = await loadJSON(`data/${slice}/blocks/${encodeURIComponent(blockId)}.json`);
} catch (err) {
  body.replaceChildren(errorState(err, { what: sys ? loadStep : "the slice data", retry: () => location.reload(),
    actions: [el("a", { href: "index.html" }, "Open the System Explorer")] }));
  throw err;
}
body.replaceChildren();
// Where each attribute is used (build_attribute_usage.py). Without the file, the attribute links do not show.
const usage = await attributeUsage(slice);
const myUses = usage ? usage.inBlock(b.id) : [];
const domainById = new Map(sys.domains.map((d) => [d.id, d]));
const tip = tooltip();
// The Graph tab keeps its view in the URL: depth, direction, the data and filter toggles, the layout, the captions,
// the expanded (open) and hidden nodes, the selection, the path target and the flow.
const GRAPH_CLEAR = { depth: 1, dir: "both", data: false, outside: true, plumbing: false, layout: "force", names: "code", open: "", hide: "", sel: "", path: "", flow: "" };
const state = { tab: "logic", everyStatement: false, category: "", priority: "", review: "", sme: false, defect: false, rule: "", focus: "", side: "", ids: "", at: "", atTo: "", attr: "", ...GRAPH_CLEAR };
const CLEAR = { category: "", priority: "", review: "", sme: false, defect: false, rule: "", focus: "", side: "", ids: "", at: "", atTo: "", attr: "", ...GRAPH_CLEAR };
// The URL holds the tab, the rule filters and a focus (one rule, the conditions table, or one side of the
// usage diagram). A tab change adds a history entry, so Back steps back through the tabs. A filter change
// replaces the entry.
function readURL() {
  const q = new URLSearchParams(location.search);
  state.tab = q.get("tab") || "logic";
  state.category = q.get("category") || ""; state.priority = q.get("priority") || ""; state.review = q.get("review") || "";
  state.sme = q.get("sme") === "1"; state.defect = q.get("defect") === "1";
  state.rule = q.get("rule") || ""; state.focus = q.get("focus") || ""; state.side = q.get("side") || "";
  state.ids = q.get("ids") || ""; state.at = q.get("at") || ""; state.atTo = q.get("to") || ""; state.attr = q.get("attr") || "";
  state.depth = Math.max(1, Math.min(3, +q.get("depth") || 1)); state.dir = ["callers", "calls"].includes(q.get("dir")) ? q.get("dir") : "both";
  state.data = q.get("data") === "1"; state.outside = q.get("outside") !== "0"; state.plumbing = q.get("plumbing") === "1";
  state.layout = q.get("layout") === "hier" ? "hier" : "force"; state.names = q.get("names") === "business" ? "business" : "code";
  for (const k of ["open", "hide", "sel", "path", "flow"]) state[k] = q.get(k) || "";
}
function urlFor(over = {}) {
  const st = { ...state, ...over };
  const u = new URL(location.pathname, location.href);
  u.searchParams.set("slice", slice); u.searchParams.set("block", b.id); u.searchParams.set("tab", st.tab);
  if (st.tab === "rules") {
    for (const k of ["category", "priority", "review", "rule", "ids"]) if (st[k]) u.searchParams.set(k, st[k]);
    if (st.sme) u.searchParams.set("sme", "1");
    if (st.defect) u.searchParams.set("defect", "1");
  }
  if (st.tab === "logic" && st.focus) u.searchParams.set("focus", st.focus);
  if (st.tab === "logic" && st.at) { u.searchParams.set("at", st.at); if (st.atTo) u.searchParams.set("to", st.atTo); }
  if (st.tab === "usage" && st.side) u.searchParams.set("side", st.side);
  if (st.tab === "entities" && st.attr) u.searchParams.set("attr", st.attr);
  if (st.tab === "reach") {
    if (!st.outside) u.searchParams.set("outside", "0");
    if (st.plumbing) u.searchParams.set("plumbing", "1");
  }
  if (st.tab === "graph") {
    if (st.depth !== 1) u.searchParams.set("depth", st.depth);
    if (st.dir !== "both") u.searchParams.set("dir", st.dir);
    if (st.data) u.searchParams.set("data", "1");
    if (!st.outside) u.searchParams.set("outside", "0");
    if (st.plumbing) u.searchParams.set("plumbing", "1");
    if (st.layout !== "force") u.searchParams.set("layout", st.layout);
    if (st.names !== "code") u.searchParams.set("names", st.names);
    for (const k of ["open", "hide", "sel", "path", "flow"]) if (st[k]) u.searchParams.set(k, st[k]);
  }
  return u;
}
function writeURL(push) {
  const u = urlFor();
  if (u.href === location.href) return;
  if (push) history.pushState(null, "", u); else history.replaceState(null, "", u);
}
function tabLink(text, tab, preset = {}, title) {
  return el("a", { href: urlFor({ ...CLEAR, ...preset, tab }).href, title,
    onclick: (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; e.preventDefault(); e.stopPropagation(); goTab(tab, preset); } }, text);
}
// OpenGrok links. The base URL and the project names come from the build (OPENGROK in build_explorer_data.py).
// The development file is <NAME>-TR_D1.pad in SAMPLE; the production file is <NAME>-TR_P1.pad in PROD.
const og = sys.opengrok;
const grokUrl = (project, file, line) => `${og.base}/${project}/${encodeURIComponent(file)}${line ? `#${line}` : ""}`;
const devUrl = (line) => grokUrl(og.dev, b.grokFile, line);
const prodUrl = () => grokUrl(og.prod, b.grokFile.replace(/_D1\.pad$/, "_P1.pad"));
const snapshotDate = new Date(`${og.snapshot}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });
const prod = b.production;
const prodChecked = sys.production?.checked;
const inRanges = (list, from, to) => (list || []).filter(([lo, hi]) => lo <= to && hi >= from);
const prodLines = (list) => list.map(([lo, hi]) => (lo === hi ? `${lo}` : `${lo}–${hi}`)).join(", ");
// "Line 227 differs" or "Lines 210–214, 227 differ".
const differPhrase = (list, tail) => {
  const n = list.reduce((sum, [lo, hi]) => sum + hi - lo + 1, 0);
  return `${n === 1 ? "Line" : "Lines"} ${prodLines(list)} ${n === 1 ? "differs" : "differ"} ${tail}`;
};
function grokLink(from, to) {
  const range = to && to !== from ? `lines ${from}–${to}` : `line ${from}`;
  return el("a", { class: "grok-ext", href: devUrl(from), target: "_blank", rel: "noopener",
    title: `Open ${range} in OpenGrok ${og.dev} (development). The local copy is from ${snapshotDate}.` }, "OpenGrok");
}
const systemNodeLink = (id) => `index.html?slice=${encodeURIComponent(slice)}&select=${encodeURIComponent(id)}`;
const sysRule = new Map(sys.rules.map((r) => [r.id, r]));

// Go to a tab inside this page, with an optional preset. It adds a history entry.
function goTab(tab, preset = {}) {
  Object.assign(state, CLEAR, preset, { tab });
  writeURL(true);
  renderTab();
}
readURL();
addEventListener("popstate", () => {
  readURL();
  // Back inside the Graph tab steps back through the expands and hides, and keeps the layout.
  if (state.tab === "graph" && graphView) { graphView.update(); renderTrail(); } else renderTab();
  const line = new URLSearchParams(location.search).get("line");
  if (line) focusLines(+line);
});
const systemLink = (id, view) => `index.html?slice=${encodeURIComponent(slice)}${view ? `&view=${view}` : ""}&select=${encodeURIComponent(id)}`;
// The ERD page: one entity type and its neighbours, or a list of entity types.
const erdLink = (ents) => `erd.html?slice=${encodeURIComponent(slice)}&${ents.length === 1 ? `focus=${encodeURIComponent(ents[0].toUpperCase())}&select=${encodeURIComponent(ents[0].toUpperCase())}` : `entities=${encodeURIComponent(ents.map((e) => e.toUpperCase()).join(","))}`}`;

document.title = `${b.business?.businessName || b.name}: CA Gen Code Explorer (prototype)`;
document.getElementById("ai-note").textContent = AI_FOOTER;
const shell = navShell({ page: "code", slices, slice, view: state.tab, built: sys.built, links: { system: systemLink(b.id) },
  onView: (tab) => { if (state.tab !== tab) goTab(tab); } });
document.getElementById("file").textContent = `${sys.legacyRoot}/${b.file}`;
const dl = document.getElementById("block-list");
for (const n of sys.nodes.filter((n) => n.hasCode).sort((x, y) => d3.ascending(x.id, y.id))) dl.append(el("option", { value: n.id }, n.name));
document.getElementById("pick").addEventListener("change", (e) => { if (byId.get(e.target.value)?.hasCode) openBlock(e.target.value); });
function openBlock(id, tab, line) {
  const u = new URL(location); u.search = ""; u.searchParams.set("slice", slice); u.searchParams.set("block", id);
  if (tab) u.searchParams.set("tab", tab);
  if (line) u.searchParams.set("line", line);
  location.href = u;
}
// Live channel: the MCP server (.scratch/mcp_spike/server.py) sends an "open" command to every open page.
// The page goes only to a code.html URL on this origin. On a static server, /api/events gives 404 and the browser closes it.
const live = new EventSource("api/events");
live.addEventListener("command", (e) => {
  const cmd = JSON.parse(e.data);
  if (cmd.type !== "open") return;
  const u = new URL(cmd.url, location.href);
  if (u.origin === location.origin && u.pathname === location.pathname) location.href = u;
});

// ---------------------------------------------------------------- statement groups

const GROUP = {
  IF: "decision", CASE: "decision", FOR: "loop", WHILE: "loop", REPEAT: "loop",
  READ: "data", "READ EACH": "data", CREATE: "data", UPDATE: "data", DELETE: "data",
  ASSOCIATE: "data", DISASSOCIATE: "data", TRANSFER: "data", USE: "call",
  "EXIT STATE IS": "exit", ESCAPE: "exit", NEXT: "exit", "COMMAND IS": "exit",
};
const GROUP_LABEL = { decision: "Decision (IF, CASE)", loop: "Loop (FOR, WHILE, REPEAT)", data: "Entity action", call: "Call (USE)", exit: "Exit state, ESCAPE or NEXT" };
const GROUP_VAR = { decision: "--series-1", loop: "--series-1", data: "--series-2", call: "--series-3", exit: "--neutral" };
const SYMBOL = { decision: d3.symbolDiamond, loop: d3.symbolCircle, data: d3.symbolSquare, call: d3.symbolCircle, exit: d3.symbolTriangle };

const rangesOf = (r) => r.ranges || [{ from: r.from, to: r.to, primary: r.primary }];
const rulesAt = (line) => b.rules.filter((r) => rangesOf(r).some((g) => line >= g.from && line <= g.to));

// ---------------------------------------------------------------- summary

function renderSummary() {
  const n = byId.get(b.id), dom = domainById.get(b.domain);
  const s = document.getElementById("summary");
  const stat = (v, label, go, title) => (go && v
    ? el("button", { class: "stat", type: "button", title, onclick: go }, el("b", {}, fmt(v)), el("span", {}, label))
    : el("div", {}, el("b", {}, fmt(v)), el("span", {}, label)));
  const main = b.rules.filter((r) => r.primary).length, related = b.rules.length - main;
  const stmts = countStatements(b.tree);
  const biz = b.business;
  const tech = techOrigin(b.descriptionSource);
  // Compact on every tab (subnav-design.md): one line with the name, the code name, the type and the key metrics.
  // "Details" shows the rest, and the choice is kept in local storage key explorer.details.
  const m = (v, label, go, title) => (go && v ? el("button", { class: "stat", type: "button", title, onclick: go }, el("b", {}, fmt(v)), ` ${label}`)
    : el("span", {}, el("b", {}, fmt(v)), ` ${label}`));
  const more = el("div", { class: "sum-more", id: "sum-more" });
  const detailsBtn = el("button", { type: "button", class: "link", "aria-controls": "sum-more",
    title: "Show the description, the metrics, the OpenGrok links and the knowledge base and legislation context" });
  const showDetails = (on) => {
    more.hidden = !on; detailsBtn.textContent = on ? "Details ▴" : "Details ▾"; detailsBtn.setAttribute("aria-expanded", String(on));
  };
  detailsBtn.addEventListener("click", () => { const on = more.hidden; localStorage.setItem("explorer.details", on ? "1" : "0"); showDetails(on); });
  showDetails(localStorage.getItem("explorer.details") === "1");
  s.classList.add("compact");
  s.append(el("div", { class: "sum-line" },
    el("h2", {}, biz ? biz.businessName : b.name),
    biz ? el("span", { class: "code-name" }, b.name) : null,
    el("span", { class: "chip" }, KIND_LABEL[b.kind]), dom?.phase ? el("span", { class: "chip" }, `Phase ${dom.phase}`) : null,
    b.dead ? el("span", { class: "chip warn" }, "Dead-end candidate") : null,
    el("span", { class: "m" }, m(b.lines.length, "lines", () => { goTab("logic"); focusLines(b.tree.line); }, "Show the start of the logic in the source"), " · ",
      m(b.usedBy.length, "callers", () => goTab("usage", { side: "callers" }), "Show the callers"), " · ",
      m(b.calls.length, "call sites", () => goTab("usage", { side: "calls" }), "Show the blocks that this block calls"), " · ",
      m(main, "rules", () => goTab("rules"), "Show the rule cards")),
    detailsBtn), more);
  // Empty parts are null; DOM append() would write them as the text "null", so they are left out.
  more.append(...[
    biz ? el("p", {}, biz.summary, " ", ...businessPills(biz)) : null,
    biz?.usedBy?.length ? el("p", { class: "secondary", style: "margin-top:2px" }, `Used by: ${biz.usedBy.join(", ")}.`) : null,
    b.designer?.text ? el("p", { class: "secondary" }, el("b", {}, "Designer description: "), b.designer.text, " ",
      pill("Designer text", `Quoted from ${b.designer.source}.`)) : null,
    el("div", {}, el("span", { class: "chip" }, KIND_LABEL[b.kind]), el("span", { class: "chip" }, dom?.name),
      dom?.phase ? el("span", { class: "chip" }, `Phase ${dom.phase}`) : null,
      b.header ? el("span", { class: "chip" }, `${b.header.model}, changed ${b.header.date}`) : null,
      b.entry ? el("span", { class: "chip" }, "Entry point") : null, b.dead ? el("span", { class: "chip warn" }, "Dead-end candidate") : null),
    el("p", { class: "grok" }, "OpenGrok: ",
      el("a", { href: devUrl(), target: "_blank", rel: "noopener", title: `${og.dev}/${b.grokFile}` }, "Development"), " · ",
      prod?.status === "missing" ? el("span", { class: "muted" }, "no production copy")
        : el("a", { href: prodUrl(), target: "_blank", rel: "noopener",
          title: `${og.prod}/${b.grokFile.replace(/_D1\.pad$/, "_P1.pad")}` + (prod ? "" : `. Not checked: if the block is not deployed, OpenGrok shows "not found".`) },
          prod ? "Production" : "Production, if deployed"),
      " ", productionPill(prod, prodChecked),
      el("span", { class: "muted" }, ` Local copy downloaded ${snapshotDate}. OpenGrok can be newer. The links work only on the corporate network.`)),
    // With a business summary, the technical description folds away. Without one, it shows.
    b.description ? el("details", { class: "tech", open: biz ? null : true },
      el("summary", {}, "Technical description ", tech ? pill(tech) : null),
      el("p", { style: "margin:4px 0 0" }, b.description),
      b.descriptionSource ? el("p", { class: "provenance" }, DESC_SOURCE[b.descriptionSource]) : null) : null,
    el("div", { class: "stats" },
      stat(b.lines.length, "lines", () => { goTab("logic"); focusLines(b.tree.line); }, "Show the start of the logic in the source"),
      stat(stmts, "statements"),
      stat(b.decisions, "decision branches", () => goTab("logic", { focus: "conditions" }), "Show the conditions that hold these branches"),
      stat(b.depth, "deepest nesting"),
      stat(b.calls.length, "call sites", () => goTab("usage", { side: "calls" }), "Show the blocks that this block calls"),
      stat(b.entities.length, "entity actions", () => goTab("entities"), "Show the entity actions"),
      stat(b.notes.filter((x) => x.kind === "comment").length, "comments", () => goTab("comments"), "Show the developer comments"),
      stat(main, related ? `rules from here, + ${related} related` : "rules from here", () => goTab("rules"), "Show the rule cards"),
      stat(b.usedBy.length, "callers", () => goTab("usage", { side: "callers" }), "Show the callers")),
    generalKnowledge(n),
    generalKnowledge(n, LINK_SOURCES.legislation),
  ].filter(Boolean));
}

// General knowledge base context: knowledge base answers that link as context only to many rules in many domains
// (GENERAL_MIN_RULES and GENERAL_MIN_DOMAINS in build_explorer_data.py). The block lists them once.
function generalKnowledge(n, src = LINK_SOURCES.kbase) {
  const g = n?.[src.general];
  if (!g?.length) return null;
  const rule = sys[src.index]?.general;
  return el("details", { class: "tech kb-general" },
    el("summary", {}, `${src.generalTitle} `, src.pills.map((p) => pill(p)),
      el("span", { class: "muted" }, ` ${g.length} ${g.length === 1 ? src.one : src.many}`)),
    el("p", { class: "muted", style: "margin:4px 0" }, el("b", {}, `${LINK_STATUS_NOTE} `), `These ${src.many} give context for many rules of the subsystem`,
      rule ? ` (${rule.minRules} or more rules in ${rule.minDomains} or more domains)` : "",
      ". They do not state the rules. So they are listed here once, and not on each rule card. ",
      src.key === "knowledge" ? "The links work only on the corporate network." : "The links open the current version on the legislation website."),
    el("ul", { class: "links" }, g.map((a) => el("li", { style: "display:block" },
      el("a", { href: a.url, target: "_blank", rel: "noopener", title: `${src.item} ${a.answerId}` }, `${a.title}`),
      el("span", { class: "muted" }, ` ${a.ref.toLowerCase().replace(/_/g, " ")} · ${a.rules.length} ${a.rules.length === 1 ? "rule" : "rules"} of this block: `),
      a.rules.flatMap((id, i) => [i ? ", " : "", tabLink(id, "rules", { rule: id }, "Open the rule card")])))));
}
function countStatements(node) {
  let c = node.type === "BLOCK" || node.type === "NOTE" ? 0 : 1;
  for (const br of node.branches || []) for (const ch of br.children) c += countStatements(ch);
  return c;
}

// ---------------------------------------------------------------- source pane

const source = document.getElementById("source");
function renderSource() {
  const cover = new Array(b.lines.length + 2).fill(0);
  for (const r of b.rules) {
    const lines = new Set();
    for (const g of rangesOf(r)) for (let i = g.from; i <= Math.min(g.to, b.lines.length); i++) lines.add(i);
    for (const i of lines) cover[i]++;
  }
  const shade = seqColour(d3.max(cover));
  const KW = /\b(IF|ELSE IF|ELSE|CASE OF|CASE|OTHERWISE|FOR EACH|FOR|WHILE|REPEAT|UNTIL|ESCAPE|NEXT|EXIT STATE IS|COMMAND IS|WHEN)\b/g;
  const DATA = /\b(READ EACH|READ|CREATE|UPDATE|DELETE|DISASSOCIATE|ASSOCIATE|TRANSFER|WHERE|SORTED BY)\b/g;
  const CALL = /\b(USE|USING)\b/g;
  // Lines that differ from production: a dark bar for a real difference, a light bar for a zzz_ line.
  const prodDiff = new Set(), prodZzz = new Set();
  for (const [lo, hi] of prod?.ranges || []) for (let i = lo; i <= hi; i++) prodDiff.add(i);
  for (const [lo, hi] of prod?.zzzRanges || []) for (let i = lo; i <= hi; i++) prodZzz.add(i);
  let noteStmt = null;
  const usesAt = d3.group(myUses, (u) => u.line);
  const html = b.lines.map((raw, i) => {
    const no = i + 1;
    const m = /^\s*(\d+)\s*([!\s]*)(.*)$/.exec(raw);
    let text = esc(raw);
    if (m) {
      const rest = m[3];
      if (rest.startsWith("NOTE")) noteStmt = m[1];
      else if (noteStmt !== m[1]) noteStmt = null;
      if (noteStmt === m[1]) text = `<span class="note">${text}</span>`;
      else text = refHTML(raw, usesAt.get(no)).replace(DATA, '<span class="kw-data">$1</span>').replace(CALL, '<span class="kw-call">$1</span>').replace(KW, '<span class="kw">$1</span>');
    }
    const g = cover[no] ? `background:${shade(cover[no])}` : "";
    const pd = prodDiff.has(no) ? " prod-diff" : prodZzz.has(no) ? " prod-zzz" : "";
    return `<div class="ln${pd}" id="L${no}"><a class="no" href="${esc(devUrl(no))}" target="_blank" rel="noopener" title="Open line ${no} in OpenGrok (development)">${no}</a><span class="gut" style="${g}"></span>${text}</div>`;
  });
  source.innerHTML = html.join("");
  // Empty parts are null; DOM replaceChildren() would write them as the text "null", so they are left out.
  document.getElementById("source-head").replaceChildren(...[
    document.getElementById("source-toggle"), el("span", { id: "grok-focus" }), el("span", { class: "spacer" }),
    prod?.ranges?.length || prod?.zzzRanges?.length ? el("span", { class: "legend", style: "margin-right:12px" },
      prod.ranges?.length ? el("span", {}, el("span", { class: "bar-diff" }), "differs from production") : null,
      prod.zzzRanges?.length ? el("span", {}, el("span", { class: "bar-zzz" }), "zzz_ only") : null) : null,
    legendRamp("Rule cover in the gutter:", "1", `${fmt(d3.max(cover))} rules`)].filter(Boolean));
}
// An attribute reference in a source line becomes a link (class attr-ref) to its uses in the slice. The reference
// is "<view> <entity> <attribute>", "<entity> <attribute>" or, in a CREATE or UPDATE, "SET <attribute> TO". A READ
// or a USE names no attribute on its line, so it gets no link. The data names are lower case: the keyword
// patterns above match only upper case words.
const reEsc = (x) => x.replace(/[$#@]/g, "\\$&");
function refHTML(raw, uses) {
  if (!uses) return esc(raw);
  const spans = [];
  for (const u of uses) {
    const e = reEsc(u.ent.toLowerCase()), a = reEsc(u.attr.toLowerCase());
    const forms = [u.view ? `${reEsc(u.view)}\\s+${e}\\s+${a}` : null, `${e}\\s+${a}`, `(?<=SET\\s+)${a}(?=\\s+(?:TO|USING)\\b)`].filter(Boolean);
    for (const f of forms) {
      const re = new RegExp(`(?<![\\w#@$])(?:${f})(?![\\w#@$])`, "g");
      let m, hit = false;
      while ((m = re.exec(raw))) {
        hit = true;
        const from = m.index, to = from + m[0].length;
        if (!spans.some((x) => from < x.to && to > x.from)) spans.push({ from, to, key: `${u.ent}.${u.attr}` });
      }
      if (hit) break;
    }
  }
  spans.sort((x, y) => x.from - y.from);
  let out = "", at = 0;
  for (const x of spans) {
    const [e, a] = x.key.split("."), c = usage.count(e, a);
    out += esc(raw.slice(at, x.from)) + `<span class="attr-ref" data-ref="${esc(x.key.toLowerCase())}" tabindex="0" role="link" title="${esc(x.key.toLowerCase())}: ${fmt(c.uses)} uses in ${fmt(c.blocks)} blocks. click for the list">${esc(raw.slice(x.from, x.to))}</span>`;
    at = x.to;
  }
  return out + esc(raw.slice(at));
}
const openRef = (e) => {
  const r = e.target.closest?.(".attr-ref");
  if (!r || (e.type === "keydown" && e.key !== "Enter")) return;
  e.preventDefault();
  goTab("entities", { attr: r.dataset.ref.toUpperCase() });
};
source.addEventListener("click", openRef);
source.addEventListener("keydown", openRef);
// The references of the attribute in the Entity usage focus are marked in the source.
function markRefs() {
  const key = state.tab === "entities" ? state.attr.toLowerCase() : "";
  for (const x of source.querySelectorAll(".attr-ref")) x.classList.toggle("sel", !!key && x.dataset.ref === key);
}
// The source pane can hide to a narrow strip that keeps the button, so the tab gets the width. The page
// remembers the choice. A link to a line shows the pane again.
const layout = document.querySelector(".code-layout"), sourceToggle = document.getElementById("source-toggle");
// The toggle has a visible label ("Hide source" or "Show source") and aria-expanded for its state.
const toggleText = el("span", { class: "pane-toggle-text" });
sourceToggle.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor"/><rect class="pane" x="9.5" y="3" width="4.5" height="10" fill="currentColor"/></svg>';
sourceToggle.append(toggleText);
// The Graph tab needs the width: the first time that it opens in a session (sessionStorage), the source pane
// closes, but the stored choice does not change. After that the stored choice applies (subnav-design.md).
let graphAutoClosed = false;
function showSource(on, keep = true) {
  layout.classList.toggle("no-source", !on);
  sourceToggle.setAttribute("aria-expanded", String(on));
  toggleText.textContent = on ? "Hide source" : "Show source";
  sourceToggle.title = on ? "Hide the source panel, so the tab gets the width" : "Show the source panel";
  if (keep) { localStorage.setItem("explorer.source", on ? "1" : "0"); graphAutoClosed = false; }
}
function applySource() {
  if (state.tab === "graph" && !sessionStorage.getItem("explorer.graph-source")) { sessionStorage.setItem("explorer.graph-source", "1"); graphAutoClosed = true; }
  showSource(!(state.tab === "graph" && graphAutoClosed) && localStorage.getItem("explorer.source") !== "0", false);
}
sourceToggle.addEventListener("click", () => { showSource(layout.classList.contains("no-source")); if (state.tab === "graph") setTimeout(() => graphView?.fit(), 50); });
// Reading density: "compact" (the default) or "comfortable" (larger text, more space between source lines and
// shorter text lines). The choice is kept in local storage key explorer.codeDensity (code.css).
const storedDensity = localStorage.getItem("explorer.codeDensity");
const applyDensity = (d) => document.body.classList.toggle("code-comfortable", d === "comfortable");
applyDensity(storedDensity);
const densitySeg = segmented([["compact", "Compact", "Smaller text: more lines fit on the screen"],
  ["comfortable", "Comfortable", "Larger text and more space between the source lines"]],
  storedDensity === "comfortable" ? "comfortable" : "compact",
  (d) => { localStorage.setItem("explorer.codeDensity", d); applyDensity(d); if (state.tab === "graph") setTimeout(() => graphView?.fit(), 50); },
  "Text density");
document.getElementById("density").replaceChildren(el("span", { class: "density-label", "aria-hidden": "true" }, "Text"), densitySeg.el);
let lit = [];
function focusLines(a, z = a) {
  if (layout.classList.contains("no-source")) showSource(true);
  for (const e of lit) e.classList.remove("hit", "focus");
  lit = [];
  for (let i = a; i <= z; i++) {
    const e = document.getElementById(`L${i}`);
    if (e) { e.classList.add("hit"); lit.push(e); }
  }
  const slot = document.getElementById("grok-focus");
  if (slot) slot.replaceChildren(" · ", grokLink(a, z));
  const first = document.getElementById(`L${a}`);
  if (first) {
    first.classList.add("focus");
    source.scrollTop = first.offsetTop - source.clientHeight / 3;
  }
}
const lineLink = (a, z) => el("button", { class: "link", onclick: () => focusLines(a, z ?? a) }, z && z !== a ? `lines ${a}–${z}` : `line ${a}`);

// ---------------------------------------------------------------- tabs

// Breadcrumb: slice › domain › block › tab › focus. Each level but the last is a link.
const TAB_LABEL = { logic: "Logic and conditions", usage: "Action block usage", reach: "Who reaches this block", entities: "Entity usage", comments: "Developer comments", rules: "Business rules", graph: "Graph" };
function renderTrail() {
  const dom = domainById.get(b.domain);
  const focus = state.attr && state.tab === "entities" ? state.attr : state.rule ? state.rule : state.ids ? `Rules at one place (${state.ids.split(",").length})` : state.at ? `Lines ${state.at}–${state.atTo || state.at}`
    : state.focus === "conditions" ? "Conditions" : state.side === "calls" ? "Called blocks" : state.side === "callers" ? "Callers"
    : state.tab === "rules" && (state.priority || state.sme || state.defect || state.category || state.review) ? "Filtered" : "";
  const items = [
    el("a", { href: `index.html?slice=${encodeURIComponent(slice)}` }, sys.title),
    dom ? el("a", { href: `index.html?slice=${encodeURIComponent(slice)}&view=structure&zoom=${encodeURIComponent(dom.id)}` }, dom.name) : null,
    el("a", { href: systemNodeLink(b.id), title: `${b.name} in the System Explorer` }, b.business?.businessName || b.name),
    focus ? tabLink(TAB_LABEL[state.tab], state.tab) : el("span", { "aria-current": "page" }, TAB_LABEL[state.tab]),
    focus ? el("span", { "aria-current": "page" }, focus) : null,
  ].filter(Boolean);
  document.getElementById("trail").replaceChildren(...items.flatMap((x, i) => (i ? [el("span", { class: "sep", "aria-hidden": "true" }, "›"), x] : [x])));
}

function renderTab() {
  shell.setView(state.tab);
  graphView?.destroy(); graphView = null;
  body.replaceChildren();
  body.classList.remove("flush", "graph-body");
  applySource();
  document.getElementById("tab-filters").replaceChildren();
  document.getElementById("legend").replaceChildren();
  ({ logic: renderLogic, usage: renderUsage, reach: renderReach, entities: renderEntities, comments: renderComments, rules: renderRules, graph: renderGraph })[state.tab]();
  writeURL(false);
  renderTrail();
  markRefs();
}

// Logic and conditions: the statement tree as a collapsible d3 tree, then a table of every condition.
function renderLogic() {
  const f = document.getElementById("tab-filters");
  f.append(el("label", {}, el("input", { type: "checkbox", checked: state.everyStatement, onchange: (e) => { state.everyStatement = e.target.checked; renderTab(); } }), "Show SET, MOVE and notes"));
  document.getElementById("legend").append(legendSwatches(Object.entries(GROUP_LABEL).filter(([g]) => g !== "loop").map(([g, l]) => [l, css(GROUP_VAR[g])])));

  const keepLeaf = (n) => state.everyStatement || GROUP[n.type];
  function convert(n) {
    const kids = [];
    for (const br of n.branches || []) {
      const children = br.children.filter((c) => c.branches || keepLeaf(c)).map(convert);
      if (n.type === "BLOCK") kids.push(...children);
      else kids.push({ type: "BRANCH", text: br.label || "(branch)", line: br.line, children });
    }
    const out = { type: n.type, text: n.text, line: n.line, end: n.end };
    if (kids.length) out.children = kids;
    return out;
  }
  const data = convert(b.tree);
  data.text = b.name;
  const root = d3.hierarchy(data);
  root.descendants().forEach((d) => { if (d.depth >= 5 && d.children) { d._children = d.children; d.children = null; } });

  const wrap = el("div", { class: "zoom-frame", style: "height:58vh" });
  body.append(el("p", { class: "secondary", style: "margin-top:0" },
    "Each branch of a decision is a small label. Click a shape to open or close it and to show its lines in the source. Scroll to zoom, drag to move, Fit to see the whole tree."), wrap);
  const H = wrap.clientHeight;
  const svg = d3.select(wrap).append("svg");
  const g = svg.append("g");
  const z = zoomable(svg, g, { min: 0.01, max: 4, labelPx: 10 });
  document.getElementById("tab-filters").append(" ", z.controls);
  z.set(d3.zoomIdentity.translate(24, H / 2));
  const linkG = g.append("g").attr("fill", "none").attr("stroke", css("--axis")).attr("stroke-width", 1);
  const nodeG = g.append("g");
  const tree = d3.tree().nodeSize([20, 1]);
  // Columns are as wide as their widest label plus its badge, so that no text runs into the next
  // column. A link starts at the end of its parent's text, so it never crosses a label.
  // "R2": the rules whose lines hold this node. It is a link to those rule cards. "+3": closed children.
  const rulesOf = (d) => (d.data.line && d.data.type !== "BLOCK" ? rulesAt(d.data.line) : []);
  const ruleBadge = (d) => (rulesOf(d).length ? `R${rulesOf(d).length}` : "");
  const moreBadge = (d) => (d._children ? `+${d._children.length}` : "");
  const labelW = (d) => textWidth(label(d.data), 11, d.depth === 0 ? 600 : 400) * (d.data.type === "BRANCH" ? 1.04 : 1);
  const ruleW = (d) => (ruleBadge(d) ? 6 + textWidth(ruleBadge(d), 10, 600) : 0);
  const nodeW = (d) => 10 + labelW(d) + ruleW(d) + (moreBadge(d) ? 6 + textWidth(moreBadge(d), 10) : 0);

  function update() {
    tree(root);
    const nodes = root.descendants(), links = root.links();
    const colW = [];
    for (const d of nodes) colW[d.depth] = Math.max(colW[d.depth] || 0, nodeW(d));
    const colX = [0];
    for (let i = 1; i < colW.length; i++) colX[i] = colX[i - 1] + colW[i - 1] + 34;
    for (const d of nodes) d.y = colX[d.depth];
    linkG.selectAll("path").data(links, (d) => keyOf(d.target)).join("path")
      .attr("d", (l) => d3.linkHorizontal()({ source: [l.source.y + nodeW(l.source) + 4, l.source.x], target: [l.target.y - 7, l.target.x] }));
    const node = nodeG.selectAll("g.n").data(nodes, keyOf).join((enter) => {
      const e = enter.append("g").attr("class", "n").style("cursor", "pointer");
      e.append("path").attr("class", "glyph");
      e.append("text").attr("class", "lab").attr("dy", "0.32em").attr("font-size", 11);
      e.append("text").attr("class", "badge").attr("dy", "0.32em").attr("font-size", 10).attr("font-weight", 600);
      e.append("text").attr("class", "more").attr("dy", "0.32em").attr("font-size", 10);
      e.append("rect").attr("class", "hit").attr("fill", "transparent").attr("x", -8).attr("y", -9).attr("width", 220).attr("height", 18);
      // The badge has its own hit area, on top of the node's, so a click on "R2" opens the rules.
      e.append("rect").attr("class", "badge-hit").attr("fill", "transparent").attr("y", -8).attr("height", 16);
      return e;
    });
    node.attr("transform", (d) => `translate(${d.y},${d.x})`);
    node.select("path.glyph").attr("d", (d) => {
      const grp = GROUP[d.data.type];
      if (!grp) return d3.symbol(d3.symbolCircle, d.data.type === "BRANCH" ? 14 : 30)();
      return d3.symbol(SYMBOL[grp], 90)();
    }).attr("fill", (d) => {
      const grp = GROUP[d.data.type];
      if (d._children) return css("--surface-1");
      return grp ? css(GROUP_VAR[grp]) : css("--axis");
    }).attr("stroke", (d) => (GROUP[d.data.type] ? css(GROUP_VAR[GROUP[d.data.type]]) : css("--axis"))).attr("stroke-width", (d) => (d._children ? 2 : 1));
    node.select("text.lab").attr("x", 10).text((d) => label(d.data))
      .attr("class", (d) => `lab${d.depth === 0 ? " label-strong" : ""}`)
      .attr("font-style", (d) => (d.data.type === "BRANCH" ? "italic" : null));
    node.select("text.badge").attr("x", (d) => 16 + labelW(d)).attr("class", (d) => (ruleBadge(d) ? "badge badge-link" : "badge"))
      .attr("fill", css("--series-1")).text(ruleBadge);
    node.select("text.more").attr("x", (d) => 16 + labelW(d) + ruleW(d)).attr("fill", css("--text-muted")).text(moreBadge);
    node.select("rect.badge-hit").attr("x", (d) => 14 + labelW(d)).attr("width", (d) => (ruleBadge(d) ? ruleW(d) : 0))
      .style("cursor", "pointer").style("display", (d) => (ruleBadge(d) ? null : "none"))
      .on("mousemove", (ev, d) => tip.show(ev, `<b>Open ${rulesOf(d).length === 1 ? "this rule" : `these ${rulesOf(d).length} rules`}</b>` +
        rulesOf(d).map((r) => `${esc(r.id)}: ${esc(r.name)}`).join("<br>")))
      .on("mouseleave", () => tip.hide())
      .on("click", (ev, d) => { ev.stopPropagation(); tip.hide(); goTab("rules", { ids: rulesOf(d).map((r) => r.id).join(",") }); });
    node.select("rect.hit").attr("width", (d) => nodeW(d) + 12)
      .on("mousemove", (ev, d) => tip.show(ev, `<b>${esc(d.data.type === "BRANCH" ? "Branch: " + d.data.text : d.data.type)}</b>` +
        `<span class="cond">${esc(d.data.text || "").slice(0, 600)}</span><br><span class="muted">Line ${d.data.line}` +
        (rulesAt(d.data.line).length && d.depth ? `. Inside ${rulesAt(d.data.line).map((r) => r.id).join(", ")}` : "") + "</span>"))
      .on("mouseleave", () => tip.hide())
      .on("click", (ev, d) => {
        if (d.children) { d._children = d.children; d.children = null; }
        else if (d._children) { d.children = d._children; d._children = null; }
        if (d.data.line && d.depth) focusLines(d.data.line, d.data.end || d.data.line);
        update();
      });
  }
  update();

  // A rule card asked to show its lines: open the tree down to the first node inside the range, centre
  // it, ring it, and show the lines in the source.
  if (state.at) {
    const from = +state.at, to = +(state.atTo || state.at);
    const all = [];
    (function walk(d) { all.push(d); for (const c of d.children || d._children || []) walk(c); })(root);
    const target = all.find((d) => d.depth && d.data.line >= from && d.data.line <= to)
      || all.filter((d) => d.depth && d.data.line <= from).pop();
    if (target) {
      for (let a = target.parent; a; a = a.parent) if (a._children) { a.children = a._children; a._children = null; }
      update();
      const W = wrap.clientWidth;
      z.set(d3.zoomIdentity.translate(W / 2 - target.y, H / 2 - target.x));
      nodeG.selectAll("g.n").filter((d) => d === target).insert("circle", ":first-child")
        .attr("r", 11).attr("fill", "none").attr("stroke", css("--text-primary")).attr("stroke-width", 2);
      focusLines(from, to);
    }
  }

  // Conditions table.
  const conds = [];
  (function walk(n, depth) {
    if (n.type === "IF" || n.type === "CASE" || n.type === "WHILE" || n.type === "REPEAT" || ((n.type === "READ" || n.type === "READ EACH") && /WHERE/.test(n.text))) {
      conds.push({ n, depth });
    }
    for (const br of n.branches || []) {
      if (br.label.startsWith("ELSE IF")) conds.push({ n: { type: "ELSE IF", text: br.label.slice(5), line: br.line }, depth });
      for (const c of br.children) walk(c, depth + (n.type === "BLOCK" ? 0 : 1));
    }
  })(b.tree, 0);
  const kindOf = (c) => {
    const t = c.n.text.replace(/\s+/g, " ");
    if (/^(IF|ELSE IF)\s+EXITSTATE/.test(c.n.type + " " + t) || /^EXITSTATE/.test(t)) return "Exit-state check";
    // An import view attribute compared with an empty value: import[_view] entity attribute = 0 / SPACES / "".
    if (/^IF import\w* \S+ \S+ (=|<=) (0|SPACES|"")$/.test(`IF ${t}`.replace(/^IF IF /, "IF "))) return "Mandatory import check";
    if (/^IF COMMAND|^COMMAND/.test(t)) return "Command check";
    if (c.n.type.startsWith("READ")) return "Read selection";
    if (c.n.type === "CASE") return "Case selection";
    return "Business or flow condition";
  };
  const counts = d3.rollup(conds, (v) => v.length, kindOf);
  const condHead = el("h3", { style: "margin:18px 0 6px", id: "conditions" }, `Conditions (${conds.length}) `, pill("Pattern match", "The Kind column comes from text patterns, not from AI and not from a person."));
  body.append(condHead,
    el("p", { class: "secondary", style: "margin:0 0 6px" }, `This block has ${b.decisions} decision branches: the IF and ELSE branches and the CASE choices of these conditions. ` +
      "The Decisions count in the System Explorer is the number of branches."),
    el("p", { class: "secondary" }, [...counts].map(([k, v]) => `${k}: ${v}`).join(". "), ". ",
      el("span", { class: "muted" }, "The kinds come from simple text patterns. A mandatory import check is a candidate for the \"mandatory view checking\" group, not a business rule.")));
  const table = el("table", { class: "grid" }, el("thead", {}, el("tr", {}, ["Line", "Depth", "Kind", "Clauses", "Condition", "Rules"].map((h) => el("th", {}, h)))),
    el("tbody", {}, conds.map((c) => {
      const text = c.n.type.startsWith("READ") ? c.n.text.slice(c.n.text.indexOf("WHERE")) : c.n.text;
      const clauses = text.split(/\s(?:AND|OR)\s/).length;
      const rs = rulesAt(c.n.line).flatMap((r, i) => [i ? ", " : "", tabLink(r.id, "rules", { rule: r.id }, r.name)]);
      return el("tr", {}, el("td", {}, lineLink(c.n.line, c.n.end)), el("td", { class: "num" }, c.depth),
        el("td", {}, kindOf(c)), el("td", { class: "num" }, clauses), el("td", {}, condHTML(text)), el("td", {}, rs));
    })));
  body.append(table);
  if (state.focus === "conditions") body.scrollTop = condHead.offsetTop - 8;
}
function keyOf(d) { return `${d.data.type}:${d.data.line}:${d.data.text?.slice(0, 20)}:${d.parent ? keyOf(d.parent) : ""}`; }
function label(d) {
  const t = (d.text || "").split("\n")[0].replace(/\s+/g, " ").replace(/^\((No Distinct|Distinct)[^)]*\)\s*/, "");
  const s = d.type === "BRANCH" ? t : d.type === "BLOCK" ? t : t.startsWith(d.type) ? t : `${d.type} ${t}`;
  return s.length > 34 ? `${s.slice(0, 33)}…` : s;
}
function condHTML(text) {
  const span = el("span", { class: "cond" });
  span.innerHTML = esc(text).replace(/\b(AND|OR|NOT|WHERE|DESIRED|CURRENT|SOME|THAT)\b/g, '<span class="op">$1</span>');
  return span;
}

// Action block usage: callers on the left, called blocks on the right, with the line of each call.
function renderUsage() {
  const callers = d3.groups(b.usedBy, (u) => u.source).map(([id, v]) => ({ id, lines: v.map((x) => x.line).filter(Boolean) }));
  const callees = d3.groups(b.calls, (c) => c.target).map(([id, v]) => ({ id, name: v[0].name, lines: v.map((x) => x.line), via: [...new Set(v.map((x) => x.via))] }));
  callers.sort((x, y) => d3.ascending(byId.get(x.id)?.name, byId.get(y.id)?.name));
  callees.sort((x, y) => x.lines[0] - y.lines[0]);
  document.getElementById("legend").append(legendSwatches([["Action block", css("--series-1")], ["Screen", css("--series-2")], ["Batch job", css("--series-3")], ["No source in the slice", css("--neutral")]]));
  // Every width comes from the measured text: the caller column, the centre box and the called column.
  // The canvas grows (and the tab scrolls) when the names do not fit, so no text overlaps.
  const nameOf = (c) => fitText(byId.get(c.id)?.name || c.name || c.id, 340, 11);
  const linesOf = (c) => (c.lines.length ? `line ${c.lines.slice(0, 6).join(", ")}${c.lines.length > 6 ? ` +${c.lines.length - 6}` : ""}` : "outside the slice, no line");
  const itemW = (c) => Math.max(textWidth(nameOf(c), 11), textWidth(linesOf(c), 9.5));
  const leftW = d3.max(callers, itemW) || 0, rightW = d3.max(callees, itemW) || 0;
  const centre = fitText(b.name, 300, 13, 600), centreW = textWidth(centre, 13, 600) + 28;
  const span = 110, rowH = 32, n = Math.max(callers.length, callees.length, 1);
  const need = 16 + leftW + 18 + span + centreW + span + 18 + rightW + 16;
  const W = Math.max(body.clientWidth - 34, need), H = n * rowH + 60;
  const leftX = 16 + leftW, rightX = W - 16 - rightW, cx = (leftX + rightX) / 2;
  body.append(el("p", { class: "secondary", style: "margin-top:0" },
    `${callers.length} caller(s) and ${callees.length} called block(s). Click a name to open that block. Click a line to show the call in the source.`));
  // The diagram opens at full size, top left, in a frame. Scroll to zoom, drag to move, Fit to see all.
  const frame = el("div", { class: "zoom-frame", style: `height:${Math.min(H + 2, Math.round(innerHeight * 0.66))}px` });
  body.append(frame);
  const svgRoot = d3.select(frame).append("svg").attr("role", "img")
    .attr("aria-label", `${b.name}: ${callers.length} callers and ${callees.length} called blocks`);
  const svg = svgRoot.append("g");
  const z = zoomable(svgRoot, svg, { min: 0.05, max: 4, labelPx: 9.5 });
  document.getElementById("tab-filters").append(z.controls);
  const colourOf = (id) => {
    const nd = byId.get(id);
    if (!nd || !nd.hasCode) return css("--neutral");
    return css({ module: "--series-1", screen: "--series-2", job: "--series-3" }[nd.kind] || "--neutral");
  };
  const yL = (i) => 40 + (i + 0.5) * ((H - 60) / Math.max(callers.length, 1));
  const yR = (i) => 40 + (i + 0.5) * ((H - 60) / Math.max(callees.length, 1));
  const cy = H / 2;
  const link = d3.linkHorizontal();
  svg.append("text").attr("x", 16).attr("y", 20).attr("class", "label-strong").text("Called by");
  svg.append("text").attr("x", W - 16).attr("y", 20).attr("text-anchor", "end").attr("class", "label-strong").text("Calls");
  callers.forEach((c, i) => svg.append("path").attr("d", link({ source: [cx - centreW / 2, cy], target: [leftX + 18, yL(i)] }))
    .attr("fill", "none").attr("stroke", css("--axis")));
  callees.forEach((c, i) => svg.append("path").attr("d", link({ source: [cx + centreW / 2, cy], target: [rightX - 18, yR(i)] }))
    .attr("fill", "none").attr("stroke", css("--axis")));
  svg.append("rect").attr("x", cx - centreW / 2).attr("y", cy - 18).attr("width", centreW).attr("height", 36).attr("rx", 6)
    .attr("fill", css("--surface-2")).attr("stroke", css("--axis"));
  svg.append("text").attr("x", cx).attr("y", cy + 4).attr("text-anchor", "middle").attr("class", "label-strong").attr("font-size", 13).text(centre)
    .append("title").text(b.name);

  const item = (x, y, anchor, c) => {
    const g = svg.append("g").attr("transform", `translate(${x},${y})`);
    const id = c.id, nd = byId.get(id), full = nd?.name || c.name || id;
    g.append("circle").attr("r", 5).attr("cx", anchor === "end" ? 10 : -10).attr("cy", -4).attr("fill", colourOf(id));
    // The name sits above the row centre and the line list below it, with a clear gap between them.
    const t = g.append("text").attr("text-anchor", anchor).attr("dy", "-0.15em").attr("font-size", 11)
      .style("cursor", "pointer").attr("fill", css("--series-1")).text(nameOf(c))
      .on("click", () => (nd?.hasCode ? openBlock(id, "usage") : (location.href = systemLink(id))));
    t.append("title").text(`${nd?.business ? `${nd.business.businessName}: ` : ""}${full}${nd ? ` (${KIND_LABEL[nd.kind]})` : ""}`);
    const lt = g.append("text").attr("text-anchor", anchor).attr("dy", "1.4em").attr("font-size", 9.5);
    if (!c.lines.length) lt.attr("fill", css("--text-muted")).text(linesOf(c));
    c.lines.slice(0, 6).forEach((l, k) => {
      lt.append("tspan").attr("fill", css("--text-muted")).text(k ? ", " : "line ");
      lt.append("tspan").attr("fill", css("--series-1")).style("cursor", "pointer").text(l)
        // A callee's line is in this block. A caller's line is in the caller's own source, so it opens that block.
        .on("click", () => (anchor === "start" ? focusLines(l) : nd?.hasCode && openBlock(id, "logic", l)));
    });
    if (c.lines.length > 6) lt.append("tspan").attr("fill", css("--text-muted")).text(` +${c.lines.length - 6}`);
  };
  callers.forEach((c, i) => item(leftX, yL(i), "end", c));
  callees.forEach((c, i) => item(rightX, yR(i), "start", c));
  if (state.side === "calls") z.set(d3.zoomIdentity.translate(Math.min(0, frame.clientWidth - W), 0));
}

// Who reaches this block: go up over the calls and dispatches, at any depth, to the entry points, the screens
// (procedure steps), the batch jobs and the outside groups. Each end shows its number of steps and one shortest
// chain. An end stops the walk: a chain does not go through another entry point. The Outside groups and Plumbing
// choices are the same as on the Graph tab, and they are in the URL (outside=0, plumbing=1).
const REACH_KIND = { entry: "Entry point", screen: "Procedure step", job: "Batch job", outside: "Outside group", top: "No caller" };
const REACH_TITLE = { entry: "A block that the build marks as an entry point", screen: "A screen (procedure step)", job: "A batch job",
  outside: "A grey node for all the calls from another subsystem", top: "No block calls it with these choices. With Plumbing off, a framework caller is left out." };
function reachEnds(G) {
  const isEnd = (n) => n.entry || n.kind === "screen" || n.kind === "job" || G.isOutside(n);
  const allowed = (n) => (state.outside || !G.isOutside(n)) && (state.plumbing || !G.isPlumbing(n));
  const prev = new Map([[b.id, null]]), dist = new Map([[b.id, 0]]), ends = [];
  let q = [b.id];
  while (q.length) {
    const next = [];
    for (const id of q) {
      const n = G.byId.get(id);
      if (id !== b.id && isEnd(n)) { ends.push(id); continue; }
      const up = G.in(id).filter((e) => e.k === "call" || e.k === "dispatch").map((e) => e.s).filter((s) => allowed(G.byId.get(s)));
      // A block with no caller (with these choices) is the top of its chain.
      if (id !== b.id && !up.length) { ends.push(id); continue; }
      for (const m of up) if (!prev.has(m)) { prev.set(m, id); dist.set(m, dist.get(id) + 1); next.push(m); }
    }
    q = next;
  }
  const kindOf = (n) => (G.isOutside(n) ? "outside" : n.kind === "screen" || n.kind === "job" ? n.kind : n.entry ? "entry" : "top");
  return { reached: prev.size - 1, ends: ends.map((id) => {
    const chain = [];
    for (let x = id; x; x = prev.get(x)) chain.push(x);
    return { id, n: G.byId.get(id), kind: kindOf(G.byId.get(id)), steps: dist.get(id), chain };
  }).sort((x, y) => x.steps - y.steps || d3.ascending(x.n.name, y.n.name)) };
}
function renderReach() {
  const G = blockGraph();
  const { reached, ends } = reachEnds(G);
  const chk = (k, label, title) => el("label", { title }, el("input", { type: "checkbox", checked: state[k],
    onchange: (e) => { state[k] = e.target.checked; writeURL(false); renderTab(); } }), label);
  document.getElementById("tab-filters").append(
    chk("outside", "Outside groups", "On: a call from another subsystem (ext:AP, ext:NV …) ends a chain at its grey group node. Off: those calls are left out."),
    chk("plumbing", "Plumbing", "On: chains can go through the framework and view nodes. Off (the default): they are left out, as on the Graph tab."));
  const by = d3.rollup(ends, (v) => v.length, (x) => x.kind);
  const max = d3.max(ends, (x) => x.steps) || 0;
  const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;
  const parts = [["entry", "entry point", "entry points"], ["screen", "procedure step", "procedure steps"], ["job", "batch job", "batch jobs"],
    ["outside", "outside group", "outside groups"], ["top", "block with no caller", "blocks with no caller"]].filter(([k]) => by.get(k)).map(([k, one, many]) => plural(by.get(k), one, many));
  const choice = `Outside groups ${state.outside ? "on: they end a chain" : "off: left out"}. Plumbing ${state.plumbing ? "on: chains can go through it" : "off: left out"}.`;
  document.getElementById("legend").append(el("span", { class: "tb-count" }, `${parts.length ? parts.join(", ") : "Nothing reaches this block"}${ends.length ? `, at most ${plural(max, "step", "steps")}` : ""}`,
    infoIcon(`${choice} ${fmt(reached)} nodes are on the chains up from this block. A step is one call or one dispatch.`)));
  body.append(el("p", { class: "secondary", style: "margin-top:0" },
    `The entry points, procedure steps and batch jobs that reach this block over calls and dispatches, at any depth. A chain stops at the first of them. `,
    el("b", {}, choice), " Steps is the length of the shortest chain. ",
    tabLink("Show the direct callers", "usage", { side: "callers" }), "."));
  if (!ends.length) { body.append(el("p", { class: "muted" }, b.entry ? "This block is an entry point, and no other block calls it with these choices." : "No caller reaches this block with these choices.")); return; }
  const nodeLink = (n) => (n.hasCode ? el("a", { href: `code.html?slice=${encodeURIComponent(slice)}&block=${encodeURIComponent(n.id)}&tab=reach${state.outside ? "" : "&outside=0"}${state.plumbing ? "&plumbing=1" : ""}`, title: n.business?.businessName || KIND_LABEL[n.kind] }, n.name)
    : el("a", { href: systemLink(n.id), title: "Show in the System Explorer" }, n.name));
  const graphHref = (id) => urlFor({ ...CLEAR, tab: "graph", path: id, sel: id, dir: "callers", outside: state.outside, plumbing: state.plumbing }).href;
  body.append(el("table", { class: "grid" },
    el("thead", {}, el("tr", {}, el("th", {}, "Reached from"), el("th", {}, "Type"), el("th", { class: "num" }, "Steps"), el("th", {}, "One shortest chain, from the top down"), el("th", {}, ""))),
    el("tbody", {}, ends.map((x) => el("tr", {},
      el("td", {}, nodeLink(x.n), el("div", { class: "muted" }, domainById.get(x.n.domain)?.name || "")),
      el("td", { title: REACH_TITLE[x.kind], style: "white-space:nowrap" }, REACH_KIND[x.kind]),
      el("td", { class: "num" }, fmt(x.steps)),
      el("td", { class: "what" }, x.chain.flatMap((id, i) => [i ? el("span", { class: "muted" }, ", ") : "", id === b.id ? el("b", {}, b.name) : nodeLink(G.byId.get(id))])),
      el("td", {}, el("a", { href: graphHref(x.id), title: "Open the Graph tab with the shortest call path to this node" }, "Graph")))))));
}

// Entity usage: which entity types the block reads and changes, with the lines; then the declared views.
function renderEntities() {
  const OPS = ["READ", "READ EACH", "CREATE", "UPDATE", "DELETE", "ASSOCIATE", "DISASSOCIATE", "TRANSFER"];
  const used = OPS.filter((o) => b.entities.some((e) => e.op === o));
  const rows = d3.groups(b.entities, (e) => e.entity).sort((x, y) => d3.ascending(x[0], y[0]));
  document.getElementById("legend").append(legendSwatches([["Read", css("--series-3")], ["Change", css("--series-2")]]));
  if (state.attr) body.append(attrFocus());
  body.append(el("p", { class: "secondary", style: "margin-top:0" },
    `${rows.length} entity types, ${b.entities.length} entity actions. ASSOCIATE counts as a write here and in topology.json; the encyclopaedia graph does not count it. `,
    rows.length ? el("a", { href: erdLink(rows.map(([ent]) => ent)), title: "Attributes, keys, tables and relationships of these entity types" }, "Show these entity types in the ERD") : null));
  body.append(el("table", { class: "grid" },
    el("thead", {}, el("tr", {}, el("th", {}, "Entity type"), el("th", {}, "Designer description"), used.map((o) => el("th", {}, o)), el("th", { class: "num" }, "Readers in slice"), el("th", { class: "num" }, "Writers in slice"))),
    el("tbody", {}, rows.map(([ent, v]) => {
      const ds = byId.get(`ds:${ent}`);
      return el("tr", {},
        el("td", {}, el("a", { href: systemLink(`ds:${ent}`, "data") }, ent), " ", el("a", { href: erdLink([ent]), title: "Show this entity type and its neighbours in the ERD" }, "ERD")),
        el("td", { class: "what" }, ds?.designer?.entity ? [ds.designer.entity.split(/(?<=[.!?])\s/)[0], " ", pill("Designer text")] : "–"),
        used.map((o) => {
          const ls = v.filter((e) => e.op === o).map((e) => e.line);
          const mark = o.startsWith("READ") ? "--series-3" : "--series-2";
          return el("td", {}, ls.length ? [el("span", { class: "sw", style: `display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px;background:${css(mark)}` }),
            ...ls.flatMap((l, k) => [k ? ", " : "", lineLink(l)])] : "");
        }),
        el("td", { class: "num" }, fmt(ds?.readers)), el("td", { class: "num" }, fmt(ds?.writers)));
    }))));
  body.append(el("h3", { style: "margin:18px 0 6px" }, "Declared views"));
  for (const section of ["Imports", "Exports", "Entity Actions", "Locals"]) {
    const vs = b.views.filter((v) => v.section === section);
    if (!vs.length) continue;
    body.append(el("details", { open: section === "Imports" || section === "Entity Actions" ? true : null },
      el("summary", {}, `${section} (${vs.length} views)`),
      el("table", { class: "grid" }, el("tbody", {}, vs.map((v) => el("tr", {},
        el("td", {}, lineLink(v.line)), el("td", {}, `${v.type} view`), el("td", {}, v.view || "–"), el("td", {}, v.of),
        el("td", { class: "muted" }, v.type === "Entity" && usage ? v.attrs.flatMap((a, i) => [i ? ", " : "", attrLink(v.of, a.name)]) : v.attrs.map((a) => a.name).join(", "))))))));
  }
}
// An attribute of an entity view: a link to its uses in the slice, with the count in the tooltip.
function attrLink(of, name) {
  const key = `${of}.${name}`.toUpperCase(), [e, a] = key.split("."), c = usage.count(e, a);
  return tabLink(name, "entities", { attr: key }, `${key}: ${fmt(c.uses)} uses in ${fmt(c.blocks)} blocks of the slice. Click for the list.`);
}
// Entity usage, focus on one attribute (attr=ENTITY.ATTRIBUTE): its uses in this block, then in the slice.
function attrFocus() {
  const [e, a] = state.attr.split(".");
  const rows = usage ? usage.get(e, a || "") : [];
  const here = d3.sort(rows.filter((r) => r.block === b.id), (r) => r.line);
  return el("div", { class: "card attr-focus" },
    el("h3", { style: "margin:0 0 4px" }, `Where ${state.attr} is used`, " ",
      el("span", { style: "font-weight:normal" }, el("a", { href: erdLink([e]), title: "Show the entity type in the ERD" }, "ERD"), " · ",
        tabLink("Close", "entities", {}, "Close the attribute list"))),
    !usage ? el("p", { class: "muted" }, "No attribute usage data for this slice. Run build_erd_data.py.") : [
      el("p", { class: "secondary", style: "margin:0 0 6px" }, here.length
        ? `In this block: ${here.length} ${here.length === 1 ? "use" : "uses"}, in the first row. The references on the lines are marked in the source.`
        : "This block does not use it."),
      usageTable(rows, { slice, current: b.id, nameOf: (id) => byId.get(id)?.name || id, onLine: (l) => focusLines(l) }),
      el("p", { class: "provenance" }, `From the views and the source lines of the block files (build_attribute_usage.py, built ${usage.built.slice(0, 10)}). A READ or a USE counts each attribute of the view. The README lists the line forms that it covers.`)]);
}

// Developer comments: an extractive summary of the NOTE statements, the change history and every comment.
function renderComments() {
  const comments = b.notes.filter((x) => x.kind === "comment");
  const headings = b.notes.filter((x) => x.kind === "heading");
  const history = b.notes.filter((x) => x.kind === "history");
  const purpose = comments.find((c) => c.text.split(" ").length >= 6);
  body.append(el("p", { class: "secondary", style: "margin-top:0" },
    `${b.notes.length} NOTE statements: ${comments.length} comments, ${headings.length} section headings, ${history.length} change-history stamps. `,
    el("span", { class: "muted" }, "This summary is extracted from the code. No text is generated.")));
  if (purpose) body.append(el("div", { class: "card" }, el("h4", {}, "Purpose comment"), el("p", { style: "margin:0" }, purpose.text), lineLink(purpose.line)));

  const dated = history.filter((h) => h.date).map((h) => ({ ...h, d: new Date(h.date) })).filter((h) => !isNaN(h.d));
  if (dated.length) {
    body.append(el("h3", { style: "margin:14px 0 6px" }, `Change history (${dated.length} dated stamps)`));
    const W = Math.max(body.clientWidth - 40, 500), H = 70;
    const x = d3.scaleTime().domain(d3.extent(dated, (h) => h.d)).nice().range([20, W - 20]);
    const svg = d3.select(body).append("svg").attr("width", W).attr("height", H);
    svg.append("g").attr("transform", `translate(0,${H - 24})`).call(d3.axisBottom(x).ticks(Math.min(10, W / 90)))
      .call((g) => g.selectAll("line,path").attr("stroke", css("--axis")));
    svg.selectAll("circle").data(dated).join("circle").attr("cx", (h) => x(h.d)).attr("cy", H - 40).attr("r", 5)
      .attr("fill", css("--series-1")).attr("stroke", css("--surface-1")).attr("stroke-width", 2).style("cursor", "pointer")
      .on("mousemove", (ev, h) => tip.show(ev, `<b>${esc(h.change || "No change ID")}</b>${esc(h.date)}, release ${esc(h.release)} version ${esc(h.version)}<br><span class="muted">${esc(h.text.slice(0, 200))}</span>`))
      .on("mouseleave", () => tip.hide()).on("click", (ev, h) => focusLines(h.line));
  }
  body.append(el("h3", { style: "margin:14px 0 6px" }, `Comments (${comments.length})`),
    el("ul", { class: "links" }, comments.map((c) => el("li", {}, el("span", {}, c.text), el("span", { class: "n" }, lineLink(c.line))))));
  body.append(el("details", {}, el("summary", {}, `Section headings (${headings.length})`),
    el("ul", { class: "links" }, headings.map((c) => el("li", {}, el("span", { class: "secondary" }, c.text), el("span", { class: "n" }, lineLink(c.line)))))));
}

// Business rules: the rule cards whose source range is in this block.
// The lines of a rule that differ in production. zzz_ lines are named apart, because they are not a logic change.
function prodNote(r) {
  if (!prod || !["differs", "same-except-zzz"].includes(prod.status)) return null;
  const real = rangesOf(r).flatMap((g) => inRanges(prod.ranges, g.from, g.to));
  const zzz = rangesOf(r).flatMap((g) => inRanges(prod.zzzRanges, g.from, g.to));
  if (!real.length && !zzz.length) return null;
  return el("div", { class: "also" },
    real.length ? pill("Lines differ in production", `Development lines ${prodLines(real)} differ from PROD.`) : null,
    real.length ? ` ${differPhrase(real, "from the production copy.")} ` : "",
    zzz.length ? `${real.length ? "" : " "}${differPhrase(zzz, "only by a zzz_ prefix.")} ` : "",
    el("a", { href: prodUrl() + `#${(real[0] || zzz[0])[0]}`, target: "_blank", rel: "noopener" }, "Production copy"));
}

// The other blocks that a rule cites, with their business names. A block outside the slice is plain text.
function alsoCites(r) {
  const seen = new Set();
  const others = (sysRule.get(r.id)?.refs || []).filter((x) => x.block !== b.id && !seen.has(x.block) && seen.add(x.block));
  if (!others.length) return null;
  return el("div", { class: "also" }, "Also cites: ", others.flatMap((x, i) => {
    const n = byId.get(x.block), name = n?.business?.businessName || n?.name || x.block;
    const lines = x.from === x.to ? `line ${x.from}` : `lines ${x.from}–${x.to}`;
    const item = n?.hasCode
      ? el("a", { href: `code.html?slice=${encodeURIComponent(slice)}&block=${encodeURIComponent(x.block)}&tab=rules&rule=${encodeURIComponent(r.id)}`, title: n.name }, name)
      : el("span", { title: "This block is not in the slice" }, `${name} (outside this slice)`);
    return [i ? " · " : "", item, el("span", { class: "muted" }, ` ${lines}`)];
  }));
}

// The SME review of a rule: the verdict, its note, the open SME question and the suspected defect. The section
// is closed by default. Its summary names what is inside, so a reader knows whether to open it. The page is
// read-only: the section says so beside the verdict and gives the supported route (skills/review/SKILL.md).
function smeBlock(r, open) {
  const has = [r.smeQuestion ? "an SME question" : null, r.suspectedDefect ? "a suspected defect" : null].filter(Boolean);
  return el("details", { class: r.suspectedDefect ? "sect sme defect" : "sect sme", open: open ? true : null },
    el("summary", {}, el("b", {}, "SME review "), reviewPill(r.review, r.reviewNote),
      el("span", { class: "chip read-only", title: "This page cannot record a verdict. Open the section for the next step." }, "Read-only in this browser"),
      el("span", { class: "muted" }, has.length ? ` Has ${has.join(" and ")}.` : " No open question.")),
    el("p", { class: "muted" }, r.review
      ? `A review entry exists for this rule. ${REVIEW_PROVENANCE_NOTE} An entry of "not sure" or "wrong" is not an approval.`
      : "No SME has reviewed this rule yet. The rule card is AI output."),
    r.reviewNote ? el("p", {}, el("b", {}, "Review note: "), r.reviewNote) : null,
    r.smeQuestion ? el("div", { class: "flag" }, el("b", {}, "SME question: "), r.smeQuestion) : null,
    r.suspectedDefect ? el("div", { class: "flag defect" }, el("b", {}, "Suspected defect: "), r.suspectedDefect) : null,
    el("div", { class: "review-handoff", role: "note", "aria-label": "How to record a verdict" },
      el("p", {}, el("b", {}, "Read-only in this browser. "), "You cannot record a verdict on this page. ",
        "A person gives each verdict: Right, Wrong or not wanted, or Not sure. An AI suggestion is not a verdict."),
      el("p", {}, el("b", {}, "Next step: "), "ask the person who runs the SME review sessions (the review team) to review ",
        el("b", {}, r.id), " with you. They run the review skill of the ca-gen-explorer plugin in Claude Code: ",
        el("code", {}, `/ca-gen-explorer:review ${r.id}`), ". You give the verdict, they show you a dry run, and the verdict is recorded only after you say yes."),
      el("p", { class: "muted" }, "The reviewer must be in ", el("code", {}, "analysis/explorer/service/people.json"), " with the SME role. The verdict goes to ",
        el("code", {}, `analysis/${slice}/RULE_REVIEWS.json`), ". It shows here after the explorer data is built again.")));
}

// knowledge base answers that an AI judge linked to the rule and an AI critic checked (the link pass).
// No section: the job has not checked the rule. A checked rule with no link says so in one line.
const perJudge = (x) => (x.judges || []).some((j) => "quote" in j);
// The passage text with each quote marked. The match ignores case and white space, as the check in the link pass does.
function marked(text, quotes) {
  const res = quotes.map((q) => q.trim().replace(/[.…\s]+$/, "")).filter((q) => q.length > 3)
    .map((q) => q.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"));
  if (!res.length) return text;
  const parts = text.split(new RegExp(`(${res.join("|")})`, "gi"));
  return parts.map((s, i) => (i % 2 ? el("mark", {}, s) : s));
}

// The two link sources of a rule card: knowledge base answers and legislation (the link pass --source).
const LINK_SOURCES = {
  kbase: { key: "knowledge", general: "kbGeneral", title: "Knowledge base", one: "answer", many: "answers", cls: "kb",
    none: "no knowledge base answer matches this rule", item: "knowledge base answer", pills: ["AI linked", "Not reviewed"],
    generalTitle: "General knowledge base context (knowledge base)", index: "knowledge" },
  legislation: { key: "legislation", general: "legGeneral", title: "Legislation", one: "provision", many: "provisions", cls: "kb leg",
    none: "no provision matches this rule", item: "Provision", pills: ["AI linked", "Not reviewed", "Not legal advice"],
    generalTitle: "General legislation context", index: "legislation" },
};
const BRANCH_LABEL = { fullText: "full text", vector: "vector", viaKbase: "the knowledge base links of the rule" };

// A legislation link from legislation_map.py (version 3): the legislation rule card (LRULE-NNN), the link type, the
// "why it applies" sentence, the critic verdict and the clauses that the clause depends on. Older links have none.
const CRITIC_LABEL = { upheld: "The critic did not refute this link.", refuted: "The critic refuted this link.",
  blocked: "The critic gave no verdict (the Bedrock guardrail stopped it)." };
function lawMapDetail(x) {
  if (!x.linkType) return null;
  const lr = x.lruleText || {};
  return el("div", { class: "kb-map" },
    el("div", { class: "secondary" }, el("b", {}, `${x.answerId}: `), lr.plainEnglish || "",
      " ", el("a", { href: `legislation.html?slice=${encodeURIComponent(slice)}&lrule=${encodeURIComponent(x.answerId)}` }, "Open the legislation rule")),
    el("div", {}, el("span", { class: "chip" }, x.linkType), " ", el("b", {}, "Why it applies: "), x.why || "",
      x.ruleCondition ? el("span", { class: "muted" }, ` (rule: ${x.ruleCondition} · clause: ${x.clauseElement})`) : null),
    x.refutedRelation ? el("div", { class: "secondary" }, `The judges said "${KB_RELATION[x.refutedRelation] || x.refutedRelation}". `,
      x.incomplete ? "The link has no complete reason, so it shows as context only." : "The critic refuted it, so it shows as context only.") : null,
    x.critic ? el("div", { class: "secondary" }, el("b", {}, "Critic: "), CRITIC_LABEL[x.critic.verdict] || x.critic.verdict, " ",
      x.critic.ground && x.critic.ground !== "none" ? `Ground: ${x.critic.ground}. ` : "", x.critic.reason || "") : null,
    x.dependsOn?.length ? el("details", { class: "kb-deps" },
      el("summary", { class: "muted" }, `Depends on ${x.dependsOn.length} ${x.dependsOn.length === 1 ? "clause" : "clauses"} (a dependency, not a legal basis)`),
      el("ul", {}, x.dependsOn.map((d) => el("li", {}, el("span", { class: "chip" }, d.type), " ",
        el("a", { href: d.url, target: "_blank", rel: "noopener" }, `${d.label}`),
        d.lruleIds?.length ? el("span", { class: "muted" }, ` (${d.lruleIds.join(", ")})`) : null,
        el("span", { class: "muted" }, ` · ${d.origin}`), el("blockquote", {}, d.quote))))) : null);
}

function knowledgeBlock(r, open, src = LINK_SOURCES.kbase) {
  const k = r[src.key];
  if (!k) return null;
  const when = k.at.slice(0, 10);
  const general = k.general || [];
  const generalNote = general.length ? el("p", { class: "muted" }, `Also linked: ${general.length} general ${general.length === 1 ? src.one : src.many} `,
    `(${general.map((g) => g.title).join("; ")}). They link to many rules in many domains, so they are listed once, in the block summary.`) : null;
  // Candidates that the Bedrock guardrail stopped (the link pass, leftOut). No judge read them.
  const leftOut = k.leftOut || [];
  const leftOutNote = leftOut.length ? el("div", { class: "kb-left-out" },
    el("p", {}, el("b", {}, "Left out by the guardrail. "),
      `The Bedrock guardrail stopped ${leftOut.length === 1 ? `this ${src.one}` : `these ${leftOut.length} ${src.many}`}, so no AI judge read ${leftOut.length === 1 ? "it" : "them"}. An SME must check ${leftOut.length === 1 ? "it" : "them"}.`),
    el("ul", {}, leftOut.map((x) => el("li", {},
      el("a", { href: x.url, target: "_blank", rel: "noopener", title: `${src.item} ${x.answerId}` }, `${x.title}`),
      el("span", { class: "muted" }, ` ${x.ref.toLowerCase().replace(/_/g, " ")}`))))) : null;
  if (!k.links.length) {
    const line = general.length
      ? el("p", { class: "kb-none muted" }, `${src.title}: only general ${src.many} link to this rule (${general.length}). They are listed once, in the block summary (checked ${when}).`)
      : el("p", { class: "kb-none muted" }, `${src.title}: ${src.none} (checked ${when}).`);
    return leftOutNote ? [line, leftOutNote] : line;
  }
  // Agreed links first. A split link (the two AI judges disagree) is listed apart, for an SME to decide.
  const agreed = k.links.filter((x) => x.agreed !== false), split = k.links.filter((x) => x.agreed === false);
  const count = (rel) => agreed.filter((x) => x.relation === rel).length;
  const parts = [["supports", "support the rule", "supports the rule"], ["conflicts", "may conflict", "may conflict"], ["context", "give context", "gives context"]]
    .map(([rel, many, one]) => [count(rel), many, one]).filter(([n]) => n).map(([n, many, one]) => `${n} ${n === 1 ? one : many}`);
  if (split.length) parts.push(`${split.length} where the AI judges disagree`);
  if (general.length) parts.push(`${general.length} general, in the block summary`);
  if (leftOut.length) parts.push(`${leftOut.length} left out by the guardrail`);
  const ranks = (x) => Object.entries(x.ranks || {}).map(([b, n]) => `${BRANCH_LABEL[b] || b} #${n}`).join(", ");
  const item = (x) => el("li", { class: `kb-${x.relation}${x.agreed === false ? " split" : ""}` },
    el("span", { class: "chip" }, KB_RELATION[x.relation]), voteChips(x), " ",
    el("a", { href: x.url, target: "_blank", rel: "noopener", title: `${src.item} ${x.answerId}` }, `${x.title}`),
    el("span", { class: "muted" }, ` ${x.ref.toLowerCase().replace(/_/g, " ")}` + (x.version ? ` · version ${x.version}` : "")
      + (ranks(x) ? ` · found by ${ranks(x)}` : "")),
    lawMapDetail(x),
    // Links from before 28 October 2026 (second run) have one quote for the link; newer links have one per judge.
    perJudge(x) ? null : x.quote ? el("blockquote", {}, x.quote) : null,
    (x.judges || []).map((j) => el("div", { class: "kb-judge" },
      el("div", { class: "secondary" }, el("b", {}, `${j.label}: `),
        `${KB_RELATION[j.relation] || "No link"}${j.confidence && j.relation !== "none" ? `, ${j.confidence} confidence` : ""}. `,
        j.quoteFound === false ? `Its quote is not in the ${src.one}, so it counts as no link. ` : "", j.reason),
      perJudge(x) && j.quote ? el("blockquote", {}, j.quote) : null)),
    x.passages?.length ? el("details", { class: "kb-passage" },
      el("summary", { class: "muted" }, x.passages.length === 1 ? "Show the passage that holds the quotes" : `Show the ${x.passages.length} passages that hold the quotes`),
      x.passages.map((p) => el("p", {}, el("span", { class: "muted" }, src.key === "knowledge" ? `Chunk ${p.no}: ` : `${p.no}: `),
        marked(p.text, (x.judges || []).map((j) => j.quote).filter(Boolean))))) : null);
  return el("details", { class: count("conflicts") || split.some((x) => x.relation === "conflicts") ? `sect ${src.cls} conflicts` : `sect ${src.cls}`, open: open ? true : null },
    el("summary", {}, el("b", {}, `${src.title} `), src.pills.map((p) => pill(p)),
      el("span", { class: "muted" }, ` ${k.links.length} ${k.links.length === 1 ? src.one : src.many}: ${parts.join(", ")}.`)),
    el("p", { class: "muted" }, el("b", {}, `${LINK_STATUS_NOTE} `), `Checked ${when}. Two AI judges read each ${src.one} through two lenses, and neither sees the other. `,
      "When they differ, a third judge (change impact) votes, and 2 of 3 decide. A single conflict vote always stays. ",
      src.key === "knowledge" ? "The links work only on the corporate network." : "The links open the current version on the legislation website."),
    generalNote,
    leftOutNote,
    k.relatedThrough?.length ? el("p", { class: "muted kb-related" }, el("b", {}, "Related through a called block (not a legal basis): "),
      k.relatedThrough.map((x, i) => [i ? "; " : "", `${x.rule}: `,
        el("a", { href: x.url, target: "_blank", rel: "noopener" }, x.title)])) : null,
    agreed.length ? el("ul", {}, agreed.map(item)) : null,
    split.length ? [el("p", { class: "kb-split-head" }, el("b", {}, "The AI judges disagree. "), `An SME decides if these ${src.many} apply.`),
      el("ul", {}, split.map(item))] : null);
}

function renderRules() {
  const f = document.getElementById("tab-filters");
  const set = (k, v) => { state[k] = v; state.rule = ""; writeURL(false); renderTab(); };
  const select = (k, label, opts) => el("label", {}, `${label} `, el("select", { onchange: (e) => set(k, e.target.value) },
    opts.map(([v, t]) => el("option", { value: v, selected: state[k] === v ? true : null }, t))));
  const check = (k, label) => el("label", {}, el("input", { type: "checkbox", checked: state[k], onchange: (e) => set(k, e.target.checked) }), label);
  f.append(select("category", "Category", [["", "All"], ...CATEGORIES.map((c) => [c, c])]), " ",
    select("priority", "Priority", [["", "All"], ["P0", "P0"], ["P1", "P1"], ["P2", "P2"]]), " ",
    select("review", "Review", [["", "All"], ["none", "Not reviewed"], ["any", "Has an SME review entry"]]), " ",
    check("sme", "Has an SME question"), " ", check("defect", "Suspected defect"));
  const counts = d3.rollup(b.rules, (v) => v.length, (r) => r.category);
  document.getElementById("legend").append(legendSwatches(CATEGORIES.filter((c) => counts.get(c)).map((c) => [`${c} ${counts.get(c)}`, css(CATEGORY_VAR[c])])));
  const keep = (r) => (!state.category || r.category === state.category) && (!state.priority || r.priority === state.priority)
    && (!state.review || (state.review === "none" ? !r.review : !!r.review)) && (!state.sme || r.smeQuestion) && (!state.defect || r.suspectedDefect)
    && (!state.ids || state.ids.split(",").includes(r.id));
  const rules = b.rules.filter(keep).sort((x, y) => (y.primary - x.primary) || x.from - y.from || d3.ascending(x.id, y.id));
  const main = b.rules.filter((r) => r.primary).length, related = b.rules.length - main;
  body.append(el("p", { class: "secondary", style: "margin-top:0" },
    `${main} ${main === 1 ? "rule cites" : "rules cite"} this block first (main source)${related ? `, and ${related} more ${related === 1 ? "cites" : "cite"} it as a related source` : ""}. ` +
    (rules.length === b.rules.length ? "All are shown." : (() => {
      const m = rules.filter((r) => r.primary).length;
      return `The filters show ${rules.length} of ${b.rules.length}: ${m} main source${rules.length - m ? `, ${rules.length - m} related` : ""}.`;
    })()),
    " Main-source rules come first. Click the lines to show them in the source."));
  body.append(el("p", { class: "notice review-readonly" }, el("b", {}, "Read-only in this browser. "),
    "AI extracted these rule cards. Each card shows its own SME review state; \"Not reviewed\" means no SME has given a verdict. ",
    "To record a verdict, open \"SME review\" on a card for the next step."));
  if (state.ids) {
    body.append(el("p", { class: "notice" }, `The rules at one place in the logic tree: ${state.ids.split(",").join(", ")}. `,
      tabLink("Show all rules", "rules")));
  }
  if (!rules.length) { body.append(el("p", { class: "secondary" }, b.rules.length ? "No rule matches the filters." : "No rule card has a source range in this block.")); return; }
  let focusCard = null;
  for (const r of rules) {
    const ranges = rangesOf(r);
    const card = el("div", { class: "card", id: r.id, style: `border-left:4px solid ${css(CATEGORY_VAR[r.category])}` },
      el("h4", {}, el("a", { href: urlFor({ rule: r.id }).href, title: "A link to this rule card",
        onclick: (e) => { e.preventDefault(); state.rule = r.id; writeURL(true); renderTab(); } }, r.id), `: ${r.name}`),
      el("div", {}, el("span", { class: "chip" }, r.category), el("span", { class: r.priority === "P0" ? "chip p0" : "chip" }, r.priority),
        el("span", { class: "chip" }, `Confidence: ${r.confidence.split(" ")[0]}`),
        pill("AI extracted"), reviewPill(r.review, r.reviewNote),
        el("span", { class: "chip" }, r.primary ? "Main source" : "Related source"), " ",
        ranges.map((g, i) => [i ? " · " : "", g.primary || ranges.length === 1 ? "" : "related ", lineLink(g.from, g.to), " ", grokLink(g.from, g.to)]),
        " · ", tabLink("Show in the logic tree", "logic", { at: String(r.from), atTo: String(r.to) }, "Open the logic tree at these lines")),
      prodNote(r),
      alsoCites(r),
      el("p", { style: "margin:6px 0 0" }, r.plainEnglish),
      ruleClauses(r),
      testedHere(r),
      smeBlock(r, r.id === state.rule),
      knowledgeBlock(r, r.id === state.rule),
      knowledgeBlock(r, r.id === state.rule, LINK_SOURCES.legislation),
      el("details", {}, el("summary", { class: "muted" }, "Parameters, edge cases and source"),
        el("p", {}, el("b", {}, "Parameters: "), r.parameters || "–"), el("p", {}, el("b", {}, "Edge cases: "), r.edgeCases || "–"),
        el("p", { class: "muted" }, r.source)));
    if (r.id === state.rule) { card.classList.add("focus"); focusCard = card; }
    body.append(card);
  }
  if (focusCard) {
    body.scrollTop = focusCard.offsetTop - 8;
    const r = b.rules.find((x) => x.id === state.rule);
    focusLines(r.from, r.to);
  } else if (state.rule) {
    body.prepend(el("p", { class: "flag" }, `${state.rule} is not in the filtered list.`));
  }
}

// The attributes that the lines of a rule test, and the number of other blocks that test them.
function testedHere(r) {
  const ranges = rangesOf(r);
  const keys = [...new Set(myUses.filter((u) => u.kind === "test" && ranges.some((g) => u.line >= g.from && u.line <= g.to)).map((u) => `${u.ent}.${u.attr}`))].sort();
  if (!keys.length) return null;
  return el("p", { class: "secondary", style: "margin:6px 0 0" }, "Tests ", keys.flatMap((k, i) => {
    const [e, a] = k.split(".");
    const n = new Set(usage.get(e, a).filter((x) => x.kind === "test" && x.block !== b.id).map((x) => x.block)).size;
    return [i ? "; " : "", tabLink(k, "entities", { attr: k }, "Show where this attribute is used in the slice"),
      el("span", { class: "muted" }, n ? `: also tested in ${fmt(n)} ${n === 1 ? "block" : "blocks"}` : ": tested in no other block")];
  }), ".");
}

// Graph: a Bloom-style view of the slice graph around this block, drawn with NVL (vendor/nvl.min.js). All data is
// in system.json, so an expand needs no build and no call to Neo4j. The view is a function of the URL state:
// the seed (depth and direction from this block), the expanded nodes, the path and the flow, less the hidden
// nodes and the filters. An expand, a hide and a path add a history entry, so Back steps back through them.
const GRAPH_LIMIT = 300;
let graphView = null;
let sliceG = null;
// The USING view calls of this block are in its block file, not in system.json. Add them, so the counts are
// the same as in the Usage tab.
const blockGraph = () => (sliceG ||= sliceGraph(sys, [...b.calls.map((c) => ({ s: b.id, t: c.target, k: "call" })), ...b.usedBy.map((u) => ({ s: u.source, t: b.id, k: "call" }))]));
function loadGraphLibrary() {
  body.replaceChildren(el("p", { class: "muted" }, "Loading the graph library."));
  const script = el("script", { src: "vendor/nvl.min.js" });
  script.onload = renderTab;
  script.onerror = () => body.replaceChildren(el("div", { class: "empty" },
    el("p", {}, "The Graph view needs the Neo4j Visualization Library. This repository does not include it, because its licence allows use only with Neo4j Aura."),
    el("p", {}, "To use the view, get the library under its own licence and save the browser build as vendor/nvl.min.js. Every other view works without it.")));
  document.head.append(script);
}

function renderGraph() {
  if (!window.NVLib) { loadGraphLibrary(); return; }
  const G = blockGraph();
  const list = (k) => (state[k] ? state[k].split(",").filter(Boolean) : []);
  const setList = (k, ids) => { state[k] = [...new Set(ids)].join(","); };
  const callLines = d3.group(b.calls, (c) => c.target);
  const nodeName = (n) => (state.names === "business" && n.business?.businessName) || n.name.replace(/ \(client layer\)$/, " ·TC");
  const usage = { callers: new Set(b.usedBy.map((u) => u.source)).size, calls: new Set(b.calls.map((c) => c.target)).size };
  const flowOf = () => (state.flow !== "" ? sys.flows[+state.flow] : null);

  // ------------------------------------------------ the node set
  const kinds = () => new Set(["call", "dispatch", ...(state.data ? ["read", "write"] : [])]);
  const allowed = (id) => {
    const n = G.byId.get(id);
    if (!n) return false;
    if (id === b.id) return true;
    if (list("hide").includes(id)) return false;
    if (!state.outside && G.isOutside(n)) return false;
    if (!state.plumbing && G.isPlumbing(n)) return false;
    if (!state.data && n.kind === "datastore") return false;
    return true;
  };
  // The neighbours of a node in a direction. A block's reads and writes count as "calls" (out of the block),
  // and with "callers" they still show when Show data is on: they are the data of the block, not a caller.
  const neighbours = (id, dir) => {
    const k = kinds(), res = [];
    for (const e of G.out(id)) if (k.has(e.k) && (dir !== "callers" || e.k === "read" || e.k === "write")) res.push(e.t);
    if (dir !== "calls") for (const e of G.in(id)) if (k.has(e.k)) res.push(e.s);
    return res;
  };
  function nodeSet(open = list("open")) {
    const seen = new Set([b.id]);
    const cut = new Set();
    let frontier = [b.id];
    for (let d = 0; d < state.depth; d++) {
      const next = [];
      for (const id of frontier) for (const m of neighbours(id, state.dir)) {
        if (seen.has(m) || !allowed(m)) continue;
        if (seen.size >= GRAPH_LIMIT) { cut.add(m); continue; }
        seen.add(m); next.push(m);
      }
      frontier = next;
    }
    // An expand adds every caller and every called block of the node. The user agreed to go over the limit.
    for (const id of open) if (seen.has(id)) for (const m of neighbours(id, "both")) if (allowed(m)) seen.add(m);
    for (const id of pathIds()) seen.add(id);
    const flow = flowOf();
    if (flow) for (const st of flow.steps) for (const id of st.nodes) if (G.byId.has(id) && !list("hide").includes(id)) seen.add(id);
    for (const id of seen) cut.delete(id);
    return { ids: seen, cut: cut.size };
  }

  // ------------------------------------------------ shortest path
  // Breadth-first over calls and dispatches from this block to the target (a read or a write can be the last
  // step to a data store). If the target does not reach from here, look the other way: the target calls down to
  // this block. With Direction "callers" (the Graph link of "Who reaches this block"), look up first. Plumbing is
  // left out of a path unless Plumbing is on: every block reaches the framework. An outside group is a group of
  // blocks, not one block, so it can only be the last step; with Outside groups off, it is left out. These are the
  // rules of "Who reaches this block" (reachEnds), so the path to a caller agrees with the chain on that tab.
  let pathCache = null;
  function findPath(target) {
    const step = (id, fwd) => (fwd ? G.out(id).map((e) => [e.t, e.k]) : G.in(id).map((e) => [e.s, e.k]));
    for (const fwd of state.dir === "callers" ? [false, true] : [true, false]) {
      const prev = new Map([[b.id, null]]);
      let q = [b.id];
      while (q.length && !prev.has(target)) {
        const next = [];
        for (const id of q) for (const [m, k] of step(id, fwd)) {
          if (prev.has(m)) continue;
          if ((k === "read" || k === "write") && m !== target) continue;
          if (m !== target && !state.plumbing && G.isPlumbing(G.byId.get(m))) continue;
          if (G.isOutside(G.byId.get(m)) && (m !== target || !state.outside)) continue;
          prev.set(m, id); next.push(m);
        }
        q = next;
      }
      if (prev.has(target)) {
        const p = [];
        for (let x = target; x; x = prev.get(x)) p.unshift(x);
        return { ids: p, fwd };
      }
    }
    return { ids: [], fwd: true };
  }
  function pathIds() {
    if (!state.path || !G.byId.has(state.path)) return [];
    const key = `${state.path}|${state.plumbing}|${state.outside}|${state.dir}`;
    if (pathCache?.key !== key) pathCache = { key, ...findPath(state.path) };
    return pathCache.ids;
  }

  // ------------------------------------------------ controls (subnav-design.md)
  // The toolbar has the Filters button, Path to, Layout, the counts, the chips and the actions. The view panel has
  // the scope filters, the captions and the flows. Each control shows the state, also after Back.
  const inputs = {}, segs = {}, rows = {};
  const change = (k, v) => { state[k] = v; writeURL(false); view.update(); };
  const sel = (k, opts) => (inputs[k] = el("select", { "aria-label": k, onchange: (e) => change(k, k === "depth" ? +e.target.value : e.target.value) },
    opts.map(([v, t]) => el("option", { value: v, selected: String(state[k]) === String(v) ? true : null }, t))));
  const chk = (k) => (inputs[k] = el("input", { type: "checkbox", checked: state[k], onchange: (e) => change(k, e.target.checked) }));
  const seg = (k, opts, label) => (segs[k] = segmented(opts, state[k], (v) => change(k, v), label)).el;
  const pathIn = el("input", { type: "search", list: "graph-targets", placeholder: "Path to… a block or data store", "aria-label": "Path to a block or data store", style: "width:15em" });
  pathIn.value = state.path;
  pathIn.addEventListener("change", () => {
    const v = pathIn.value.trim();
    if (v && !G.byId.has(v)) { pathIn.setCustomValidity("Pick a name from the list"); pathIn.reportValidity(); return; }
    pathIn.setCustomValidity(""); state.path = v; if (v) state.sel = v; writeURL(true); view.update();
  });
  const targets = el("datalist", { id: "graph-targets" }, sys.nodes.filter((n) => n.id !== b.id).sort((x, y) => d3.ascending(x.name, y.name))
    .map((n) => el("option", { value: n.id }, n.business?.businessName ? `${n.business.businessName} · ${n.name}` : n.name)));
  const button = (text, title, onclick) => el("button", { type: "button", title, onclick }, text);
  const panel = viewPanel({ id: "code.graph", tabs: [["filters", "Filters"], ["flow", "Flow"]], onToggle: () => setTimeout(() => view.fit(), 50) });
  // The filters of the panel and their defaults. The badge on the Filters button counts the ones that differ.
  const FILTERS = ["depth", "dir", "data", "outside", "plumbing", "names", "flow"];
  panel.pane("filters").append(
    ...vpGroup("Scope",
      rows.depth = vpRow("Depth", sel("depth", [[1, "1"], [2, "2"], [3, "3"]]), { hint: "Steps from this block" }),
      rows.dir = vpRow("Direction", seg("dir", [["both", "Both"], ["callers", "Callers"], ["calls", "Calls"]], "Direction"), { stack: true })),
    ...vpGroup("Include",
      rows.data = vpRow("Data stores", chk("data"), { check: true, hint: "What the blocks read and write" }),
      rows.outside = vpRow("Outside groups", chk("outside"), { check: true, hint: "One grey node for each other subsystem (ext:AP, ext:NV …)" }),
      rows.plumbing = vpRow("Plumbing", chk("plumbing"), { check: true, hint: "The framework and view nodes. They call or are called by most blocks." })),
    ...vpGroup("Display",
      rows.names = vpRow("Captions", seg("names", [["code", "Code name"], ["business", "Business name"]], "Captions"), { stack: true })),
    el("p", { class: "vp-reset" }, el("button", { type: "button", class: "link", title: "Set the filters and the flow to the default. The expanded and hidden nodes stay.",
      onclick: () => { for (const k of FILTERS) state[k] = GRAPH_CLEAR[k]; writeURL(true); view.update(); } }, "Reset the filters")));
  const pickFlow = (v) => { state.flow = v; writeURL(true); view.update(); };
  const renderFlows = () => panel.pane("flow").replaceChildren(...flowButtons(sys.flows, state.flow, pickFlow, (id) => G.byId.get(id)?.name || id));
  const count = el("span", { class: "tb-count" });
  const chips = el("span", { style: "display:contents" });
  const bar = el("div", { class: "toolbar", role: "toolbar", "aria-label": "Graph" },
    panel.button, pathIn, targets,
    seg("layout", [["force", "Force", "Force-directed layout"], ["hier", "Hierarchical", "Hierarchical layout, from left to right"]], "Layout"),
    el("span", { class: "spacer" }), count, chips,
    el("span", { class: "zoom-ctl", role: "group", "aria-label": "Graph view" },
      button("Fit", "Fit the graph in the frame", () => view.fit()),
      button("Reset", "Back to the first view of this block", () => goTab("graph"))),
    moreMenu([["Export PNG", "Save the graph as a PNG file", () => nvl.saveToFile({ filename: `${b.name}-graph.png` })],
      ["Copy the link to this view", "Copy the URL of this graph, with its filters, expands and hides", () => navigator.clipboard?.writeText(location.href)]]));
  const key = keyOverlay("code.graph", legendSwatches([["Action block", css(NODE_VAR.module)], ["Screen", css(NODE_VAR.screen)], ["Batch job", css(NODE_VAR.job)],
    ["Data store", css(NODE_VAR.datastore)], ["Outside group or no source", css(NODE_VAR.outside)]]),
    el("div", { class: "legend" }, el("span", {}, el("span", { class: "gkey p0" }), "P0 rules"), el("span", {}, el("span", { class: "gkey sme" }, "?"), "SME question"),
      el("span", {}, el("span", { class: "gkey dead" }), "Dead-end candidate"), el("span", {}, "Dispatch: grey line with the caption \"dispatch\"")));

  // ------------------------------------------------ frame and side panel
  const frame = el("div", { class: "zoom-frame graph-frame", tabindex: "0", "aria-label": `Graph around ${b.name}` });
  const side = el("aside", { class: "graph-side" });
  // NVL sets its own element to 100% of the parent, so it gets an inner element and the frame keeps the size.
  const canvasEl = el("div", { class: "graph-canvas" });
  frame.append(canvasEl, key.el);
  body.classList.add("flush", "graph-body");
  body.append(bar, el("div", { class: "view-work" }, panel.el, frame, side));
  const HELP = "Click a node for its details. Double-click to expand it. Right-click or Delete hides it. Drag a node to move it, scroll to zoom.";
  frame.addEventListener("contextmenu", (e) => e.preventDefault());
  frame.addEventListener("keydown", (e) => { if ((e.key === "Delete" || e.key === "Backspace") && state.sel) { e.preventDefault(); hide(state.sel); } });

  const { NVL, ZoomInteraction, PanInteraction, DragNodeInteraction, ClickInteraction, HoverInteraction } = window.NVLib;
  const layoutName = () => (state.layout === "hier" ? "hierarchical" : "forceDirected");
  const layoutOpts = () => (state.layout === "hier" ? { direction: "right", packing: "stack" } : {});
  let fitted = false;
  // Telemetry is off: the page makes no request outside this origin. The layout workers of NVL need a module
  // URL that a bundled script does not have, so NVL runs the layout on the page (disableWebWorkers).
  const nvl = new NVL(canvasEl, [], [], {
    disableTelemetry: true, disableWebWorkers: true, renderer: "canvas", initialZoom: 1, minZoom: 0.05, maxZoom: 6,
    layout: layoutName(), layoutOptions: layoutOpts(),
    styling: { selectedBorderColor: css("--text-primary"), defaultRelationshipColor: css("--axis") },
  }, { onLayoutDone: () => { if (!fitted) { fitted = true; view.fit(); } }, onError: (err) => console.error("NVL", err) });
  const click = new ClickInteraction(nvl), hover = new HoverInteraction(nvl);
  const handlers = [new ZoomInteraction(nvl), new PanInteraction(nvl), new DragNodeInteraction(nvl), click, hover];
  click.updateCallback("onNodeClick", (n) => { state.sel = n.id; writeURL(false); view.update(); frame.focus(); });
  click.updateCallback("onNodeDoubleClick", (n) => expand(n.id));
  click.updateCallback("onNodeRightClick", (n) => hide(n.id));
  click.updateCallback("onCanvasClick", () => { if (state.sel) { state.sel = ""; writeURL(false); view.update(); } });
  hover.updateCallback("onHover", (x, hits, ev) => {
    const n = x && !("from" in x) && G.byId.get(x.id);
    if (!n) { tip.hide(); return; }
    tip.show(ev, `<b>${esc(n.business?.businessName || n.name)}</b>${n.business ? `<span class="code-name">${esc(n.name)}</span><br>` : ""}` +
      `<span class="muted">${esc(G.isOutside(n) ? "Outside group" : KIND_LABEL[n.kind] || n.kind)}${n.hasCode ? ` · ${fmt(n.loc)} lines` : ""}${n.rules?.total ? ` · ${n.rules.total} rules` : ""}</span>`);
  });
  frame.addEventListener("mouseleave", () => tip.hide());

  let note = "";
  function expand(id) {
    const open = list("open");
    if (open.includes(id)) return;
    const now = nodeSet().ids.size, then = nodeSet([...open, id]).ids.size;
    const name = G.byId.get(id)?.name || id;
    if (then === now) { note = `${name} adds no new node with these filters.`; view.update(); return; }
    if (then > GRAPH_LIMIT && !confirm(`Expanding ${name} adds ${then - now} nodes. The graph would have ${then} nodes, over the limit of ${GRAPH_LIMIT}. Expand it?`)) return;
    setList("open", [...open, id]); state.sel = id; writeURL(true); view.update();
  }
  const collapse = (id) => { setList("open", list("open").filter((x) => x !== id)); writeURL(true); view.update(); };
  function hide(id) {
    if (id === b.id) return;
    setList("hide", [...list("hide"), id]); setList("open", list("open").filter((x) => x !== id));
    if (state.sel === id) state.sel = "";
    if (state.path === id) state.path = "";
    writeURL(true); view.update();
  }

  // ------------------------------------------------ draw
  // Only the difference goes to NVL, so the nodes that stay keep their places.
  const html = new Map();
  let shown = { nodes: new Set(), rels: new Set() }, lastLayout = state.layout;
  function update() {
    if (state.layout !== lastLayout) { lastLayout = state.layout; nvl.setLayout(layoutName()); nvl.setLayoutOptions(layoutOpts()); }
    pathIn.value = state.path;
    for (const [k, x] of Object.entries(inputs)) { if (x.type === "checkbox") x.checked = state[k]; else x.value = String(state[k]); }
    for (const [k, s] of Object.entries(segs)) s.set(state[k]);
    for (const [k, r] of Object.entries(rows)) markChanged(r, state[k] !== GRAPH_CLEAR[k]);
    panel.count(FILTERS.filter((k) => state[k] !== GRAPH_CLEAR[k]).length);
    renderFlows();
    const flow = flowOf();
    const { ids, cut } = nodeSet();
    const path = pathIds(), onPath = new Set(path);
    const pathEdges = new Set(path.slice(1).map((id, i) => (pathCache.fwd ? `${path[i]}>${id}` : `${id}>${path[i]}`)));
    const flowIds = new Set(flow ? flow.steps.flatMap((st) => st.nodes) : []);
    const dim = (id) => id !== b.id && (flow ? !flowIds.has(id) : path.length ? !onPath.has(id) : false);
    const k = kinds();
    const rels = [];
    for (const id of ids) for (const e of G.out(id)) if (ids.has(e.t) && (k.has(e.k) || pathEdges.has(`${e.s}>${e.t}`))) rels.push(e);
    const open = new Set(list("open"));
    const nodes = [...ids].map((id) => {
      const n = G.byId.get(id);
      const x = nvlNode(G, n, { caption: fitText(nodeName(n), 190, 11), selected: id === (state.sel || b.id), dim: dim(id) });
      if (!html.has(id)) html.set(id, x.html);
      x.html = html.get(id);
      x.html.classList.toggle("open", open.has(id));
      x.html.classList.toggle("centre", id === b.id);
      if (id === b.id) x.size = Math.max(x.size, 30);
      return x;
    });
    const nvlRels = rels.map((e) => {
      const lines = e.s === b.id && e.k === "call" ? (callLines.get(e.t) || []).map((c) => c.line) : [];
      const on = pathEdges.has(`${e.s}>${e.t}`);
      const r = nvlRel(e, { caption: lines.length ? `${lines.slice(0, 3).join(", ")}${lines.length > 3 ? ` +${lines.length - 3}` : ""}` : undefined,
        width: on ? 3 : 1, dim: flow ? !(flowIds.has(e.s) && flowIds.has(e.t)) : path.length ? !on : false });
      if (on) r.color = css("--text-primary");
      return r;
    });
    const relIds = new Set(nvlRels.map((r) => r.id));
    const goneR = [...shown.rels].filter((id) => !relIds.has(id)), goneN = [...shown.nodes].filter((id) => !ids.has(id));
    if (goneR.length) nvl.removeRelationshipsWithIds(goneR);
    if (goneN.length) nvl.removeNodesWithIds(goneN);
    nvl.addAndUpdateElementsInGraph(nodes, nvlRels);
    const grew = [...ids].some((id) => !shown.nodes.has(id));
    shown = { nodes: ids, rels: relIds };
    if (grew && fitted) setTimeout(() => view.fit(), 700);

    // Status: the counts of the Usage tab, then what the graph shows.
    const direct = { callers: new Set(b.usedBy.map((u) => u.source).filter((id) => ids.has(id))).size,
      calls: new Set(b.calls.map((c) => c.target).filter((id) => ids.has(id))).size };
    const plumbHidden = state.plumbing ? 0 : new Set([...b.calls.map((c) => c.target), ...b.usedBy.map((u) => u.source)]
      .filter((id) => G.byId.has(id) && G.isPlumbing(G.byId.get(id)))).size;
    const hidden = list("hide").length;
    const target = G.byId.get(state.path);
    // The toolbar shows the counts. The (i) tooltip has the full sentence and the help. A chip shows only when it applies.
    const sentence = [`Usage tab: ${usage.callers} ${usage.callers === 1 ? "caller" : "callers"} and ${usage.calls} called ${usage.calls === 1 ? "block" : "blocks"}.`,
      `Here: ${direct.callers} and ${direct.calls}${plumbHidden ? `, with ${plumbHidden} plumbing ${plumbHidden === 1 ? "node" : "nodes"} hidden` : ""}.`,
      `The graph has ${fmt(ids.size)} nodes and ${fmt(rels.length)} relationships.`,
      flow ? `Flow "${flow.name}": ${[...flowIds].filter((id) => ids.has(id)).length} of ${flowIds.size} nodes.` : "", HELP].filter(Boolean).join(" ");
    count.replaceChildren(`${fmt(ids.size)} nodes · ${fmt(rels.length)} rels`, infoIcon(sentence));
    const clearPath = ["✕", "Remove the path", () => { state.path = ""; writeURL(true); view.update(); }];
    chips.replaceChildren(...[
      hidden ? tbChip(`${hidden} hidden`, ["Show", "Show the hidden nodes", () => { state.hide = ""; writeURL(true); view.update(); }], "", "warn") : null,
      cut ? tbChip(`${fmt(cut)} more not shown`, null, `${fmt(cut)} more nodes at this depth are not shown. The limit is ${GRAPH_LIMIT} nodes.`, "warn") : null,
      target ? (path.length ? tbChip(`Path: ${path.length - 1} ${path.length === 2 ? "step" : "steps"}`, clearPath,
        `Path to ${target.name}: ${path.length - 1} ${path.length === 2 ? "step" : "steps"}${pathCache.fwd ? "" : " (it calls down to this block)"}.`)
        : tbChip("No call path", clearPath, `No call path joins this block and ${target.name}${state.plumbing ? "" : " without plumbing"}.`, "warn")) : null,
      note ? tbChip(note, null, note, "note") : null,
    ].filter(Boolean));
    note = "";
    renderSide();
  }

  function renderSide() {
    const n = G.byId.get(state.sel) || G.byId.get(b.id), id = n.id, r = n.rules;
    const isOpen = list("open").includes(id);
    const S = encodeURIComponent(slice), B = encodeURIComponent(id);
    side.replaceChildren(...[
      panelHead({ kind: G.isOutside(n) ? "Outside group" : KIND_LABEL[n.kind], title: n.business?.businessName || n.name, code: n.business ? n.name : null,
        summary: n.business ? n.business.summary : n.description || null,
        chips: [n.business ? businessPills(n.business) : n.description && techOrigin(n.descriptionSource) ? pill(techOrigin(n.descriptionSource)) : null,
          el("span", { class: "chip" }, domainById.get(n.domain)?.name),
          id === b.id ? el("span", { class: "chip" }, "Current block") : null,
          n.entry ? el("span", { class: "chip" }, "Entry point") : null, n.dead ? el("span", { class: "chip warn" }, "Dead-end candidate") : null,
          n.hasCode ? productionPill(n.prod, prodChecked) : null] }),
      facts([
        ["Lines", n.hasCode ? fmt(n.loc) : null], ["Callers", n.hasCode ? fmt(n.callersIn) : null], ["Calls", n.hasCode ? fmt(n.callsOut) : null],
        ["Readers", n.kind === "datastore" ? fmt(n.readers) : null], ["Writers", n.kind === "datastore" ? fmt(n.writers) : null],
        ["Rules", r ? `${fmt(r.total)} from here${r.related ? `, ${fmt(r.related)} related` : ""}` : null]]),
      r && (r.p0 || r.sme || r.defect) ? el("div", { class: "ph-chips" }, r.p0 ? el("span", { class: "chip p0" }, `${r.p0} P0`) : null,
        r.sme ? el("span", { class: "chip" }, `${r.sme} SME ${r.sme === 1 ? "question" : "questions"}`) : null,
        r.defect ? el("span", { class: "chip warn" }, `${r.defect} suspected ${r.defect === 1 ? "defect" : "defects"}`) : null) : null,
      el("div", { class: "graph-actions" },
        isOpen ? button("Collapse", "Remove what the expand of this node added", () => collapse(id)) : button("Expand", "Add the callers and called blocks of this node", () => expand(id)),
        id !== b.id ? button("Hide", "Hide this node (Delete)", () => hide(id)) : null,
        id !== b.id && state.path !== id ? button("Path to here", "Show the shortest call path from the current block", () => { state.path = id; writeURL(true); view.update(); }) : null),
      panelLinks(
        n.hasCode && id !== b.id ? el("a", { href: `code.html?slice=${S}&block=${B}` }, "Open in Code Explorer") : null,
        n.hasCode && id !== b.id ? el("a", { href: `code.html?slice=${S}&block=${B}&tab=graph`, title: "Open the Graph tab with this block in the centre" }, "Centre the graph here") : null,
        el("a", { href: systemLink(id, n.kind === "datastore" ? "data" : null) }, "Show in System Explorer")),
    ].filter(Boolean));
  }

  const view = {
    update,
    fit() { nvl.fit([...shown.nodes]); },
    destroy() { for (const h of handlers) h.destroy(); nvl.destroy(); tip.hide(); panel.destroy(); },
  };
  graphView = view;
  update();
}

renderSummary();
renderSource();
renderTab();
if (params.get("line")) focusLines(+params.get("line"));
