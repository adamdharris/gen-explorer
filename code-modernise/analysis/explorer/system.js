// System Explorer: layout, hierarchy and structure of one slice of the CA Gen estate.
import {
  css, el, esc, fmt, tooltip, seqColour, legendSwatches, legendRamp, textWidth, fitText, loadJSON, loadSlice, navShell, zoomable,
  viewPanel, vpGroup, vpRow, markChanged, segmented, flowButtons, infoIcon, tbChip,
  KIND_LABEL, KIND_VAR, EDGE_LABEL, EDGE_VAR, CATEGORIES, CATEGORY_VAR, DESC_SOURCE,
  pill, businessPills, reviewPill, productionPill, productionLabel, techOrigin, AI_FOOTER, KB_RELATION, voteChips,
  fold as foldPart, panelHead, facts, panelGroup, panelLinks, panelFoot, itemList,
} from "./common.js";

const { slices, slice, sys, has } = await loadSlice();
const tip = tooltip();
const stage = document.getElementById("stage");
const panel = document.getElementById("panel");
const byId = new Map(sys.nodes.map((n) => [n.id, n]));
const domainById = new Map(sys.domains.map((d) => [d.id, d]));
// The client layer procedure steps of each screen (build_rules_index.py). A slice with no procedure map has none.
const procSteps = (has("procedureSteps") ? (await loadJSON(`data/${slice}/procedure_screens.json`).catch(() => null))?.screens : null) || {};
const out = d3.group(sys.edges, (e) => e.s);
const inc = d3.group(sys.edges, (e) => e.t);
// Domains with no business logic of their own (framework, adapters, outside groups). Hidden by default.
const PLUMBING = new Set(sys.plumbing);
document.getElementById("ai-note").textContent = AI_FOOTER;
// The name to draw on a diagram: the business name when the user picks it and the node has one.
const displayName = (n) => (state.labelBy === "business" && n.business?.businessName) || n.name.replace(/ \(client layer\)$/, "");
// The best text for a business reader, and its source: the business record, then the designer text.
function whatItDoes(n) {
  const b = n.business;
  if (b) {
    const review = !b.review || b.review === "Not reviewed" ? "not reviewed" : `SME ${b.review.replace(/^SME /, "")}`;
    return { text: b.summary, source: b.stale ? "AI summary, out of date" : `AI summary, ${review}` };
  }
  const d = n.designer?.entity || n.designer?.text;
  if (d) return { text: d.split(/(?<=[.!?])\s/)[0], source: "Designer text" };
  return { text: "", source: "None" };
}
const codeLink = (id) => `code.html?slice=${encodeURIComponent(slice)}&block=${encodeURIComponent(id)}`;
const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;
// Where each count goes: the Code Explorer tab and preset that show the records behind the number.
const COUNT_LINK = {
  loc: (n) => n.hasCode && n.loc ? [`&tab=logic&line=${n.logicLine || 1}`, "Open the source of this block at its logic"] : null,
  decisions: (n) => n.hasCode && n.decisions ? [`&tab=logic&focus=conditions`, `Open the ${plural(n.decisions, "decision branch", "decision branches")} and their conditions`] : null,
  rules: (n) => n.hasCode && (n.rules?.total || n.rules?.related) ? ["&tab=rules", `Open the ${plural(n.rules.total, "rule", "rules")} that cite this block first` + (n.rules.related ? `, and ${plural(n.rules.related, "related rule", "related rules")}` : "")] : null,
  p0: (n) => n.hasCode && (n.rules?.p0 || n.rules?.p0Related) ? ["&tab=rules&priority=P0", `Open the P0 rules of this block: ${fmt(n.rules.p0)} main source` + (n.rules.p0Related ? `, ${fmt(n.rules.p0Related)} related` : "")] : null,
  sme: (n) => n.hasCode && (n.rules?.sme || n.rules?.smeRelated) ? ["&tab=rules&sme=1", `Open the rules with an SME question: ${fmt(n.rules.sme)} main source` + (n.rules.smeRelated ? `, ${fmt(n.rules.smeRelated)} related` : "")] : null,
  in: (n, v) => n.hasCode && v ? ["&tab=usage&side=callers", `Open the ${plural(v, "caller", "callers")} of this block`] : null,
  out: (n, v) => n.hasCode && v ? ["&tab=usage&side=calls", `Open the ${plural(v, "block", "blocks")} that this block calls`] : null,
};
function countCell(k, n, v) {
  const link = COUNT_LINK[k]?.(n, v);
  const text = v === null || v === undefined ? "–" : fmt(v);
  // "+n": related rules, which cite this block as a related source. The Rules tab lists them after the main ones.
  const rel = { rules: n.rules?.related, p0: n.rules?.p0Related, sme: n.rules?.smeRelated }[k];
  const extra = rel ? el("span", { class: "rel", title: `${plural(rel, "related rule", "related rules")}` }, ` +${rel}`) : null;
  if (!link) return v || rel ? [text, extra] : el("span", { class: "muted" }, text);
  return el("a", { class: "count", href: codeLink(n.id) + link[0], title: link[1], onclick: (e) => e.stopPropagation() }, text, extra);
}
const COUNT_TITLE = {
  loc: "Physical lines in the action diagram file",
  decisions: "Decision branches: IF and ELSE branches, and CASE choices",
  rules: "Rules that cite this block first (main source). +n: related rules that also cite it.",
  p0: "P0 rules that cite this block first. +n: related P0 rules.",
  sme: "Rules with an SME question that cite this block first. +n: related rules with an SME question.",
  in: "Blocks and groups that call this block",
  out: "Blocks and groups that this block calls, with USE or with SET ... USING",
};

document.title = `${sys.title}: CA Gen System Explorer (prototype)`;
if (!has("phases") || !sys.domains.some((d) => d.phase)) document.querySelector('#colour-by option[value="phase"]').remove();

const state = {
  view: "structure", colour: "kind", flow: "", selected: null, labelBy: "code", sourceFilter: "", zoom: "", prodFilter: "",
  plumbing: false, edgeKinds: new Set(["call", "read", "write", "dispatch"]), dataGrain: "domain", lines: "domains",
  sort: { key: "rules", dir: -1 }, kbRelation: "", kbSource: "kbase", structList: false,
};
// The URL holds the view, the selection, the table sort and filter, and the display choices. A selection or
// a view change adds a history entry, so the browser Back button steps back through them. Other choices
// replace the current entry.
function readURL() {
  const q = new URLSearchParams(location.search);
  state.view = q.get("view") || "structure";
  state.selected = q.get("select");
  state.sort = { key: q.get("sort") || "rules", dir: q.get("dir") === "1" ? 1 : -1 };
  state.sourceFilter = q.get("src") || "";
  state.flow = q.get("flow") || "";
  state.colour = q.get("colour") || "kind";
  state.labelBy = q.get("names") || "code";
  state.dataGrain = q.get("grain") || "domain";
  state.lines = ["blocks", "selected"].includes(q.get("lines")) ? q.get("lines") : "domains";
  state.zoom = q.get("zoom") || "";
  state.structList = q.get("list") === "1";
  state.prodFilter = q.get("prod") || "";
  state.kbRelation = q.get("relation") || "";
  state.kbSource = q.get("source") === "legislation" && sys.legislation ? "legislation" : sys.knowledge ? "kbase" : "legislation";
  if (state.view === "knowledge" && !sys.knowledge && !sys.legislation) state.view = "structure";
}
function writeURL(push) {
  const u = new URL(location.pathname, location.href);
  const set = (k, v, dflt) => { if (v && v !== dflt) u.searchParams.set(k, v); };
  u.searchParams.set("slice", slice);
  set("view", state.view, "structure"); set("select", state.selected);
  if (state.view === "table") { set("sort", state.sort.key, "rules"); set("dir", state.sort.dir === 1 ? "1" : "", ""); set("src", state.sourceFilter); set("prod", state.prodFilter); }
  if (state.view === "structure") { set("zoom", state.zoom); set("list", state.structList ? "1" : ""); }
  if (state.view === "knowledge") { set("relation", state.kbRelation); set("source", state.kbSource, "kbase"); }
  set("flow", state.flow); set("colour", state.colour, "kind"); set("names", state.labelBy, "code"); set("grain", state.dataGrain, "domain"); set("lines", state.lines, "domains");
  if (u.href === location.href) return;
  if (push) history.pushState(null, "", u); else history.replaceState(history.state, "", u);
}
readURL();
addEventListener("popstate", () => { readURL(); syncControls(); render(); });

const v = sys.validation;
const trust = v
  ? `Checked against the encyclopaedia graph: calls ${v.calls}/${v.callsTopology}, reads ${v.reads}/${v.readsTopology}, ` +
    `writes ${v.writes}/${v.writesTopology} (${v.writesAssociateOrTransfer} more are ASSOCIATE or TRANSFER).`
  : "This slice has no check against the encyclopaedia graph yet.";
const shell = navShell({ page: "system", slices, slice, view: state.view, trust, built: sys.built,
  pills: [pill(v ? "Graph checked" : "Graph not checked", trust)], hide: !sys.knowledge && !sys.legislation ? ["knowledge"] : [],
  onView: (view) => { if (state.view === view) return; state.view = view; writeURL(true); render(); } });

const dl = document.getElementById("node-list");
// The list shows the business name and search words too, so a search for "renewal reminder" finds the node.
for (const n of sys.nodes) {
  const b = n.business;
  dl.append(el("option", { value: n.id }, b ? `${b.businessName} · ${n.name}${b.searchWords?.length ? ` · ${b.searchWords.join(", ")}` : ""}` : n.name));
}
// A committed search (Enter, a pick from the list, or leaving the box) opens one match or says why it cannot.
// The message waits for the commit, so it does not show while the user types.
const searchBox = document.getElementById("search"), searchStatus = document.getElementById("search-status");
const searchText = (n) => [n.id, n.name, n.business?.businessName, ...(n.business?.searchWords || [])].filter(Boolean).map((s) => s.toLowerCase());
let lastSearch = null;
function commitSearch() {
  const raw = searchBox.value, q = raw.trim().toLowerCase();
  if (raw === lastSearch) return;
  lastSearch = raw;
  if (!q) { searchStatus.replaceChildren(); return; }
  const say = (...parts) => searchStatus.replaceChildren(...parts);
  const open = (n) => { say(`Showing ${n.business?.businessName || n.name}.`); select(n.id, true); };
  if (byId.has(raw)) return open(byId.get(raw));
  const exact = sys.nodes.filter((n) => searchText(n).includes(q));
  if (exact.length === 1) return open(exact[0]);
  const hits = exact.length ? exact : sys.nodes.filter((n) => searchText(n).some((s) => s.includes(q)));
  if (hits.length === 1) return open(hits[0]);
  const clear = el("button", { type: "button", class: "link", onclick: () => { searchBox.value = ""; lastSearch = null; say(); searchBox.focus(); } }, "Clear the search");
  if (hits.length) {
    say(`${fmt(hits.length)} blocks or entity types match “${raw.trim()}”. Choose one from the suggestions, or type more of the name. `, clear);
    return;
  }
  const eg = sys.nodes.find((n) => n.business?.businessName) || sys.nodes[0];
  say(`No blocks, screens or entity types match “${raw.trim()}”. Check the spelling, or try a code name or a business word` +
    (eg ? `, such as “${eg.business?.businessName || eg.name}”` : "") + ". ", clear);
}
searchBox.addEventListener("change", commitSearch);
searchBox.addEventListener("keydown", (e) => { if (e.key === "Enter") commitSearch(); });
searchBox.addEventListener("input", () => { lastSearch = null; searchStatus.replaceChildren(); });

