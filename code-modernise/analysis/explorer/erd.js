// ERD page: entity types of a slice with their attributes, keys, DB2 tables and relationships.
// The data is data/<slice>/erd.json (fetch_erd_graph.py, then build_erd_data.py). The page is self-contained:
// a later side-nav shell can load it as it is.
import { el, esc, fmt, tooltip, loadJSON, textWidth, loadSlice, navShell, zoomable, pill, viewPanel, vpGroup, vpRow, markChanged, moreMenu, keyOverlay, infoIcon, tbChip, attributeUsage, usageTable, rememberFocus,
  fold as foldPart, panelHead, facts, panelGroup, panelLinks, panelFoot } from "./common.js";

const { slices, slice, sys } = await loadSlice();
const stage = document.getElementById("stage");
const panel = document.getElementById("panel");
const shell = navShell({ page: "erd", slices, slice });
document.getElementById("ai-note").textContent =
  "The entity types, attributes, keys and relationships are quoted from the CA Gen encyclopaedia graph. No AI wrote them. The read and write blocks come from the code analysis of the slice.";

let erd;
try { erd = await loadJSON(`data/${slice}/erd.json`); } catch (e) {
  stage.append(el("p", { class: "secondary", style: "padding:16px" }, `No ERD data for this slice. Run fetch_erd_graph.py ${slice}, then build_erd_data.py ${slice}. (${e.message})`));
  throw e;
}

// Where each attribute is used in the block files of the slice (build_attribute_usage.py). It can be null.
const usage = await attributeUsage(slice);
const ent = new Map(erd.entities.map((e) => [e.name, e]));
const byTable = new Map(erd.entities.filter((e) => e.table).map((e) => [e.table, e.name]));
const setById = new Map(erd.sets.map((s) => [s.id, s]));
const adj = new Map(erd.entities.map((e) => [e.name, new Set()]));
for (const r of erd.relationships) { adj.get(r.from)?.add(r.to); adj.get(r.to)?.add(r.from); }
const sysNode = new Map(sys.nodes.map((n) => [n.id, n]));
const tip = tooltip();
const fetched = new Date(erd.source.fetched).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });
const trust = `Quoted from the encyclopaedia graph ${erd.source.graph}, ${erd.source.model}, fetched on ${fetched}.`;
shell.foot({ pills: [pill("Designer text", trust)], trust, built: erd.built });

// Accept "MAKE", "make", "ds:make" or a table name such as "TJ66MK".
const norm = (s) => {
  const n = String(s || "").trim().replace(/^ds:/i, "").toUpperCase();
  return ent.has(n) ? n : byTable.get(n) || null;
};
const lc = (s) => String(s || "").toLowerCase().replace(/_/g, " ");
// "Words" names: MODEL_ASSEMBLY becomes "Model assembly". Abbreviations stay in capitals. The words come from the
// code name only, so no AI text enters the diagram.
const CAPS = new Set(["ID", "TS", "IP", "SK", "client layer", "the legacy system"]);
const words = (s) => String(s || "").split("_").filter(Boolean)
  .map((w, i) => (CAPS.has(w) ? w : i ? w.toLowerCase() : w[0] + w.slice(1).toLowerCase())).join(" ");
const nm = (s) => (state.names === "words" ? words(s) : s);

// ---------------------------------------------------------------- URL state
// slice; focus + depth (one entity and its neighbours), or set (a named set), or entities (a chosen list), or
// connect + steps (the shortest paths between chosen entity types); attrs (keys, all, none); select (the entity in
// the details panel); attr (an attribute of the selected entity: its list of uses shows in the panel).
const STEPS = 3;
const state = { mode: "focus", focus: "", depth: 1, set: "", list: [], connect: [], steps: STEPS, attrs: "keys", names: "code", lines: "right", select: "", attr: "" };
function readURL() {
  const q = new URLSearchParams(location.search);
  state.attrs = ["all", "none"].includes(q.get("attrs")) ? q.get("attrs") : "keys";
  state.depth = q.get("depth") === "2" ? 2 : 1;
  state.names = q.get("names") === "words" ? "words" : "code";
  state.lines = q.get("lines") === "straight" ? "straight" : "right";
  state.select = norm(q.get("select")) || "";
  state.attr = state.select ? (q.get("attr") || "").toUpperCase() : "";
  state.steps = Math.max(1, Math.min(4, +q.get("steps") || STEPS));
  const list = (q.get("entities") || "").split(",").map(norm).filter(Boolean);
  const connect = (q.get("connect") || "").split(",").map(norm).filter(Boolean);
  if (connect.length) Object.assign(state, { mode: "connect", connect: [...new Set(connect)] });
  else if (list.length) Object.assign(state, { mode: "list", list: [...new Set(list)] });
  else if (setById.has(q.get("set"))) Object.assign(state, { mode: "set", set: q.get("set") });
  else if (norm(q.get("focus"))) Object.assign(state, { mode: "focus", focus: norm(q.get("focus")) });
  else if (setById.has(erd.defaultView?.set)) Object.assign(state, { mode: "set", set: erd.defaultView.set });
  else if (ent.has(erd.defaultView?.focus)) Object.assign(state, { mode: "focus", focus: erd.defaultView.focus });
  else Object.assign(state, { mode: "focus", focus: erd.entities.find((e) => e.inSlice)?.name || erd.entities[0].name });
}
function urlFor(over = {}) {
  const st = { ...state, ...over };
  const u = new URL(location.pathname, location.href);
  u.searchParams.set("slice", slice);
  if (st.mode === "focus") { u.searchParams.set("focus", st.focus); if (st.depth === 2) u.searchParams.set("depth", "2"); }
  if (st.mode === "set") u.searchParams.set("set", st.set);
  if (st.mode === "list") u.searchParams.set("entities", st.list.join(","));
  if (st.mode === "connect") { u.searchParams.set("connect", st.connect.join(",")); if (st.steps !== STEPS) u.searchParams.set("steps", st.steps); }
  if (st.attrs !== "keys") u.searchParams.set("attrs", st.attrs);
  if (st.names === "words") u.searchParams.set("names", "words");
  if (st.lines === "straight") u.searchParams.set("lines", "straight");
  if (st.select) u.searchParams.set("select", st.select);
  if (st.select && st.attr) u.searchParams.set("attr", st.attr);
  return u;
}
// A change of the selection only keeps the diagram; any other change draws it again.
const drawKey = () => JSON.stringify([state.mode, state.focus, state.depth, state.set, state.list, state.connect, state.steps, state.attrs, state.names, state.lines]);
let drawn = "";
function go(over, push = true) {
  // Another selection closes the list of uses.
  if ("select" in over && over.select !== state.select && !("attr" in over)) over = { ...over, attr: "" };
  const before = state.select;
  Object.assign(state, over);
  const u = urlFor();
  if (u.href !== location.href) (push ? history.pushState(null, "", u) : history.replaceState(null, "", u));
  update();
  // A selection from the list or a link: bring its box into the view.
  if (state.select && state.select !== before) reveal(state.select);
}
function update() {
  if (drawKey() === drawn) { renderTrail(); renderPanel(); } else render();
}
addEventListener("popstate", () => { readURL(); update(); });
const link = (text, over, title) => el("a", { href: urlFor(over).href, title,
  onclick: (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; e.preventDefault(); go(over); } }, text);
const codeLink = (id) => `code.html?slice=${encodeURIComponent(slice)}&block=${encodeURIComponent(id)}&tab=entities`;

// Breadth-first distances from one entity type over the relationships, to at most `limit` steps.
function distances(from, limit = Infinity) {
  const dist = new Map([[from, 0]]);
  let edge = [from];
  for (let d = 1; d <= limit && edge.length; d++) {
    const next = [];
    for (const n of edge) for (const m of adj.get(n) || []) if (!dist.has(m)) { dist.set(m, d); next.push(m); }
    edge = next;
  }
  return dist;
}
// Connect mode: for each pair of chosen entity types, the shortest paths of at most state.steps relationships. An
// entity type is on a shortest path when its distances from the two ends add up to the length of the path. The
// diagram shows the union of these paths, and only the relationships on them. This is the team Cypher
// (make)-[:RELATED_TO_ENTITY]-(model)-[:RELATED_TO_ENTITY*1..3]-(contObj), for any chosen entity types.
const PATH_LIST = 5;
let connectCache = null;
function connectPaths() {
  const names = state.connect.filter((n) => ent.has(n));
  const key = JSON.stringify([names, state.steps]);
  if (connectCache?.key === key) return connectCache;
  const D = new Map(names.map((n) => [n, distances(n, state.steps)]));
  const nodes = new Set(names), rels = new Set(), pairs = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const a = names[i], b = names[j], da = D.get(a), db = D.get(b), d = da.get(b);
    if (d === undefined) { pairs.push({ a, b, steps: null, count: 0, paths: [] }); continue; }
    const on = (v) => da.has(v) && db.has(v) && da.get(v) + db.get(v) === d;
    for (const r of erd.relationships) if (on(r.from) && on(r.to) && Math.abs(da.get(r.from) - da.get(r.to)) === 1) { rels.add(r); nodes.add(r.from); nodes.add(r.to); }
    // The number of shortest paths, layer by layer from a. Then the first few paths, in name order.
    const ways = new Map([[a, 1]]);
    for (const v of [...da.keys()].filter(on).sort((x, y) => da.get(x) - da.get(y))) {
      if (v !== a) ways.set(v, [...adj.get(v)].filter((u) => on(u) && da.get(u) === da.get(v) - 1).reduce((sum, u) => sum + (ways.get(u) || 0), 0));
    }
    const paths = [];
    (function walk(v, p) {
      if (paths.length >= PATH_LIST) return;
      if (v === b) { paths.push(p); return; }
      for (const m of [...adj.get(v)].filter((u) => on(u) && da.get(u) === da.get(v) + 1).sort()) walk(m, [...p, m]);
    })(a, [a]);
    pairs.push({ a, b, steps: d, count: ways.get(b), paths });
  }
  // Are all the chosen entity types joined, directly or through another chosen one?
  const root = new Map(names.map((n) => [n, n]));
  const find = (n) => (root.get(n) === n ? n : find(root.get(n)));
  for (const p of pairs) if (p.steps !== null) root.set(find(p.a), find(p.b));
  connectCache = { key, names, nodes, rels, pairs, joined: new Set(names.map(find)).size === 1 };
  return connectCache;
}
// Focus mode: the number of entity types within each number of steps of the focus (not counting it), and the
// relationships between them. The team counts this for MAKE (20 Oct 2026).
const DEPTH_COUNTS = 4;
function depthCounts(focus) {
  const dist = distances(focus, DEPTH_COUNTS);
  return d3.range(1, DEPTH_COUNTS + 1).map((d) => {
    const within = (n) => dist.has(n) && dist.get(n) <= d;
    return { d, entities: [...dist.values()].filter((x) => x > 0 && x <= d).length,
      rels: erd.relationships.filter((r) => within(r.from) && within(r.to)).length };
  });
}
function shownNames() {
  if (state.mode === "list") return state.list.filter((n) => ent.has(n));
  if (state.mode === "connect") return [...connectPaths().nodes];
  if (state.mode === "set") return setById.get(state.set).entities.filter((n) => ent.has(n));
  const seen = new Set([state.focus]);
  let edge = [state.focus];
  for (let d = 0; d < state.depth; d++) {
    const next = [];
    for (const n of edge) for (const m of adj.get(n) || []) if (!seen.has(m)) { seen.add(m); next.push(m); }
    edge = next;
  }
  return [...seen];
}
function title() {
  if (state.mode === "set") return setById.get(state.set).name;
  if (state.mode === "list") return `Chosen list of ${state.list.length} entity types`;
  if (state.mode === "connect") return `Paths between ${state.connect.join(", ") || "chosen entity types"}, at most ${state.steps} ${state.steps === 1 ? "step" : "steps"}`;
  return `${state.focus} and its ${state.depth === 2 ? "neighbours to two steps" : "direct neighbours"}`;
}

// ---------------------------------------------------------------- controls

const modeSel = document.getElementById("mode");
modeSel.append(el("option", { value: "focus" }, "One entity and its neighbours"), el("option", { value: "list" }, "A chosen list"),
  el("option", { value: "connect" }, "Connect these entity types"),
  el("optgroup", { label: "Sets" }, erd.sets.map((s) => el("option", { value: `set:${s.id}` }, s.name))));
modeSel.addEventListener("change", () => {
  const v = modeSel.value, now = shownNames();
  if (v === "focus") go({ mode: "focus", focus: state.select || state.focus || now[0] });
  else if (v === "list") { go({ mode: "list", list: now }); openPicker(); }
  else if (v === "connect") { go({ mode: "connect", connect: state.mode === "list" ? now : [state.select || state.focus || now[0]].filter(Boolean) }); openPicker(); }
  else go({ mode: "set", set: v.slice(4) });
});
document.getElementById("depth").addEventListener("change", (e) => go({ depth: +e.target.value }, false));
document.getElementById("steps").addEventListener("change", (e) => go({ steps: +e.target.value }, false));
document.getElementById("attrs").addEventListener("change", (e) => go({ attrs: e.target.value }, false));
document.getElementById("names").addEventListener("change", (e) => go({ names: e.target.value }, false));
document.getElementById("lines").addEventListener("change", (e) => go({ lines: e.target.value }, false));
document.getElementById("choose").addEventListener("click", () => openPicker());
const dl = document.getElementById("entity-list");
for (const e of erd.entities) dl.append(el("option", { value: e.name }, [e.table, e.businessName, e.inSlice ? null : "outside the slice"].filter(Boolean).join(" · ")));
const pick = document.getElementById("pick");
pick.addEventListener("change", () => {
  const n = norm(pick.value);
  if (!n) return;
  pick.value = "";
  if (state.mode === "list") go({ list: [...new Set([...state.list, n])], select: n });
  else if (state.mode === "connect") go({ connect: [...new Set([...state.connect, n])], select: n });
  else go({ mode: "focus", focus: n, select: n });
});
// The exports are in the "⋯" menu of the toolbar (subnav-design.md).
document.getElementById("more-slot").replaceChildren(moreMenu([
  ["Export Mermaid (.mmd)", "Download the shown diagram as a Mermaid erDiagram (.mmd)", () => download(`${fileStem()}.mmd`, mermaid(), "text/plain")],
  ["Export draw.io (.drawio)", "Download the shown diagram as a draw.io file (.drawio)", () => download(`${fileStem()}.drawio`, drawio(), "application/xml")],
  ["Export Visio (.vsdx)", "Download the shown diagram as a Visio file (.vsdx), with glued connectors", async () => download(`${fileStem()}.vsdx`, await vsdx(), "application/vnd.ms-visio.drawing")],
], "Export"));

