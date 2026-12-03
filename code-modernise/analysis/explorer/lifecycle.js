// Case life cycle page: the client layer procedure for sample orders as stages and steps, in the pattern of a Pega case
// life cycle. A stage is a column with a chevron header. Its steps are grouped by the procedure section that states
// them. Each step has an icon by type (staff step, check, fact) and a mark for its code coverage. A click on a stage or
// a step opens the right panel. The data is data/<slice>/lifecycle.json (build_lifecycle.py). The steps are AI output.
// Every slice also has journeys (data/<slice>/journeys.json, build_journeys.py): the ten user journeys of the Orders
// discovery for sample orders, and the business flows of the slice map for the others. A journey is one row,
// a stage is a step of it that people do (with the blocks after it), and the steps are the code rules that cite the
// blocks of the stage. Then the mark is the legal basis of the rule, each journey has its own process map, and the
// stage panel lists its systems. The Journey picker switches between the procedure life cycle and the journeys.
import { el, pill, css, loadJSON, pickSlice, navShell, AI_FOOTER, ruleClauses, fold as foldPart, panelHead, panelLinks } from "./common.js";

const q = new URLSearchParams(location.search);
const { slices, slice, has } = await pickSlice();
const state = { view: q.get("view") === "map" ? "map" : "board", show: q.get("show") || "all", stage: q.get("stage") || "",
  step: q.get("step") || "", tab: q.get("tab") || "steps", journey: q.get("journey") || "" };

// The view switch (the life cycle board, or the BPMN process map) is in the nav. It works once the data is in.
let pickView = () => {};
const shell = navShell({ page: "lifecycle", slices, slice, view: state.view, onView: (k) => pickView(k) });
document.getElementById("ai-note").textContent = `${AI_FOOTER} The stages are an analyst's reading of the procedure.`;
const board = document.getElementById("board");
const panel = document.getElementById("inspect");
const layout = document.querySelector(".rules-layout");

// The procedure life cycle (lifecycle.json) and the journeys (journeys.json). ?journey=procedure, or none on a slice
// with a procedure, opens the procedure; ?journey=j2, or a stage or a step of a journey, opens the journeys.
const PROC = "procedure";
const proc = has("lifecycle") ? await loadJSON(`data/${slice}/lifecycle.json`).catch(() => null) : null;
const trips = has("journeys") ? await loadJSON(`data/${slice}/journeys.json`).catch(() => null) : null;
const wantTrip = (state.journey && state.journey !== PROC) || /^j\d+-s/.test(state.step || state.stage);
const data = trips && (!proc || wantTrip) ? trips : proc;
shell.foot({ pills: [pill("AI extracted"), pill("Not reviewed")], built: data?.generated });
if (!data) board.append(el("p", {}, `This slice has no life cycle and no journeys.`));
else start();