const flowSel = document.getElementById("flow");
sys.flows.forEach((f, i) => flowSel.append(el("option", { value: String(i) }, f.name)));
flowSel.addEventListener("change", () => { state.flow = flowSel.value; render(); });
flowSel.value = state.flow;
const colourSel = document.getElementById("colour-by");
colourSel.addEventListener("change", () => { state.colour = colourSel.value; render(); });
colourSel.value = state.colour;
const labelSel = document.getElementById("label-by");
labelSel.addEventListener("change", () => { state.labelBy = labelSel.value; render(); });
labelSel.value = state.labelBy;

function flowNodes() {
  if (state.flow === "") return null;
  return new Set(sys.flows[+state.flow].steps.flatMap((s) => s.nodes));
}

// ---------------------------------------------------------------- colour

function metric(n) {
  switch (state.colour) {
    case "rules": return n.rules?.total ?? 0;
    case "p0": return n.rules?.p0 ?? 0;
    case "sme": return n.rules?.sme ?? 0;
    case "decisions": return n.decisions ?? 0;
    case "loc": return n.kind === "datastore" ? 0 : n.loc ?? 0;
    default: return 0;
  }
}
const PHASE_STEP = { 1: "--seq-200", 2: "--seq-300", 3: "--seq-400", 4: "--seq-500", 5: "--seq-600" };

function colourFn() {
  if (state.colour === "kind") return (n) => css(KIND_VAR[n.kind]);
  if (state.colour === "phase") {
    return (n) => css(PHASE_STEP[domainById.get(n.domain)?.phase] || "--surface-2");
  }
  const max = d3.max(sys.nodes, metric);
  const f = seqColour(max);
  return (n) => f(metric(n));
}

function legend() {
  const box = document.getElementById("legend");
  box.replaceChildren();
  if (state.view === "knowledge") return;
  if (state.view === "dependencies") {
    box.append(legendSwatches(EDGE_KINDS.filter((k) => state.edgeKinds.has(k)).map((k) => [EDGE_LABEL[k], css(EDGE_VAR[k])])));
    return;
  }
  if (state.view === "data") {
    box.append(legendSwatches([["Reads", css("--series-3")], ["Writes", css("--series-2")]]), );
    return;
  }
  if (state.view === "table") return;
  if (state.colour === "kind") {
    box.append(legendSwatches(Object.entries(KIND_LABEL).map(([k, l]) => [l, css(KIND_VAR[k])])));
  } else if (state.colour === "phase") {
    box.append(legendSwatches([...Object.entries(PHASE_STEP).map(([p, v]) => [`Phase ${p}`, css(v)]),
      ["Not in a phase", css("--surface-2")]]));
  } else {
    const max = d3.max(sys.nodes, metric);
    box.append(legendRamp(colourSel.selectedOptions[0].text, "0", fmt(max)));
  }
  const lines = STRUCT_KINDS.filter((k) => state.edgeKinds.has(k));
  if (state.view === "structure" && !state.structList && state.flow === "" && lines.length) {
    box.append(" ", legendSwatches(lines.map((k) => [`${EDGE_LABEL[k]} (line)`, css(EDGE_VAR[k])])));
  }
}

// ---------------------------------------------------------------- details panel

function nodeLink(id) {
  const n = byId.get(id);
  return el("button", { class: "link", onclick: () => select(id, true) }, n ? n.name : id);
}

function select(id, focus) {
  const changed = state.selected !== id;
  state.selected = id;
  writeURL(changed);
  renderTrail();
  renderPanel();
  if (focus) render();
  else highlight?.();
}
let highlight = null;

// The details panel, built from the standard panel parts (common.js panelHead, facts, fold): the head, the facts,
// then one section that folds for each kind of content, with its count. The panel keeps which sections are open.
const foldsOpen = new Set(["rules", "summary"]);
const fold = (key, title, count, body, o = {}) => foldPart(key, title, count, body, { ...o, open: foldsOpen });
function renderPanel() {
  panel.replaceChildren();
  const n = byId.get(state.selected);
  const S = encodeURIComponent(slice);
  if (!n) {
    panel.append(...[
      panelHead({ kind: "Slice", title: sys.title,
        summary: `${sys.domains.length} domains, ${fmt(sys.nodes.length)} nodes, ${fmt(sys.edges.length)} edges, ${fmt(sys.rules.length)} business rules.`,
        hint: "Select a circle, a node or a row to see its details. Use Flow to follow one business flow." }),
      fold("summary", "Business descriptions", true, [
        el("p", { class: "secondary" }, `${fmt(sys.business?.records || 0)} of ${fmt(sys.nodes.length)} nodes have one: ` +
          `${fmt(sys.business?.confirmed || 0)} confirmed by an SME, ${fmt(sys.business?.stale || 0)} out of date. `,
          sys.business?.records ? pill("AI summary") : null)]),
      sys.production ? fold("production", "Production check", true, [
        el("p", { class: "secondary" }, `Checked ${sys.production.checked}: ` +
          [["same", "same as production"], ["same-except-zzz", "same except zzz_ calls"], ["differs", "differ"], ["missing", "not in production"], ["error", "failed"]]
            .filter(([k]) => sys.production.counts[k]).map(([k, t]) => `${fmt(sys.production.counts[k])} ${t}`).join(", ") + "."),
        el("p", {}, el("a", { href: `index.html?slice=${S}&view=table&prod=${encodeURIComponent("Not in production")}` }, "Show the blocks not in production"))]) : null,
      fold("observations", "Observations from the map", sys.observations.length,
        el("ul", { class: "obs" }, sys.observations.map((o) => el("li", { class: "secondary" }, o)))),
      fold("sources", "Sources", sys.sources.length, itemList(sys.sources.map((s) => [el("span", { class: "secondary" }, s)]))),
      panelFoot(`Data built ${sys.built}.`),
    ].filter(Boolean));
    return;
  }
  const dom = domainById.get(n.domain);
  const calls = (out.get(n.id) || []).filter((e) => e.k === "call" || e.k === "dispatch");
  const data = (out.get(n.id) || []).filter((e) => e.k === "read" || e.k === "write");
  const callers = (inc.get(n.id) || []).filter((e) => e.k === "call" || e.k === "dispatch");
  const users = (inc.get(n.id) || []).filter((e) => e.k === "read" || e.k === "write");
  const b = n.business;
  const erdHref = `erd.html?slice=${S}&focus=${encodeURIComponent(n.name.toUpperCase())}&select=${encodeURIComponent(n.name.toUpperCase())}`;
  const edgeList = (key, title, edges, end) => {
    const sorted = [...edges].sort((a, c) => d3.ascending(byId.get(a[end])?.name, byId.get(c[end])?.name));
    return fold(key, title, edges.length, itemList(sorted.map((e) => [nodeLink(e[end]), EDGE_LABEL[e.k].toLowerCase()])));
  };
  const steps = procSteps[n.id] || [];
  const ruleHref = (id) => `rules.html?slice=${S}&id=${encodeURIComponent(id)}`;
  // Empty parts are null; DOM append() would write them as the text "null", so they are left out.
  panel.append(...[
    panelHead({ kind: KIND_LABEL[n.kind], title: b ? b.businessName : n.name, code: b ? n.name : null, summary: b?.summary,
      chips: [b ? businessPills(b) : null, el("span", { class: "chip" }, dom?.name), dom?.phase ? el("span", { class: "chip" }, `Phase ${dom.phase}`) : null,
        n.entry ? el("span", { class: "chip" }, "Entry point") : null, n.dead ? el("span", { class: "chip warn" }, "Dead-end candidate") : null,
        n.hasCode ? productionPill(n.prod, sys.production?.checked) : null] }),
    facts([
      ["Used by", b?.usedBy?.length ? b.usedBy.join(", ") : null],
      ["Lines", n.kind !== "datastore" ? fmt(n.loc) : null],
      ["Decisions", n.hasCode ? countCell("decisions", n, n.decisions) : null],
      ["Deepest nesting", n.hasCode ? fmt(n.depth) : null],
      ["Blocks that read", n.kind === "datastore" ? fmt(n.readers) : null],
      ["Blocks that write", n.kind === "datastore" ? fmt(n.writers) : null]]),
    n.designer?.entity || n.designer?.text ? fold("designer", "Designer description", true, [
      el("p", { class: "secondary" }, n.designer.entity || n.designer.text),
      el("div", { class: "pills" }, pill("Designer text", `Quoted from ${n.designer.source}.`))]) : null,
    n.description ? fold("tech", "Technical description", true, [
      el("p", { class: "secondary" }, n.description),
      techOrigin(n.descriptionSource) ? el("div", { class: "pills" }, pill(techOrigin(n.descriptionSource))) : null,
      n.descriptionSource ? el("p", { class: "provenance" }, DESC_SOURCE[n.descriptionSource]) : null],
      { sub: techOrigin(n.descriptionSource) || "" }) : null,
    n.rules?.total || n.rules?.related ? fold("rules", "Business rules", n.rules.total, [
      el("div", { class: "pills" }, pill("AI extracted")),
      ruleBar(n.rules),
      el("p", { class: "secondary" }, `${n.rules.p0} P0, ${n.rules.sme} with an SME question, ${n.rules.defect} with a suspected defect.`),
      ruleList(n),
      el("p", {}, el("a", { href: codeLink(n.id) + "&tab=rules" }, "Open the rules"),
        n.rules.p0 ? [" · ", el("a", { href: codeLink(n.id) + "&tab=rules&priority=P0" }, plural(n.rules.p0, "P0 rule", "P0 rules"))] : null,
        n.rules.sme ? [" · ", el("a", { href: codeLink(n.id) + "&tab=rules&sme=1" }, `${plural(n.rules.sme, "SME question", "SME questions")}`)] : null)],
      { sub: n.rules.related ? `${fmt(n.rules.related)} related` : "" }) : null,
    steps.length ? fold("steps", "client layer procedure steps", steps.length, [
      el("div", { class: "pills" }, pill("AI extracted"), pill("Not reviewed")),
      el("p", { class: "secondary" }, "Steps of the client layer procedure for sample orders that use this screen. "
        + "The join is a screenshot with the screen title, or a confirmed link to a code rule of this screen or of a block that it calls."),
      itemList(steps.map((x) => [el("a", { href: ruleHref(x.id) }, `${x.id}: ${x.name}`), x.priority, `${x.section}. Joined by: ${x.evidence.join(", ")}.`]))]) : null,
    [[n.kbGeneral, "kbgen", "General knowledge base context", "knowledge base answers", []], [n.legGeneral, "leggen", "General legislation context", "Provisions", ["Not legal advice"]]]
      .map(([list, key, title, what, extra]) => list?.length ? fold(key, title, list.length, [
        el("div", { class: "pills" }, pill("AI linked"), pill("Not reviewed"), extra.map((p) => pill(p))),
        el("p", { class: "secondary" }, `${what} that give context for many rules of the subsystem. They do not state the rules.`),
        itemList(list.map((a) => [el("a", { href: a.url, target: "_blank", rel: "noopener", title: a.answerId }, a.title),
          el("span", { title: a.rules.join(", ") }, plural(a.rules.length, "rule", "rules"))]))]) : null),
    n.designer?.attributes?.length ? fold("attributes", "Attributes", n.designer.attributes.length, [
      el("div", { class: "pills" }, pill("Designer text", `Quoted from ${n.designer.source}.`)),
      itemList(n.designer.attributes.map((a) => [el("b", {}, a.name.replace(/_/g, " ")), null, a.text]))])
      : n.fields ? fold("fields", "Fields", n.fields.length, itemList(n.fields.map((f) => [el("span", {}, f.name), f.type]))) : null,
    calls.length + data.length + callers.length + users.length ? panelGroup("Connections") : null,
    calls.length ? edgeList("calls", "Calls", calls, "t") : null,
    data.length ? edgeList("data", "Data it uses", data, "t") : null,
    callers.length ? edgeList("callers", "Called by", callers, "s") : null,
    users.length ? edgeList("users", "Used by", users, "s") : null,
    panelLinks(n.hasCode ? el("a", { href: codeLink(n.id) }, "Open in the Code Explorer") : null,
      n.kind === "datastore" ? el("a", { href: erdHref, title: "Attributes, keys, table and relationships of this entity type" }, "Show in the ERD") : null),
  ].flat().filter(Boolean));
}