// View panel (subnav-design.md): the scope and the display options, at the left of the diagram. The Key is on the canvas.
const vp = viewPanel({ id: "erd", onToggle: () => { if (!vp.el.classList.contains("over")) dispatchEvent(new Event("resize")); } });
const ctl = (id) => document.getElementById(id);
const DISPLAY = { depth: 1, steps: STEPS, attrs: "keys", names: "code", lines: "right" };
// Depth applies to the focus mode, and Steps to the connect mode.
const applies = (k) => (k !== "depth" || state.mode === "focus") && (k !== "steps" || state.mode === "connect");
const rows = {
  depth: vpRow("Depth", ctl("depth"), { stack: true }),
  steps: vpRow("Steps", ctl("steps"), { stack: true, hint: "The most relationships on a path" }),
  attrs: vpRow("Attributes", ctl("attrs"), { stack: true }),
  names: vpRow("Names", ctl("names"), { stack: true }),
  lines: vpRow("Lines", ctl("lines"), { stack: true }),
};
vp.pane("filters").append(...vpGroup("Scope", vpRow("Show", modeSel, { stack: true }), el("div", { class: "vp-row" }, ctl("choose")), rows.depth, rows.steps),
  ...vpGroup("Display", rows.attrs, rows.names, rows.lines),
  el("p", { class: "vp-reset" }, el("button", { type: "button", class: "link", title: "Set the depth and the display options to the default. The entity types stay.",
    onclick: () => go({ ...DISPLAY }, false) }, "Reset the filters")));
ctl("erd-controls").remove();
ctl("bar").prepend(vp.button);
document.querySelector("main").prepend(vp.el);
const key = keyOverlay("erd", el("div", { id: "legend" }));
// The toolbar status: the counts for each depth (focus mode), or what the paths join (connect mode).
const status = el("span", { style: "display:contents" });
ctl("zoom-slot").after(status);

function syncControls() {
  modeSel.value = state.mode === "set" ? `set:${state.set}` : state.mode;
  document.getElementById("depth").value = String(state.depth);
  document.getElementById("steps").value = String(state.steps);
  rows.depth.hidden = state.mode !== "focus";
  rows.steps.hidden = state.mode !== "connect";
  document.getElementById("attrs").value = state.attrs;
  document.getElementById("names").value = state.names;
  document.getElementById("lines").value = state.lines;
  for (const [k, r] of Object.entries(rows)) markChanged(r, state[k] !== DISPLAY[k]);
  vp.count(Object.keys(DISPLAY).filter((k) => state[k] !== DISPLAY[k] && applies(k)).length);
  pick.placeholder = state.mode === "list" || state.mode === "connect" ? "Add an entity type or a table" : "Find an entity type or a table";
  renderStatus();
  const list = document.getElementById("list");
  list.hidden = state.mode !== "list" && state.mode !== "connect";
  if (state.mode === "connect") {
    list.replaceChildren(el("span", {}, "Connect:"), ...state.connect.map((n) => el("span", { class: "chip" }, link(n, { select: n }),
      el("button", { type: "button", title: `Remove ${n}`, "aria-label": `Remove ${n}`, onclick: () => go({ connect: state.connect.filter((x) => x !== n), select: state.select === n ? "" : state.select }) }, "×"))),
    el("button", { type: "button", class: "link", onclick: () => openPicker() }, "Add or remove entity types…"),
    ...[state.connect.length ? el("button", { type: "button", class: "link", onclick: () => go({ connect: [], select: "" }) }, "Clear") : null,
      state.connect.length < 2 ? el("span", { class: "muted" }, "Choose 2 or more entity types. Use the search box in the header or the picker.") : null].filter(Boolean));
  }
  if (state.mode === "list") {
    list.replaceChildren(el("span", {}, "Entity types:"), ...state.list.map((n) => el("span", { class: "chip" }, link(n, { select: n }),
      el("button", { type: "button", title: `Remove ${n}`, "aria-label": `Remove ${n}`, onclick: () => go({ list: state.list.filter((x) => x !== n), select: state.select === n ? "" : state.select }) }, "×"))),
    el("button", { type: "button", class: "link", onclick: () => openPicker() }, "Add or remove entity types…"),
    state.list.length ? el("button", { type: "button", class: "link", onclick: () => go({ list: [], select: "" }) }, "Clear the list") : el("span", { class: "muted" }, "Use the search box in the header to add entity types."));
  }
}

const stepText = (n) => `${n} ${n === 1 ? "step" : "steps"}`;
function renderStatus() {
  if (state.mode === "focus") {
    const c = depthCounts(state.focus);
    status.replaceChildren(el("span", { class: "tb-count" }, `Depth ${c.map((x) => `${x.d}: ${fmt(x.entities)}`).join(" · ")}`,
      infoIcon(`The number of entity types within 1 to ${DEPTH_COUNTS} steps of ${state.focus}, not counting ${state.focus}. Relationships between them: ${c.map((x) => `${x.d}: ${fmt(x.rels)}`).join(", ")}. `
        + "The ERD data has the entity types of the slice and their direct neighbours. So a count at depth 3 or more can be less than in the full encyclopaedia graph.")));
    return;
  }
  if (state.mode !== "connect") { status.replaceChildren(); return; }
  const cp = connectPaths();
  if (cp.names.length < 2) { status.replaceChildren(tbChip("Choose 2 or more entity types", null, "Connect mode needs 2 or more entity types", "warn")); return; }
  const none = cp.pairs.filter((p) => p.steps === null);
  const longest = d3.max(cp.pairs, (p) => p.steps) || 0;
  status.replaceChildren(el("span", { class: "tb-count" }, `${fmt(cp.nodes.size)} entity types · ${fmt(cp.rels.size)} rels on the paths`,
    infoIcon(`The shortest paths of at most ${stepText(state.steps)} between each pair of ${cp.names.join(", ")}.${longest ? ` The longest of these shortest paths has ${stepText(longest)}.` : ""} The diagram shows only the relationships on the paths.`)),
    !cp.joined ? tbChip(`No path within ${stepText(state.steps)}`, null, `${none.map((p) => `${p.a} – ${p.b}`).join("; ")}: no path of ${stepText(state.steps)} or fewer. Set more steps.`, "warn")
      : none.length ? tbChip(`${none.length} ${none.length === 1 ? "pair joins" : "pairs join"} through another`, null, `${none.map((p) => `${p.a} – ${p.b}`).join("; ")}: no path of ${stepText(state.steps)} or fewer. They join through another chosen entity type.`, "note") : null);
}

// ---------------------------------------------------------------- entity picker
// A table of the entity types, as in the analysis dashboard: choose a scope (the slice, an analysis area or a
// subject area), search, check the rows, then show the checked rows in the ERD.
const picker = { checked: new Set(), scope: "slice", query: "" };
const firstSentence = (t) => { const s = String(t || "").split(/(?<=[.!?])\s/)[0]; return s.length > 160 ? `${s.slice(0, 157)}…` : s; };
// When the picker closes, the focus goes back to the control that opened it, else to "Choose entity types" (or the
// Filters button when the view panel is closed).
let pickerRestore = null;
function restorePickerFocus() {
  const r = pickerRestore, choose = ctl("choose");
  pickerRestore = null;
  r?.(choose.getClientRects().length ? choose : vp.button);
}
function openPicker() {
  if (document.getElementById("picker").hidden) pickerRestore = rememberFocus();
  picker.checked = new Set(state.mode === "connect" ? state.connect : shownNames());
  picker.scope = state.mode === "set" ? state.set : "slice";
  document.getElementById("picker").hidden = false;
  renderPicker();
  document.getElementById("picker-search")?.focus();
}
function closePicker() { document.getElementById("picker").hidden = true; restorePickerFocus(); }
function pickerRows() {
  const scope = picker.scope === "all" ? erd.entities : picker.scope === "slice" ? erd.entities.filter((e) => e.inSlice)
    : (setById.get(picker.scope)?.entities || []).map((n) => ent.get(n)).filter(Boolean);
  const q = picker.query.trim().toLowerCase();
  return scope.filter((e) => !q || [e.name, words(e.name), e.table, e.description, e.businessName, e.subjectArea].some((t) => String(t || "").toLowerCase().includes(q)))
    .sort((a, b) => d3.ascending(a.name, b.name));
}
function renderPicker() {
  const box = document.getElementById("picker");
  const rows = pickerRows();
  const allOn = rows.length && rows.every((e) => picker.checked.has(e.name));
  const scopeSel = el("select", { "aria-label": "Scope", onchange: (e) => { picker.scope = e.target.value; renderPicker(); } },
    el("option", { value: "slice" }, `Entity types of the slice (${erd.entities.filter((e) => e.inSlice).length})`),
    el("option", { value: "all" }, `All entity types in the data (${erd.entities.length})`),
    el("optgroup", { label: "Analysis areas" }, erd.sets.filter((x) => x.id.startsWith("aa:")).map((x) => el("option", { value: x.id }, x.name))),
    el("optgroup", { label: "Subject areas" }, erd.sets.filter((x) => x.id.startsWith("area:")).map((x) => el("option", { value: x.id }, x.name))));
  scopeSel.value = picker.scope;
  const search = el("input", { type: "search", id: "picker-search", placeholder: "Search name, table or description", "aria-label": "Search the entity types", value: picker.query });
  search.addEventListener("input", () => { picker.query = search.value; renderPickerBody(); });
  const toggle = (n, on) => { if (on) picker.checked.add(n); else picker.checked.delete(n); };
  const head = el("div", { class: "erd-picker-head" },
    el("label", {}, "Scope ", scopeSel), search, el("span", { class: "muted", id: "picker-count" }),
    el("button", { type: "button", class: "link", onclick: () => { pickerRows().forEach((e) => toggle(e.name, true)); renderPickerBody(); } }, "Check all shown"),
    el("button", { type: "button", class: "link", onclick: () => { picker.checked.clear(); renderPickerBody(); } }, "Uncheck all"),
    el("span", { class: "spacer" }),
    el("button", { type: "button", class: "erd-btn primary", id: "picker-apply", onclick: () => {
      const list = [...picker.checked].filter((n) => ent.has(n));
      if (!list.length) return;
      // Hide first and restore the focus after the redraw, which can replace the control that opened the picker.
      document.getElementById("picker").hidden = true;
      go(state.mode === "connect" ? { connect: list, select: "" } : { mode: "list", list, select: "" });
      restorePickerFocus();
    } }),
    el("button", { type: "button", class: "erd-btn", onclick: closePicker }, "Close"));
  const body = el("div", { class: "erd-picker-body", id: "picker-body" });
  box.replaceChildren(head, body);
  renderPickerBody();
  function renderPickerBody() {
    const shown = pickerRows();
    const all = el("input", { type: "checkbox", "aria-label": "Check or uncheck all shown rows", checked: shown.length && shown.every((e) => picker.checked.has(e.name)) ? true : null });
    all.addEventListener("change", () => { shown.forEach((e) => toggle(e.name, all.checked)); renderPickerBody(); });
    document.getElementById("picker-body").replaceChildren(el("table", { class: "grid" },
      el("thead", {}, el("tr", {}, el("th", {}, all), ["Entity type", "Table", "Subject area", "Description", "In the slice", "Writers", "Readers"].map((h, i) => el("th", { class: i >= 5 ? "num" : null }, h)))),
      el("tbody", {}, shown.map((e) => {
        const cb = el("input", { type: "checkbox", "aria-label": `Show ${e.name}`, checked: picker.checked.has(e.name) ? true : null });
        cb.addEventListener("change", () => { toggle(e.name, cb.checked); counts(); });
        return el("tr", { class: picker.checked.has(e.name) ? "on" : null, onclick: (ev) => { if (ev.target !== cb) { cb.checked = !cb.checked; toggle(e.name, cb.checked); } ev.currentTarget.classList.toggle("on", cb.checked); counts(); } },
          el("td", {}, cb), el("td", { class: "mono" }, e.name, state.names === "words" ? el("div", { class: "muted" }, words(e.name)) : null),
          el("td", { class: "mono" }, e.table || "–"), el("td", {}, e.subjectArea || "–"), el("td", { class: "what" }, firstSentence(e.description)),
          el("td", { class: "num" }, e.inSlice ? "Yes" : "No"), el("td", { class: "num" }, fmt(e.writers.length)), el("td", { class: "num" }, fmt(e.readers.length)));
      }))));
    counts();
  }
  function counts() {
    document.getElementById("picker-count").textContent = `${fmt(pickerRows().length)} shown, ${fmt(picker.checked.size)} checked`;
    const b = document.getElementById("picker-apply");
    b.textContent = `Show the checked in the ERD (${picker.checked.size})`;
    b.disabled = !picker.checked.size;
  }
}
addEventListener("keydown", (e) => { if (e.key === "Escape" && !document.getElementById("picker").hidden) closePicker(); });

// ---------------------------------------------------------------- drawing

const ROW = 16, HEAD = 34, PADX = 8, MAX_ROWS = Infinity;   // every row shows, so that the exports match the page
const mono = (s, size = 10.5) => textWidth(s, size) * 1.15;
const typeText = (a) => `${a.domainName || `Code ${a.domain}`}${a.length ? ` ${a.length}` : ""}${a.decimals ? `,${a.decimals}` : ""}`;
// The rows of a box: the key attributes, or all attributes, then the foreign key columns of the table.
function rowsOf(e) {
  if (state.attrs === "none") return [];
  const at = (state.attrs === "keys" ? e.attributes.filter((a) => a.pk) : e.attributes)
    .map((a) => ({ key: a.pk ? "PK" : "", name: nm(a.name), type: typeText(a), a }));
  const fk = e.foreignKeys.map((f) => ({ key: "FK", name: f.column, type: f.references ? `references ${nm(f.references)}` : `column ${f.length ?? ""}`.trim(), fk: f }));
  return [...at, ...fk];
}
function boxOf(e) {
  const rows = rowsOf(e);
  const shown = rows.length > MAX_ROWS ? rows.slice(0, MAX_ROWS - 1) : rows;
  const more = rows.length - shown.length;
  const sub = e.table || (e.stored ? "no table" : "not stored");
  const nameW = Math.max(0, ...shown.map((r) => textWidth(r.name, 11))), typeW = Math.max(0, ...shown.map((r) => mono(r.type)));
  const w = Math.ceil(Math.max(textWidth(nm(e.name), 12, 600), mono(sub) + (e.inSlice ? 0 : textWidth(" · outside the slice", 11)), shown.length ? 24 + nameW + 14 + typeW : 0) + 2 * PADX);
  const h = HEAD + (shown.length + (more ? 1 : 0)) * ROW + (shown.length ? 6 : 0);
  return { name: e.name, e, rows: shown, more, sub, w: Math.max(w, 120), h, nameW };
}