function start() {
  const J = data.mode === "journeys";
  // The long parts of the panels and of the journey header fold (common.js fold), as in the System city. The page keeps
  // which are open; the clauses, the links and the path of a stage are open at first.
  const foldsOpen = new Set(["gwt", "links", "kb", "path"]);
  const fold = (key, title, count, body, o = {}) => foldPart(key, title, count, body, { ...o, open: foldsOpen });
  if (J) document.title = `Journeys: ${data.case} (prototype)`;
  const stages = data.stages;
  const steps = stages.flatMap((s) => s.steps.map((x) => ({ ...x, stage: s.id })));
  const stepById = new Map(steps.map((x) => [x.id, x]));
  const stageById = new Map(stages.map((s) => [s.id, s]));
  const TYPE = J ? { staff: ["▸", "Lifecycle rule"], check: ["◆", "Validation or policy"], fact: ["≡", "Calculation"] }
    : { staff: ["▸", "Staff step"], check: ["◆", "Check"], fact: ["≡", "Fact"] };
  if (J) document.getElementById("ai-note").textContent = `${AI_FOOTER} The journeys are the business flows of the map, not a procedure.`;
  const COVER = J ? {
    supports: ["●", "A provision of the legislation supports this rule: its legal basis"],
    conflicts: ["▲", "A provision may conflict with this rule"],
    context: ["◐", "Context links to the legislation only: no legal basis found"],
    none: ["○", "The link pass found no provision for this rule"],
    unassessed: ["·", "Not assessed: the legislation link pass has not run for this rule"],
  } : {
    supports: ["●", "A confirmed code rule carries out this step"],
    conflicts: ["▲", "A code rule may conflict with this step"],
    context: ["◐", "Context links only: no confirmed code rule"],
    none: ["○", "No code rule: a possible gap"],
  };
  const COVER_SHORT = J ? { supports: "Legal basis", conflicts: "Conflict", context: "Context only", none: "No link", unassessed: "Not assessed" }
    : { supports: "Code rule", conflicts: "Conflict", context: "Context only", none: "No code rule" };
  const SHOW = J ? { all: "All rules", code: "With a legal basis", conflicts: "May conflict", gaps: "No legal basis found", unassessed: "Not assessed" }
    : { all: "All steps", code: "With a code rule", gaps: "No confirmed code rule" };
  const LINKS = J ? "Legislation" : "Code rules";   // what the links of a step are
  const cardOf = (x) => x.card || x.id;
  // The steps of each filter. In journeys a conflict is not a legal basis, and a rule that was not assessed is not a gap.
  const FILTER = J ? { code: ["supports"], conflicts: ["conflicts"], gaps: ["context", "none"], unassessed: ["unassessed"] }
    : { code: ["supports", "conflicts"], gaps: ["context", "none"] };
  const shown = (x) => state.show === "all" || (FILTER[state.show] || []).includes(x.coverage);
  const based = (x) => FILTER.code.includes(x.coverage);
  // The Code Explorer shows the knowledge base and legislation links of a rule, on the Business rules tab of its block.
  const codeLink = (x, text) => el("a", { href: `code.html?slice=${encodeURIComponent(slice)}&block=${encodeURIComponent(x.screens[0])}&tab=rules`,
    title: `${cardOf(x)} in the Code Explorer` }, text);
  const lawLink = (c) => (c.url ? el("a", { href: c.url, target: "_blank", rel: "noopener", title: "Open the provision on the legislation website" }, c.name) : c.name);
  const linkOf = (c) => (J ? lawLink(c) : [rulesLink(c.id), ` ${c.name}`]);
  const rulesLink = (id, text) => el("a", { href: `rules.html?slice=${encodeURIComponent(slice)}&inspect=${encodeURIComponent(id)}`, title: `Open ${id} on the Rules page` }, text || id);
  const screenLink = (id) => el("a", { href: `index.html?slice=${encodeURIComponent(slice)}&select=${encodeURIComponent(id)}` }, id.replace(/-TR$/, ""));

  // The BPMN menu: the process map of the primary path in three files (build_lifecycle.py, lifecycle_bpmn.py). The
  // .bpmn file opens in Camunda Modeler or bpmn.io, the .vsdx file in Visio. The map itself is the Process map view.
  const mapOf = () => (data.maps || []).find((m) => m.id === state.journey) || (data.maps || [])[0];
  if (J) state.journey = mapOf()?.id || "";
  let files = J ? mapOf()?.files || {} : data.bpmn || {};
  const hasMap = Boolean(files.bpmn) && typeof window.BpmnJS === "function";
  const FILES = [["map", "Show the process map", "The Process map view of this page", false],
    ["bpmn", "Download BPMN 2.0 (.bpmn)", "For Camunda Modeler, bpmn.io and Signavio", true],
    ["vsdx", "Download Visio (.vsdx)", "Native, editable Visio drawing", true],
    ["svg", "Download the static map (.svg)", "The main map as an image, with no drill-down", true],
    ["json", "Download the process model (.json)", "The BPMN process model that the files come from", true]];
  const slot = document.getElementById("bpmn-slot");
  function bpmnMenu() {
    slot.replaceChildren();
    if (!files.bpmn) return false;
    const menu = el("details", { class: "lc-menu" }, el("summary", { title: J ? `The journey "${mapOf().title}" as a BPMN 2.0 process map` : "The primary path as a BPMN 2.0 process map" }, "BPMN ▾"),
      el("div", { class: "lc-menu-list", role: "menu" }, FILES.filter(([k]) => (k === "map" ? hasMap : files[k])).map(([k, label, note, dl]) =>
        el("a", { role: "menuitem", href: dl ? files[k] : "?view=map", download: dl ? files[k].split("/").pop() : null,
          onclick: dl ? null : (e) => { e.preventDefault(); menu.open = false; state.view = "map"; render(); } },
          el("b", {}, label), el("span", { class: "muted" }, note))),
        el("p", { class: "muted lc-menu-note" }, J ? `${mapOf().title}. Draft from the code for SME review, not an authoritative process.`
          : "Primary path only. AI draft for SME review, not an authoritative process.")));
    slot.append(menu);
    return true;
  }
  // Journeys: one at a time, on the board and on the map. The picker sits beside the BPMN menu.
  const journeyOf = (id) => stageById.get(id)?.row || stageById.get(stepById.get(id)?.stage)?.row;
  if (J) {
    const fromLink = journeyOf(state.step) || journeyOf(state.stage);
    if (fromLink) state.journey = fromLink;
    files = mapOf()?.files || {};
  }
  // The picker lists the procedure life cycle (if the slice has one) and the journeys. A pick between the two kinds
  // opens the page again with the other data; a pick of another journey loads its board and map in place.
  if (trips) {
    slot.before(el("label", { class: "lc-journey" }, "Journey ",
      el("select", { id: "journey", onchange: (e) => { if ((e.target.value === PROC) === J) switchTo(e.target.value); else pickJourney(e.target.value); } },
        proc ? el("option", { value: PROC, selected: J ? null : "" }, "Procedure life cycle (client layer procedure)") : null,
        el("optgroup", { label: trips.user ? "User journeys" : "Journeys (business flows of the map)" },
          trips.journeys.map((jr) => el("option", { value: jr.id, selected: J && jr.id === state.journey ? "" : null }, jr.name))))));
  }
  function switchTo(id) {
    const u = new URL(location); u.search = "";
    u.searchParams.set("slice", slice);
    if (state.view === "map") u.searchParams.set("view", "map");
    u.searchParams.set("journey", id);
    location.assign(u);
  }
  document.addEventListener("click", (e) => { const m = slot.querySelector(".lc-menu"); if (m && !m.contains(e.target)) m.open = false; });
  if (!bpmnMenu()) {
    slot.append(el("button", { type: "button", class: "lc-menu-off", disabled: true,
      title: "No BPMN files for this slice." }, "BPMN"));
  }

  // The filter tabs and the legend.
  const show = document.getElementById("show");
  for (const [k, label] of Object.entries(SHOW))
    show.append(el("button", { type: "button", "data-k": k, onclick: () => { state.show = k; render(); } }, label));
  document.getElementById("legend").append(
    ...Object.entries(TYPE).map(([k, [g, t]]) => el("span", {}, el("i", { class: `lc-icon ${k}` }, g), t)),
    el("span", { class: "lc-sep" }),
    ...Object.entries(COVER).map(([k, [g, t]]) => el("span", { title: t }, el("b", { class: `lc-cover ${k}` }, g), COVER_SHORT[k])));

  const count = (list, k) => list.filter((x) => x.coverage === k).length;
  function stageHead(s, i) {
    const n = s.steps.length, withCode = s.steps.filter(based).length;
    return el("button", { type: "button", class: `lc-stage-head${i === 0 ? " first" : ""}${s.end ? " end" : ""}${s.id === state.stage && !state.step ? " on" : ""}`,
      title: `${s.title}: open the stage panel`, onclick: () => openStage(s.id) },
      el("span", { class: "lc-stage-name" }, s.title),
      el("span", { class: "lc-stage-count" }, J ? `${withCode} of ${n} with a legal basis` : `${withCode} of ${n} with code`));
  }
  function stepRow(x) {
    const [g, t] = TYPE[x.type];
    const [cg, ct] = COVER[x.coverage];
    return el("button", { type: "button", class: `lc-step${x.id === state.step ? " on" : ""}${x.priority === "P0" ? " p0" : ""}`, title: `${cardOf(x)}: ${x.name}`,
      onclick: () => openStep(x.id) },
      el("i", { class: `lc-icon ${x.type}`, title: t }, g),
      el("span", { class: "lc-step-name" }, x.name),
      x.code.length ? el("span", { class: "lc-n", title: J ? `${x.code.length} ${x.code.length === 1 ? "provision" : "provisions"} of the legislation`
        : `${x.code.length} confirmed code ${x.code.length === 1 ? "rule" : "rules"}` }, String(x.code.length)) : null,
      el("b", { class: `lc-cover ${x.coverage}`, title: ct }, cg));
  }
  function stageColumn(s, i) {
    const groups = d3.groups(s.steps.filter(shown), (x) => x.section);
    return el("section", { class: `lc-stage ${s.row}`, "aria-label": s.title },
      stageHead(s, i),
      groups.length ? groups.map(([section, xs]) => el("div", { class: "lc-process" },
        el("div", { class: "lc-process-name", title: J ? `Block: ${section}` : `Procedure section: ${section}` }, section),
        xs.map(stepRow)))
        : el("p", { class: "muted lc-empty" }, "No steps with this filter."));
  }
  const ROWS = J ? data.rows : [["primary", "Primary path: an order"], ["alternate", "Other order types"], ["reference", "Reference data"]];

  const shownSteps = () => (J ? steps.filter((x) => stageById.get(x.stage).row === state.journey) : steps);
  function tiles() {
    const steps = shownSteps();
    const t = [[J ? "Rule steps" : "Steps", steps.length, "all"],
      ...Object.keys(FILTER).map((k) => [SHOW[k], steps.filter((x) => FILTER[k].includes(x.coverage)).length, k])];
    return el("div", { class: "leg-stats" }, t.map(([label, n, k]) => el("button", { type: "button", class: `leg-stat${state.show === k ? " on" : ""}`,
      "aria-pressed": state.show === k ? "true" : "false", onclick: () => { state.show = state.show === k ? "all" : k; render(); } }, el("b", {}, String(n)), label)));
  }

  // ---- The view switch: the life cycle board, or the BPMN process map of the primary path. The map is the .bpmn file
  // in the bpmn-js viewer (vendor/bpmn-js, bpmn.io License: the bpmn.io watermark must stay fully visible). A click on
  // a node opens the same panel as the board. The drill-down icon on a stage opens its procedure steps (the planes
  // that lifecycle_bpmn.py adds). The map bar has a search, the coverage heatmap and the scenario path.
  if (!hasMap) shell.disable("map", files.bpmn ? "The BPMN viewer did not load (vendor/bpmn-js)." : "No process map for this slice.");
  pickView = (k) => { if (k === "map" && !hasMap) return; state.view = k; render(); };
  const MAIN = "the main map";
  const mapState = { heat: q.get("heat") !== "0", mini: false, choice: {}, hit: "" };
  for (const kv of (q.get("path") || "").split(";")) { const [g, a] = kv.split("="); if (g && a) mapState.choice[g] = a; }
  let map = null, themeHooked = false;   // { box, canvas, viewer, xml, model, gwCard, gateways, marks, search, hits }

  // What a node opens: a stage its panel, a the legacy system node the Code rules tab of its stage, a gateway its procedure card,
  // a task in a drill-down plane its step.
  const nodeOf = (id) => stageById.has(id) ? { stage: id }
    : /_(rx|sys|done)$/.test(id) && stageById.has(id.replace(/_(rx|sys|done)$/, "")) ? { stage: id.replace(/_(rx|sys|done)$/, ""), tab: J ? "steps" : "code" }
    : map?.gwCard[id] ? { step: map.gwCard[id] }
    : stepById.has(id) ? { step: id } : null;
  const isOn = (t) => (t.stage && t.stage === state.stage && !state.step && !t.tab) || (t.step && t.step === state.step);
  // Fit the diagram to the window, with room at the top for the bpmn-js breadcrumbs of a drill-down plane.
  const fit = () => { const c = map.viewer.get("canvas"); c.zoom("fit-viewport"); c.zoom(c.zoom() * 0.9, "auto"); c.scroll({ dx: 0, dy: 36 }); };
  const flowNodes = () => map.viewer.get("elementRegistry").filter((e) => e.type !== "label" && e.parent && !/Participant|Lane$/.test(e.type));

  async function loadMap() {
    const [xml, model] = await Promise.all([fetch(files.bpmn).then((r) => r.text()), files.json ? loadJSON(files.json) : null]);
    const gwCard = {}, gateways = [];
    for (const n of model?.nodes || []) {
      if (n.type !== "gateway") continue;
      const card = (n.refs || []).map((r) => /PRULE-\d+/.exec(r.label)?.[0]).find(Boolean);
      if (card) gwCard[n.id] = card;
      gateways.push({ id: n.id, label: n.label, answers: model.flows.filter((f) => f.from === n.id && f.label).map((f) => f.label) });
    }
    const canvas = el("div", { class: "lc-map-canvas" });
    const hits = el("ul", { class: "lc-hits", role: "listbox", hidden: true });
    const search = el("input", { type: "search", class: "lc-search", placeholder: "Find a stage, a step or a rule ID", "aria-label": "Find on the map",
      oninput: () => showHits(), onkeydown: (e) => {
        if (e.key === "Enter") { e.preventDefault(); hits.querySelector("button")?.click(); }
        if (e.key === "Escape") { search.value = ""; showHits(); }
      } });
    const zoom = (k) => map.viewer.get("zoomScroll").stepZoom(k);
    const heatBtn = el("button", { type: "button", "aria-pressed": String(mapState.heat), title: J ? "Colour each stage by the legal basis of its rules" : "Colour each stage and step by its code coverage",
      onclick: () => { mapState.heat = !mapState.heat; heatBtn.setAttribute("aria-pressed", String(mapState.heat)); legend.hidden = !mapState.heat; writeURL(); paint(); } }, "Coverage");
    const miniBtn = el("button", { type: "button", "aria-pressed": "false", title: "Show or hide the minimap",
      onclick: () => { mapState.mini = !mapState.mini; miniBtn.setAttribute("aria-pressed", String(mapState.mini)); map.viewer.get("minimap")?.toggle(mapState.mini); } }, "Minimap");
    const scenario = !gateways.length ? null : el("span", { class: "lc-scenario", title: "Pick an answer at a gateway to mark one path through the map" },
      el("span", { class: "muted" }, "Path:"),
      gateways.map((g) => el("label", {}, g.label + " ",
        el("select", { "data-gw": g.id, onchange: (e) => { if (e.target.value) mapState.choice[g.id] = e.target.value; else delete mapState.choice[g.id]; writeURL(); paint(); } },
          el("option", { value: "" }, "Any"), g.answers.map((a) => el("option", { value: a, selected: mapState.choice[g.id] === a ? "" : null }, a))))));
    const swatch = (cls, text, title) => el("span", { title }, el("i", { class: `lc-swatch ${cls}` }), text);
    const legend = el("div", { class: "lc-map-legend", hidden: !mapState.heat },
      el("span", { class: "muted" }, J ? "Stage: rules with a legal basis" : "Stage: steps with a confirmed code rule"),
      swatch("lc-heat-0", "none"), swatch("lc-heat-1", "up to 25%"), swatch("lc-heat-2", "up to 50%"), swatch("lc-heat-3", "up to 75%"), swatch("lc-heat-4", "more"),
      el("span", { class: "lc-sep" }),
      el("span", { class: "muted" }, "Step:"),
      ...Object.entries(COVER).map(([k, [, t]]) => swatch(`lc-cov-${k}`, COVER_SHORT[k].toLowerCase(), t)));
    const box = el("div", { class: "lc-map" },
      el("div", { class: "lc-map-bar" },
        el("button", { type: "button", title: "Zoom out", onclick: () => zoom(-1) }, "−"),
        el("button", { type: "button", title: "Fit the diagram to the window", onclick: fit }, "Fit"),
        el("button", { type: "button", title: "Zoom in", onclick: () => zoom(1) }, "+"),
        el("span", { class: "lc-find" }, search, hits),
        heatBtn, miniBtn, scenario),
      legend,
      el("p", { class: "muted lc-map-hint" }, J ? "Drag to pan. Ctrl + wheel to zoom. Click a task to open its stage. The references of a task are its code rules and the provisions that support them. Draft from the code for SME review."
        : "Drag to pan. Ctrl + wheel to zoom. Click a node to open it. Click the drill-down icon on a stage to see its procedure steps. AI draft for SME review."),
      canvas);
    map = { box, canvas, xml, model, gwCard, gateways, marks: [], search, hits, viewer: null };
    board.replaceChildren(box);
    new ResizeObserver(() => map?.canvas === canvas && map.viewer?.get("canvas").resized()).observe(canvas);   // only the open map
    if (!themeHooked) { themeHooked = true; matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => map && makeViewer().then(paint)); }
    await makeViewer();
  }

  // The renderer takes its colours when it is made, so a theme change makes the viewer again. The CSS in
  // lifecycle.css colours the labels, the markers and the bpmn-js controls from the explorer palette.
  async function makeViewer() {
    const root = map.viewer?.get("canvas").getRootElement().id;
    map.viewer?.destroy();
    map.marks = [];
    const v = new BpmnJS({ container: map.canvas, additionalModules: window.DiagramJSMinimap ? [window.DiagramJSMinimap] : [],
      bpmnRenderer: { defaultFillColor: css("--surface-1"), defaultStrokeColor: css("--text-primary"), defaultLabelColor: css("--text-primary") } });
    map.viewer = v;
    try {
      await v.importXML(map.xml);
    } catch (err) {
      map.canvas.replaceChildren(el("p", { class: "muted" }, `The viewer could not read the BPMN file: ${err.message}. `,
        files.svg ? el("a", { href: files.svg, target: "_blank" }, "Open the static map") : null));
      return;
    }
    const canvas = v.get("canvas"), registry = v.get("elementRegistry");
    if (root && registry.get(root) && root !== canvas.getRootElement().id) canvas.setRootElement(registry.get(root));
    fit();
    if (mapState.mini) v.get("minimap")?.open();
    for (const e of flowNodes()) if (nodeOf(e.id)) canvas.addMarker(e, "lc-hot");
    const bus = v.get("eventBus");
    bus.on("element.click", (e) => {
      const t = nodeOf(e.element.id);
      if (t) t.step ? openStep(t.step) : openStage(t.stage, t.tab || "steps");
    });
    bus.on("root.set", () => requestAnimationFrame(() => { fit(); paint(); }));
  }

  // Coverage of a stage: the part of its steps that a confirmed code rule carries out (as the stage header count).
  const withCode = (s) => s.steps.filter(based).length;
  const heatBin = (s) => { const r = withCode(s) / (s.steps.length || 1); return r === 0 ? 0 : r <= 0.25 ? 1 : r <= 0.5 ? 2 : r <= 0.75 ? 3 : 4; };

  // The scenario path: walk the sequence and message flows from the start event. At a gateway with an answer, take
  // only the flow with that name.
  function scenarioSet() {
    if (!Object.keys(mapState.choice).length) return null;
    const registry = map.viewer.get("elementRegistry"), on = new Set();
    const walk = (e) => {
      if (!e || on.has(e.id)) return;
      on.add(e.id);
      for (const c of e.outgoing || []) {
        const pick = mapState.choice[e.id];
        if (pick && (c.businessObject.name || "") !== pick) continue;
        on.add(c.id);
        walk(c.target);
      }
    };
    walk(registry.get("start"));
    return on;
  }

  // All the markers and the heat overlays, from the state. Called after each render.
  function paint() {
    if (!map?.viewer) return;
    const canvas = map.viewer.get("canvas"), overlays = map.viewer.get("overlays"), registry = map.viewer.get("elementRegistry");
    if (!registry.getAll().length) return;
    for (const [id, cls] of map.marks) canvas.removeMarker(id, cls);
    map.marks = [];
    const mark = (id, cls) => { canvas.addMarker(id, cls); map.marks.push([id, cls]); };
    overlays.remove({ type: "lc-heat" });
    const nodes = flowNodes();
    for (const e of nodes) {
      const t = nodeOf(e.id);
      if (t && isOn(t)) mark(e.id, "lc-on");
    }
    if (map.hit && registry.get(map.hit)) mark(map.hit, "lc-hit");
    if (mapState.heat) {
      for (const s of stages) {
        if (!registry.get(s.id)) continue;
        mark(s.id, `lc-heat-${heatBin(s)}`);
        overlays.add(s.id, "lc-heat", { position: { bottom: 18, left: 6 },
          html: el("span", { class: "lc-heat-tag", title: J ? `${withCode(s)} of ${s.steps.length} rules have a legal basis` : `${withCode(s)} of ${s.steps.length} steps have a confirmed code rule` }, `${withCode(s)}/${s.steps.length}`) });
      }
      for (const x of steps) if (registry.get(x.id)) mark(x.id, `lc-cov-${x.coverage}`);
    }
    const path = scenarioSet();
    if (path) {
      for (const e of nodes) {
        if (e.type === "bpmn:Group" || e.type === "bpmn:TextAnnotation" || canvas.findRoot(e) !== registry.get("Collaboration_1")) continue;
        mark(e.id, path.has(e.id) ? "lc-path" : "lc-dim");
        if (e.label && !path.has(e.id)) mark(e.label.id, "lc-dim");   // a path stroke on a label blurs the text
      }
    }
    map.gateways.forEach((g) => { const s = map.box.querySelector(`select[data-gw="${g.id}"]`); if (s) s.value = mapState.choice[g.id] || ""; });
  }

  // Search: an element by its name or ID (a stage, a the legacy system task, a gateway, a step), or the elements of a code rule.
  function showHits() {
    const { search, hits } = map;
    const text = search.value.trim().toLowerCase();
    hits.replaceChildren();
    hits.hidden = !text;
    if (!text) return;
    const registry = map.viewer.get("elementRegistry"), canvas = map.viewer.get("canvas");
    const found = new Map();
    for (const e of flowNodes()) {
      const name = e.businessObject?.name || "";
      if (!nodeOf(e.id)) continue;
      if (name.toLowerCase().includes(text) || e.id.toLowerCase() === text) found.set(e.id, name);
    }
    const rule = /^p?rule-\d+$/.test(text) ? text.toUpperCase() : null;
    if (rule) {
      for (const x of steps) {
        if (J && x.card === rule) for (const tid of [`${x.stage}_sys`, x.stage]) if (registry.get(tid)) { found.set(tid, `${stageById.get(x.stage).short} (applies ${rule})`); break; }
        if (!J && x.code.some((c) => c.id === rule) && registry.get(x.id)) found.set(x.id, `${x.name} (carried out by ${rule})`);
      }
      for (const n of map.model?.nodes || []) if ((n.refs || []).some((r) => r.label.startsWith(`${rule}:`) || r.label.startsWith(`${rule} `))) found.set(n.id, `${n.label} (${rule})`);
    }
    const list = [...found].slice(0, 12);
    if (!list.length) { hits.append(el("li", { class: "muted" }, "Nothing found.")); return; }
    for (const [id, name] of list) {
      const root = canvas.findRoot(registry.get(id));
      const where = root?.id === "Collaboration_1" ? MAIN : stageById.get(root?.businessObject?.id)?.title || MAIN;
      hits.append(el("li", {}, el("button", { type: "button", role: "option", onclick: () => goTo(id) },
        el("b", {}, stepById.has(id) ? `${id}: ` : ""), name, el("span", { class: "muted" }, ` · ${where}`))));
    }
  }
  function goTo(id) {
    const canvas = map.viewer.get("canvas"), registry = map.viewer.get("elementRegistry");
    const e = registry.get(id);
    if (!e) return;
    const root = canvas.findRoot(e);
    if (root && root !== canvas.getRootElement()) canvas.setRootElement(root);
    map.hit = id;
    map.hits.hidden = true;
    requestAnimationFrame(() => requestAnimationFrame(() => { canvas.scrollToElement(e); paint(); }));
    const t = nodeOf(id);
    if (t) t.step ? openStep(t.step) : openStage(t.stage, t.tab || "steps");
  }

  // Journeys: each has its own map. A new journey loads its map in place of the open one.
  function pickJourney(id) {
    state.journey = id;
    document.getElementById("journey").value = id;
    if (journeyOf(state.step || state.stage) !== id) { state.stage = ""; state.step = ""; panel.hidden = true; layout.classList.remove("inspecting"); }
    files = mapOf()?.files || {};
    bpmnMenu();
    map?.viewer?.destroy();
    map = null;
    render();
  }

  async function renderMap() {
    if (!map) { board.replaceChildren(el("p", { class: "muted" }, "Loading the process map …")); await loadMap(); }
    else if (board.firstChild !== map.box) { board.replaceChildren(map.box); map.viewer?.get("canvas").resized(); }
    paint();
  }

  // The open journey: who takes part, what it is, and (a user journey) its page and its stages of the procedure.
  function journeyAbout() {
    const jr = data.journeys.find((x) => x.id === state.journey);
    if (!jr) return null;
    const stageName = (id) => proc?.stages.find((s) => s.id === id)?.title || id;
    const who = [jr.persona ? `${jr.persona} (customer)` : null, jr.officer || (jr.persona ? null : "organisation staff")].filter(Boolean).join("; ");
    return fold(`about-${jr.id}`, jr.name, jr.stages.length, [
      who ? el("p", {}, el("b", {}, "People: "), who) : null,
      jr.description ? el("p", { class: "secondary" }, jr.description) : null,
      jr.page ? el("p", {}, el("a", { href: jr.page, target: "_blank", rel: "noopener" }, `Journey ${jr.number} on the User journeys page (Confluence) ↗`)) : null,
      proc && jr.number ? el("p", {}, el("b", {}, "Procedure life cycle: "), jr.procedure?.length
        ? jr.procedure.flatMap((id, i) => [i ? ", " : "", el("a", { href: `?slice=${encodeURIComponent(slice)}&journey=${PROC}&stage=${encodeURIComponent(id)}` }, stageName(id))])
        : "none. The procedure does not cover this journey.") : null,
      el("p", {}, el("a", { href: `system-city.html?slice=${encodeURIComponent(slice)}&journey=${encodeURIComponent(jr.id)}`,
        title: "The journey use case of the System city: its people, path and branches" }, "Walk this journey in the System city"))], { sub: who });
  }

  function render() {
    writeURL();
    document.body.classList.toggle("lc-view-map", state.view === "map");
    shell.setView(state.view);
    show.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.k === state.show));
    if (state.view === "map" && hasMap) { renderMap(); return; }
    board.replaceChildren(
      el("div", { class: "leg-head" },
        J ? el("p", {}, data.user ? `Journeys: ${data.case}. The journeys are the ${data.source}. Each stage is a step that people do, with the blocks after it as its system part, and each step a code rule that a block of the stage applies. `
            : [`Journeys: ${data.case}. ${proc ? "" : "This slice has no procedure, so "}the journeys come from the ${data.source}. `,
              "Each row is a business flow, each stage a step of the flow, and each step a code rule that a block of the stage applies. "],
          "The mark on the right is the legal basis of the rule: a provision that an AI judge linked and a critic checked. No SME has checked the journeys or the links.")
          : el("p", {}, `Case: ${data.case}. The stages come from the ${data.source}. Each step is a procedure rule card. `,
            "The mark on the right says if a confirmed code rule carries out the step. No SME has checked the steps or the links."),
        J ? journeyAbout() : null,
        tiles()),
      ...ROWS.filter(([row]) => !J || row === state.journey).map(([row, label]) => {
        const ss = stages.filter((s) => s.row === row);
        return ss.length ? el("div", { class: `lc-row ${row}` }, el("h2", { class: "lc-row-name" }, label),
          el("div", { class: "lc-columns" }, ss.map((s, i) => stageColumn(s, J || row === "primary" ? i : -1)))) : null;
      }).filter(Boolean));
    if (state.step) document.querySelector(".lc-step.on")?.scrollIntoView({ block: "nearest" });
  }

  // ---- The right panel: a stage (tabs Steps, Code rules, Data) or a step (the procedure card).
  function bar(title) {
    return el("div", { class: "inspect-bar" }, el("span", { class: "muted" }, title), el("span", { class: "spacer" }),
      el("button", { type: "button", "aria-label": "Close the panel", title: "Close (Esc)", onclick: closePanel }, "×"));
  }
  function openStage(id, tab) {
    const s = stageById.get(id);
    if (!s) return;
    state.stage = id; state.step = ""; if (tab) state.tab = tab;
    const code = new Map();
    s.steps.forEach((x) => x.code.forEach((c) => { const e = code.get(c.id) || { ...c, steps: [] }; e.steps.push(x.id); code.set(c.id, e); }));
    const edm = new Map();
    s.steps.forEach((x) => x.edm.filter((e) => e.path).forEach((e) => edm.set(`${e.term}|${e.path}`, e)));
    const scr = [...new Set(s.steps.flatMap((x) => x.screens))];
    const sysList = s.systems || [];
    const kbs = new Map();
    s.steps.forEach((x) => (x.kb || []).forEach((c) => { const e = kbs.get(c.id) || { ...c, steps: [] }; e.steps.push(x.id); kbs.set(c.id, e); }));
    const TABS = J ? { steps: `Rules (${s.steps.length})`, code: `Legislation (${code.size})`, kb: `knowledge base (${kbs.size})`, data: `Systems (${sysList.length})` }
      : { steps: `Steps (${s.steps.length})`, code: `Code rules (${code.size})`, data: `Data (${edm.size + scr.length})` };
    const body = {
      steps: () => el("ul", { class: "links lc-list" }, s.steps.map((x) => el("li", {}, el("b", { class: `lc-cover ${x.coverage}`, title: COVER[x.coverage][1] }, COVER[x.coverage][0]), " ",
        el("a", { href: "#", onclick: (e) => { e.preventDefault(); openStep(x.id); } }, `${cardOf(x)}: ${x.name}`), el("span", { class: "muted" }, ` · ${x.priority}`)))),
      code: () => code.size ? el("ul", { class: "links lc-list" }, [...code.values()].map((c) => el("li", { style: "display:block" },
        el("span", { class: `rel ${c.relation}` }, c.relation), " ", linkOf(c),
        el("div", { class: "muted" }, `${J ? "Legal basis of" : "Carries out"} ${c.steps.map((id) => cardOf(stepById.get(id))).join(", ")}`))))
        : el("p", { class: "muted" }, J ? "No provision supports or conflicts with a rule of this stage." : "No confirmed code rule in this stage."),
      kb: () => kbs.size ? el("ul", { class: "links lc-list" }, [...kbs.values()].map((c) => el("li", { style: "display:block" },
        el("span", { class: `rel ${c.relation}` }, c.relation), " ", c.url ? el("a", { href: c.url, target: "_blank", rel: "noopener", title: "Open the answer in knowledge base (corporate network)" }, c.name) : c.name,
        el("div", { class: "muted" }, `${c.linkType ? `${c.linkType} · ` : ""}Linked to ${c.steps.map((id) => cardOf(stepById.get(id))).join(", ")}`))))
        : el("p", { class: "muted" }, "No knowledge base answer supports or conflicts with a rule of this stage."),
      data: () => J ? el("div", {}, d3.groups(sysList, (x) => x.system).map(([system, xs]) => [el("h3", {}, system),
        el("ul", { class: "links lc-list" }, xs.map((x) => el("li", {}, x.id.startsWith("ext:") ? `${x.name} (${x.id})`
          : el("a", { href: `index.html?slice=${encodeURIComponent(slice)}&select=${encodeURIComponent(x.id)}`, title: "Open in the System Explorer" }, x.name),
          x.kind === "datastore" ? el("span", { class: "muted" }, " · entity type") : null)))]))
      : el("div", {},
        el("h3", {}, "Screens"), scr.length ? el("div", {}, scr.flatMap((id, i) => (i ? [", ", screenLink(id)] : [screenLink(id)]))) : el("p", { class: "muted" }, "No screen joined."),
        el("h3", {}, "EDM names"), edm.size ? el("ul", { class: "links lc-list" }, [...edm.values()].map((e) => el("li", {}, `${e.term} = `, el("code", {}, e.path.split("/").slice(-2).join("/"))))) : el("p", { class: "muted" }, "No EDM name.")),
    };
    if (!TABS[state.tab]) state.tab = "steps";
    panel.hidden = false; layout.classList.add("inspecting");
    panel.replaceChildren(bar("Stage"),
      panelHead({ kind: J ? "Journey stage" : "Procedure stage", title: s.title,
        summary: J ? `${s.steps.length} code rules of: ${s.sources.join("; ")}` : `${s.steps.length} steps from: ${s.sources.join("; ")}` }),
      s.path ? fold("path", "Path", s.path.length, el("ol", { class: "steps" }, s.path.map(([id, label, status]) => el("li", {},
        id.startsWith("int:") || id.startsWith("ext:") || id.startsWith("dom:") ? el("b", {}, (s.systems.find((x) => x.id === id) || {}).name || id) : screenLink(id),
        el("span", { class: "muted" }, ` ${label}${status === "I" ? " (Inferred)" : ""}`)))),
        { sub: s.path.some((p) => p[2] === "I") ? `${s.path.filter((p) => p[2] === "I").length} Inferred` : "" }) : "",
      el("div", { class: "tabs lc-tabs", role: "tablist" }, Object.entries(TABS).map(([k, label]) => el("button", { type: "button", role: "tab",
        class: k === state.tab ? "on" : null, "aria-selected": k === state.tab ? "true" : "false", onclick: () => openStage(id, k) }, label))),
      el("div", { class: "lc-tab-body" }, body[state.tab]()));
    render();
  }
  function openStep(id) {
    const x = stepById.get(id);
    if (!x) return;
    state.step = id; state.stage = x.stage;
    const s = stageById.get(x.stage);
    panel.hidden = false; layout.classList.add("inspecting");
    panel.replaceChildren(bar("Step"),
      el("div", { class: "lc-crumb" }, el("a", { href: "#", onclick: (e) => { e.preventDefault(); openStage(s.id, "steps"); } }, s.title), " › ", x.section),
      panelHead({ kind: `${J ? x.kind : TYPE[x.type][1]} · ${x.priority} · confidence ${x.confidence || "–"}${x.paragraph ? ` · paragraph ${x.paragraph}` : ""}`,
        title: x.name, code: rulesLink(cardOf(x)),
        note: [el("b", { class: `lc-cover ${x.coverage}` }, COVER[x.coverage][0]), " ", COVER[x.coverage][1]], tone: x.coverage === "none" || x.coverage === "conflicts" ? "warn" : "info" }),
      el("div", { class: "leg-body" },
        el("div", {}, el("b", {}, "Plain English: "), x.plainEnglish || ""),
        x.given || x.when || x.then ? fold("gwt", "Given, When, Then", true, ruleClauses(x)) : null,
        x.quote ? fold("quote", "Quote of the procedure", true, el("blockquote", {}, x.quote)) : null,
        x.smeQuestion ? el("div", {}, el("b", {}, "SME question: "), x.smeQuestion) : null,
        x.screens.length ? el("div", {}, el("b", {}, J ? "Block: " : "Screens: "), x.screens.flatMap((sid, i) => (i ? [", ", screenLink(sid)] : [screenLink(sid)]))) : null,
        fold("links", LINKS, x.code.length, el("ul", { class: "rule-links" }, x.code.map((c) => el("li", {}, el("span", { class: `rel ${c.relation}` }, c.relation), " ", linkOf(c),
          c.linkType ? el("span", { class: "muted" }, ` · ${c.linkType}`) : null, c.why ? el("div", { class: "muted" }, c.why) : null))),
          { empty: x.context ? (J ? [`${x.context} context links only. `, codeLink(x, "See them in the Code Explorer")]
              : `${x.context} context links only. Open the card on the Rules page to see them.`)
            : J ? (x.coverage === "unassessed" ? "Not assessed: the legislation link pass has not run for this rule." : "The link pass found no provision for this rule.")
            : "No code rule. This can be a gap in the code, or a step that staff do outside the system." }),
        J ? fold("kb", "knowledge base", (x.kb || []).length, el("ul", { class: "rule-links" }, (x.kb || []).map((c) => el("li", {}, el("span", { class: `rel ${c.relation}` }, c.relation), " ",
            c.url ? el("a", { href: c.url, target: "_blank", rel: "noopener", title: "Open the answer in knowledge base (corporate network)" }, c.name) : c.name,
            c.linkType ? el("span", { class: "muted" }, ` · ${c.linkType}`) : null))),
          { empty: x.kbContext ? [`${x.kbContext} context links only. `, codeLink(x, "See them in the Code Explorer")]
              : x.kbAssessed === false ? "Not assessed: the knowledge base link pass has not run for this rule." : "The link pass found no knowledge base answer for this rule." }) : null,
        panelLinks(rulesLink(cardOf(x), "Open this card on the Rules page"))));
    render();
  }
  function closePanel() { state.stage = ""; state.step = ""; panel.hidden = true; panel.replaceChildren(); layout.classList.remove("inspecting"); render(); }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) closePanel(); });

  function writeURL() {
    const u = new URL(location); u.search = "";
    u.searchParams.set("slice", slice);
    if (state.view === "map") u.searchParams.set("view", "map");
    if (J && (proc || state.journey !== data.journeys?.[0]?.id)) u.searchParams.set("journey", state.journey);
    if (state.view === "map" && !mapState.heat) u.searchParams.set("heat", "0");
    const path = Object.entries(mapState.choice).map(([g, a]) => `${g}=${a}`).join(";");
    if (state.view === "map" && path) u.searchParams.set("path", path);
    if (state.show !== "all") u.searchParams.set("show", state.show);
    if (state.step) u.searchParams.set("step", state.step);
    else if (state.stage) { u.searchParams.set("stage", state.stage); if (state.tab !== "steps") u.searchParams.set("tab", state.tab); }
    history.replaceState(null, "", u);
  }

  if (state.step) openStep(state.step);
  else if (state.stage) openStage(state.stage);
  else render();
}