// The rules of a node: main source first, then by priority. Each ID opens its card in the Code Explorer.
const rulesByNode = d3.group(sys.rules.flatMap((r) => [...new Map(r.refs.map((x) => [x.block, x])).values()]
  .map((x) => ({ rule: r, primary: r.refs.some((y) => y.block === x.block && y.primary), block: x.block }))), (x) => x.block);
function ruleList(n, max = 10) {
  const all = (rulesByNode.get(n.id) || []).slice()
    .sort((a, b) => (b.primary - a.primary) || d3.ascending(a.rule.priority, b.rule.priority) || d3.ascending(+a.rule.id.slice(5), +b.rule.id.slice(5)));
  if (!all.length) return null;
  const shown = all.slice(0, max);
  return el("div", {},
    el("ul", { class: "rule-list" }, shown.map(({ rule: r, primary }) => el("li", {},
      el("a", { href: codeLink(n.id) + `&tab=rules&rule=${encodeURIComponent(r.id)}`, title: `Open the card of ${r.id}` }, r.id),
      el("span", { class: "nm", title: r.name }, r.name, primary ? "" : " (related)"),
      el("span", {}, r.priority === "P0" ? el("span", { class: "chip p0" }, "P0") : null,
        reviewPill(r.review))))),
    all.length > max ? el("p", { style: "margin:4px 0" }, el("a", { href: codeLink(n.id) + "&tab=rules" }, `Show all ${all.length} rules`)) : null);
}

function ruleBar(r) {
  const w = 300, h = 12, svg = d3.create("svg").attr("viewBox", `0 0 ${w} ${h + 18}`).attr("width", w).style("max-width", "100%").style("height", "auto").style("display", "block");
  let x = 0;
  for (const c of CATEGORIES) {
    const v = r.byCategory[c] || 0;
    if (!v) continue;
    const bw = (v / r.total) * w;
    svg.append("rect").attr("x", x).attr("width", Math.max(bw - 2, 1)).attr("height", h).attr("rx", 3)
      .attr("fill", css(CATEGORY_VAR[c])).append("title").text(`${c}: ${v}`);
    // A label shows only when it fits under its own segment.
    if (textWidth(`${c} ${v}`, 11) <= bw - 4) svg.append("text").attr("x", x).attr("y", h + 13).attr("font-size", 11).text(`${c} ${v}`);
    x += bw;
  }
  return svg.node();
}

// ---------------------------------------------------------------- views

// Breadcrumb: slice › domain › selected node. Each level but the last is a link.
function renderTrail() {
  const n = byId.get(state.selected);
  const domId = n ? n.domain : state.view === "structure" ? state.zoom : "";
  const dom = domainById.get(domId);
  const home = `index.html?slice=${encodeURIComponent(slice)}`;
  const items = [
    n || dom ? el("a", { href: home }, sys.title) : el("span", { "aria-current": "page" }, sys.title),
    dom ? (n ? el("a", { href: `${home}&view=structure&zoom=${encodeURIComponent(dom.id)}` }, dom.name) : el("span", { "aria-current": "page" }, dom.name)) : null,
    n ? el("span", { "aria-current": "page" }, n.business?.businessName || n.name) : null,
    n?.hasCode ? el("a", { href: codeLink(n.id), style: "margin-left:12px" }, "Open in the Code Explorer") : null,
  ].filter(Boolean);
  document.getElementById("trail").replaceChildren(...items.flatMap((x, i) => (i && i < items.length - (n?.hasCode ? 1 : 0) ? [el("span", { class: "sep", "aria-hidden": "true" }, "›"), x] : [x])));
}

// The selects in the filter row show the state, also after Back.
function syncControls() {
  flowSel.value = state.flow; colourSel.value = state.colour; labelSel.value = state.labelBy;
}

// View panel (subnav-design.md): the views that draw a diagram get the filters in a panel at the left of the stage,
// with a Flow tab. The open or closed choice is kept for each view. Table and Knowledge keep the filter row.
const DIAGRAM = ["structure", "dependencies", "data"];
const EDGE_KINDS = ["call", "read", "write", "dispatch"];   // the kinds shown by default
// Structure can also show "view" lines (a block uses an entity type only through its views). OM and RG have
// thousands, so they start hidden. A slice with no lines of a kind gets no checkbox for it.
const STRUCT_KINDS = [...EDGE_KINDS, "view"].filter((k) => sys.edges.some((e) => e.k === k));
const kindsChanged = () => state.edgeKinds.size !== EDGE_KINDS.length || !EDGE_KINDS.every((k) => state.edgeKinds.has(k));
// The "Lines" group of the filters: one checkbox for each kind of line.
function lineGroup(kinds, title = "Lines") {
  return vpGroup(title, ...kinds.map((k) => {
    const r = vpRow(EDGE_LABEL[k], el("input", {
      type: "checkbox", checked: state.edgeKinds.has(k),
      onchange: (e) => { e.target.checked ? state.edgeKinds.add(k) : state.edgeKinds.delete(k); render(); },
    }), { check: true });
    markChanged(r, state.edgeKinds.has(k) !== EDGE_KINDS.includes(k));
    return r;
  }));
}
const vp = viewPanel({ id: () => `system.${state.view}`, tabs: [["filters", "Filters"], ["flow", "Flow"]],
  onToggle: () => { if (!vp.el.classList.contains("over")) render(); } });
document.getElementById("bar").prepend(vp.button);
document.querySelector("main").prepend(vp.el);
const colourWrap = document.getElementById("colour-by-wrap"), labelWrap = document.getElementById("label-by-wrap"), flowWrap = document.getElementById("flow-wrap");
const colourRow = vpRow("Colour by", colourSel, { stack: true }), labelRow = vpRow("Names", labelSel, { stack: true });
// The filters of a view that are not at their default, for the badge on the Filters button.
const changedFilters = () => [state.view === "structure" && state.colour !== "kind", state.labelBy !== "code", state.flow !== "",
  (state.view === "dependencies" || state.view === "structure") && state.plumbing, state.view === "structure" && state.lines !== "domains", (state.view === "dependencies" || state.view === "structure") && kindsChanged(),
  state.view === "data" && state.dataGrain !== "domain"].filter(Boolean).length;
function resetFilters() {
  Object.assign(state, { colour: "kind", labelBy: "code", flow: "", plumbing: false, edgeKinds: new Set(EDGE_KINDS), dataGrain: "domain", lines: "domains" });
  syncControls(); writeURL(true); render();
}
// Before the view draws: the panel shows or hides, and the selects move between the panel and the filter row.
function placeControls() {
  const diagram = DIAGRAM.includes(state.view);
  vp.refresh();
  if (!diagram) vp.el.hidden = true;
  vp.button.hidden = !diagram;
  flowWrap.hidden = diagram;
  labelWrap.hidden = diagram;
  colourWrap.hidden = diagram;
  vp.pane("filters").replaceChildren();
  if (diagram) {
    colourRow.append(colourSel); labelRow.append(labelSel);
    vp.pane("flow").replaceChildren(...flowButtons(sys.flows, state.flow, (f) => { state.flow = f; syncControls(); writeURL(true); render(); }, (id) => byId.get(id)?.name || id));
  } else { colourWrap.append(colourSel); labelWrap.append(labelSel); }
}
// After the view draws: the display group goes under the filters of the view, then the reset link.
function finishPanel() {
  if (!DIAGRAM.includes(state.view)) return;
  markChanged(colourRow, state.colour !== "kind"); markChanged(labelRow, state.labelBy !== "code");
  vp.pane("filters").append(...vpGroup("Display", state.view === "structure" ? colourRow : null, labelRow).filter(Boolean),
    el("p", { class: "vp-reset" }, el("button", { type: "button", class: "link", title: "Set the filters and the flow of this view to the default", onclick: resetFilters }, "Reset the filters")));
  vp.count(changedFilters());
}

function render() {
  writeURL(false);
  shell.setView(state.view);
  document.getElementById("colour-by-wrap").style.display = ["structure", "table"].includes(state.view) ? "" : "none";
  stage.replaceChildren();
  stage.classList.toggle("scroll", state.view === "table" || state.view === "knowledge" || (state.view === "structure" && state.structList));
  document.getElementById("view-filters").replaceChildren();
  placeControls();
  highlight = null;
  ({ structure: renderStructure, dependencies: renderDependencies, data: renderData, table: renderTable, knowledge: renderKnowledge })[state.view]();
  finishPanel();
  legend();
  renderTrail();
  renderPanel();
}