const pos = new Map();   // name -> {x, y, pinned}; kept between renders so that a change keeps the layout
let current = { boxes: [], rels: [], hidden: 0 };
let zoom = null;
let layoutMs = 0;
let layoutLone = null;   // { top } of the row of entity types with no relationship in the diagram
// Subject-area colours: the four largest subject areas of the diagram get a series colour, the rest are "Other".
// The hex values are the light-mode palette of explorer.css, for the exports.
const SERIES = [["--series-1", "#2a78d6"], ["--series-2", "#eb6834"], ["--series-3", "#1baf7a"], ["--series-4", "#eda100"]];
const OTHER = ["--neutral", "#a9a79f"];
const tint = (hex, k = 0.22) => `#${[1, 3, 5].map((i) => Math.round(255 - (255 - parseInt(hex.slice(i, i + 2), 16)) * k).toString(16).padStart(2, "0")).join("")}`;
function areaColours(boxes) {
  const top = d3.rollups(boxes, (v) => v.length, (b) => b.e.subjectArea || "").filter(([a]) => a)
    .sort((x, y) => y[1] - x[1] || d3.ascending(x[0], y[0])).slice(0, SERIES.length).map(([a]) => a);
  const m = new Map(top.map((a, i) => [a, SERIES[i]]));
  return { of: (b) => m.get(b.e.subjectArea) || OTHER, top, other: boxes.some((b) => !m.has(b.e.subjectArea)) };
}

// ---------------------------------------------------------------- layout
// A layered ERD layout (the Sugiyama method), so that the diagram reads from parent to child:
// 1. Each relationship points from its "one" side (the parent) to its "many" side (the child). In a one-to-one
//    relationship, the entity type whose primary key holds the relationship is the child (for example a subtype).
// 2. Cycles break at a back edge. Each entity type gets a rank: one more than the rank of its lowest parent.
//    An entity type with no parent moves down to just above its highest child (a lookup table sits near its use).
// 3. A relationship that skips ranks gets a lane in each rank between, so that it never runs behind a box.
// 4. Barycentre sweeps order each rank to reduce line crossings. Then the x positions align children under
//    their parents, on an 8 px grid. The boxes of one rank share their top line.
// 5. Lines leave the bottom of the parent and enter the top of the child. Each horizontal run has its own track
//    in the channel between two ranks, and each line has its own port on the side of a box.
// Separate groups of entity types (no relationship between them) sit side by side.
const GAP_X = 48, LANE = 20, TRACK = 12, CH_PAD = 24, GRID = 8, COMP_GAP = 96;
function parentOf(r) {
  if (r.card === "M" && r.inverseCard === "1") return r.from;
  if (r.inverseCard === "M" && r.card === "1") return r.to;
  if (r.card === "1" && r.inverseCard === "1") return r.keyOfFrom ? r.to : r.keyOfTo ? r.from : (r.from < r.to ? r.from : r.to);
  return r.from;   // many to many: no parent, keep the direction of the data
}
const snap = (x) => Math.round(x / GRID) * GRID;

function layout(boxes, rels) {
  const byName = new Map(boxes.map((b) => [b.name, b]));
  const edges = rels.filter((r) => r.from !== r.to).map((r) => { const p = parentOf(r); return { r, p, c: p === r.from ? r.to : r.from }; });
  // Groups that no relationship joins.
  const root = new Map(boxes.map((b) => [b.name, b.name]));
  const find = (n) => (root.get(n) === n ? n : (root.set(n, find(root.get(n))), root.get(n)));
  for (const e of edges) root.set(find(e.p), find(e.c));
  const comps = d3.groups(boxes, (b) => find(b.name)).map(([, bs]) => bs)
    .sort((a, b) => b.length - a.length || d3.ascending(a[0].name, b[0].name));
  const routes = new Map();
  let left = 0;
  // Entity types with no relationship in this diagram go in rows under the drawing, not beside it.
  const lone = comps.filter((bs) => bs.length === 1 && !edges.some((e) => e.p === bs[0].name || e.c === bs[0].name)).map((bs) => bs[0]);
  for (const bs of comps.filter((c) => !(c.length === 1 && lone.includes(c[0])))) {
    const names = new Set(bs.map((b) => b.name));
    const res = layoutGroup(bs, edges.filter((e) => names.has(e.p)), byName);
    for (const b of bs) b.x += left - res.x0;
    // Move the group: its line points, and the places for the names, by the same amount as its boxes.
    for (const [r, rt] of res.routes) { [...rt.pts, rt.mid, ...rt.cands].forEach((p) => { p.x += left - res.x0; }); routes.set(r, rt); }
    left += res.x1 - res.x0 + COMP_GAP;
  }
  if (lone.length) {
    const linked = boxes.filter((b) => !lone.includes(b));
    const width = Math.max(640, left - COMP_GAP), top0 = linked.length ? d3.max(linked, (b) => b.y + b.h / 2) + 96 : 0;
    let x = 0, y = top0, rowH = 0;
    for (const b of lone.sort((a, b2) => d3.ascending(a.name, b2.name))) {
      if (x && x + b.w > width) { x = 0; y += rowH + 32; rowH = 0; }
      b.x = snap(x + b.w / 2); b.y = y + b.h / 2; x += b.w + GAP_X; rowH = Math.max(rowH, b.h);
    }
    layoutLone = { top: top0, any: linked.length > 0 };
  } else layoutLone = null;
  // Boxes that the user moved keep their place; their lines take the simple right-angle route.
  for (const b of boxes) { const p = pos.get(b.name); if (p?.pinned) { b.x = p.x; b.y = p.y; } }
  return routes;
}

function layoutGroup(bs, edges, byName) {
  const names = bs.map((b) => b.name).sort();
  const kids = new Map(names.map((n) => [n, []])), pars = new Map(names.map((n) => [n, []]));
  // Depth-first search from the entity types with no parent; an edge to a node on the stack is a back edge.
  for (const e of edges) { kids.get(e.p).push(e); pars.get(e.c).push(e); }
  const state2 = new Map(), order = [], dag = [];
  const visit = (n) => {
    state2.set(n, 1); order.push(n);
    for (const e of kids.get(n).sort((a, b) => d3.ascending(a.c, b.c))) {
      if (state2.get(e.c) === 1) { dag.push({ ...e, p: e.c, c: e.p, back: true }); continue; }
      dag.push(e);
      if (!state2.has(e.c)) visit(e.c);
    }
    state2.set(n, 2);
  };
  for (const n of names.filter((n) => !pars.get(n).length)) if (!state2.has(n)) visit(n);
  for (const n of names) if (!state2.has(n)) visit(n);
  // Ranks by the longest path, then lift roots down to just above their highest child.
  const rank = new Map(names.map((n) => [n, 0]));
  for (let changed = true, guard = 0; changed && guard < names.length + 2; guard++) {
    changed = false;
    for (const e of dag) if (rank.get(e.c) < rank.get(e.p) + 1) { rank.set(e.c, rank.get(e.p) + 1); changed = true; }
  }
  for (const n of [...names].reverse()) {
    const up = dag.filter((e) => e.c === n), down = dag.filter((e) => e.p === n);
    if (!up.length && down.length) rank.set(n, Math.max(0, d3.min(down, (e) => rank.get(e.c)) - 1));
  }
  // Nodes of each rank, with a lane node in each rank that a relationship skips.
  const nodes = new Map(names.map((n) => [n, { id: n, rank: rank.get(n), w: byName.get(n).w, h: byName.get(n).h, box: byName.get(n) }]));
  const chains = [];
  for (const e of dag) {
    const chain = [nodes.get(e.p)];
    for (let k = rank.get(e.p) + 1; k < rank.get(e.c); k++) {
      const d = { id: `${e.r.from}|${e.r.to}|${e.r.name}|${k}`, rank: k, w: LANE, h: 0, dummy: true };
      nodes.set(d.id, d); chain.push(d);
    }
    chain.push(nodes.get(e.c));
    chains.push({ e, chain });
  }
  const nRanks = d3.max([...nodes.values()], (n) => n.rank) + 1;
  const layers = d3.range(nRanks).map((k) => [...nodes.values()].filter((n) => n.rank === k));
  const up = new Map([...nodes.keys()].map((k) => [k, []])), dn = new Map([...nodes.keys()].map((k) => [k, []]));
  for (const { chain } of chains) for (let i = 1; i < chain.length; i++) { dn.get(chain[i - 1].id).push(chain[i]); up.get(chain[i].id).push(chain[i - 1]); }
  // First order: the order of the depth-first search. Then barycentre sweeps; keep the order with the fewest crossings.
  const seen = new Map(order.map((n, i) => [n, i]));
  for (const L of layers) L.sort((a, b) => (seen.get(a.id) ?? 1e9) - (seen.get(b.id) ?? 1e9) || d3.ascending(a.id, b.id));
  const idx = () => { const m = new Map(); layers.forEach((L) => L.forEach((n, i) => m.set(n.id, i))); return m; };
  const crossings = () => {
    const at = idx(); let c = 0;
    for (let k = 0; k + 1 < nRanks; k++) {
      const segs = layers[k].flatMap((a) => dn.get(a.id).map((b) => [at.get(a.id), at.get(b.id)]));
      for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) if ((segs[i][0] - segs[j][0]) * (segs[i][1] - segs[j][1]) < 0) c++;
    }
    return c;
  };
  let best = { c: crossings(), layers: layers.map((L) => [...L]) };
  for (let it = 0; it < 24 && best.c; it++) {
    const down = it % 2 === 0, at = idx();
    const ks = down ? d3.range(1, nRanks) : d3.range(nRanks - 2, -1, -1);
    for (const k of ks) {
      const key = new Map(layers[k].map((n, i) => { const nb = (down ? up : dn).get(n.id); return [n.id, nb.length ? d3.mean(nb, (m) => at.get(m.id)) : i]; }));
      layers[k].sort((a, b) => key.get(a.id) - key.get(b.id));
      layers[k].forEach((n, i) => at.set(n.id, i));
    }
    const c = crossings();
    if (c < best.c) best = { c, layers: layers.map((L) => [...L]) };
  }
  best.layers.forEach((L, k) => { layers[k] = L; });
  // x positions: pack, then align each node with the mean of its neighbours, keeping the order and the gaps.
  const gap = (a, b) => (a.dummy || b.dummy ? 14 : GAP_X);
  const pack = (L, want) => {
    const ltr = [], rtl = [];
    L.forEach((n, i) => { ltr[i] = i ? Math.max(want[i], ltr[i - 1] + (L[i - 1].w + n.w) / 2 + gap(L[i - 1], n)) : want[i]; });
    for (let i = L.length - 1; i >= 0; i--) rtl[i] = i < L.length - 1 ? Math.min(want[i], rtl[i + 1] - (L[i + 1].w + L[i].w) / 2 - gap(L[i], L[i + 1])) : want[i];
    L.forEach((n, i) => { n.x = (ltr[i] + rtl[i]) / 2; });
    L.forEach((n, i) => { if (i) n.x = Math.max(n.x, L[i - 1].x + (L[i - 1].w + n.w) / 2 + gap(L[i - 1], n)); });
  };
  for (const L of layers) pack(L, L.map((n, i) => i * 200));
  for (let it = 0; it < 10; it++) {
    const down = it % 2 === 0;
    for (const k of down ? d3.range(nRanks) : d3.range(nRanks - 1, -1, -1)) {
      const L = layers[k];
      pack(L, L.map((n) => { const nb = [...up.get(n.id), ...dn.get(n.id)]; return nb.length ? d3.mean(nb, (m) => m.x) : n.x; }));
    }
  }
  for (const L of layers) { L.forEach((n) => { n.x = snap(n.x); }); L.forEach((n, i) => { if (i) n.x = Math.max(n.x, snap(L[i - 1].x + (L[i - 1].w + n.w) / 2 + gap(L[i - 1], n) + GRID / 2)); }); }
  // Ports: the lines of one side of a box, spread along the side in the order of their other ends.
  const spread = (n, list, other, side) => {
    list.sort((a, b) => other(a) - other(b));
    const w = n.dummy ? 0 : Math.max(0, n.w - 24);
    list.forEach((s, i) => { const x = n.dummy ? n.x : n.x - w / 2 + (w * (i + 1)) / (list.length + 1); s[side] = Math.round(x / 4) * 4; });
  };
  const segs = [];
  for (const { chain } of chains) for (let i = 1; i < chain.length; i++) segs.push({ a: chain[i - 1], b: chain[i] });
  for (const n of nodes.values()) {
    spread(n, segs.filter((s) => s.a === n), (s) => s.b.x, "xa");
    spread(n, segs.filter((s) => s.b === n), (s) => s.a.x, "xb");
  }
  // Tracks in each channel, then the y of each rank.
  const tracks = d3.range(nRanks).map(() => 0);
  for (let k = 0; k + 1 < nRanks; k++) {
    const runs = segs.filter((s) => s.a.rank === k && Math.abs(s.xa - s.xb) > 1).map((s) => ({ s, x0: Math.min(s.xa, s.xb), x1: Math.max(s.xa, s.xb) }))
      .sort((a, b) => a.x0 - b.x0 || a.x1 - b.x1);
    // Order the runs from top to bottom so that few lines cross: run i above run j crosses the upper part of j
    // when the top of j is inside the span of i, and the lower part of i when the bottom of i is inside j.
    const inside = (x, R) => x > R.x0 + 1 && x < R.x1 - 1;
    const cost = (i, j) => (inside(j.s.xa, i) ? 1 : 0) + (inside(i.s.xb, j) ? 1 : 0);
    for (let pass = 0, swapped = true; swapped && pass < 60; pass++) {
      swapped = false;
      for (let i = 0; i + 1 < runs.length; i++) if (cost(runs[i + 1], runs[i]) < cost(runs[i], runs[i + 1])) { [runs[i], runs[i + 1]] = [runs[i + 1], runs[i]]; swapped = true; }
    }
    // Neighbours in that order share a track when their spans do not overlap; the order to the others stays.
    const ends = [];
    let last = null;
    for (const run of runs) {
      if (last && last.every((o) => o.x1 + 10 < run.x0 || run.x1 + 10 < o.x0)) last.push(run);
      else { last = [run]; ends.push(last); }
      run.s.track = ends.length - 1;
    }
    tracks[k] = ends.length;
  }
  const top = [], height = layers.map((L) => d3.max(L, (n) => n.h) || 0);
  for (let k = 0, y = 0; k < nRanks; k++) { top[k] = y; y += height[k] + CH_PAD * 2 + Math.max(0, tracks[k] - 1) * TRACK + 16; }
  for (const n of nodes.values()) { n.y = top[n.rank]; if (n.box) { n.box.x = n.x; n.box.y = n.y + n.h / 2; } }
  // Routes: down from the parent, along a track, down into the child; through each lane in between.
  const routes = new Map();
  for (const { e, chain } of chains) {
    const pts = [];
    for (let i = 1; i < chain.length; i++) {
      const s = segs.find((x) => x.a === chain[i - 1] && x.b === chain[i]);
      const k = s.a.rank, yA = s.a.dummy ? top[k] + height[k] : top[k] + s.a.h, yB = top[s.b.rank];
      if (!pts.length) pts.push({ x: s.xa, y: yA });
      else pts.push({ x: s.xa, y: top[k] + height[k] });
      if (Math.abs(s.xa - s.xb) > 1) {
        const ty = top[k] + height[k] + CH_PAD + (s.track || 0) * TRACK;
        pts.push({ x: s.xa, y: ty }, { x: s.xb, y: ty });
      }
      pts.push({ x: s.xb, y: yB });
    }
    // Drop points on a straight run.
    const clean = pts.filter((p, i) => i === 0 || i === pts.length - 1 ||
      !((pts[i - 1].x === p.x && p.x === pts[i + 1].x) || (pts[i - 1].y === p.y && p.y === pts[i + 1].y)));
    // The chain runs down, from the upper box (e.p) to the lower box (e.c). The route runs from r.from to r.to.
    const startBottom = e.p === e.r.from, ordered = startBottom ? clean : [...clean].reverse();
    // Places for the name, best first. The name sits on its own line, so that it cannot read as the name of a
    // nearby line, and never on a bend: along a horizontal run where it fits with 12 px clear of each bend (and
    // 22 px clear of the line-end marks), from the middle out; then along a vertical run; then beside a vertical
    // run. drawEdges takes the first place that touches no box, line, mark or name.
    const runs2 = clean.slice(1).map((p, i) => [clean[i], p]);
    const lw = textWidth(nm(e.r.name), 10) + 6, lh = 13, first = runs2[0], lastRun = runs2[runs2.length - 1];
    const span = (sg, horiz) => {
      const [p, q] = sg, lo = Math.min(horiz ? p.x : p.y, horiz ? q.x : q.y), hi = Math.max(horiz ? p.x : p.y, horiz ? q.x : q.y);
      // A line end (with its marks) needs 22 px; a bend needs 12 px.
      const endLo = sg === first && (horiz ? p.x <= q.x : p.y <= q.y) || sg === lastRun && (horiz ? q.x <= p.x : q.y <= p.y);
      const endHi = sg === first && (horiz ? p.x > q.x : p.y > q.y) || sg === lastRun && (horiz ? q.x > p.x : q.y > p.y);
      return [lo + (endLo ? 22 : 12), hi - (endHi ? 22 : 12)];
    };
    const slide = (lo, hi, size) => { const c = (lo + hi) / 2, free = (hi - lo - size) / 2, out = [c]; for (let d = 16; d <= free; d += 16) out.push(c - d, c + d); return out; };
    const cands = [];
    const byLen = [...runs2].sort((a2, b2) => (Math.abs(b2[1].x - b2[0].x) + Math.abs(b2[1].y - b2[0].y)) - (Math.abs(a2[1].x - a2[0].x) + Math.abs(a2[1].y - a2[0].y)));
    for (const sg of byLen) if (sg[0].y === sg[1].y) { const [lo, hi] = span(sg, true); if (hi - lo >= lw) slide(lo, hi, lw).forEach((x) => cands.push({ x, y: sg[0].y })); }
    for (const sg of byLen) if (sg[0].x === sg[1].x) { const [lo, hi] = span(sg, false); if (hi - lo >= lh) slide(lo, hi, lh).forEach((y) => cands.push({ x: sg[0].x, y })); }
    for (const sg of byLen) if (sg[0].x === sg[1].x) {
      const [lo, hi] = span(sg, false);
      for (const y of slide(lo, Math.max(lo, hi), 0)) cands.push({ x: sg[0].x + 6 + lw / 2, y }, { x: sg[0].x - 6 - lw / 2, y });
    }
    const mid = cands[0] ? { ...cands[0] } : { x: clean[0].x + 6 + lw / 2, y: (clean[0].y + clean[clean.length - 1].y) / 2 };
    routes.set(e.r, { pts: ordered, ua: { x: 0, y: startBottom ? 1 : -1 }, ub: { x: 0, y: startBottom ? -1 : 1 }, mid, cands });
  }
  const x0 = d3.min([...nodes.values()], (n) => n.x - n.w / 2) ?? 0, x1 = d3.max([...nodes.values()], (n) => n.x + n.w / 2) ?? 0;
  return { routes, x0, x1 };
}