// Structure: zoomable circle packing. Size is lines of code; data stores have one fixed size.
// "List view" shows the same domains and blocks as a keyboard list (the circles are not in the Tab order).
function renderStructure() {
  document.getElementById("view-filters").append(el("button", { type: "button", class: "tb-btn struct-list-btn", "aria-pressed": String(state.structList),
    title: state.structList ? "Show the nested circles again" : "Show the domains and their blocks as a list that works with the keyboard",
    onclick: () => { state.structList = !state.structList; writeURL(true); render(); document.querySelector(".struct-list-btn")?.focus(); } }, "List view"), " ");
  if (state.structList) return renderStructureList();
  const W = stage.clientWidth, H = stage.clientHeight;
  if (!W || !H) return;   // d3.pack fails on a stage with no size; the ResizeObserver below draws it once it has one
  const root = d3.hierarchy({
    id: "root", children: sys.domains.map((d) => ({
      id: d.id, domain: d, children: sys.nodes.filter((n) => n.domain === d.id).map((n) => ({ id: n.id, node: n })),
    })),
  }).sum((d) => (d.node ? (d.node.kind === "datastore" ? 400 : Math.max(d.node.loc || 0, 80)) : 0))
    .sort((a, b) => b.value - a.value);
  d3.pack().size([W, H]).padding((d) => (d.depth === 0 ? 14 : 3))(root);
  const colour = colourFn(), inFlow = flowNodes();
  const svg = d3.select(stage).append("svg").attr("viewBox", [0, 0, W, H]).attr("role", "img")
    .attr("aria-label", "Domains and their blocks as nested circles. Use List view for the same blocks as a keyboard list.");
  const g = svg.append("g");

  const circles = g.selectAll("circle").data(root.descendants().slice(1)).join("circle")
    .attr("fill", (d) => (d.depth === 1 ? css("--surface-2") : colour(d.data.node)))
    .attr("stroke", (d) => (d.depth === 1 ? css("--axis") : css("--surface-1")))
    .attr("stroke-width", (d) => (d.depth === 1 ? 1 : 1.5))
    .attr("opacity", (d) => (!inFlow || d.depth === 1 || inFlow.has(d.data.id) ? 1 : 0.18))
    .style("cursor", "pointer")
    .on("mousemove", (ev, d) => tip.show(ev, d.depth === 1 ? domainTip(d) : nodeTip(d.data.node)))
    .on("mouseleave", () => tip.hide());

  const labels = g.append("g").attr("pointer-events", "none").selectAll("text")
    .data(root.descendants().slice(1)).join("text")
    .attr("text-anchor", "middle").attr("font-size", (d) => (d.depth === 1 ? 12 : 10))
    .attr("class", (d) => (d.depth === 1 ? "label-strong" : null))
    .style("paint-order", "stroke").attr("stroke", css("--surface-1")).attr("stroke-width", (d) => (d.depth === 1 ? 4 : 0))
    .style("fill", (d) => (d.depth === 1 ? null : d3.lab(colour(d.data.node)).l > 62 ? "#0b0b0b" : "#ffffff"));

  // Zoom keeps the text at its own size: each zoom step places the circles again and fits each label
  // to its circle. A domain shows its name until it fills about half the frame; then its block names
  // show instead. The two kinds never show together in one domain, so they cannot overlap.
  const isOpen = (d, k) => d.r * k >= Math.min(W, H) * 0.28;
  const memo = new Map();
  function labelText(d, k) {
    const r = d.r * k;
    if (d.depth === 2 && r < 12) return "";
    const max = d.depth === 1 ? 1.8 * r - 8 : 1.8 * r - 4;
    const key = `${d.data.id}|${Math.round(max)}`;
    if (!memo.has(key)) {
      memo.set(key, d.depth === 1 ? fitText(d.data.domain.name, max, 12, 600)
        : fitText(displayName(d.data.node), max, 10));
    }
    return memo.get(key);
  }
  // Lines: the calls, reads, writes and dispatches between blocks, drawn on a canvas over the circles (thousands
  // of SVG paths would make zoom slow). The names sit in their own layer above, so the lines never hide them.
  // Show "Domains" (the default) keeps the overview readable: while no domain is open, the lines between two
  // domains merge into one curve, as wide as the number of lines and in the colour of the commonest kind.
  // An open (zoomed) domain shows the lines of its own blocks instead. "Blocks" shows every line, and
  // "Selected only" shows none until a block is hovered or selected. A hovered or selected block always shows
  // its own lines strongly. The plumbing domains (framework, adapters, outside groups) are left out unless
  // asked for. With a flow, only the path of the flow shows, with the number of each step at its blocks.
  const show = segmented([["domains", "Domains", "Merge the lines between two domains into one, until you open a domain"],
    ["blocks", "Blocks", "Every line between two blocks"], ["selected", "Selected only", "Only the lines of the hovered or selected block"]],
  state.lines, (v) => { state.lines = v; writeURL(false); render(); }, "Lines to show");
  const showRow = vpRow("Show", show.el, { stack: true });
  markChanged(showRow, state.lines !== "domains");
  const plumb = el("input", { type: "checkbox", checked: state.plumbing, onchange: (e) => { state.plumbing = e.target.checked; render(); } });
  const plumbRow = vpRow("Framework and outside groups", plumb, { check: true, hint: "Lines to and from the plumbing domains. Most blocks use them." });
  markChanged(plumbRow, state.plumbing);
  vp.pane("filters").append(...vpGroup("Lines", showRow, plumbRow), ...lineGroup(STRUCT_KINDS, "Kinds of line"));
  const leafById = new Map(root.leaves().filter((l) => l.data.node).map((l) => [l.data.id, l]));
  const domNode = new Map(root.children.map((d) => [d.data.id, d]));
  const domOf = (id) => byId.get(id).domain;
  const kindEdges = sys.edges.filter((e) => state.edgeKinds.has(e.k) && e.s !== e.t && leafById.has(e.s) && leafById.has(e.t));
  const lineEdges = state.plumbing ? kindEdges : kindEdges.filter((e) => !PLUMBING.has(domOf(e.s)) && !PLUMBING.has(domOf(e.t)));
  // The merged lines: one for each pair of domains, with its count and its commonest kind.
  const bundles = [...d3.rollup(lineEdges.filter((e) => domOf(e.s) !== domOf(e.t)), (v) => ({ n: v.length,
    k: d3.greatest(d3.rollups(v, (w) => w.length, (e) => e.k), (x) => x[1])[0] }), (e) => [domOf(e.s), domOf(e.t)].sort().join("|"))]
    .map(([key, b]) => ({ a: key.split("|")[0], b: key.split("|")[1], ...b }))
    .sort((x, y) => x.n - y.n);
  const maxBundle = d3.max(bundles, (b) => b.n) || 1;
  const flow = state.flow === "" ? null : sys.flows[+state.flow];
  const flowSeq = flow ? flow.steps.flatMap((s, i) => s.nodes.filter((id) => leafById.has(id)).map((id) => ({ id, step: i + 1 }))) : [];
  const flowMarks = d3.rollup(flowSeq, (v) => [...new Set(v.map((x) => x.step))].join("·"), (x) => x.id);
  const dpr = window.devicePixelRatio || 1;
  const canvas = el("canvas", { class: "struct-lines", "aria-hidden": "true" });
  Object.assign(canvas.style, { position: "absolute", left: "0", top: "0", width: `${W}px`, height: `${H}px`, pointerEvents: "none" });
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  stage.append(canvas);
  const nameLayer = d3.select(stage).append("svg").attr("aria-hidden", "true").attr("viewBox", [0, 0, W, H])
    .style("position", "absolute").style("left", 0).style("top", 0).style("pointer-events", "none");
  nameLayer.node().append(labels.node().parentNode);
  const ctx = canvas.getContext("2d");
  const colourOf = Object.fromEntries(STRUCT_KINDS.map((k) => [k, css(EDGE_VAR[k])]));
  const ink = css("--text-primary"), paper = css("--surface-1");
  let lastT = d3.zoomIdentity, hovered = null;
  function drawLines(t = lastT) {
    lastT = t;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const at = (id) => { const l = leafById.get(id); return [t.applyX(l.x), t.applyY(l.y), l.r * t.k]; };
    const bend = (ax, ay, bx, by) => {
      if ((ax - bx) ** 2 + (ay - by) ** 2 < 64) return;
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo((ax + bx) / 2 + (by - ay) * 0.12, (ay + by) / 2 + (ax - bx) * 0.12, bx, by);
    };
    const curve = (s, d) => { const [ax, ay] = at(s), [bx, by] = at(d); bend(ax, ay, bx, by); };
    const stroke = (edges, alpha, width) => {
      for (const [k, list] of d3.group(edges, (e) => e.k)) {
        ctx.strokeStyle = colourOf[k]; ctx.globalAlpha = alpha; ctx.lineWidth = width;
        ctx.setLineDash(k === "dispatch" ? [3, 2] : []);
        ctx.beginPath();
        for (const e of list) curve(e.s, e.t);
        ctx.stroke();
      }
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    };
    if (flow) {
      ctx.strokeStyle = ink; ctx.lineWidth = 2; ctx.beginPath();
      for (let i = 0; i + 1 < flowSeq.length; i++) if (flowSeq[i].id !== flowSeq[i + 1].id) curve(flowSeq[i].id, flowSeq[i + 1].id);
      ctx.stroke();
      ctx.font = "700 11px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      for (const [id, label] of flowMarks) {
        const [x, y, r] = at(id), w = Math.max(18, ctx.measureText(label).width + 10), my = y - r - 11;
        ctx.fillStyle = ink; ctx.beginPath(); ctx.roundRect(x - w / 2, my - 9, w, 18, 9); ctx.fill();
        ctx.fillStyle = paper; ctx.fillText(label, x, my + 0.5);
      }
      return;
    }
    const focus = hovered || state.selected;
    const mine = focus && leafById.has(focus) ? kindEdges.filter((e) => e.s === focus || e.t === focus) : [];
    const fade = mine.length ? 0.35 : 1;
    if (state.lines === "blocks") stroke(lineEdges, 0.16 * fade, 0.7);
    else if (state.lines === "domains") {
      const open = new Set(root.children.filter((d) => isOpen(d, t.k)).map((d) => d.data.id));
      if (open.size) stroke(lineEdges.filter((e) => open.has(domOf(e.s)) || open.has(domOf(e.t))), 0.3 * fade, 0.8);
      else drawBundles(t, fade, !mine.length);
    }
    if (mine.length) stroke(mine, 0.95, 1.8);
    function drawBundles(t, fade, counts) {
      ctx.font = "600 10px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineCap = "round";
      const marks = [];
      for (const b of bundles) {
        const A = domNode.get(b.a), B = domNode.get(b.b);
        const ax0 = t.applyX(A.x), ay0 = t.applyY(A.y), bx0 = t.applyX(B.x), by0 = t.applyY(B.y);
        const len = Math.hypot(bx0 - ax0, by0 - ay0) || 1, ux = (bx0 - ax0) / len, uy = (by0 - ay0) / len;
        const ra = A.r * t.k * 0.85, rb = B.r * t.k * 0.85;
        if (ra + rb >= len) continue;
        const ax = ax0 + ux * ra, ay = ay0 + uy * ra, bx = bx0 - ux * rb, by = by0 - uy * rb;
        const w = 1 + 9 * Math.sqrt(b.n / maxBundle);
        ctx.strokeStyle = colourOf[b.k]; ctx.globalAlpha = 0.5 * fade; ctx.lineWidth = w;
        ctx.beginPath(); bend(ax, ay, bx, by); ctx.stroke();
        // The count sits at the middle of the curve (the quadratic curve at t = 0.5).
        if (counts && w >= 4) marks.push([fmt(b.n), (ax + bx) / 2 + (by - ay) * 0.06, (ay + by) / 2 + (ax - bx) * 0.06]);
      }
      ctx.globalAlpha = 0.92; ctx.lineCap = "butt";
      for (const [txt, mx, my] of marks) {
        const tw = ctx.measureText(txt).width + 8;
        ctx.fillStyle = paper; ctx.beginPath(); ctx.roundRect(mx - tw / 2, my - 8, tw, 16, 8); ctx.fill();
        ctx.fillStyle = ink; ctx.fillText(txt, mx, my + 0.5);
      }
      ctx.globalAlpha = 1;
    }
  }
  circles.on("mouseenter.lines", (ev, d) => { if (d.depth === 2) { hovered = d.data.id; drawLines(); } })
    .on("mouseleave.lines", () => { if (hovered) { hovered = null; drawLines(); } });

  function draw(t) {
    const k = t.k;
    drawLines(t);
    circles.attr("transform", (d) => `translate(${t.applyX(d.x)},${t.applyY(d.y)})`).attr("r", (d) => d.r * k);
    labels.each(function (d) {
      const show = d.depth === 1 ? !isOpen(d, k) : isOpen(d.parent, k);
      const txt = show ? labelText(d, k) : "";
      this.setAttribute("transform", `translate(${t.applyX(d.x)},${t.applyY(d.y) + 4})`);
      this.style.display = txt ? "" : "none";
      if (this.textContent !== txt) this.textContent = txt;
    });
  }
  const z = zoomable(svg, g, { apply: false, min: 0.5, max: 60, onZoom: draw, fitTransform: () => d3.zoomIdentity });
  const toDomain = (d) => {
    const k = Math.min(W, H) / (d.r * 2 + 20);
    return d3.zoomIdentity.translate(W / 2 - k * d.x, H / 2 - k * d.y).scale(k);
  };
  svg.on("click", () => { if (state.zoom) { state.zoom = ""; writeURL(true); renderTrail(); } z.fit(); });

  // Where the view is: the open domain under the centre of the frame. It sits in the filter row.
  const crumb = el("span", { class: "crumb" });
  document.getElementById("view-filters").append(z.controls, " ", crumb);
  function setCrumb() {
    const t = d3.zoomTransform(svg.node()), cx = t.invertX(W / 2), cy = t.invertY(H / 2);
    const here = root.children.find((d) => isOpen(d, t.k) && Math.hypot(d.x - cx, d.y - cy) <= d.r);
    crumb.replaceChildren(!here ? "Click a domain to zoom in. Scroll to zoom, drag to move." :
      el("span", {}, el("button", { class: "link", onclick: () => z.fit() }, "All domains"), " › ", here.data.domain.name));
  }
  z.zoom.on("end.crumb", setCrumb);
  circles.on("click", (ev, d) => {
    ev.stopPropagation();
    if (d.depth === 1) { if (!isOpen(d, d3.zoomTransform(svg.node()).k)) { state.zoom = d.data.id; writeURL(true); renderTrail(); z.set(toDomain(d), 600); } }
    else select(d.data.id);
  });
  z.set(d3.zoomIdentity);
  setCrumb();
  const sel = root.leaves().find((l) => l.data.id === state.selected);
  const asked = root.children.find((d) => d.data.id === state.zoom);
  if (asked) z.set(toDomain(asked), 600);
  else if (sel) z.set(toDomain(sel.parent), 600);

  highlight = () => circles.attr("stroke", (d) => (d.depth === 1 ? css("--axis") : d.data.id === state.selected ? css("--text-primary") : css("--surface-1")))
    .attr("stroke-width", (d) => (d.data.id === state.selected ? 2.5 : d.depth === 1 ? 1 : 1.5))
    .call(() => drawLines());
  highlight();
}