// For the checks: 10 for each line segment that runs through a box (not at its own ends), 1 for each crossing.
function layoutScore(details) {
  const geo = current.geo || [];
  const segs = geo.flatMap((x) => { const p = x.pts || [x.pa, x.pb]; return p.slice(1).map((q, i) => ({ a: p[i], b: q, r: x.r })); });
  const boxes = current.boxes.map((b) => ({ name: b.name, x: b.x, y: b.y, w: b.w - 6, h: b.h - 6 }));   // 3 px inside the edge: a line along an edge does not count
  let score = 0;
  const why = [];
  for (const s of segs) for (const c of boxes) if (c.name !== s.r.from && c.name !== s.r.to && segmentHitsBox(s.a, s.b, c)) { score += 10; why.push(`${s.r.from} ${s.r.name} ${s.r.to} runs through ${c.name}`); }
  const cross = (p1, p2, p3, p4) => { const d = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); return d(p1, p2, p3) * d(p1, p2, p4) < 0 && d(p3, p4, p1) * d(p3, p4, p2) < 0; };
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) if (segs[i].r !== segs[j].r && cross(segs[i].a, segs[i].b, segs[j].a, segs[j].b)) { score += 1; why.push(`${segs[i].r.name} crosses ${segs[j].r.name}`); }
  return details ? { score, why } : score;
}
// Does the segment a-b cross box c? Liang-Barsky clipping.
function segmentHitsBox(a, b, c) {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - (c.x - c.w / 2)], [dx, c.x + c.w / 2 - a.x], [-dy, a.y - (c.y - c.h / 2)], [dy, c.y + c.h / 2 - a.y]]) {
    if (!p) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

// The point where the line from the centre of b towards (tx, ty) leaves the box b.
function clip(b, tx, ty) {
  const dx = tx - b.x, dy = ty - b.y;
  if (!dx && !dy) return { x: b.x, y: b.y };
  const t = Math.min(Math.abs(b.w / 2 / (dx || 1e-9)), Math.abs(b.h / 2 / (dy || 1e-9)));
  return { x: b.x + dx * t, y: b.y + dy * t };
}
// The crow's-foot marks at end p of a line; u points away from the box. Max mark near the box, min mark further out.
function marks(p, u, card, opt) {
  const v = { x: -u.y, y: u.x }, q = (s, o = 0) => [p.x + u.x * s + v.x * o, p.y + u.y * s + v.y * o];
  const seg = (a, b) => `M${a[0]},${a[1]}L${b[0]},${b[1]}`;
  let d = card === "M" ? seg(q(12), q(0, 6)) + seg(q(12), q(0, -6)) + seg(q(12), q(0)) : seg(q(6, 6), q(6, -6));
  let circle = null;
  if (opt === "O") { const c = q(card === "M" ? 18 : 15); circle = { cx: c[0], cy: c[1] }; } else d += seg(q(card === "M" ? 17 : 11, 6), q(card === "M" ? 17 : 11, -6));
  return { d, circle };
}
// "Each MAKE sometimes manufactures one or more MODEL."
const sentence = (a, name, opt, card, b) => `Each ${a} ${opt === "O" ? "sometimes" : "always"} ${lc(name)} ${card === "M" ? "one or more" : "one"} ${b}.`;
const relText = (r) => [sentence(r.from, r.name, r.opt, r.card, r.to), sentence(r.to, r.inverseName, r.inverseOpt, r.inverseCard, r.from)];
const identifying = (r) => r.keyOfFrom || r.keyOfTo;

function render() {
  // A redraw replaces the boxes: keep the keyboard focus on the diagram if it was there.
  const refocus = !!document.activeElement?.closest?.(".erd g.box");
  syncControls();
  const names = shownNames();
  const set = new Set(names);
  const boxes = names.map((n) => boxOf(ent.get(n)));
  // Connect mode shows only the relationships on the paths.
  const rels = state.mode === "connect" ? erd.relationships.filter((r) => connectPaths().rels.has(r)) : erd.relationships.filter((r) => set.has(r.from) && set.has(r.to));
  const t0 = performance.now();
  const routes = layout(boxes, rels);
  layoutMs = Math.round(performance.now() - t0);
  current = { boxes, rels, routes, byName: new Map(boxes.map((b) => [b.name, b])), colour: areaColours(boxes) };
  drawn = drawKey();
  draw();
  renderTrail();
  renderPanel();
  renderLegend();
  document.title = `${title()}: CA Gen ERD (prototype)`;
  if (refocus) boxLayer.selectAll("g.box").filter((b) => b.name === rover).node()?.focus({ preventScroll: true });
}

// The first view of a diagram: the whole diagram when its names are readable at that size, else a readable scale
// (box names at 12 px) centred on the main entity type. Fit still shows the whole diagram, and the toolbar tells how
// many entity types are outside the view.
const READ_K = 1;
let rover = "";   // the box in the Tab order (roving tabindex): the selected one, else the last focused one
function centreName() {
  const has = (n) => n && current.byName?.has(n);
  if (has(state.select)) return state.select;
  if (state.mode === "focus" && has(state.focus)) return state.focus;
  const c = state.connect.find(has);
  if (state.mode === "connect" && c) return c;
  const deg = d3.rollup(current.rels.flatMap((r) => [r.from, r.to]), (v) => v.length, (n) => n);
  return d3.greatest(current.boxes, (b) => (deg.get(b.name) || 0) + (b.e.inSlice ? 0.5 : 0))?.name || "";
}
const frameSize = () => { const vb = svg.node().viewBox.baseVal; return { w: vb.width, h: vb.height }; };
function centreOn(b, k) {
  const f = frameSize();
  const ty = k * b.h < f.h - 64 ? f.h / 2 - k * b.y : 32 - k * (b.y - b.h / 2);   // a tall box shows from its top
  return d3.zoomIdentity.translate(f.w / 2 - k * b.x, ty).scale(k);
}
function startView() {
  if (!zoom) return;
  zoom.fit(0);
  if (d3.zoomTransform(svg.node()).k >= READ_K) return;
  const b = current.byName.get(centreName());
  if (b) zoom.set(centreOn(b, READ_K), 0);
}
// Move the view (same scale) so that a box is in it.
function reveal(name, ms = 300) {
  const b = current.byName?.get(name);
  if (!b || !svg || !zoom) return;
  const t = d3.zoomTransform(svg.node()), f = frameSize(), m = 12;
  if (t.applyX(b.x - b.w / 2) >= m && t.applyX(b.x + b.w / 2) <= f.w - m && t.applyY(b.y - b.h / 2) >= m && t.applyY(b.y + b.h / 2) <= f.h - m) return;
  zoom.set(centreOn(b, t.k), ms);
}
const viewNote = el("span", { class: "tb-count erd-view-note", title: "The other entity types are outside the frame. Press Fit to see the whole diagram, or choose one in the list in the details panel." });
let noteFrame = 0;
function updateViewNote() {
  cancelAnimationFrame(noteFrame);
  noteFrame = requestAnimationFrame(() => {
    if (!svg) return;
    const t = d3.zoomTransform(svg.node()), f = frameSize(), all = current.boxes.length;
    const n = current.boxes.filter((b) => t.applyX(b.x + b.w / 2) > 0 && t.applyX(b.x - b.w / 2) < f.w && t.applyY(b.y + b.h / 2) > 0 && t.applyY(b.y - b.h / 2) < f.h).length;
    viewNote.hidden = n >= all;
    viewNote.textContent = `${fmt(n)} of ${fmt(all)} entity types in view`;
  });
}
// The keyboard on a box: the arrow keys go to the nearest box in that direction, Home and End to the first and the
// last by name. Enter or Space selects (as a click), Shift+Enter shows it with its neighbours (as a double-click),
// Escape clears the selection.
const ARROWS = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
function nextBox(from, key) {
  if (key === "Home" || key === "End") { const s = [...current.boxes].sort((x, y) => d3.ascending(x.name, y.name)); return key === "Home" ? s[0] : s[s.length - 1]; }
  const [ux, uy] = ARROWS[key];
  let best = null, score = Infinity;
  for (const b of current.boxes) {
    if (b === from) continue;
    const dx = b.x - from.x, dy = b.y - from.y, along = dx * ux + dy * uy, across = Math.abs(ux ? dy : dx);
    if (along <= 0) continue;
    const s = along + 2 * across;
    if (s < score) { score = s; best = b; }
  }
  return best;
}
function boxKey(ev, b) {
  if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
  if (ev.key === "Enter" && ev.shiftKey) { ev.preventDefault(); go({ mode: "focus", focus: b.name, select: b.name }); return; }
  if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); go({ select: state.select === b.name ? "" : b.name }, false); return; }
  if (ev.key === "Escape" && state.select && document.getElementById("picker").hidden) { ev.preventDefault(); go({ select: "" }, false); return; }
  if (!(ev.key in ARROWS) && ev.key !== "Home" && ev.key !== "End") return;
  ev.preventDefault();
  const n = nextBox(b, ev.key);
  if (n) boxLayer.selectAll("g.box").filter((x) => x === n).node()?.focus({ preventScroll: true });
}
function boxAria(b) {
  const deg = current.rels.filter((r) => r.from === b.name || r.to === b.name).length;
  return `${nm(b.name)}${b.e.businessName ? `, ${b.e.businessName}` : ""}. ${b.e.table ? `Table ${b.e.table}` : b.sub}${b.e.inSlice ? "" : ", outside the slice"}. `
    + `${deg} ${deg === 1 ? "relationship" : "relationships"} in this diagram.`;
}

let svg, g, edgeLayer, boxLayer, provLayer;
function draw() {
  stage.replaceChildren(key.el);
  const { width, height } = stage.getBoundingClientRect();
  svg = d3.select(stage).append("svg").attr("class", "erd").attr("viewBox", [0, 0, width || 800, height || 600])
    .attr("role", "group").attr("aria-label", `Entity relationship diagram: ${title()}. Tab to an entity type, then use the arrow keys to move, Enter to select it and Shift+Enter to show it with its neighbours.`);
  g = svg.append("g");
  edgeLayer = g.append("g").attr("aria-hidden", "true"); boxLayer = g.append("g"); provLayer = g.append("g");
  svg.on("click", (ev) => { if (ev.target === svg.node()) go({ select: "" }, false); });
  const { boxes } = current;
  if (!current.byName.has(rover)) rover = centreName();
  const box = boxLayer.selectAll("g.box").data(boxes, (b) => b.name).join("g")
    .attr("class", (b) => `box${b.e.inSlice ? "" : " out"}${(state.mode === "focus" && b.name === state.focus) || (state.mode === "connect" && state.connect.includes(b.name)) ? " focus" : ""}`)
    .attr("transform", (b) => `translate(${b.x - b.w / 2},${b.y - b.h / 2})`)
    .attr("role", "button").attr("aria-label", boxAria).attr("tabindex", (b) => (b.name === rover ? 0 : -1))
    .on("click", (ev, b) => { ev.stopPropagation(); go({ select: state.select === b.name ? "" : b.name }, false); })
    .on("keydown", boxKey)
    .on("focus", function (ev, b) {
      rover = b.name;
      boxLayer.selectAll("g.box").attr("tabindex", (x) => (x.name === rover ? 0 : -1));
      if (this.matches(":focus-visible")) reveal(b.name, 200);
    })
    .on("dblclick", (ev, b) => { ev.stopPropagation(); go({ mode: "focus", focus: b.name, select: b.name }); })
    .on("mousemove", (ev, b) => tip.show(ev, `<b>${esc(b.name)}</b>${esc(b.e.businessName || "")}<br>${esc(b.sub)}${b.e.inSlice ? "" : " · outside the slice"}<br>` +
      `${b.e.attributes.length} attributes, ${b.e.attributes.filter((a) => a.pk).length} in the primary key, ${b.e.foreignKeys.length} foreign key columns<br>` +
      `${b.e.readers.length} blocks read it, ${b.e.writers.length} write it<br><span class="muted">Click for details. Double-click to show it with its neighbours.</span>`))
    .on("mouseleave", () => tip.hide())
    .call(d3.drag().clickDistance(4)
      .on("drag", function (ev, b) { b.x += ev.dx; b.y += ev.dy; pos.set(b.name, { x: b.x, y: b.y, pinned: true }); d3.select(this).attr("transform", `translate(${b.x - b.w / 2},${b.y - b.h / 2})`); drawEdges(); })
      .on("end", () => { drawEdges(); drawProvenance(); }));
  box.append("rect").attr("class", "ring").attr("x", -4).attr("y", -4).attr("width", (b) => b.w + 8).attr("height", (b) => b.h + 8).attr("rx", 7);
  box.append("rect").attr("class", "body").attr("width", (b) => b.w).attr("height", (b) => b.h).attr("rx", 4);
  box.append("rect").attr("class", "head").attr("x", 1).attr("y", 1).attr("width", (b) => b.w - 2).attr("height", HEAD - 2).attr("rx", 3)
    .style("fill", (b) => `color-mix(in srgb, var(${current.colour.of(b)[0]}) 22%, var(--surface-1))`);
  box.append("rect").attr("class", "bar").attr("x", 0).attr("y", 0).attr("width", 4).attr("height", (b) => b.h).attr("rx", 2)
    .style("fill", (b) => `var(${current.colour.of(b)[0]})`);
  // The heading (entity name, then table) is centred in the head of the box.
  box.append("text").attr("class", "name").attr("x", (b) => b.w / 2 + 2).attr("y", 15).attr("text-anchor", "middle").text((b) => nm(b.name));
  box.append("text").attr("class", "table").attr("x", (b) => b.w / 2 + 2).attr("y", 28).attr("text-anchor", "middle").text((b) => b.sub)
    .append("tspan").attr("class", "muted").style("font-family", "system-ui, sans-serif").text((b) => (b.e.inSlice ? "" : " · outside the slice"));
  box.filter((b) => b.rows.length).append("line").attr("class", "sep").attr("x1", 0).attr("x2", (b) => b.w).attr("y1", HEAD).attr("y2", HEAD);
  box.each(function (b) {
    const s = d3.select(this);
    b.rows.forEach((r, i) => {
      const y = HEAD + 4 + i * ROW + 11;
      if (r.key) s.append("text").attr("class", "key").attr("x", PADX).attr("y", y).text(r.key);
      s.append("text").attr("x", PADX + 24).attr("y", y).text(r.name).append("title").text(r.a ? `${r.name}: column ${r.a.column || "none"}, ${typeText(r.a)}${r.a.optional ? ", optional" : ""}` : `Foreign key column ${r.name}${r.fk.references ? `: points to ${r.fk.references}${r.fk.attribute ? `.${r.fk.attribute}` : ""}` : ""}`);
      s.append("text").attr("class", "type").attr("x", b.w - PADX).attr("y", y).attr("text-anchor", "end").text(r.type);
    });
    if (b.more) s.append("text").attr("class", "more").attr("x", PADX + 24).attr("y", HEAD + 4 + b.rows.length * ROW + 11).text(`${b.more + 1} more in the details panel`);
  });
  drawEdges();
  drawProvenance();
  zoom = zoomable(svg, g, { min: 0.05, max: 6, labelPx: 10, onZoom: updateViewNote });
  zoom.controls.querySelector(".zoom-hint").textContent = "Zoom in, or choose an entity type in the details panel, to read the names";
  const arrange = el("button", { type: "button", class: "erd-btn", title: "Lay out the diagram again, also the boxes that you moved",
    onclick: () => { pos.clear(); render(); } }, "Arrange again");
  document.getElementById("zoom-slot").replaceChildren(zoom.controls, " ", arrange, " ", viewNote);
  startView();
  highlight();
}

function geometry() {
  const { rels, byName } = current;
  const pairs = d3.group(rels, (r) => [r.from, r.to].sort().join("|"));
  return rels.map((r) => {
    const a = byName.get(r.from), b = byName.get(r.to);
    if (r.from === r.to) {
      const i = pairs.get(`${r.from}|${r.from}`).indexOf(r), x = a.x + a.w / 2, y0 = a.y - a.h / 2 + 10 + i * 18;
      const p1 = { x, y: y0 }, p2 = { x, y: y0 + 12 };
      return { r, d: `M${p1.x},${p1.y}C${x + 60},${y0 - 24} ${x + 60},${y0 + 36} ${p2.x},${p2.y}`, pa: p1, ua: { x: 1, y: 0 }, pb: p2, ub: { x: 1, y: 0 }, mid: { x: x + 46, y: y0 + 6 } };
    }
    const list = pairs.get([r.from, r.to].sort().join("|")), i = list.indexOf(r), off = (i - (list.length - 1) / 2) * 16;
    // The layered route, unless the user moved one of the two boxes.
    const laid = current.routes?.get(r), moved = pos.get(r.from)?.pinned || pos.get(r.to)?.pinned;
    if (laid && !moved) {
      if (state.lines === "right") return { r, ...laid, d: `M${laid.pts.map((p) => `${p.x},${p.y}`).join("L")}`, pa: laid.pts[0], pb: laid.pts[laid.pts.length - 1] };
      const pa = laid.pts[0], pb = laid.pts[laid.pts.length - 1], D = Math.hypot(pb.x - pa.x, pb.y - pa.y) || 1, u = { x: (pb.x - pa.x) / D, y: (pb.y - pa.y) / D };
      return { r, pts: [pa, pb], d: `M${pa.x},${pa.y}L${pb.x},${pb.y}`, pa, ua: u, pb, ub: { x: -u.x, y: -u.y }, mid: { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 } };
    }
    if (state.lines === "right") return { r, ...route(a, b, off * (r.from < r.to ? 1 : -1)) };
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1, n = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
    const sign = r.from < r.to ? 1 : -1;   // the same side for both directions of a pair
    const ca = { x: a.x + n.x * off * sign, y: a.y + n.y * off * sign }, cb = { x: b.x + n.x * off * sign, y: b.y + n.y * off * sign };
    const pa = clip({ ...a, ...ca, w: a.w, h: a.h }, cb.x, cb.y), pb = clip({ ...b, ...cb, w: b.w, h: b.h }, ca.x, ca.y);
    const D = Math.hypot(pb.x - pa.x, pb.y - pa.y) || 1, u = { x: (pb.x - pa.x) / D, y: (pb.y - pa.y) / D };
    return { r, d: `M${pa.x},${pa.y}L${pb.x},${pb.y}`, pa, ua: u, pb, ub: { x: -u.x, y: -u.y }, mid: { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 } };
  });
}

// A right-angle route from box a to box b. Boxes that share a band of x (or y) get one straight segment.
// Other pairs get one bend: out of a vertically and into the side of b, or the other way when that bend
// would sit inside a box. `off` moves the line along the side, so that parallel lines do not overlap.
function route(a, b, off) {
  const A = { x0: a.x - a.w / 2, x1: a.x + a.w / 2, y0: a.y - a.h / 2, y1: a.y + a.h / 2 };
  const B = { x0: b.x - b.w / 2, x1: b.x + b.w / 2, y0: b.y - b.h / 2, y1: b.y + b.h / 2 };
  const ox = Math.min(A.x1, B.x1) - Math.max(A.x0, B.x0), oy = Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0);
  const clamp = (v, lim) => Math.max(-lim, Math.min(lim, v));
  const down = b.y > a.y, right = b.x > a.x;
  let pts, ua, ub;
  if (ox >= 30) {
    const x = (Math.max(A.x0, B.x0) + Math.min(A.x1, B.x1)) / 2 + clamp(off, ox / 2 - 8);
    pts = [{ x, y: down ? A.y1 : A.y0 }, { x, y: down ? B.y0 : B.y1 }]; ua = { x: 0, y: down ? 1 : -1 }; ub = { x: 0, y: down ? -1 : 1 };
  } else if (oy >= 20) {
    const y = (Math.max(A.y0, B.y0) + Math.min(A.y1, B.y1)) / 2 + clamp(off, oy / 2 - 6);
    pts = [{ x: right ? A.x1 : A.x0, y }, { x: right ? B.x0 : B.x1, y }]; ua = { x: right ? 1 : -1, y: 0 }; ub = { x: right ? -1 : 1, y: 0 };
  } else {
    const y = b.y + clamp(off, b.h / 2 - 6), x = a.x + clamp(off, a.w / 2 - 8);
    if (y < A.y0 - 12 || y > A.y1 + 12) {   // out of a vertically, into the side of b
      pts = [{ x, y: down ? A.y1 : A.y0 }, { x, y }, { x: right ? B.x0 : B.x1, y }]; ua = { x: 0, y: down ? 1 : -1 }; ub = { x: right ? -1 : 1, y: 0 };
    } else {                                  // out of the side of a, into b vertically
      const y2 = a.y + clamp(off, a.h / 2 - 6), x2 = b.x + clamp(off, b.w / 2 - 8);
      pts = [{ x: right ? A.x1 : A.x0, y: y2 }, { x: x2, y: y2 }, { x: x2, y: down ? B.y0 : B.y1 }]; ua = { x: right ? 1 : -1, y: 0 }; ub = { x: 0, y: down ? -1 : 1 };
    }
  }
  const segs = pts.slice(1).map((p, k) => [pts[k], p]);
  const [s0, s1] = segs.reduce((m, sg) => (Math.hypot(sg[1].x - sg[0].x, sg[1].y - sg[0].y) > Math.hypot(m[1].x - m[0].x, m[1].y - m[0].y) ? sg : m));
  return { d: `M${pts.map((p) => `${p.x},${p.y}`).join("L")}`, pts, pa: pts[0], ua, pb: pts[pts.length - 1], ub, mid: { x: (s0.x + s1.x) / 2, y: (s0.y + s1.y) / 2 } };
}

function drawEdges() {
  const geo = geometry();
  const rel = edgeLayer.selectAll("g.rel").data(geo, (x) => `${x.r.from}|${x.r.to}|${x.r.name}`).join((enter) => {
    const s = enter.append("g");
    s.append("path").attr("class", "line");
    s.append("path").attr("class", "mark a"); s.append("circle").attr("class", "mark a").attr("r", 4);
    s.append("path").attr("class", "mark b"); s.append("circle").attr("class", "mark b").attr("r", 4);
    s.append("path").attr("class", "hit");
    const lg = s.append("g").attr("class", "label-g");
    lg.append("rect").attr("class", "label-bg"); lg.append("text").attr("class", "label").attr("text-anchor", "middle");
    s.on("mousemove", (ev, x) => tip.show(ev, `<b>${esc(x.r.name)}</b> / ${esc(x.r.inverseName)}<br>${relText(x.r).map(esc).join("<br>")}` +
      `<br><span class="muted">${identifying(x.r) ? `Identifying: part of the primary key of ${x.r.keyOfFrom ? x.r.from : x.r.to}` : "Not identifying"}${x.r.crossSubjectArea ? ". Crosses subject areas" : ""}</span>`))
      .on("mouseenter", function () { d3.select(this).classed("hi", true).raise(); })
      .on("mouseleave", function () { tip.hide(); d3.select(this).classed("hi", false); });
    return s;
  });
  rel.attr("class", (x) => `rel${identifying(x.r) ? "" : " soft"}`);
  rel.select("path.line").attr("d", (x) => x.d);
  rel.select("path.hit").attr("d", (x) => x.d);
  for (const side of ["a", "b"]) {
    const m = (x) => (side === "a" ? marks(x.pa, x.ua, x.r.inverseCard, x.r.inverseOpt) : marks(x.pb, x.ub, x.r.card, x.r.opt));
    rel.select(`path.mark.${side}`).attr("d", (x) => m(x).d);
    rel.select(`circle.mark.${side}`).each(function (x) { const c = m(x).circle; d3.select(this).attr("display", c ? null : "none").attr("cx", c?.cx ?? 0).attr("cy", c?.cy ?? 0); });
  }
  // Relationship names. Each name takes the first of its places that touches no box, no other line, no line-end
  // mark and no other name. A name with no free place hides; it shows when you point to its line.
  const taken = current.boxes.map((b) => ({ x0: b.x - b.w / 2, x1: b.x + b.w / 2, y0: b.y - b.h / 2, y1: b.y + b.h / 2 }));
  const lineRects = geo.map((x) => { const p = x.pts || [x.pa, x.pb]; return p.slice(1).map((q, i) => ({ r: x.r, x0: Math.min(p[i].x, q.x) - 2, x1: Math.max(p[i].x, q.x) + 2, y0: Math.min(p[i].y, q.y) - 2, y1: Math.max(p[i].y, q.y) + 2 })); }).flat();
  const markRects = geo.flatMap((x) => [x.pa, x.pb].map((p) => ({ x0: p.x - 12, x1: p.x + 12, y0: p.y - 22, y1: p.y + 22 })));
  const hit = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
  let hidden = 0;
  rel.select("g.label-g").each(function (x) {
    const w = textWidth(nm(x.r.name), 10) + 6, h = 13;
    const rect = (c) => ({ x0: c.x - w / 2, x1: c.x + w / 2, y0: c.y - h / 2, y1: c.y + h / 2 });
    const free = (c) => { const r0 = rect(c); return !taken.some((t2) => hit(r0, t2)) && !markRects.some((m) => hit(r0, m)) && !lineRects.some((l) => l.r !== x.r && hit(r0, l)); };
    const spot = (x.cands?.length ? x.cands : [x.mid]).find(free);
    const at = spot || x.mid, r0 = rect(at);
    if (spot) taken.push(r0); else hidden++;
    const s = d3.select(this).classed("hidden", !spot);
    s.select("rect").attr("x", r0.x0).attr("y", r0.y0).attr("width", w).attr("height", h);
    s.select("text").attr("x", at.x).attr("y", at.y + 3.5).text(nm(x.r.name));
  });
  current.hidden = hidden;
  current.geo = geo;
}