// The list form of Structure: one closed group per domain, so the Tab order is the domains, not every block.
// A block button selects it as a circle does; the details panel then lists its calls, data and callers.
function renderStructureList() {
  const inFlow = flowNodes(), home = `index.html?slice=${encodeURIComponent(slice)}&view=structure`;
  const filter = el("input", { type: "search", class: "sl-filter", placeholder: "Filter the list", "aria-label": "Filter the domains, blocks and entity types in the list" });
  const status = el("span", { class: "muted", role: "status" });
  const buttons = [];
  const groups = sys.domains.map((d) => {
    const nodes = sys.nodes.filter((n) => n.domain === d.id && (!inFlow || inFlow.has(n.id)))
      .sort((a, b) => d3.ascending(displayName(a).toLowerCase(), displayName(b).toLowerCase()));
    if (!nodes.length) return null;
    const items = nodes.map((n) => {
      const b = el("button", { type: "button", class: "link", "data-id": n.id, "aria-current": n.id === state.selected ? "true" : null, onclick: () => select(n.id) }, displayName(n));
      buttons.push(b);
      const li = el("li", {}, b, el("span", { class: "n" }, [KIND_LABEL[n.kind], n.rules?.total ? plural(n.rules.total, "rule", "rules") : null].filter(Boolean).join(", ")));
      li.dataset.text = [...searchText(n), displayName(n).toLowerCase(), d.name.toLowerCase()].join(" ");
      return li;
    });
    const det = el("details", { class: "sl-group", open: d.id === state.zoom || nodes.some((n) => n.id === state.selected) ? true : null },
      el("summary", {}, el("b", {}, d.name), el("span", { class: "muted" }, ` · ${plural(nodes.length, "node", "nodes")}`, d.phase ? ` · Phase ${d.phase}` : "")),
      el("p", { class: "sl-domain" }, el("a", { href: `${home}&zoom=${encodeURIComponent(d.id)}` }, "Show this domain in the diagram")),
      el("ul", { class: "links" }, items));
    det._items = items;
    return det;
  }).filter(Boolean);
  const total = buttons.length;
  const count = () => {
    const q = filter.value.trim().toLowerCase();
    let shownN = 0;
    for (const g of groups) {
      let any = 0;
      for (const li of g._items) { const on = !q || li.dataset.text.includes(q); li.hidden = !on; any += on; }
      g.hidden = !any; shownN += any;
      if (q && any) g.open = true;
    }
    status.textContent = q ? `${fmt(shownN)} of ${fmt(total)} shown.` : `${fmt(total)} blocks and entity types in ${fmt(groups.length)} domains${inFlow ? " of the flow" : ""}.`;
  };
  filter.addEventListener("input", count);
  stage.append(el("section", { class: "struct-list", "aria-label": "Domains and their blocks" },
    el("div", { class: "sl-head" }, filter, " ", status,
      el("span", { class: "muted" }, " Open a domain, then pick a block to see its details, calls and data.")),
    groups.length ? groups : el("p", { class: "muted" }, "No blocks in this flow.")));
  count();
  highlight = () => {
    for (const b of buttons) { if (b.dataset.id === state.selected) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current"); }
  };
}

function domainTip(d) {
  const nodes = d.leaves().map((l) => l.data.node);
  const rules = d3.sum(nodes, (n) => n.rules?.total || 0);
  return `<b>${esc(d.data.domain.name)}</b>${nodes.length} nodes, ${fmt(d3.sum(nodes, (n) => (n.kind === "datastore" ? 0 : n.loc || 0)))} lines, ${rules} rules` +
    (d.data.domain.phase ? `<br>Strangler phase: ${esc(d.data.domain.phase)}` : "") + "<br><span class='muted'>Click to zoom in.</span>";
}
function nodeTip(n) {
  const r = n.rules?.total ? `<br>${n.rules.total} rules (${n.rules.p0} P0)` : "";
  const extra = n.kind === "datastore" ? `<br>${n.readers} readers, ${n.writers} writers` : `<br>${fmt(n.loc)} lines`;
  const b = n.business;
  const head = b ? `<b>${esc(b.businessName)}</b><span class="code-name">${esc(n.name)}</span><br>${esc(b.summary)}<br>` +
    `<span class="muted">${esc(whatItDoes(n).source)}</span><br>` : `<b>${esc(n.name)}</b>`;
  return `${head}${esc(KIND_LABEL[n.kind])}${extra}${r}`;
}

// Dependencies: hierarchical edge bundling. Domains are arcs on a circle.
function renderDependencies() {
  const plumb = el("input", { type: "checkbox", checked: state.plumbing, onchange: (e) => { state.plumbing = e.target.checked; render(); } });
  const plumbRow = vpRow("Framework and outside groups", plumb, { check: true, hint: "The plumbing domains. They call or are called by most blocks." });
  markChanged(plumbRow, state.plumbing);
  vp.pane("filters").append(...vpGroup("Include", plumbRow), ...lineGroup(EDGE_KINDS));
  const W = stage.clientWidth, H = stage.clientHeight, R = Math.min(W, H) / 2 - 150;
  if (R <= 0) return;     // too small to draw; the ResizeObserver below draws it once the stage is larger
  const domains = sys.domains.filter((d) => state.plumbing || !PLUMBING.has(d.id));
  const root = d3.hierarchy({
    children: domains.map((d) => ({
      id: d.id, domain: d,
      children: sys.nodes.filter((n) => n.domain === d.id).sort((a, b) => d3.ascending(a.name, b.name)).map((n) => ({ id: n.id, node: n })),
    })),
  });
  d3.cluster().size([2 * Math.PI, R]).separation((a, b) => (a.parent === b.parent ? 1 : 6))(root);
  const leaves = root.leaves();
  const leafById = new Map(leaves.map((l) => [l.data.id, l]));
  const edges = sys.edges.filter((e) => EDGE_KINDS.includes(e.k) && state.edgeKinds.has(e.k) && leafById.has(e.s) && leafById.has(e.t) && e.s !== e.t);
  const inFlow = flowNodes();
  const line = d3.lineRadial().curve(d3.curveBundle.beta(0.85)).radius((d) => d.y).angle((d) => d.x);

  const svg = d3.select(stage).append("svg").attr("viewBox", [-W / 2, -H / 2, W, H]).attr("role", "img")
    .attr("aria-label", `${edges.length} dependencies between ${leafById.size} nodes, grouped by domain`);
  const g = svg.append("g");
  // Zoom grows the ring, but labels, dots, hit areas and lines keep their screen size. So the space
  // between two labels grows with the zoom, and more labels fit.
  let zoomK = 1;
  const z = zoomable(svg, g, { min: 0.4, max: 12, onZoom: (t) => {
    if (t.k !== zoomK) { zoomK = t.k; sizeForZoom(); placeLabels(); }
  } });
  document.getElementById("view-filters").append(z.controls);

  // Domain arcs. The domain names are drawn later, on top of the edges.
  const arcsG = g.append("g");
  const domArcs = root.children.map((d) => {
    const xs = d.leaves().map((l) => l.x);
    return { d, a0: d3.min(xs) - 0.004, a1: d3.max(xs) + 0.004 };
  });
  arcsG.selectAll("path").data(domArcs).join("path").attr("class", "domain-arc").attr("fill", css("--axis"));

  const paths = g.append("g").attr("fill", "none").selectAll("path").data(edges).join("path")
    .attr("d", (e) => line(leafById.get(e.s).path(leafById.get(e.t))))
    .attr("stroke", (e) => css(EDGE_VAR[e.k])).attr("stroke-width", 1).attr("vector-effect", "non-scaling-stroke")
    .attr("stroke-dasharray", (e) => (e.k === "dispatch" ? "3 2" : null));

  const nodes = g.append("g").selectAll("g").data(leaves).join("g")
    .attr("transform", (d) => `rotate(${(d.x * 180) / Math.PI - 90}) translate(${d.y},0)`);
  const dots = nodes.append("circle").attr("r", 2.5).attr("fill", (d) => css(KIND_VAR[d.data.node.kind]));
  const text = nodes.append("text").attr("dy", "0.31em").attr("font-size", 7.5)
    .attr("x", (d) => (d.x < Math.PI ? 14 : -14)).attr("text-anchor", (d) => (d.x < Math.PI ? "start" : "end"))
    .attr("transform", (d) => (d.x >= Math.PI ? "rotate(180)" : null))
    .text((d) => (state.labelBy === "business" && d.data.node.business ? d.data.node.business.businessName : d.data.node.name.replace(/ \(client layer\)$/, " ·TC")));
  // A wide, invisible hit target for each node. It works also when the label is hidden.
  const hits = nodes.append("rect").attr("fill", "transparent").style("cursor", "pointer");
  hits
    .on("mouseenter", (ev, d) => { hover(d.data.id); tip.show(ev, nodeTip(d.data.node) + edgeCount(d.data.id, edges)); })
    .on("mousemove", (ev, d) => tip.show(ev, nodeTip(d.data.node) + edgeCount(d.data.id, edges)))
    .on("mouseleave", () => { hover(null); tip.hide(); })
    .on("click", (ev, d) => select(d.data.id));

  // Domain names inside the ring, at a constant screen size. A name grows inward from the ring
  // (anchored at its outer end) and moves further in when its box meets a name already placed, or
  // when it would reach the ring. A name with no free place is left out; the arc tooltip names it.
  const namesG = g.append("g").attr("pointer-events", "none");
  function placeDomainNames(k) {
    namesG.selectAll("*").remove();
    const placed = [];
    for (const { d, a0, a1 } of domArcs) {
      const mid = (a0 + a1) / 2, sx = Math.sin(mid), sy = -Math.cos(mid);
      const name = d.data.domain.name.replace(/ \(.*\)$/, "");
      const w = textWidth(name, 12, 600) / k, h = 15 / k;
      const anchor = sx > 0.25 ? "end" : sx < -0.25 ? "start" : "middle";
      let box = null;
      for (let r = R - 30 / k; r > 40 / k; r -= 8 / k) {
        const cx = sx * r, cy = sy * r;
        const x0 = anchor === "end" ? cx - w : anchor === "start" ? cx : cx - w / 2;
        const cand = { x0: x0 - 3 / k, x1: x0 + w + 3 / k, y0: cy - h / 2, y1: cy + h / 2, cx, cy };
        const inside = [[cand.x0, cand.y0], [cand.x1, cand.y0], [cand.x0, cand.y1], [cand.x1, cand.y1]]
          .every(([px, py]) => Math.hypot(px, py) < R - 6 / k);
        if (inside && !placed.some((p) => cand.x0 < p.x1 && cand.x1 > p.x0 && cand.y0 < p.y1 && cand.y1 > p.y0)) { box = cand; break; }
      }
      if (!box) continue;
      placed.push(box);
      namesG.append("text").attr("class", "label-strong domain-name").attr("font-size", 12 / k).attr("dy", "0.35em")
        .style("paint-order", "stroke").attr("stroke", css("--surface-1")).attr("stroke-width", 4 / k)
        .attr("x", box.cx).attr("y", box.cy).attr("text-anchor", anchor).text(name);
    }
  }

  function sizeForZoom() {
    const k = zoomK;
    placeDomainNames(k);
    text.attr("font-size", 7.5 / k).attr("x", (d) => (d.x < Math.PI ? 14 : -14) / k);
    dots.attr("r", 2.5 / k);
    hits.attr("x", 0).attr("y", -4 / k).attr("width", 150 / k).attr("height", 8 / k)
      .attr("transform", (d) => (d.x >= Math.PI ? `rotate(180) translate(${-150 / k},0)` : null));
    arcsG.selectAll("path.domain-arc").attr("d", (a) => d3.arc().innerRadius(R + 4 / k).outerRadius(R + 10 / k)({ startAngle: a.a0, endAngle: a.a1 }));
  }
  sizeForZoom();

  // Labels on the ring: two labels must be at least 9 px apart on screen (font 7.5 px).
  // The focus node comes first, then its neighbours and the flow, then the others in ring order.
  let focusNow = null, nearNow = new Set();
  function placeLabels() {
    const gap = 9 / (R * zoomK);
    const prio = (d) => (d.data.id === focusNow ? 3 : nearNow.has(d.data.id) || inFlow?.has(d.data.id) ? 2 : 1);
    const order = [...leaves].sort((a, b) => prio(b) - prio(a) || a.x - b.x);
    const kept = [];
    const show = new Set();
    const far = (a, b) => Math.min(Math.abs(a - b), 2 * Math.PI - Math.abs(a - b)) >= gap;
    for (const d of order) {
      let lo = 0, hi = kept.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (kept[m] < d.x) lo = m + 1; else hi = m; }
      const nbrs = [kept[lo - 1], kept[lo], kept[0], kept[kept.length - 1]].filter((x) => x !== undefined);
      if (nbrs.every((x) => far(x, d.x))) { kept.splice(lo, 0, d.x); show.add(d); }
    }
    text.style("display", (d) => (show.has(d) ? null : "none"));
  }

  function hover(id) {
    const focusId = id || state.selected;
    const lit = (e) => {
      if (inFlow) return inFlow.has(e.s) && inFlow.has(e.t);
      return !focusId || e.s === focusId || e.t === focusId;
    };
    const anyFocus = focusId || inFlow;
    paths.attr("stroke-opacity", (e) => (lit(e) ? (anyFocus ? 0.85 : 0.22) : 0.04))
      .attr("stroke-width", (e) => (anyFocus && lit(e) ? 1.6 : 1));
    paths.filter(lit).raise();
    const near = new Set();
    if (focusId) for (const e of edges) if (e.s === focusId || e.t === focusId) { near.add(e.s); near.add(e.t); }
    focusNow = focusId; nearNow = near;
    placeLabels();
    text.attr("fill", (d) => (d.data.id === focusId ? css("--text-primary") : near.has(d.data.id) || inFlow?.has(d.data.id) ? css("--text-secondary") : anyFocus ? css("--text-muted") : null))
      .attr("font-weight", (d) => (d.data.id === focusId || near.has(d.data.id) || inFlow?.has(d.data.id) ? 600 : null))
      .attr("opacity", (d) => (!anyFocus || d.data.id === focusId || near.has(d.data.id) || inFlow?.has(d.data.id) ? 1 : 0.45));
  }
  highlight = () => hover(null);
  hover(null);
  if (state.selected && !leafById.has(state.selected) && byId.has(state.selected)) {
    document.getElementById("view-filters").append(tbChip("Selected node hidden", null, "The selected node is in a hidden domain. Turn on Framework and outside groups in the filters.", "warn"));
  }
}
function edgeCount(id, edges) {
  const o = edges.filter((e) => e.s === id).length, i = edges.filter((e) => e.t === id).length;
  return `<br>${o} out, ${i} in (shown kinds)`;
}