// How the diagram was made: on the diagram itself, so that a screenshot keeps it. The exports hold the same lines.
function provenanceLines() {
  const made = new Date().toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });
  const s = state.mode === "set" ? setById.get(state.set) : null;
  return [
    `Source: CA Gen encyclopaedia graph ${erd.source.graph} (Neo4j ${erd.source.host}), model ${erd.source.model}. Read-only Cypher by ${erd.source.script}, fetched ${fetched}.`,
    `Made by the CA Gen explorer (erd.html, slice ${slice}) on ${made}. Readers and writers from the code analysis. No AI wrote this diagram.`,
    s?.note ? `Set: ${s.note}` : null,
  ].filter(Boolean);
}
function drawProvenance() {
  provLayer.selectAll("*").remove();
  const { boxes } = current;
  if (!boxes.length) return;
  const x0 = d3.min(boxes, (b) => b.x - b.w / 2), y0 = d3.min(boxes, (b) => b.y - b.h / 2), y1 = d3.max(boxes, (b) => b.y + b.h / 2);
  const width = Math.max(420, d3.max(boxes, (b) => b.x + b.w / 2) - x0);
  if (layoutLone?.any) provLayer.append("text").attr("class", "provenance").attr("x", x0).attr("y", layoutLone.top - 14).text("No relationship to the others in this diagram");
  provLayer.append("text").attr("class", "title").attr("x", x0 + (d3.max(boxes, (b) => b.x + b.w / 2) - x0) / 2).attr("y", y0 - 24).attr("text-anchor", "middle").text(title());
  // Wrap each line to the width of the diagram, so that the note does not make the fitted diagram smaller.
  const lines = provenanceLines().flatMap((t) => t.split(" ").reduce((acc, w) => {
    const last = acc[acc.length - 1];
    if (last && textWidth(`${last} ${w}`, 11) <= width) acc[acc.length - 1] = `${last} ${w}`; else acc.push(w);
    return acc;
  }, []));
  lines.forEach((t, i) => provLayer.append("text").attr("class", "provenance").attr("x", x0).attr("y", y1 + 40 + i * 15).text(t));
}

function highlight() {
  const s = state.select;
  if (current.byName?.has(s)) rover = s;
  boxLayer.selectAll("g.box").classed("sel", (b) => b.name === s)
    .classed("dim", (b) => s && b.name !== s && !adj.get(s)?.has(b.name))
    .attr("aria-pressed", (b) => String(b.name === s)).attr("tabindex", (b) => (b.name === rover ? 0 : -1));
  edgeLayer.selectAll("g.rel").classed("dim", (x) => s && x.r.from !== s && x.r.to !== s)
    .classed("on", (x) => s && (x.r.from === s || x.r.to === s));
}

// ---------------------------------------------------------------- breadcrumb, legend, panel

function renderTrail() {
  const home = `erd.html?slice=${encodeURIComponent(slice)}`;
  const items = [
    el("a", { href: `index.html?slice=${encodeURIComponent(slice)}` }, sys.title),
    el("a", { href: home }, "ERD"),
    el("span", { "aria-current": state.select ? null : "page" }, state.select ? link(title(), { select: "" }) : title()),
    state.select ? el("span", { "aria-current": "page" }, state.select) : null,
  ].filter(Boolean);
  document.getElementById("trail").replaceChildren(...items.flatMap((x, i) => (i ? [el("span", { class: "sep", "aria-hidden": "true" }, "›"), x] : [x])));
}

function areaLegend() {
  const c = current.colour;
  if (!c?.top.length) return null;
  return el("div", { class: "legend erd-legend", title: "The colour of a box is its subject area in the CA Gen model" }, el("span", { class: "legend-title" }, "Subject area"),
    c.top.map((a, i) => el("span", {}, el("span", { class: "sw", style: `background:var(${SERIES[i][0]})` }), a)),
    c.other ? el("span", {}, el("span", { class: "sw", style: `background:var(${OTHER[0]})` }), "Other subject areas") : null);
}
function renderLegend() {
  const sample = (card, opt, dashed) => {
    const s = d3.create("svg").attr("width", 46).attr("height", 14);
    s.append("path").attr("d", "M2,7L44,7").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-dasharray", dashed ? "5 4" : null);
    if (card) { const m = marks({ x: 44, y: 7 }, { x: -1, y: 0 }, card, opt); s.append("path").attr("d", m.d).attr("fill", "none").attr("stroke", "currentColor");
      if (m.circle) s.append("circle").attr("cx", m.circle.cx).attr("cy", m.circle.cy).attr("r", 4).attr("fill", "var(--surface-1)").attr("stroke", "currentColor"); }
    return s.node();
  };
  // Two groups in their own row: the line marks, then the subject-area colours. The row wraps on a narrow screen.
  document.getElementById("legend").replaceChildren(el("div", { class: "legend erd-legend" }, el("span", { class: "legend-title" }, "Lines"),
    el("span", { title: "Exactly one" }, sample("1", "M"), "one"), el("span", { title: "Zero or one" }, sample("1", "O"), "zero or one"),
    el("span", { title: "One or more" }, sample("M", "M"), "one or more"), el("span", { title: "Zero or more" }, sample("M", "O"), "zero or more"),
    el("span", { title: "The relationship is not part of a primary key" }, sample(null, null, true), "not identifying")), areaLegend() || "");
}

function blockList(ids) {
  return el("ul", { class: "links" }, ids.map((id) => el("li", {}, el("a", { href: codeLink(id), title: "Open the entity usage of this block in the Code Explorer" },
    sysNode.get(id)?.name || id), sysNode.get(id)?.business?.businessName ? el("span", { class: "n" }, sysNode.get(id).business.businessName) : null)));
}

// The details panel, built from the standard panel parts (common.js panelHead, facts, fold). The panel keeps which
// sections are open, so a new render keeps them.
const foldsOpen = new Set(["attributes", "rels", "entities", "desc"]);
const SHORT = 240;
const fold = (key, title, count, body, o = {}) => foldPart(key, title, count, body, { ...o, open: foldsOpen });
function renderPanel() {
  highlight();
  panel.replaceChildren();
  const fill = (...items) => panel.append(...items.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  panel.classList.toggle("wide", !!state.select);
  const e = ent.get(state.select);
  const { boxes, rels } = current;
  if (!e) {
    const s = state.mode === "set" ? setById.get(state.set) : null;
    const outside = boxes.filter((b) => !b.e.inSlice).length;
    fill(
      panelHead({ kind: "Entity relationship diagram", title: title(),
        summary: `${fmt(boxes.length)} entity types, ${fmt(rels.length)} relationships. ${outside ? `${outside} of the entity types are outside the slice (dashed box): they are direct neighbours of entity types of the slice.` : "All are in the slice."}`,
        note: s?.missing?.length ? `Not in the ERD data of this slice: ${s.missing.join(", ")}.` : null,
        hint: "Click an entity type for its attributes and the blocks that use it. Double-click it to show it with its neighbours." }),
      s?.note ? el("p", { class: "secondary" }, s.note) : null,
      state.mode === "connect" ? connectPanel() : null,
      current.hidden ? el("p", { class: "secondary" }, `${current.hidden === 1 ? "1 relationship name is" : `${current.hidden} relationship names are`} hidden, because they would overlap. Point to a line to see its name.`) : null,
      boxes.length > 80 ? el("p", { class: "secondary" }, "This is a large diagram. Use Depth \"Direct neighbours\" or a chosen list for a smaller one.") : null,
      fold("entities", "Entity types in this diagram", boxes.length, [
        el("p", { class: "muted" }, "Choose one to select it in the diagram and see its details. This list does the same as a click on a box."),
        el("ul", { class: "links", "aria-label": "Entity types in this diagram" }, boxes.map((b) => b.name).sort().map((n) => el("li", {}, link(n, { select: n }), el("span", { class: "n mono" }, ent.get(n).table || ""))))]),
      fold("howto", "How to use the diagram", true, [
        el("p", { class: "secondary" }, "Drag a box to move it. The exports keep the positions."),
        el("p", { class: "secondary" }, "With the keyboard: Tab to the diagram, move between the entity types with the arrow keys, press Enter to select one and Shift+Enter to show it with its neighbours. Or choose one in the list.")]),
      fold("made", "How this diagram was made", true, [
        el("p", { class: "secondary" }, provenanceLines().join(" "))]),
      panelFoot(`ERD data built on ${erd.built.slice(0, 10)} by ${erd.source.build}. The data has the entity types of the slice (${erd.entities.filter((x) => x.inSlice).length}) and their direct neighbours (${erd.entities.filter((x) => !x.inSlice).length}).`),
    );
    return;
  }
  const area = e.subjectArea ? `Subject area ${e.subjectArea}` : null;
  const relsOf = erd.relationships.filter((r) => r.from === e.name || r.to === e.name);
  const none = (what) => (e.inSlice ? `No block of the slice ${what} it.` : "Outside the slice: not analysed.");
  fill(
    panelHead({ kind: "Entity type", title: e.businessName || e.name, code: e.businessName ? e.name : null,
      // A long designer description goes in its own section, so that the head stays short.
      summary: e.description && e.description.length <= SHORT ? e.description : null,
      chips: [e.businessName ? pill("AI summary") : null, e.description ? pill("Designer text") : null,
        area ? el("span", { class: "chip" }, area) : null,
        e.inSlice ? null : el("span", { class: "chip warn", title: "It is a direct neighbour of an entity type of the slice." }, "Outside the slice")] }),
    facts([
      ["Table", el("span", { class: "mono" }, e.table || (e.stored ? "none" : "Not stored (transient entity type)"))],
      ["Model", erd.source.model],
      ["In the slice", e.inSlice ? "Yes" : "No. It is a direct neighbour of an entity type of the slice."],
      ["Blocks", `${e.writers.length} write it, ${e.readers.length} read it`]]),
    e.description?.length > SHORT ? fold("desc", "Designer description", true, el("p", { class: "secondary" }, e.description)) : null,
    fold("attributes", "Attributes", e.attributes.length, [
      // One row for each attribute, and its description in a second row, so that the panel stays narrow.
      el("table", { class: "grid attrs" },
        el("thead", {}, el("tr", {}, el("th", {}, "Key"), el("th", {}, "Field and column"), el("th", {}, "Domain and length"),
          usage ? el("th", { class: "num", title: "Uses in the block files of the slice. Click a number for the blocks and the lines." }, "Uses") : null)),
        el("tbody", {}, e.attributes.map((a) => [el("tr", { class: a.description ? "has-desc" : null },
          el("td", { class: "mono" }, a.pk ? "PK" : ""),
          el("td", { class: "mono" }, a.name, el("br"), el("span", { class: "muted", title: a.inTable === false ? "This column is not in the table of the entity type" : "Column" }, a.column || "no column", a.inTable === false ? " ?" : "")),
          el("td", {}, typeText(a), a.optional ? el("span", { class: "muted" }, ", optional") : "", a.derived ? el("span", { class: "muted" }, ", derived") : "", a.varying ? el("span", { class: "muted" }, ", varying") : ""),
          usage ? el("td", { class: "num" }, useCount(e.name, a.name)) : null),
          a.description ? el("tr", { class: "desc-row" }, el("td", {}), el("td", { class: "desc", colspan: usage ? 3 : 2 }, a.description)) : null]))),
      codeOnlyAttrs(e)], { empty: "No attributes in the graph." }),
    usage && state.attr ? useList(e.name, state.attr) : null,
    e.foreignKeys.length ? fold("fks", "Foreign key columns", e.foreignKeys.length,
      el("table", { class: "grid" }, el("thead", {}, el("tr", {}, ["Column", "Points to", "Length", "Optional"].map((h) => el("th", {}, h)))),
        el("tbody", {}, e.foreignKeys.map((f) => el("tr", {}, el("td", { class: "mono" }, f.column),
          el("td", { class: "mono", title: f.references ? "From the column name prefix" : "The prefix does not name one table" }, f.references ? [link(f.references, current.byName.has(f.references) ? { select: f.references } : { mode: "focus", focus: f.references, select: f.references }), f.attribute ? `.${f.attribute}` : ""] : "–"),
          el("td", { class: "num" }, f.length ?? "–"), el("td", {}, f.optional ? "Yes" : "No")))))) : null,
    fold("rels", "Relationships", relsOf.length,
      el("ul", { class: "links" }, relsOf.map((r) => {
        const other = r.from === e.name ? r.to : r.from, [t1, t2] = relText(r), mine = r.from === e.name ? t1 : t2;
        const inDiagram = current.byName.has(other);
        return el("li", { title: `${t1} ${t2}` }, el("span", {}, mine.replace(new RegExp(`${other}\\.$`), ""),
          inDiagram ? link(other, { select: other }) : link(other, { mode: "focus", focus: other, select: other }, "Not in this diagram: show it with its neighbours"), ".",
          identifying(r) ? el("span", { class: "muted" }, " Identifying.") : null));
      })), { empty: "No relationship in the graph." }),
    panelGroup("Blocks"),
    fold("writers", "Blocks that write it", e.writers.length, blockList(e.writers), { empty: none("writes") }),
    fold("readers", "Blocks that read it", e.readers.length, blockList(e.readers), { empty: none("reads") }),
    panelLinks(link("Show it with its neighbours", { mode: "focus", focus: e.name, select: e.name }),
      state.mode === "list" ? (state.list.includes(e.name)
        ? link("Remove it from the list", { list: state.list.filter((x) => x !== e.name), select: "" })
        : link("Add it to the list", { list: [...state.list, e.name] })) : null,
      e.ds ? el("a", { href: `index.html?slice=${encodeURIComponent(slice)}&view=data&select=${encodeURIComponent(e.ds)}` }, "Show in the System Explorer") : null),
  );
}

// The number of uses of an attribute in the slice: a button that opens or closes the list of uses.
function useCount(entName, attr) {
  const c = usage.count(entName, attr);
  if (!c.uses) return el("span", { class: "muted", title: "No block of the slice uses it" }, "0");
  const open = state.attr === attr;
  return el("button", { type: "button", class: "link", "aria-expanded": String(open),
    title: `${fmt(c.uses)} uses in ${fmt(c.blocks)} blocks. Click to ${open ? "close" : "show"} the blocks and the lines.`,
    onclick: () => { go({ attr: open ? "" : attr }, false); if (!open) panel.querySelector(".attr-usage-wrap")?.scrollIntoView({ block: "nearest" }); } }, fmt(c.uses));
}
function useList(entName, attr) {
  return el("div", { class: "attr-usage-wrap" }, el("h3", {}, `Where ${entName}.${attr} is used `, link("Close", { attr: "" }, "Close the list of uses")),
    usageTable(usage.get(entName, attr), { slice, nameOf: (id) => sysNode.get(id)?.name || id, compact: true }),
    el("p", { class: "provenance" }, `From the views and the source lines of the block files (build_attribute_usage.py, built ${usage.built.slice(0, 10)}), not from the graph. A READ or a USE counts each attribute of the view.`));
}
// Attributes in the views of the code that the ERD data does not have (another model version, or a view of a subtype).
function codeOnlyAttrs(e) {
  if (!usage) return null;
  const known = new Set(e.attributes.map((a) => a.name));
  const extra = usage.attrs(e.name).filter((a) => !known.has(a)).sort();
  if (!extra.length) return null;
  return el("div", {}, el("p", { class: "secondary", style: "margin:6px 0 2px" },
    `The code also uses ${extra.length} ${extra.length === 1 ? "attribute" : "attributes"} of ${e.name} that the graph data does not have: `,
    extra.flatMap((a, i) => [i ? ", " : "", el("span", { class: "mono" }, a.toLowerCase()), " (", useCount(e.name, a), ")"]), "."));
}

// Connect mode, nothing selected: each pair and its paths, then the tables and key attributes on the paths.
function connectPanel() {
  const cp = connectPaths();
  if (cp.names.length < 2) return el("p", { class: "secondary" }, "Choose 2 or more entity types to see the paths between them.");
  // One span, so that a long path wraps as text in the flex list item.
  const chain = (p) => el("li", {}, el("span", {}, p.flatMap((n, i) => [i ? el("span", { class: "muted" }, " – ") : "", link(n, { select: n })])));
  const keys = (e) => e.attributes.filter((a) => a.pk);
  const order = [...cp.names, ...[...cp.nodes].filter((n) => !cp.names.includes(n)).sort()];
  return [
    el("h3", {}, "Paths"),
    cp.pairs.map((p) => [
      el("p", { class: "secondary", style: "margin-bottom:2px" }, el("b", {}, `${p.a} – ${p.b}: `),
        p.steps === null ? `no path within ${stepText(state.steps)}.` : `${stepText(p.steps)}, ${fmt(p.count)} shortest ${p.count === 1 ? "path" : "paths"}${p.count > p.paths.length ? `. The first ${p.paths.length}:` : "."}`),
      p.paths.length ? el("ul", { class: "links" }, p.paths.map(chain)) : null]),
    cp.joined ? null : el("p", { class: "secondary" }, `Not all the chosen entity types join within ${stepText(state.steps)}. Set Steps to a higher number in the view panel.`),
    el("p", { class: "provenance" }, "The ERD data has the entity types of the slice and their direct neighbours. A path through other entity types of the model does not show."),
    el("h3", {}, `Tables and key attributes on the paths (${cp.nodes.size})`),
    el("table", { class: "grid" },
      el("thead", {}, el("tr", {}, ["Entity type and table", "Key attributes", "Foreign key columns"].map((h) => el("th", {}, h)))),
      el("tbody", {}, order.map((n) => {
        const e = ent.get(n);
        return el("tr", {},
          el("td", { class: "mono" }, link(n, { select: n }),
            el("br"), el("span", { class: "muted" }, e.table || "no table", cp.names.includes(n) ? " · chosen" : "")),
          el("td", { class: "mono" }, keys(e).length ? keys(e).flatMap((a, i) => [i ? el("br") : null, a.name, a.column ? el("span", { class: "muted" }, ` ${a.column}`) : null]) : "–"),
          el("td", { class: "mono" }, e.foreignKeys.length ? e.foreignKeys.flatMap((f, i) => [i ? el("br") : null, f.column, f.references ? el("span", { class: "muted" }, ` references ${f.references}`) : null]) : "–"));
      }))),
  ];
}

// ---------------------------------------------------------------- exports

function fileStem() {
  const what = state.mode === "set" ? state.set.replace(/[^A-Za-z0-9]+/g, "-") : state.mode === "focus" ? `${state.focus}-depth${state.depth}`
    : state.mode === "connect" ? `connect-${state.connect.join("-")}-steps${state.steps}` : `list-${state.list.length}`;
  return `erd-${slice}-${what}`.toLowerCase();
}
function download(name, text, type) {
  const a = el("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const mId = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, "_");
const mText = (s) => String(s ?? "").replace(/"/g, "'").replace(/\s+/g, " ").trim();
// Mermaid markers. The left mark is at <from>: how many <from> for one <to>. The right mark is at <to>.
const LEFT = { "1M": "||", "1O": "|o", MM: "}|", MO: "}o" };
const RIGHT = { "1M": "||", "1O": "o|", MM: "|{", MO: "o{" };

export function mermaid() {
  const { boxes, rels } = current;
  const out = ["---", `title: "${mText(title())}"`, "---", "erDiagram", ...provenanceLines().map((t) => `  %% ${mText(t)}`)];
  for (const b of [...boxes].sort((x, y) => d3.ascending(x.name, y.name))) {
    out.push(`  ${mId(b.name)} {`);
    out.push(`    table ${mId(b.e.table || "none")} "DB2 table${b.e.inSlice ? "" : ", outside the slice"}"`);
    for (const r of rowsOf(b.e)) {
      const type = mId(r.a ? typeText(r.a).replace(/[ ,]/g, "_") : "fk_column");
      const note = r.a ? `column ${r.a.column || "none"}${r.a.optional ? ", optional" : ""}` : `foreign key column${r.fk.references ? ` to ${r.fk.references}${r.fk.attribute ? `.${r.fk.attribute}` : ""}` : ""}, length ${r.fk.length ?? "unknown"}`;
      out.push(`    ${type} ${mId(r.name)}${r.key ? ` ${r.key}` : ""} "${mText(note)}"`);
    }
    out.push("  }");
  }
  for (const r of rels) {
    out.push(`  ${mId(r.from)} ${LEFT[r.inverseCard + r.inverseOpt]}${identifying(r) ? "--" : ".."}${RIGHT[r.card + r.opt]} ${mId(r.to)} : "${mText(r.name)}"`);
  }
  return `${out.join("\n")}\n`;
}

// A line break in an attribute must be &#10;: an XML parser changes a raw line break into a space.
const xml = (s) => String(s ?? "").replace(/[&<>"\n]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "\n": "&#10;" }[c]));
const DRAWIO_END = { "1M": "ERmandOne", "1O": "ERzeroToOne", MM: "ERoneToMany", MO: "ERzeroToMany" };
// The exports copy the page: the same boxes, rows and routes, moved so that the drawing starts at (40, 80).
// The values are px; the Visio export divides them by 96 for inches.
function exportPlacement() {
  const { boxes } = current;
  const dx = 40 - d3.min(boxes, (b) => b.x - b.w / 2), dy = 80 - d3.min(boxes, (b) => b.y - b.h / 2);
  const at = new Map(boxes.map((b) => [b.name, { x: b.x - b.w / 2 + dx, y: b.y - b.h / 2 + dy, w: b.w, h: b.h }]));
  const routes = new Map((current.geo || []).map((g2) => [g2.r, (g2.pts || [g2.pa, g2.pb]).map((p) => ({ x: p.x + dx, y: p.y + dy }))]));
  return Object.assign(at, { routes });
}
const exportColour = (b) => { const hex = current.colour.of(b)[1]; return { head: tint(hex), stroke: hex }; };
const boxLabel = (b) => `${nm(b.name)}\n${b.e.table || "not stored"}${b.e.inSlice ? "" : " (outside the slice)"}`;
const rowText = (r) => `${r.key ? `${r.key}  ` : ""}${r.name}   ${r.type}`;

export function drawio() {
  const { boxes, rels } = current;
  const at = exportPlacement();
  const id = new Map(boxes.map((b, i) => [b.name, `e${i}`]));
  const cells = ['<mxCell id="0"/>', '<mxCell id="1" parent="0"/>'];
  const cell = (attrs, geo) => `<mxCell ${Object.entries(attrs).map(([k, v]) => `${k}="${xml(v)}"`).join(" ")}>${geo}</mxCell>`;
  const geom = (x, y, w, h, extra = "") => `<mxGeometry x="${Math.round(x)}" y="${Math.round(y)}" width="${Math.round(w)}" height="${Math.round(h)}" ${extra}as="geometry"/>`;
  cells.push(cell({ id: "title", value: title(), style: "text;html=0;fontSize=16;fontStyle=1;align=left;verticalAlign=top;", vertex: "1", parent: "1" }, geom(40, 20, 900, 24)));
  for (const b of boxes) {
    const rowH = ROW, head = HEAD, rows = b.rows, { x, y, w, h } = at.get(b.name), c = exportColour(b);
    cells.push(cell({ id: id.get(b.name), value: boxLabel(b),
      style: `swimlane;html=0;whiteSpace=wrap;fontStyle=1;fontSize=11;childLayout=stackLayout;horizontal=1;startSize=${head};horizontalStack=0;resizeParent=1;resizeParentMax=0;resizeLast=0;collapsible=1;marginBottom=0;fillColor=${c.head};swimlaneFillColor=#ffffff;strokeColor=${c.stroke};${b.e.inSlice ? "" : "dashed=1;"}`,
      vertex: "1", parent: "1" }, geom(x, y, w, h)));
    rows.forEach((r, i) => cells.push(cell({ id: `${id.get(b.name)}a${i}`, value: rowText(r),
      style: `text;html=0;strokeColor=none;fillColor=none;align=left;verticalAlign=middle;spacingLeft=6;spacingRight=4;overflow=hidden;rotatable=0;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;fontFamily=Courier New;fontSize=10;${r.key ? "fontStyle=1;" : ""}`,
      vertex: "1", parent: id.get(b.name) }, geom(0, head + i * rowH, w, rowH))));
  }
  // Each edge keeps the route of the page: fixed exit and entry points on the box sides, and the bends as points.
  rels.forEach((r, i) => {
    const pts = at.routes.get(r) || [], A = at.get(r.from), B = at.get(r.to), p0 = pts[0], pn = pts[pts.length - 1];
    const rel = (p, g2) => `${(p.x - g2.x) / g2.w};${(p.y - g2.y) / g2.h}`.split(";").map((x2) => Math.max(0, Math.min(1, +(+x2).toFixed(4))));
    const [ex, ey] = p0 ? rel(p0, A) : [0.5, 1], [nx, ny] = pn ? rel(pn, B) : [0.5, 0];
    const ends = r.from === r.to || !p0 ? "" : `exitX=${ex};exitY=${ey};exitPerimeter=0;entryX=${nx};entryY=${ny};entryPerimeter=0;`;
    const bends = pts.slice(1, -1).map((p) => `<mxPoint x="${Math.round(p.x)}" y="${Math.round(p.y)}"/>`).join("");
    cells.push(cell({ id: `r${i}`, value: nm(r.name),
      style: `edgeStyle=none;rounded=0;html=0;fontSize=10;labelBackgroundColor=#ffffff;${ends}endFill=0;startFill=0;startArrow=${DRAWIO_END[r.inverseCard + r.inverseOpt]};endArrow=${DRAWIO_END[r.card + r.opt]};${identifying(r) ? "" : "dashed=1;"}`,
      edge: "1", parent: "1", source: id.get(r.from), target: id.get(r.to) }, `<mxGeometry relative="1" as="geometry">${bends ? `<Array as="points">${bends}</Array>` : ""}</mxGeometry>`));
  });
  const y1 = d3.max(at.values(), (g) => g.y + g.h) + 60;
  cells.push(cell({ id: "provenance", value: provenanceLines().join("\n"), style: "text;html=0;whiteSpace=wrap;fontSize=11;fontColor=#666666;align=left;verticalAlign=top;", vertex: "1", parent: "1" }, geom(40, y1, 1100, 60)));
  const name = xml(title());
  return `<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="CA Gen explorer" modified="${new Date().toISOString()}" type="device">\n` +
    `<diagram id="erd" name="${name}"><mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="0" pageScale="1" math="0" shadow="0">\n<root>\n${cells.join("\n")}\n</root></mxGraphModel></diagram>\n</mxfile>\n`;
}

// ---------------------------------------------------------------- Visio (.vsdx)
// A .vsdx file is a zip of XML parts. erd-vsdx-template.json holds the parts that Visio saved for a reference
// drawing (make_vsdx_template.py): the style sheets, the window settings and the "Dynamic connector" master.
// This code writes the page. Visio does not open a package without windows.xml.
// Each entity type is a group of two boxes (head and rows). Each relationship is a dynamic connector, glued to
// both groups, so that Visio routes it again when a box moves. The line ends are the Visio crow's-foot ends.
const VISIO_END = { "1M": 25, "1O": 30, MM: 28, MO: 29 };
const IN = 96;   // px for each inch
const vnum = (n) => +n.toFixed(4);
const vcell = (n, val, f) => `<Cell N='${n}' V='${typeof val === "number" ? vnum(val) : xml(val)}'${f ? ` F='${xml(f)}'` : ""}/>`;
const rectGeometry = (w, h) => `<Section N='Geometry' IX='0'>${vcell("NoFill", 0)}${vcell("NoLine", 0)}<Row T='MoveTo' IX='1'>${vcell("X", 0, "Width*0")}${vcell("Y", 0, "Height*0")}</Row>` +
  `<Row T='LineTo' IX='2'>${vcell("X", w, "Width*1")}${vcell("Y", 0, "Height*0")}</Row><Row T='LineTo' IX='3'>${vcell("X", w, "Width*1")}${vcell("Y", h, "Height*1")}</Row>` +
  `<Row T='LineTo' IX='4'>${vcell("X", 0, "Width*0")}${vcell("Y", h, "Height*1")}</Row><Row T='LineTo' IX='5'>${vcell("X", 0, "Geometry1.X1")}${vcell("Y", 0, "Geometry1.Y1")}</Row></Section>`;
const xform = (px, py, w, h) => vcell("PinX", px) + vcell("PinY", py) + vcell("Width", w) + vcell("Height", h) + vcell("LocPinX", w / 2, "Width*0.5") + vcell("LocPinY", h / 2, "Height*0.5");
// Character rows: 0 bold, 1 normal. Sizes in inches (1 pt = 1/72 in).
// Each row names its font: a row without a font cell draws as empty squares in Visio.
const chars = (rows) => `<Section N='Character'>${rows.map(([pt, bold], i) => `<Row IX='${i}'>${vcell("Font", "Calibri")}${vcell("Size", pt / 72)}${vcell("Style", bold ? 1 : 0)}${vcell("Color", "#000000")}</Row>`).join("")}</Section>`;
const leftPara = `<Section N='Paragraph'><Row IX='0'>${vcell("HorzAlign", 0)}</Row></Section>`;

export async function vsdx() {
  const tpl = await loadJSON("erd-vsdx-template.json");
  const { boxes, rels } = current;
  const at = exportPlacement();
  const maxX = d3.max(at.values(), (g) => g.x + g.w) + 40, maxY = d3.max(at.values(), (g) => g.y + g.h) + 120;
  const W = maxX / IN, H = maxY / IN, Y = (py) => H - py / IN;
  let next = 1;
  const groupId = new Map(), shapes = [], connects = [];
  const note = (text, x, y, w, h, pt, bold) => shapes.push(`<Shape ID='${next++}' Type='Shape' LineStyle='3' FillStyle='3' TextStyle='3'>${xform(x + w / 2, Y(y + h / 2), w, h)}` +
    `${vcell("LinePattern", 0)}${vcell("FillPattern", 0)}${vcell("VerticalAlign", 0)}${chars([[pt, bold]])}${leftPara}${rectGeometry(w, h)}<Text>${xml(text).replace(/&#10;/g, "\n")}</Text></Shape>`);
  note(title(), 40 / IN, 16, 9, 0.35, 14, true);
  for (const b of boxes) {
    const g = at.get(b.name), w = g.w / IN, h = g.h / IN, head = HEAD / IN, c = exportColour(b), rows = b.rows;
    const gid = next++; groupId.set(b.name, gid);
    const line = `${vcell("LineColor", c.stroke)}${vcell("LineWeight", 1 / 72)}${b.e.inSlice ? "" : vcell("LinePattern", 2)}`;
    // The head: the name in bold, and the table name in a second text shape. Two character rows in one text
    // draw the second run as empty squares in Visio 16, so each line has its own shape.
    const headShape = `<Shape ID='${next++}' Type='Shape' LineStyle='3' FillStyle='3' TextStyle='3'>${xform(w / 2, h - head / 2, w, head)}${line}` +
      `${vcell("FillForegnd", c.head)}${vcell("FillPattern", 1)}${vcell("VerticalAlign", 0)}${vcell("TopMargin", 0.03)}${chars([[9, true]])}<Section N='Paragraph'><Row IX='0'>${vcell("HorzAlign", 1)}</Row></Section>${rectGeometry(w, head)}` +
      `<Text>${xml(nm(b.name))}</Text></Shape>` +
      `<Shape ID='${next++}' Type='Shape' LineStyle='3' FillStyle='3' TextStyle='3'>${xform(w / 2, h - head * 0.72, w, head * 0.4)}${vcell("LinePattern", 0)}${vcell("FillPattern", 0)}` +
      `${vcell("VerticalAlign", 1)}${chars([[7.5, false]])}<Section N='Paragraph'><Row IX='0'>${vcell("HorzAlign", 1)}</Row></Section>${rectGeometry(w, head * 0.4)}` +
      `<Text>${xml(b.e.table || "not stored")}${b.e.inSlice ? "" : " (outside the slice)"}</Text></Shape>`;
    const bodyShape = rows.length ? `<Shape ID='${next++}' Type='Shape' LineStyle='3' FillStyle='3' TextStyle='3'>${xform(w / 2, (h - head) / 2, w, h - head)}${line}` +
      `${vcell("FillForegnd", "#ffffff")}${vcell("FillPattern", 1)}${vcell("LeftMargin", 0.06)}${vcell("TopMargin", 0.04)}${vcell("VerticalAlign", 0)}${chars([[8, false]])}${leftPara}${rectGeometry(w, h - head)}` +
      `<Text>${rows.map((r) => xml(rowText(r))).join("\n")}</Text></Shape>` : "";
    shapes.push(`<Shape ID='${gid}' NameU='${xml(b.name)}' Name='${xml(b.name)}' Type='Group' LineStyle='3' FillStyle='3' TextStyle='3'>${xform((g.x + g.w / 2) / IN, Y(g.y + g.h / 2), w, h)}` +
      `<Shapes>${headShape}${bodyShape}</Shapes></Shape>`);
  }
  // The route of each connector is the route of the page. Visio keeps this geometry until a box moves; then it
  // routes the connector again.
  const eb = new Map([...at].map(([n, g]) => [n, { x: g.x + g.w / 2, y: g.y + g.h / 2, w: g.w, h: g.h }]));
  const pairs = d3.group(rels, (r) => [r.from, r.to].sort().join("|"));
  for (const r of rels) {
    const a = eb.get(r.from), b = eb.get(r.to), ga = groupId.get(r.from), gb = groupId.get(r.to), cid = next++;
    const list = pairs.get([r.from, r.to].sort().join("|")), off = (list.indexOf(r) - (list.length - 1) / 2) * 20 * (r.from < r.to ? 1 : -1);
    let pts = at.routes.get(r) || [];
    if (r.from === r.to || pts.length < 2) { const x = a.x + a.w / 2, y = a.y - a.h / 4 + off; pts = [{ x, y }, { x: x + 40, y }, { x: x + 40, y: y + 24 }, { x, y: y + 24 }]; }
    const P0 = pts[0], PN = pts[pts.length - 1], bx = P0.x / IN, by = Y(P0.y), ex = PN.x / IN, ey = Y(PN.y);
    const local = pts.map((p) => [p.x / IN - bx, Y(p.y) - by]);
    const segs = local.slice(1).map((p, k) => [local[k], p]);
    const [m0, m1] = segs.reduce((m, sg) => (Math.hypot(sg[1][0] - sg[0][0], sg[1][1] - sg[0][1]) > Math.hypot(m[1][0] - m[0][0], m[1][1] - m[0][1]) ? sg : m));
    const tx = (m0[0] + m1[0]) / 2, ty = (m0[1] + m1[1]) / 2;
    const geometry = `<Section N='Geometry' IX='0'>${vcell("NoFill", 1)}${vcell("NoLine", 0)}` +
      local.map(([x, y], k) => `<Row T='${k ? "LineTo" : "MoveTo"}' IX='${k + 1}'>${vcell("X", x)}${vcell("Y", y)}</Row>`).join("") +
      // The master has rows 1 to 3. A row that the route does not use must go, or it adds a bend of the master.
      d3.range(local.length + 1, 4).map((k) => `<Row T='LineTo' IX='${k}' Del='1'/>`).join("") + "</Section>";
    shapes.push(`<Shape ID='${cid}' NameU='Dynamic connector.${cid}' Name='${xml(r.name)}' Type='Shape' Master='2'>` +
      vcell("PinX", (bx + ex) / 2, "Inh") + vcell("PinY", (by + ey) / 2, "Inh") + vcell("Width", ex - bx, "GUARD(EndX-BeginX)") + vcell("Height", ey - by, "GUARD(EndY-BeginY)") +
      vcell("LocPinX", (ex - bx) / 2, "Inh") + vcell("LocPinY", (ey - by) / 2, "Inh") +
      vcell("BeginX", bx, "_WALKGLUE(BegTrigger,EndTrigger,WalkPreference)") + vcell("BeginY", by, "_WALKGLUE(BegTrigger,EndTrigger,WalkPreference)") +
      vcell("EndX", ex, "_WALKGLUE(EndTrigger,BegTrigger,WalkPreference)") + vcell("EndY", ey, "_WALKGLUE(EndTrigger,BegTrigger,WalkPreference)") +
      vcell("BegTrigger", 2, `_XFTRIGGER(Sheet.${ga}!EventXFMod)`) + vcell("EndTrigger", 2, `_XFTRIGGER(Sheet.${gb}!EventXFMod)`) +
      vcell("ShapeRouteStyle", state.lines === "right" ? 1 : 16) + vcell("ConLineRouteExt", state.lines === "right" ? 1 : 2) + vcell("ConFixedCode", 6) +
      vcell("TxtPinX", tx, "Inh") + vcell("TxtPinY", ty, "Inh") +
      vcell("BeginArrow", VISIO_END[r.inverseCard + r.inverseOpt]) + vcell("EndArrow", VISIO_END[r.card + r.opt]) + vcell("BeginArrowSize", 2) + vcell("EndArrowSize", 2) +
      (identifying(r) ? "" : vcell("LinePattern", 2)) + vcell("TextBkgnd", "#ffffff") +
      `<Section N='Control'><Row N='TextPosition'>${vcell("X", tx)}${vcell("Y", ty)}${vcell("XDyn", tx, "Inh")}${vcell("YDyn", ty, "Inh")}</Row></Section>` +
      chars([[7, false]]) + geometry + `<Text>${xml(nm(r.name))}</Text></Shape>`);
    connects.push(`<Connect FromSheet='${cid}' FromCell='BeginX' FromPart='9' ToSheet='${ga}' ToCell='PinX' ToPart='3'/>`,
      `<Connect FromSheet='${cid}' FromCell='EndX' FromPart='12' ToSheet='${gb}' ToCell='PinX' ToPart='3'/>`);
  }
  const yProv = d3.max(at.values(), (g) => g.y + g.h) + 40;
  note(provenanceLines().join("\n"), 40 / IN, yProv, Math.max(6, W - 1), 0.8, 8, false);

  const NS = "xmlns='http://schemas.microsoft.com/office/visio/2012/main' xmlns:r='http://schemas.openxmlformats.org/officeDocument/2006/relationships' xml:space='preserve'";
  const REL = (rels2) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels2.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join("")}</Relationships>`;
  const VREL = "http://schemas.microsoft.com/visio/2010/relationships/";
  const pageSheet = `<PageSheet LineStyle='0' FillStyle='0' TextStyle='0'>${vcell("PageWidth", W)}${vcell("PageHeight", H)}<Cell N='PageScale' V='1' U='IN'/><Cell N='DrawingScale' V='1' U='IN'/>` +
    `${vcell("DrawingSizeType", 0)}${vcell("RouteStyle", state.lines === "right" ? 1 : 16)}<Section N='Layer'><Row IX='0'><Cell N='Name' V='Connector'/><Cell N='Color' V='255'/><Cell N='Status' V='0'/><Cell N='Visible' V='1'/><Cell N='Print' V='1'/><Cell N='Active' V='0'/><Cell N='Lock' V='0'/><Cell N='Snap' V='1'/><Cell N='Glue' V='1'/><Cell N='NameUniv' V='Connector'/><Cell N='ColorTrans' V='0'/></Row></Section></PageSheet>`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const parts = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/><Override PartName="/visio/masters/masters.xml" ContentType="application/vnd.ms-visio.masters+xml"/><Override PartName="/visio/masters/master1.xml" ContentType="application/vnd.ms-visio.master+xml"/>` +
      `<Override PartName="/visio/pages/pages.xml" ContentType="application/vnd.ms-visio.pages+xml"/><Override PartName="/visio/pages/page1.xml" ContentType="application/vnd.ms-visio.page+xml"/><Override PartName="/visio/windows.xml" ContentType="application/vnd.ms-visio.windows+xml"/>` +
      `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    "_rels/.rels": REL([["rId1", `${VREL}document`, "visio/document.xml"], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"],
      ["rId3", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties", "docProps/app.xml"]]),
    "docProps/core.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
      `<dc:title>${xml(title())}</dc:title><dc:creator>CA Gen explorer (erd.html)</dc:creator><dc:description>${xml(provenanceLines().join(" "))}</dc:description><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`,
    "docProps/app.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>CA Gen explorer</Application></Properties>`,
    "visio/document.xml": tpl.parts["visio/document.xml"],
    "visio/_rels/document.xml.rels": REL([["rId1", `${VREL}masters`, "masters/masters.xml"], ["rId2", `${VREL}pages`, "pages/pages.xml"], ["rId3", `${VREL}windows`, "windows.xml"]]),
    "visio/windows.xml": tpl.parts["visio/windows.xml"],
    "visio/masters/masters.xml": tpl.parts["visio/masters/masters.xml"],
    "visio/masters/_rels/masters.xml.rels": tpl.parts["visio/masters/_rels/masters.xml.rels"],
    "visio/masters/master1.xml": tpl.parts["visio/masters/master1.xml"],
    "visio/pages/pages.xml": `<?xml version='1.0' encoding='utf-8' ?>\n<Pages ${NS}><Page ID='0' NameU='ERD' Name='ERD'>${pageSheet}<Rel r:id='rId1'/></Page></Pages>`,
    "visio/pages/_rels/pages.xml.rels": REL([["rId1", `${VREL}page`, "page1.xml"]]),
    "visio/pages/page1.xml": `<?xml version='1.0' encoding='utf-8' ?>\n<PageContents ${NS}><Shapes>${shapes.join("")}</Shapes><Connects>${connects.join("")}</Connects></PageContents>`,
    "visio/pages/_rels/page1.xml.rels": REL([["rId1", `${VREL}master`, "../masters/master1.xml"]]),
  };
  return zip(parts);
}

// A zip with no compression (method 0, "stored"), enough for an Office package. Names are UTF-8.
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const enc = new TextEncoder(), chunks = [], central = [];
  const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, n.length, 2], [28, 0, 2]]
      .forEach(([o, val, size]) => (size === 4 ? head.setUint32(o, val, true) : head.setUint16(o, val, true)));
    const cen = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, n.length, 2],
      [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, offset, 4]].forEach(([o, val, size]) => (size === 4 ? cen.setUint32(o, val, true) : cen.setUint16(o, val, true)));
    chunks.push(new Uint8Array(head.buffer), n, data);
    central.push(new Uint8Array(cen.buffer), n);
    offset += 30 + n.length + data.length;
  }
  const size = central.reduce((s2, c) => s2 + c.length, 0), count = Object.keys(files).length;
  const end = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, count, 2], [10, count, 2], [12, size, 4], [16, offset, 4], [20, 0, 2]].forEach(([o, val, sz]) => (sz === 4 ? end.setUint32(o, val, true) : end.setUint16(o, val, true)));
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: "application/vnd.ms-visio.drawing" });
}
// For checks in the browser console.
window.erdExport = { mermaid, drawio, vsdx, score: (details) => layoutScore(details), layoutMs: () => layoutMs };

readURL();
render();
// After a resize, fit the drawing to the new frame (once the size stops changing).
let resizeTimer = 0;
addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (!svg) return; const r = stage.getBoundingClientRect(); svg.attr("viewBox", [0, 0, r.width, r.height]); startView(); }, 150);
});