// Data use: who reads and writes each entity type. Domain grain or block grain.
function renderData() {
  const grain = vpRow("Rows", segmented([["domain", "By domain"], ["block", "By block"]], state.dataGrain, (g) => { state.dataGrain = g; render(); }, "Rows").el, { stack: true });
  markChanged(grain, state.dataGrain !== "domain");
  vp.pane("filters").append(...vpGroup("Grain", grain));
  const dataEdges = sys.edges.filter((e) => e.k === "read" || e.k === "write");
  const stores = sys.nodes.filter((n) => n.kind === "datastore")
    .sort((a, b) => d3.descending(a.writers, b.writers) || d3.descending(a.readers, b.readers) || d3.ascending(a.name, b.name));
  const rowKey = (id) => (state.dataGrain === "domain" ? byId.get(id).domain : id);
  const cells = d3.rollup(dataEdges, (v) => ({ read: new Set(v.filter((e) => e.k === "read").map((e) => e.s)), write: new Set(v.filter((e) => e.k === "write").map((e) => e.s)) }),
    (e) => rowKey(e.s), (e) => e.t);
  let rows = [...cells.keys()];
  if (state.dataGrain === "domain") rows.sort((a, b) => sys.domains.findIndex((d) => d.id === a) - sys.domains.findIndex((d) => d.id === b));
  else rows.sort((a, b) => d3.ascending(byId.get(a).domain, byId.get(b).domain) || d3.ascending(byId.get(a).name, byId.get(b).name));
  const inFlow = flowNodes();
  if (inFlow && state.dataGrain === "block") rows = rows.filter((r) => inFlow.has(r));
  const rowName = (r) => (state.dataGrain === "domain" ? domainById.get(r).name : displayName(byId.get(r)));

  // Margins come from the longest labels. Column names turn 60 degrees; 16 px columns keep 13.9 px
  // between rotated 10 px labels. Row names longer than 340 px are cut to fit.
  const rowSize = state.dataGrain === "domain" ? 12 : 9.5;
  const colW = d3.max(stores, (s) => textWidth(displayName(s), 10)) || 0;
  const cw = 16, ch = state.dataGrain === "domain" ? 26 : 13;
  const left = Math.min(340, (d3.max(rows, (r) => textWidth(rowName(r), rowSize)) || 0)) + 16;
  const top = Math.ceil(colW * Math.sin(Math.PI / 3)) + 20;
  // The matrix opens at full size, top left. Scroll to zoom, drag to move, Fit to see all of it.
  // Four layers keep the names in view: the cells move freely; the column names move sideways but stay
  // at the top; the row names move up and down but stay at the left; the corner covers where they meet. Each
  // frozen layer has a surface background, so cells slide under it and never show through the names.
  const Wc = left + stores.length * cw + Math.ceil(colW / 2) + 20, Hc = top + rows.length * ch + 20;
  const svgRoot = d3.select(stage).append("svg").attr("role", "img")
    .attr("aria-label", "Matrix of the blocks or domains that read and write each entity type");
  const body = svgRoot.append("g"), rowsG = svgRoot.append("g"), colsG = svgRoot.append("g"), corner = svgRoot.append("g");
  const surface = css("--surface-1");
  function place(t) {
    const fx = Math.max(t.x, 0), fy = Math.max(t.y, 0);
    body.attr("transform", `translate(${t.x},${t.y}) scale(${t.k})`);
    rowsG.attr("transform", `translate(${fx},${t.y}) scale(${t.k})`);
    colsG.attr("transform", `translate(${t.x},${fy}) scale(${t.k})`);
    corner.attr("transform", `translate(${fx},${fy}) scale(${t.k})`);
  }
  const z = zoomable(svgRoot, body, {
    min: 0.05, max: 8, labelPx: 9.5, apply: false, onZoom: place, wheelPans: true,
    fitTransform: () => {
      const r = svgRoot.node().getBoundingClientRect();
      const k = Math.max(0.05, Math.min(8, r.width / Wc, r.height / Hc));
      return d3.zoomIdentity.scale(k);
    },
  });
  // Like frozen panes: the top-left corner of the matrix never moves right of or below the top-left
  // corner of the frame, at any zoom. So the column names always sit at the top edge and the row names at
  // the left edge. The far edges stop at the frame too, when the matrix is larger than the frame.
  z.zoom.constrain((t, extent) => {
    const fw = extent[1][0] - extent[0][0], fh = extent[1][1] - extent[0][1];
    const x = Math.min(0, Math.max(t.x, fw - Wc * t.k)), y = Math.min(0, Math.max(t.y, fh - Hc * t.k));
    return d3.zoomIdentity.translate(x, y).scale(t.k);
  });
  document.getElementById("view-filters").append(z.controls,
    infoIcon("Scroll to move. Ctrl + scroll to zoom. Left half of a cell: reads. Right half: writes. Columns: entity types, most writers first."));
  const x = (i) => left + i * cw, y = (i) => top + i * ch;

  // Cells and the hairline grid.
  body.append("g").selectAll("line").data(rows).join("line")
    .attr("x1", left).attr("x2", x(stores.length)).attr("y1", (d, i) => y(i) + ch).attr("y2", (d, i) => y(i) + ch)
    .attr("stroke", css("--grid"));
  const g = body.append("g");
  rows.forEach((r, ri) => {
    const row = cells.get(r);
    stores.forEach((s, si) => {
      const c = row.get(s.id);
      if (!c) return;
      const half = (cw - 2) / 2;
      const cell = g.append("g").attr("transform", `translate(${x(si) + 1},${y(ri) + 1})`).style("cursor", "pointer");
      cell.append("rect").attr("width", cw - 2).attr("height", ch - 2).attr("fill", css("--surface-2")).attr("rx", 2);
      const scale = state.dataGrain === "domain" ? (n) => Math.min(1, 0.35 + n / 8) : () => 1;
      if (c.read.size) cell.append("rect").attr("width", half).attr("height", ch - 2).attr("rx", 2)
        .attr("fill", css("--series-3")).attr("opacity", scale(c.read.size));
      if (c.write.size) cell.append("rect").attr("x", half).attr("width", half).attr("height", ch - 2).attr("rx", 2)
        .attr("fill", css("--series-2")).attr("opacity", scale(c.write.size));
      cell.on("mousemove", (ev) => tip.show(ev, `<b>${esc(rowName(r))} · ${esc(displayName(s))}</b>` +
        `${c.read.size} reading block(s), ${c.write.size} writing block(s)` +
        (state.dataGrain === "domain" ? `<br><span class='muted'>Darker means more blocks.</span>` : "")))
        .on("mouseleave", () => tip.hide())
        .on("click", () => select(state.dataGrain === "domain" ? s.id : r));
    });
  });

  // Row names, frozen at the left. The background reaches far up and down, so no cell shows beside a name.
  rowsG.append("rect").attr("x", -2000).attr("y", top).attr("width", left + 2000).attr("height", Hc - top + 4000).attr("fill", surface);
  rowsG.append("g").selectAll("text").data(rows).join("text")
    .attr("x", left - 8).attr("y", (d, i) => y(i) + ch / 2 + 3).attr("text-anchor", "end")
    .attr("font-size", rowSize)
    .attr("font-weight", (d) => (d === state.selected ? 700 : null))
    .text((d) => fitText(rowName(d), left - 16, rowSize)).style("cursor", state.dataGrain === "block" ? "pointer" : null)
    .on("click", (ev, d) => state.dataGrain === "block" && select(d))
    .append("title").text((d) => rowName(d));

  // Column names, frozen at the top, with a hairline under them.
  colsG.append("rect").attr("x", left).attr("y", -2000).attr("width", Wc - left + 4000).attr("height", top + 2000).attr("fill", surface);
  colsG.append("line").attr("x1", left).attr("x2", Wc + 4000).attr("y1", top - 1).attr("y2", top - 1).attr("stroke", css("--axis"));
  colsG.append("g").selectAll("text").data(stores).join("text")
    .attr("transform", (d, i) => `translate(${x(i) + cw / 2 + 3},${top - 6}) rotate(-60)`).attr("font-size", 10)
    .attr("font-weight", (d) => (d.id === state.selected ? 700 : null)).text((d) => displayName(d))
    .style("cursor", "pointer").on("click", (ev, d) => select(d.id))
    .append("title").text((d) => d.name);

  // Corner: covers where the frozen names meet. The explanation is in the filter row, so it does not scale.
  corner.append("rect").attr("x", -2000).attr("y", -2000).attr("width", left + 2000).attr("height", top + 2000).attr("fill", surface);
  z.set(d3.zoomIdentity);
}

// The Source cell: the same pills as the details panel.
function srcPills(n) {
  if (n.business) return businessPills(n.business);
  if (n.designer?.entity || n.designer?.text) return [pill("Designer text")];
  return "–";
}

// Table columns: the user's choice is kept in localStorage. With no choice, a window under 1600 px starts without
// the columns that matter least to an SME; the Columns menu shows them again. The two names always show.
const COL_KEY = "explorer.systemColumns";
const COL_FIXED = new Set(["biz", "name"]);
const COL_NARROW_HIDDEN = ["src", "loc", "decisions", "in", "out"];
function hiddenColumns() {
  try { const v = JSON.parse(localStorage.getItem(COL_KEY)); if (Array.isArray(v?.hidden)) return new Set(v.hidden); } catch { /* no saved choice */ }
  return new Set(innerWidth < 1600 ? COL_NARROW_HIDDEN : []);
}
const shownColumns = (cols) => { const h = hiddenColumns(); return new Set(cols.map((c) => c[0]).filter((k) => COL_FIXED.has(k) || !h.has(k))); };
function columnMenu(cols, shown, onChange) {
  const save = () => localStorage.setItem(COL_KEY, JSON.stringify({ hidden: cols.map((c) => c[0]).filter((k) => !shown.has(k)) }));
  const label = () => `Columns (${shown.size} of ${cols.length})`;
  const text = el("span", {}, label());
  const btn = el("button", { type: "button", class: "tb-btn", "aria-expanded": "false", "aria-controls": "sys-columns", "aria-haspopup": "true" }, text);
  const boxes = new Map();
  const set = (k, on) => { if (on) shown.add(k); else shown.delete(k); boxes.get(k).checked = on; onChange(k, on); };
  const pop = el("div", { class: "pop col-pop", id: "sys-columns", role: "group", "aria-label": "Columns to show", hidden: true },
    cols.map(([k, name]) => {
      const box = el("input", { type: "checkbox", checked: shown.has(k) ? true : null, disabled: COL_FIXED.has(k) ? true : null,
        onchange: (e) => { set(k, e.target.checked); save(); text.textContent = label(); } });
      boxes.set(k, box);
      return el("label", { class: "col-opt", title: COL_FIXED.has(k) ? "This column always shows" : null }, box, name);
    }),
    el("div", { class: "col-actions" },
      el("button", { type: "button", onclick: () => { cols.forEach(([k]) => set(k, true)); save(); text.textContent = label(); } }, "Show all columns"),
      el("button", { type: "button", onclick: () => {
        localStorage.removeItem(COL_KEY);
        const def = shownColumns(cols); cols.forEach(([k]) => set(k, def.has(k))); text.textContent = label();
      } }, "Default columns")));
  const wrap = el("span", { class: "tb-menu" }, btn, pop);
  // common.js closes every .tb-menu pop on a document click or Escape; a click inside this menu must not close it.
  wrap.addEventListener("click", (e) => e.stopPropagation());
  const close = (refocus) => {
    if (pop.hidden) return;
    pop.hidden = true; btn.setAttribute("aria-expanded", "false");
    if (refocus) btn.focus();
  };
  btn.addEventListener("click", () => {
    if (!pop.hidden) return close(false);
    pop.hidden = false; btn.setAttribute("aria-expanded", "true");
    pop.querySelector("input:not(:disabled)")?.focus();
  });
  wrap.addEventListener("keydown", (e) => { if (e.key === "Escape" && !pop.hidden) { e.preventDefault(); close(true); } });
  wrap.addEventListener("focusout", (e) => { if (!wrap.contains(e.relatedTarget) && e.relatedTarget) close(false); });
  return wrap;
}

let tableScroll = null;

// Table: the accessible view of every node, with sortable columns.
function renderTable() {
  const f = document.getElementById("view-filters");
  const sources = ["All", "AI summary, not reviewed", "AI summary, out of date", "Designer text", "None"];
  f.append(el("label", {}, "Source ", el("select", { onchange: (e) => { state.sourceFilter = e.target.value === "All" ? "" : e.target.value; tableScroll = 0; render(); } },
    sources.map((v) => el("option", { value: v, selected: (state.sourceFilter || "All") === v ? true : null }, v)))));
  const cols = [
    ["biz", "Business name", (n) => n.business?.businessName ?? ""], ["name", "Code name", (n) => n.name],
    ["what", "What it does", (n) => whatItDoes(n).text], ["src", "Source", (n) => whatItDoes(n).source],
    ["kind", "Kind", (n) => KIND_LABEL[n.kind]],
    ["prod", "Production", (n) => (n.hasCode ? productionLabel(n.prod) : "")],
    ["domain", "Domain", (n) => domainById.get(n.domain)?.name], ["loc", "Lines", (n) => (n.kind === "datastore" ? null : n.loc), true],
    ["decisions", "Decisions", (n) => n.decisions, true], ["rules", "Rules", (n) => n.rules?.total, true],
    ["p0", "P0", (n) => n.rules?.p0, true], ["sme", "SME questions", (n) => n.rules?.sme, true],
    ["in", "Called by", (n) => n.callersIn ?? (inc.get(n.id) || []).filter((e) => e.k === "call").length, true],
    ["out", "Calls", (n) => n.callsOut ?? (out.get(n.id) || []).filter((e) => e.k === "call").length, true],
  ];
  const inFlow = flowNodes();
  if (sys.production) {
    const opts = ["All", "Same as production", "Same as production except zzz_ calls", "Differs from production", "Not in production", "Production not checked"];
    f.append(" ", el("label", { title: `Compared with OpenGrok PROD on ${sys.production.checked}` }, "Production ",
      el("select", { onchange: (e) => { state.prodFilter = e.target.value === "All" ? "" : e.target.value; tableScroll = 0; render(); } },
        opts.map((v) => el("option", { value: v, selected: (state.prodFilter || "All") === v ? true : null }, v)))));
  }
  // Exact match, except "Differs from production", whose label ends with the number of lines.
  const prodOk = (n) => {
    if (!state.prodFilter) return true;
    if (!n.hasCode) return false;
    const label = productionLabel(n.prod);
    return label === state.prodFilter || (state.prodFilter === "Differs from production" && label.startsWith(state.prodFilter));
  };
  const rows = sys.nodes.filter((n) => (!inFlow || inFlow.has(n.id)) && (!state.sourceFilter || whatItDoes(n).source === state.sourceFilter) && prodOk(n));
  f.append(el("span", { class: "muted" }, ` ${fmt(rows.length)} rows.`));
  const col = cols.find((c) => c[0] === state.sort.key) || cols.find((c) => c[0] === "rules");
  rows.sort((a, b) => state.sort.dir * d3.ascending(col[2](a) ?? -1, col[2](b) ?? -1));
  const shown = shownColumns(cols);
  const sortBy = (k, num) => {
    state.sort = { key: k, dir: state.sort.key === k ? -state.sort.dir : num ? -1 : 1 }; tableScroll = 0; render();
    stage.querySelector(`th button[data-sort="${k}"]`)?.focus();
  };
  const cellClass = (k, num) => [num ? "num" : k === "what" ? "what" : k === "src" || k === "prod" ? "src" : k === "name" ? "code-name" : null, k === "biz" ? "id-cell" : null].filter(Boolean).join(" ") || null;
  // The first cell of each row is the identifier and a button that selects the row, so the keyboard can select too.
  const firstCell = (n) => el("button", { type: "button", class: "link row-pick", "aria-current": n.id === state.selected ? "true" : null,
    title: `Show the details of ${n.name}`, onclick: (e) => { e.stopPropagation(); select(n.id); } },
  n.business?.businessName || el("span", { class: "code-name" }, n.name));
  const table = el("table", { class: "grid sys-table" },
    el("thead", {}, el("tr", {}, cols.map(([k, label, , num]) => {
      const on = state.sort.key === k;
      return el("th", { class: cellClass(k, num), scope: "col", "data-col": k, hidden: shown.has(k) ? null : true,
        "aria-sort": on ? (state.sort.dir > 0 ? "ascending" : "descending") : null },
      el("button", { type: "button", class: "sort", "data-sort": k, title: COUNT_TITLE[k] ? `${COUNT_TITLE[k]}. Sort by ${label}.` : `Sort by ${label}`, onclick: () => sortBy(k, num) },
        label, el("span", { class: "sort-ind", "aria-hidden": "true" }, on ? (state.sort.dir > 0 ? " ▲" : " ▼") : "")));
    }))),
    el("tbody", {}, rows.map((n) => el("tr", { onclick: () => select(n.id), class: n.id === state.selected ? "sel" : null },
      cols.map(([k, , get, num]) => el("td", { class: cellClass(k, num), "data-col": k, hidden: shown.has(k) ? null : true },
        k === "biz" ? firstCell(n) : num ? countCell(k, n, get(n)) : k === "src" ? srcPills(n) : k === "prod" ? (n.hasCode ? productionPill(n.prod, sys.production?.checked) : "–") : (get(n) ?? "")))))));
  const hint = el("span", { class: "muted scroll-hint" });
  const updateHint = () => {
    const more = stage.scrollWidth > stage.clientWidth + 1;
    hint.textContent = more ? "Scroll right for more columns." : "";
  };
  f.append(" ", columnMenu(cols, shown, (k, on) => {
    for (const c of table.querySelectorAll(`[data-col="${k}"]`)) c.hidden = !on;
    updateHint();
  }), " ", hint);
  stage.append(table);
  updateHint();
  const rowsById = new Map([...table.tBodies[0].rows].map((tr, i) => [tr, rows[i].id]));
  highlight = () => {
    for (const tr of table.tBodies[0].rows) {
      const b = tr.querySelector(".row-pick"), on = rowsById.get(tr) === state.selected;
      tr.classList.toggle("sel", on);
      if (b) { if (on) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current"); }
    }
  };
  // Back returns to the same rows: the scroll position is kept in the history entry of this view.
  stage.scrollTop = tableScroll ?? history.state?.tableScroll ?? 0;
  tableScroll = null;
  stage.onscroll = () => {
    clearTimeout(stage._t);
    stage._t = setTimeout(() => history.replaceState({ ...(history.state || {}), tableScroll: stage.scrollTop }, "", location.href), 150);
  };
}

// Knowledge: the knowledge base answers that rule cards link to (the link pass), one row per answer.
// The links are AI output. Each rule opens its card in the Code Explorer, where the quote and the reason are.
// The words that differ between the two sources of links.
const KB_SOURCE = {
  kbase: { label: "knowledge base", what: "knowledge base answers", one: "answer", many: "answers", col: "knowledge base answer", key: "kb",
    pills: ["AI linked", "Not reviewed"] },
  legislation: { label: "Legislation", what: "provisions of the legislation", one: "provision", many: "provisions",
    col: "Provision", key: "leg", pills: ["AI linked", "Not reviewed", "Not legal advice"] },
};

function renderKnowledge() {
  const f = document.getElementById("view-filters");
  const sources = Object.keys(KB_SOURCE).filter((s) => sys[s === "kbase" ? "knowledge" : "legislation"]);
  const s = KB_SOURCE[state.kbSource], k = sys[state.kbSource === "kbase" ? "knowledge" : "legislation"];
  if (sources.length > 1) {
    f.append(el("label", {}, "Source ", el("select", { onchange: (e) => { state.kbSource = e.target.value; render(); } },
      sources.map((v) => el("option", { value: v, selected: state.kbSource === v ? true : null }, KB_SOURCE[v].label)))), " ");
  }
  const rel = state.kbRelation;
  f.append(el("label", {}, "Relation ", el("select", { onchange: (e) => { state.kbRelation = e.target.value; render(); } },
    [["", "All"], ...Object.entries(KB_RELATION), ["split", "AI judges disagree"]].map(([v, t]) => el("option", { value: v, selected: rel === v ? true : null }, t)))));
  const keep = (r) => !rel || (rel === "split" ? r.agreed === false : r.agreed !== false && r.relation === rel);
  const ruleById = new Map(sys.rules.map((r) => [r.id, r]));
  const cardLink = (id) => {
    const r = ruleById.get(id), main = r?.refs.find((x) => x.primary) || r?.refs[0];
    return main && byId.get(main.block)?.hasCode ? codeLink(main.block) + `&tab=rules&rule=${encodeURIComponent(id)}` : null;
  };
  const rows = k.answers.map((a) => ({ ...a, rules: a.rules.filter(keep) })).filter((a) => a.rules.length);
  const c = (r) => r[s.key];
  const unlinked = sys.rules.filter((r) => c(r) && !c(r).supports && !c(r).conflicts && !c(r).context && !c(r).split && !c(r).general);
  const gen = k.general;
  const notChecked = sys.rules.filter((r) => !c(r)).length;
  stage.append(
    el("div", { class: "kb-head" },
      el("p", {}, `Two AI judges (${k.models?.judges || "AI"}) linked rule cards to ${s.what}. `,
        `Each judge reads the ${s.many} through one lens (${Object.values(k.models?.lenses || {}).join(" and ") || "two lenses"}), and neither sees the other. `,
        `When the two differ, a third judge (${Object.values(k.models?.tiebreak || {}).join("") || "change impact"}) votes, and 2 of 3 decide. `,
        `A link that the votes do not settle shows as "AI judges disagree". A single "conflicts" vote always stays, as "One judge sees a conflict". `,
        // Links from legislation_map.py (no RRF of their own): the candidates are legislation rule cards (LRULE-NNN).
        state.kbSource === "legislation" && k.rrfK == null ? "AI first wrote legislation rule cards (LRULE-NNN) from the provisions. For each rule card, the candidates are the cards of the provisions that the phase 1 hybrid search found, and the cards with the best vector similarity. "
          + "An adversarial critic then tried to refute each \"supports\" and \"conflicts\" link. The Legislation page lists the legislation rules with no code rule. "
        : k.vectorIndex ? `The search joins a full-text search on ${k.index} and a vector search on ${k.vectorIndex} by reciprocal rank fusion (RRF, k = ${k.rrfK}), as the Kbaseter service does. `
          : `The search is a full-text search on ${k.index}. `,
        state.kbSource === "legislation" ? (k.rrfK == null ? "" : "A third search branch takes the provisions that the graph joins to the knowledge base answers of the rule (IMPLEMENTED_BY). The candidates are sections in force. ")
          : `The reference keys are ${k.refs.join(", ").toLowerCase().replace(/_/g, " ")}. `,
        gen?.answers.length ? `${plural(gen.answers.length, `${s.one} is`, `${s.many} are`)} general context: ${gen.answers.length === 1 ? "it links" : "they link"} as context only to ${gen.minRules} or more rules in ${gen.minDomains} or more domains. ` +
          "The block summaries list them once, and the rule cards do not repeat them. " : "",
        `Checked: ${plural(k.checked, "rule", "rules")}, ${fmt(k.linked)} with a link. Not checked: ${fmt(notChecked)}. Run on ${k.generated.slice(0, 10)}.`),
      el("p", {}, s.pills.map((p) => pill(p)), " No SME has checked these links.",
        state.kbSource === "kbase" ? " The answer links work only on the corporate network." : " The provision links open the current version on the legislation website.")),
    el("table", { class: "grid" },
      el("thead", {}, el("tr", {}, el("th", { scope: "col" }, s.col), el("th", { scope: "col" }, "Kind"),
        el("th", { scope: "col", class: "num" }, "Rules"), el("th", { scope: "col" }, "Rule cards"))),
      el("tbody", {}, rows.map((a) => el("tr", {},
        el("td", { class: "what" }, el("a", { href: a.url, target: "_blank", rel: "noopener", title: `${s.col} ${a.id}` }, `${a.title}`),
          a.version ? el("span", { class: "muted" }, ` version ${a.version}`) : null,
          a.general ? [" ", el("span", { class: "chip", title: "Listed once in each block summary, not on the rule cards" }, "General context")] : null),
        el("td", {}, a.ref.toLowerCase().replace(/_/g, " ")),
        el("td", { class: "num" }, fmt(a.rules.length)),
        el("td", {}, a.rules.map((r) => {
          const href = cardLink(r.id), name = ruleById.get(r.id)?.name || "";
          return el("div", { class: `kb-rule kb-${r.relation}` }, el("span", { class: "chip" }, KB_RELATION[r.relation]),
            voteChips(r), " ",
            href ? el("a", { href, title: name }, r.id) : el("span", { title: name }, r.id), el("span", { class: "muted" }, ` ${r.priority} · ${name}`));
        })))))),
    unlinked.length ? el("p", { class: "secondary kb-foot" }, `Checked, with no ${s.label === "knowledge base" ? "knowledge base" : "legislation"} link: `,
      unlinked.flatMap((r, i) => { const href = cardLink(r.id); return [i ? ", " : "", href ? el("a", { href, title: r.name }, r.id) : r.id]; }), ".") : null);
  f.append(el("span", { class: "muted" }, ` ${plural(rows.length, s.one, s.many)}.`));
}

render();
// The diagrams fit the stage. Draw them again when its size changes: a window resize, the nav or the view panel
// opening, or the first layout, when the stage can still have no height.
let stageSize = `${stage.clientWidth}x${stage.clientHeight}`;
new ResizeObserver(() => {
  const now = `${stage.clientWidth}x${stage.clientHeight}`;
  if (now === stageSize) return;
  stageSize = now;
  if (state.view === "structure" || state.view === "dependencies") render();
}).observe(stage);
