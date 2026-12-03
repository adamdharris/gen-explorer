// System city, 3D spike (three-d-system-overview-research.md, ideas A, B and D). The centre is the GEN code city of
// GEN: each domain is a district and each node is a building. build_city.py writes the ground plan
// (data/<slice>/city.json); this page sets the height and the colour.
// To the right of the city are the zones of the GEN pipeline: the encyclopaedia export, AWS S3, Snowflake
// and dbt, and Neo4j (build_platform.py writes data/platform.json). Bridges join the zones in pipeline order, from GEN.
// One bridge goes back, behind the zones: the explorer reads the ERD from the graph and checks the city against it.
// three.js comes from vendor/ through the import map of system-city.html. d3 is a global, for common.js.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import {
  css, el, esc, fmt, tooltip, seqColour, legendSwatches, legendRamp, loadJSON, loadSlice, navShell, pill,
  viewPanel, vpGroup, vpRow, markChanged, moreMenu, infoIcon, tbChip, ruleCard, fold as foldPart, voteChips, KB_RELATION,
  panelHead, panelBack, facts, panelGroup, panelLinks, panelFoot,
  KIND_LABEL, KIND_VAR, EDGE_LABEL, EDGE_VAR, AI_FOOTER,
} from "./common.js";

const { slices, slice, sys, has } = await loadSlice();
const stage = document.getElementById("stage");
const panel = document.getElementById("panel");
const tip = tooltip();
document.getElementById("ai-note").textContent = AI_FOOTER;

const byId = new Map(sys.nodes.map((n) => [n.id, n]));
const domainById = new Map(sys.domains.map((d) => [d.id, d]));
const out = d3.group(sys.edges, (e) => e.s);
const inc = d3.group(sys.edges, (e) => e.t);
const codeLink = (id) => `code.html?slice=${encodeURIComponent(slice)}&block=${encodeURIComponent(id)}`;
const systemLink = (id) => `index.html?slice=${encodeURIComponent(slice)}&select=${encodeURIComponent(id)}`;

// A page that cannot draw the city shows a message, and its views in the nav are greyed (the scene is not built).
function message(...children) {
  stage.replaceChildren(el("div", { class: "city-msg" }, children));
  panel.hidden = true;
  for (const v of VIEWS_SHOWN) shell.disable(v, "The System city cannot be shown for this slice or browser");
}
// Each file loads only when the "has" map of the slice (slices.py) says that the slice has it.
const city = has("city") ? await loadJSON(`data/${slice}/city.json`).catch(() => null) : null;
const platform = await loadJSON("data/platform.json").catch(() => null);
// The integration zone (build_landscape.mjs), from the integration and data flow drafts of the slice.
const landscape = platform && has("landscape") ? await loadJSON(`data/${slice}/landscape.json`).catch(() => null) : null;
// The knowledge zones (build_knowledge.py): the legislation pipeline, the legislation and business rule cards at the
// left of the city, and the life cycle behind it.
const knowledge = platform && (has("knowledge") || has("lifecycleZone")) ? await loadJSON(`data/${slice}/knowledge.json`).catch(() => null) : null;
// The views of the page are its sub-views in the nav (nav-shell-design.md). A view is a frame of the camera; a view
// without its data is hidden. showView() is a function declaration, so the nav can call it once the page is ready.
const VIEWS_SHOWN = !platform ? ["city"] : ["platform", "city", ...(landscape ? ["integrations"] : []),
  ...(knowledge?.zones.some((z) => z.place === "left") ? ["knowledge"] : []), ...(knowledge?.zones.some((z) => z.id === "kbase") ? ["kbase"] : []),
  ...(knowledge?.zones.some((z) => z.place === "back") ? ["lifecycle"] : [])];
const shell = navShell({ page: "city", slices, slice, built: sys.built,
  trust: "Spike. The 2D System Explorer is the checked view of the same data.",
  hide: ["platform", "city", "integrations", "knowledge", "kbase", "lifecycle"].filter((v) => !VIEWS_SHOWN.includes(v)),
  onView: (v) => showView(v) });
const gl = document.createElement("canvas").getContext("webgl2");
if (!gl) {
  message(el("h2", {}, "This browser cannot show the System city"), el("p", {}, "WebGL 2 is not available on this PC or in this browser."),
    el("p", {}, el("a", { href: `index.html?slice=${encodeURIComponent(slice)}` }, "Open the Structure view of the System Explorer")));
  throw new Error("No WebGL 2");
}
if (!city) {
  message(el("h2", {}, "No city layout for this slice"),
    el("p", {}, "Run ", el("code", {}, `python -I analysis/explorer/build_city.py ${slice}`), " in code-modernise."));
  throw new Error("No city.json");
}

// ---------------------------------------------------------------- state and URL

// `in` is the level of the drill-through: "" is the whole platform, else a zone ID or a district ID (as `zoom` in
// system.js, a domain district has its domain ID, for example dom:make).
const state = {};
function readURL() {
  const q = new URLSearchParams(location.search);
  Object.assign(state, {
    colour: q.get("colour") === "phase" && !sys.domains.some((d) => d.phase) ? "kind" : q.get("colour") || "kind", height: q.get("height") || "loc", flow: q.get("flow") || "", selected: q.get("block"),
    view: !platform ? "city" : VIEWS_SHOWN.includes(q.get("view")) ? q.get("view") : "platform",
    in: q.get("in") || "",
    hide: new Set((q.get("hide") || "").split(",").filter(Boolean)),
  });
}
readURL();
shell.setView(state.view);
function urlFor(over = {}) {
  const s = { ...state, ...over };
  const u = new URL(location.pathname, location.href);
  u.searchParams.set("slice", slice);
  if (s.view !== "platform" && platform) u.searchParams.set("view", s.view);
  if (s.in) u.searchParams.set("in", s.in);
  if (s.colour !== "kind") u.searchParams.set("colour", s.colour);
  if (s.height !== "loc") u.searchParams.set("height", s.height);
  if (s.flow) u.searchParams.set("flow", s.flow);
  if (s.selected) u.searchParams.set("block", s.selected);
  if (s.hide.size) u.searchParams.set("hide", [...s.hide].sort().join(","));
  return u;
}
// As in system.js and code.js: push for a change of level, so that Back steps out. Replace for a small change.
function writeURL(push) {
  const u = urlFor();
  if (u.href === location.href) return;
  if (push) history.pushState(null, "", u); else history.replaceState(null, "", u);
}

// ---------------------------------------------------------------- scene

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const labels = new CSS2DRenderer();
labels.domElement.style.cssText = "position:absolute;inset:0;pointer-events:none";
stage.prepend(renderer.domElement, labels.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 4000);
const [cw, cd] = city.size;
const span = Math.max(cw, cd);
// The zones stand around the code city, so that the whole platform is near square (about 1.3 to 1.5 : 1, near the
// aspect of the stage), not a long strip: the knowledge zones in a column at the left of the city, the GEN pipeline in
// a column at its right, the life cycle behind it and the integrations in front of it. A column is rows of zones from
// the back to the front, centred on the city; the zones of a row stand left to right, and the row hugs the city. The
// legislation pipeline snakes: web to AWS, then Snowflake to Neo4j from right to left, then the cards, the knowledge base
// answers and the business rules, which face the city. A zone wider than its column (Snowflake) wraps its columns of
// districts into bands, read left to right and then on the next band. Each zone and district gets a shift [dx, dz]
// from the frame of its build (platform.json, knowledge.json); placed has the box of each zone on the ground.
const SIDE = 16, ROW_GAP = 12, ZONE_GAP = 8;
const kLeft = knowledge?.zones.filter((z) => z.place === "left") || [];
const kBack = knowledge?.zones.filter((z) => z.place === "back") || [];
const KZ = kBack.length ? -cd / 2 - 18 - d3.max(kBack, (z) => z.d) : 0;   // the back edge of the life cycle zone
const shift = new Map(), placed = new Map();
function bands(z, maxW) {
  // The columns of the zone: districts whose x ranges overlap. Then as many columns in each band as fit in maxW.
  const cols = [];
  for (const d of [...z.districts].sort((a, b) => a.x - a.w / 2 - (b.x - b.w / 2))) {
    const c = cols.at(-1);
    if (c && d.x - d.w / 2 < c.x1) { c.ds.push(d); c.x1 = Math.max(c.x1, d.x + d.w / 2); } else cols.push({ ds: [d], x0: d.x - d.w / 2, x1: d.x + d.w / 2 });
  }
  const out = [];
  for (const c of cols) {
    const b = out.at(-1);
    if (b && c.x1 - b.x0 <= maxW) { b.ds.push(...c.ds); b.x1 = c.x1; } else out.push({ ds: [...c.ds], x0: c.x0, x1: c.x1 });
  }
  for (const b of out) { b.z0 = d3.min(b.ds, (d) => d.z - d.d / 2); b.z1 = d3.max(b.ds, (d) => d.z + d.d / 2); }
  return out;
}
// One column of rows at one side of the city (side -1 left, +1 right). A zone wider than wrap folds into bands.
function column(rows, side, wrap = Infinity) {
  rows = rows.map((r) => r.filter(Boolean).map((z) => {
    const bs = z.w > wrap && z.districts.length > 1 ? bands(z, Math.max(wrap, d3.max(z.districts, (d) => d.w))) : null;
    return bs && bs.length > 1 ? { z, bs, w: d3.max(bs, (b) => b.x1 - b.x0), d: d3.sum(bs, (b) => b.z1 - b.z0) + ROW_GAP * (bs.length - 1) }
      : { z, bs: null, w: z.w, d: z.d };
  })).filter((r) => r.length);
  const rowD = rows.map((r) => d3.max(r, (e) => e.d));
  let top = -(d3.sum(rowD) + ROW_GAP * (rows.length - 1)) / 2;
  rows.forEach((r, i) => {
    const rw = d3.sum(r, (e) => e.w) + ZONE_GAP * (r.length - 1);
    let left = side < 0 ? -cw / 2 - SIDE - rw : cw / 2 + SIDE;
    for (const e of r) {
      const z0 = top + (rowD[i] - e.d) / 2, s = [left + e.w / 2 - e.z.x, z0 + e.d / 2 - e.z.z];
      placed.set(e.z.id, { x: left + e.w / 2, z: z0 + e.d / 2, w: e.w, d: e.d });
      shift.set(e.z.id, s);
      if (!e.bs) for (const d of e.z.districts) shift.set(d.id, s);
      let bz = z0;
      for (const b of e.bs || []) {
        for (const d of b.ds) shift.set(d.id, [left - b.x0, bz - b.z0]);
        bz += b.z1 - b.z0 + ROW_GAP;
      }
      left += e.w + ZONE_GAP;
    }
    top += rowD[i] + ROW_GAP;
  });
}
const kz = (id) => kLeft.find((z) => z.id === id);
const pz = (id) => platform?.zones.find((z) => z.id === id);
const [lw, ld] = landscape?.size || [0, 0];
const LX = -lw / 2, LZ = cd / 2 + 18;   // the integration zone stands in front of the city (positive z), centred on it
const bbox = (bs) => ({ x0: d3.min(bs, (b) => b.x - b.w / 2), x1: d3.max(bs, (b) => b.x + b.w / 2), z0: d3.min(bs, (b) => b.z - b.d / 2), z1: d3.max(bs, (b) => b.z + b.d / 2) });
// The legislation pipeline in one row, in two rows that snake (web to AWS, then Snowflake to Neo4j from right to left),
// or in a column; Snowflake whole, or wrapped at 70 or 45 units. The slices differ (sample_orders has a life cycle and
// integrations, OM has no rules yet), so the page lays out each pair and keeps the one nearest 1.4 : 1.
const LEG_ROWS = [
  [[kz("leg-web"), kz("leg-aws"), kz("leg-sf"), kz("leg-neo")]],
  [[kz("leg-web"), kz("leg-aws")], [kz("leg-neo"), kz("leg-sf")]],
  [[kz("leg-web")], [kz("leg-aws")], [kz("leg-sf")], [kz("leg-neo")]],
];
function layout(legRows, wrap) {
  shift.clear(); placed.clear();
  column([...legRows, [kz("cards")], [kz("kbase")], [kz("rules")]], -1);
  if (platform) column([[pz("source"), pz("aws")], [pz("snowflake")], [pz("neo4j"), pz("consumers")],
    ...platform.zones.filter((z) => !["source", "aws", "snowflake", "neo4j", "consumers"].includes(z.id)).map((z) => [z])], 1, wrap);
  for (const z of kBack) {
    placed.set(z.id, { x: z.x, z: z.z + KZ, w: z.w, d: z.d });
    shift.set(z.id, [0, KZ]);
    for (const d of z.districts) shift.set(d.id, [0, KZ]);
  }
  return bbox([{ x: 0, z: 0, w: cw, d: cd }, ...placed.values(), ...(landscape ? [{ x: 0, z: LZ + ld / 2, w: lw, d: ld }] : [])]);
}
const tries = LEG_ROWS.flatMap((rows) => [Infinity, 70, 45].map((wrap) => {
  const b = layout(rows, wrap);
  return { rows, wrap, off: Math.abs(Math.log((b.x1 - b.x0 + 12) / (b.z1 - b.z0 + 16) / 1.4)) };
}));
const best = tries.reduce((a, b) => (b.off < a.off - 1e-9 ? b : a));
const all = layout(best.rows, best.wrap);
// The zones on the ground, and a spot in open ground: from (x, z), forward (positive z) until it is m units clear of
// every zone, so that a person at the start of a journey stands apart from the buildings and is easy to spot.
const groundBoxes = [{ x: 0, z: 0, w: cw, d: cd }, ...placed.values(), ...(landscape ? [{ x: 0, z: LZ + ld / 2, w: lw, d: ld }] : [])];
function clearSpot(x, z, m = 9) {
  for (let i = 0; i < 20; i++) {
    const b = groundBoxes.find((g) => Math.abs(x - g.x) < g.w / 2 + m && Math.abs(z - g.z) < g.d / 2 + m);
    if (!b) break;
    z = b.z + b.d / 2 + m;
  }
  return new THREE.Vector3(x, 0, z);
}
const minX = all.x0 - 6, maxX = all.x1 + 6, zMin = all.z0 - 8, zMax = all.z1 + 8;
const allW = maxX - minX, allD = zMax - zMin;
const frame = (bs, pad = 24) => { const b = bbox(bs); return { target: new THREE.Vector3((b.x0 + b.x1) / 2, 0, (b.z0 + b.z1) / 2), width: b.x1 - b.x0 + pad, depth: b.z1 - b.z0 + pad }; };
const VIEW = {
  city: { target: new THREE.Vector3(0, 0, 0), width: span * 1.15 },
  platform: { target: new THREE.Vector3((minX + maxX) / 2, 0, (zMin + zMax) / 2), width: allW, depth: allD },
  integrations: { target: new THREE.Vector3(0, 0, (LZ * 0.6 + LZ + ld) / 2), width: Math.max(cw, lw) + 24 },
  knowledge: kLeft.length ? frame(kLeft.map((z) => placed.get(z.id))) : { target: new THREE.Vector3(0, 0, 0), width: span },
  lifecycle: { target: new THREE.Vector3(0, 0, kBack.length ? KZ + kBack[0].d / 2 : 0), width: kBack.length ? kBack[0].w + 24 : span },
  kbase: placed.get("kbase") ? frame([placed.get("kbase")], 30) : { target: new THREE.Vector3(0, 0, 0), width: span },
};
const VIEW_DIR = new THREE.Vector3(0, 1.15, 1.25).normalize();
// The distance at which a view fills the stage, from the field of view and the aspect of the stage: its width, and its
// depth (if it has one) as the tilt of the camera foreshortens it, with room for the near rows, which perspective makes
// larger.
const viewDist = (v) => {
  const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), w = VIEW[v].width, d = VIEW[v].depth || 0;
  return Math.max(w * 0.56 / (t * Math.min(camera.aspect || 1, 1.6)), w * 0.6, d * VIEW_DIR.y * 0.72 / t);
};
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.47;
controls.minDistance = 4;
controls.maxDistance = allW * 2.5;

scene.add(new THREE.HemisphereLight(0xffffff, 0x888888, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(-span * 0.4, span, span * 0.6);
scene.add(sun);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(allW + 30, zMax - zMin + 30), new THREE.MeshStandardMaterial({ roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
ground.position.set(VIEW.platform.target.x, -0.02, (zMax + zMin) / 2);
scene.add(ground);

// One plate and one label for each district.
const PLATE = 0.15;
const plateMat = new THREE.MeshStandardMaterial({ roughness: 1 });
// District labels show only near the camera, so that the whole platform view is not covered with text.
const districtTags = [];
const NEAR = 120;
// The plates by district ID, with the place in the scene and the zone, for the drill-through.
const plates = new Map();
// The plates and labels of each zone, so that Show can hide a zone (userData.zone is its zone ID).
const zoneObjs = [];
// The zone labels, with the area of the zone. When labels overlap on the stage (the whole platform from far away),
// the names of the zones come first (the GEN code city, then the larger zones), then the labels of the bridges, then
// the second lines of the zone labels; a label that would cover one before it hides until the camera comes nearer.
const zoneTags = [];
let declutterAt = 0;
function declutter(now) {
  if (now - declutterAt < 150) return;
  declutterAt = now;
  const kept = [];
  const place = (e) => {
    e.style.visibility = "";
    const r = e.getBoundingClientRect();
    if (!r.width) return false;
    if (kept.some((k) => r.left < k.right && r.right > k.left && r.top < k.bottom && r.bottom > k.top)) { e.style.visibility = "hidden"; return false; }
    kept.push(r);
    return true;
  };
  const shownTag = (tag) => tag.visible && tag.element.style.display !== "none";
  const zs = [...zoneTags].filter((z) => shownTag(z.tag)).sort((a, b) => (b.tag.userData.zone === "city") - (a.tag.userData.zone === "city") || b.area - a.area);
  const named = zs.filter((z) => { const ok = place(z.tag.element.firstChild); z.tag.element.lastChild.style.visibility = ok ? "" : "hidden"; return ok; });
  for (const r of bridgeRuns) if (shownTag(r.tag)) place(r.tag.element);
  for (const z of named) place(z.tag.element.lastChild);
}
function district(x, z, w, d, text, id, zoneId, name = text) {
  const plate = new THREE.Mesh(new THREE.BoxGeometry(w, PLATE, d), plateMat);
  plate.position.set(x, PLATE / 2, z);
  scene.add(plate);
  const tag = new CSS2DObject(el("div", { class: "city-label" }, text));
  tag.position.set(x, PLATE, z + d / 2 + 0.6);
  scene.add(tag);
  tag.userData.zone = plate.userData.zone = zoneId || "city";
  districtTags.push(tag);
  zoneObjs.push(plate);
  plates.set(id, { id, name, x, z, w, d, zone: zoneId });
}
// Without the platform, the GEN code city has no zone, so its districts are the first level.
for (const d of city.districts) district(d.x, d.z, d.w, d.d, d.name, d.id, platform ? "city" : null);

// All buildings in one InstancedMesh: one draw call. The unit box stands on y = 0, so the scale sets the height.
const nodes = sys.nodes.filter((n) => city.nodes[n.id]);
const index = new Map(nodes.map((n, i) => [n.id, i]));
const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const buildings = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.75 }), nodes.length);
scene.add(buildings);
const heights = new Float32Array(nodes.length);

// ---------------------------------------------------------------- platform zones (build_platform.py)

// Each zone has a tinted base plate and a label at the back. The GEN code city is a zone too.
const zoneMats = new Map();
const zoneById = new Map();
const pItems = [], pIndex = new Map(), pPos = new Map(), pZone = new Map(), pDistrict = new Map(), districtById = new Map();
const ZONE_VAR = { city: "--series-2", source: "--neutral", aws: "--series-4", snowflake: "--series-1", neo4j: "--series-3", consumers: "--neutral",
  landscape: "--warning", kbase: "--good" };
// The colour of a building is the layer of its map component. In Snowflake the ramp gets darker along the flow.
const LAYER_VAR = { source: "--neutral", landing: "--series-4", ingestion: "--seq-200", raw: "--seq-300", src: "--seq-400",
  stg: "--seq-500", int: "--seq-600", dw: "--seq-700", serve: "--series-3", operate: "--axis", consume: "--text-secondary",
  P0: "--critical", P1: "--series-1", P2: "--seq-300", primary: "--series-3", alternate: "--series-4", reference: "--axis", journey: "--series-3", provision: "--series-2",
  "kb-supports": "--good", "kb-conflicts": "--critical", "kb-split": "--warning", "kb-context": "--axis" };
const LAYER_LABEL = { source: "Source", landing: "File in S3", ingestion: "Ingestion", raw: "Raw", src: "SRC", stg: "STG",
  int: "INT or models", dw: "DW", serve: "Neo4j graph", operate: "Operations", consume: "Consumer",
  P0: "Rule P0", P1: "Rule P1", P2: "Rule P2", primary: "Life cycle step", alternate: "Alternate step", reference: "Reference step", journey: "Journey step", provision: "Legislation provision",
  "kb-supports": "Supports a rule", "kb-conflicts": "May conflict with a rule", "kb-split": "AI judges disagree", "kb-context": "Context only" };
// In the integration zone the colour is the status of the item, as in the drafts: Known, Inferred or Unknown.
const STATUS_VAR = { K: "--text-secondary", I: "--warning", U: "--critical", N: "--axis", X: "--axis" };
const STATUS_LABEL = { K: "Known", I: "Inferred", U: "Unknown" };
const pColour = (it) => css(it.status && !it.component && STATUS_VAR[it.status] ? STATUS_VAR[it.status] : LAYER_VAR[it.layer] || "--neutral");
// An integration is taller for each fact about it that is still unknown.
const pHeight = (it) => (it.h ? it.h : it.lines ? 0.8 + 0.55 * Math.sqrt(it.lines) : it.kind === "node label" ? 3
  : it.kind === "integration" ? 1.6 + 1.4 * (it.unknown || 0) : 1.6);
function zone(z, x, host) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 1 });
  zoneMats.set(z.id, mat);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(z.w + 6, 0.06, z.d + 6), mat);
  plate.position.set(x, 0.03, z.z);
  scene.add(plate);
  const tag = new CSS2DObject(el("div", { class: "city-zone" }, el("b", {}, z.name), el("span", {}, host)));
  tag.position.set(x, 0.1, z.z - z.d / 2 - 3);
  scene.add(tag);
  plate.userData.zone = tag.userData.zone = z.id;
  zoneObjs.push(plate, tag);
  zoneTags.push({ tag, area: z.w * z.d });
  zoneById.set(z.id, { ...z, x });
}
let pMesh = null;
// A zone of the platform or of the knowledge zones, at its place around the city (placed, shift): its plate, its
// districts and their items.
function placeZone(z, nameOf) {
  const at = placed.get(z.id) || { x: z.x, z: z.z, w: z.w, d: z.d };
  const zz = { ...z, z: at.z, w: at.w, d: at.d };
  zone(zz, at.x, z.host);
  for (const d of z.districts) {
    const [dx, dz] = shift.get(d.id) || shift.get(z.id) || [0, 0];
    district(d.x + dx, d.z + dz, d.w, d.d, nameOf(d), d.id, z.id, d.name);
    pPos.set(d.id, [d.x + dx, d.z + dz]);
    districtById.set(d.id, d);
    for (const it of d.items) {
      pIndex.set(it.id, pItems.length);
      pItems.push(it);
      pPos.set(it.id, [it.pos[0] + dx, it.pos[1] + dz]);
      pZone.set(it.id, zz);
      pDistrict.set(it.id, d);
    }
  }
}
const bridges = new THREE.Group();
scene.add(bridges);
const bridgeRuns = [];
if (platform) {
  zone({ id: "city", name: "GEN code city", w: cw, d: cd, z: 0 }, 0, `${sys.title}: explorer analysis of the CA Gen code`);
  for (const z of platform.zones) {
    placeZone(z, (d) => (d.note ? `${d.name} (${d.note})` : d.name));
  }
  // The integration zone, in front of the city. Its links go to the city: to blocks, and to the domain districts.
  if (landscape) {
    const z = { id: "landscape", name: "Integrations of the make and model subsystem", host: "Draft, INTERNAL ONLY", w: lw, d: ld, z: LZ + ld / 2 };
    zone(z, 0, z.host);
    for (const d of landscape.districts) {
      district(d.x + LX, d.z + LZ, d.w, d.d, d.name, d.id, z.id);
      pPos.set(d.id, [d.x + LX, d.z + LZ]);
      districtById.set(d.id, d);
      for (const it of d.items) {
        pIndex.set(it.id, pItems.length);
        pItems.push(it);
        pPos.set(it.id, [it.pos[0] + LX, it.pos[1] + LZ]);
        pZone.set(it.id, z);
        pDistrict.set(it.id, d);
      }
    }
  }
  // The knowledge zones: at the left of the city (legislation pipeline, legislation and business rules) and behind it
  // (the life cycle).
  for (const z of knowledge?.zones || []) placeZone(z, (d) => d.name);
  pMesh = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.6 }), pItems.length);
  scene.add(pMesh);
  // A bridge goes from the edge of one zone that faces the next zone to the facing edge of that zone, in the direction
  // of the data: from the right edge to the left edge when the next zone stands to the right, from the front edge to
  // the back edge when it stands in front, and so on. On its edge, a bridge stands as near to the other zone as the
  // edge goes, so the bridges to and from one zone do not meet. A dot moves along it. A "back" bridge (the explorer
  // reads the graph) is grey and lower.
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const ends = (s, t) => {
    const sx0 = s.x - s.w / 2, sx1 = s.x + s.w / 2, sz0 = s.z - s.d / 2, sz1 = s.z + s.d / 2;
    const tx0 = t.x - t.w / 2, tx1 = t.x + t.w / 2, tz0 = t.z - t.d / 2, tz1 = t.z + t.d / 2;
    const gx = Math.max(tx0 - sx1, sx0 - tx1), gz = Math.max(tz0 - sz1, sz0 - tz1);   // the gap between them, across and along
    if (gx >= gz) {
      const right = tx0 >= sx1 - 1e-6 || t.x > s.x;
      return [new THREE.Vector3(right ? sx1 + 3 : sx0 - 3, 0.2, clamp(t.z, sz0, sz1)), new THREE.Vector3(right ? tx0 - 3 : tx1 + 3, 0.2, clamp(s.z, tz0, tz1))];
    }
    const front = t.z > s.z;
    return [new THREE.Vector3(clamp(t.x, sx0, sx1), 0.2, front ? sz1 + 3 : sz0 - 3), new THREE.Vector3(clamp(s.x, tx0, tx1), 0.2, front ? tz0 - 3 : tz1 + 3)];
  };
  for (const b of [...platform.bridges, ...(knowledge?.bridges || [])]) {
    const s = zoneById.get(b.s), t = zoneById.get(b.t);
    if (!s || !t) continue;
    const [a, c] = ends(s, t);
    const mid = a.clone().add(c).multiplyScalar(0.5).setY((b.same ? 3 : 9) + a.distanceTo(c) * (b.back ? 0.12 : 0.2));
    const curve = new THREE.QuadraticBezierCurve3(a, mid, c);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, b.same ? 0.15 : 0.3, 8), new THREE.MeshBasicMaterial());
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.7, 16, 12), new THREE.MeshBasicMaterial());
    dot.visible = !b.same;
    const tag = new CSS2DObject(el("div", { class: "city-label bridge", title: b.label }, b.short || b.label));
    tag.position.copy(curve.getPoint(0.5)).y += 1.2;
    bridges.add(tube, dot, tag);
    bridgeRuns.push({ curve, tube, dot, tag, b });
  }
}
// The domain districts of the city by their code (dom:D1 is "D1 Make"), for the data flows of the integration zone.
const domByCode = new Map();
for (const d of city.districts) {
  const code = d.name.match(/^(D\d+) /)?.[1];
  if (code) { domByCode.set(`dom:${code}`, d); pPos.set(`dom:${code}`, [d.x, d.z]); }
}
// The links of the integration zone. A member link names a block or an entity type: it goes to each node of that name.
const nodesByName = d3.group(sys.nodes.filter((n) => city.nodes[n.id]), (n) => n.name.replace(/ \(client layer\)$/, ""));
const landLinks = [];
for (const l of landscape?.links || []) {
  if (l.k !== "member") { if (pPos.has(l.s) && pPos.has(l.t)) landLinks.push(l); continue; }
  const ns = nodesByName.get(l.block) || [];
  if (!ns.length) (pItems[pIndex.get(l.s)].missing ||= []).push(l.block);
  for (const n of ns) landLinks.push({ s: l.s, t: n.id, k: "member" });
}
const kLinks = (knowledge?.links || []).filter((l) => pPos.has(l.s) && (pPos.has(l.t) || index.has(l.t)));
const allLinks = [...(platform?.links || []), ...landLinks, ...kLinks];
const pOut = d3.group(allLinks, (l) => l.s);
const pIn = d3.group(allLinks, (l) => l.t);
const LINK_LABEL = { export: "Exported as", load: "Loaded by load_raw()", ref: "ref()", source: "source()", publish: "Publishes to",
  uses: "Uses", runs: "Runs", member: "Block or entity type", link: "Linked to", flow: "Data flow",
  pipe: "Map flow", extract: "Card from the graph", supports: "Supports", conflicts: "Conflicts with", context: "Context only",
  cites: "Cites", procedure: "Procedure step names", "kb-supports": "knowledge base: supports", "kb-conflicts": "knowledge base: may conflict",
  "kb-context": "knowledge base: context only", "kb-split": "knowledge base: AI judges disagree", "kb-refuted": "knowledge base: the critic found it unsupported" };
const LINK_VAR = { export: "--series-4", load: "--series-4", ref: "--series-1", source: "--series-3", publish: "--critical",
  uses: "--text-muted", runs: "--text-muted", member: "--series-1", pipe: "--series-4", extract: "--series-3", supports: "--good",
  conflicts: "--critical", context: "--axis", cites: "--series-1", procedure: "--series-3", "kb-supports": "--good", "kb-conflicts": "--critical",
  "kb-context": "--axis", "kb-split": "--warning", "kb-refuted": "--text-muted" };
// The colour of a link: a link or a data flow of the drafts has the colour of its status.
const linkColour = (l) => css(l.status ? STATUS_VAR[l.status] || "--text-muted" : LINK_VAR[l.k] || "--text-muted");
// Lineage follows only the data links. "uses" and "runs" show in the panel, and as arcs of the selected item only.
const LINEAGE = new Set([...(platform?.lineage || []), ...(knowledge?.lineage || [])]);

const outline = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial());
outline.visible = false;
scene.add(outline);
const selTag = new CSS2DObject(el("div", { class: "city-label sel" }));
selTag.visible = false;
scene.add(selTag);
const arcs = new THREE.Group();
scene.add(arcs);
const pulse = new THREE.Mesh(new THREE.SphereGeometry(0.35, 16, 12), new THREE.MeshBasicMaterial());
pulse.visible = false;
scene.add(pulse);
// A journey (a use case with a "persona", build_knowledge.py) has people: the customer, outside the organisation, and the the organisation
// officer who works the screens. The lead is the person who does the journey (the staff member of a user journey,
// such as the authorised officer who adds a new make and model; the customer of a business flow): a larger figure on
// a disc at the start of the path, with what they do. A figure is a person: legs, a body, arms and a head. A smaller
// one walks the path in place of the dot.
const PERSONA_VAR = { customer: "--series-4", officer: "--series-1" };
const PERSONA_LABEL = { customer: "Customer (outside the organisation)", officer: "organisation staff" };
const people = new THREE.Group();
scene.add(people);
function figure(kind, scale = 1, lead = false) {
  const m = new THREE.MeshStandardMaterial({ color: css(PERSONA_VAR[kind]), roughness: 0.6 });
  const g = new THREE.Group();
  const part = (geo, x, y, rz = 0) => { const p = new THREE.Mesh(geo, m); p.position.set(x, y, 0); p.rotation.z = rz; g.add(p); };
  for (const x of [-0.17, 0.17]) part(new THREE.CylinderGeometry(0.15, 0.13, 0.95, 10), x, 0.48);              // legs
  part(new THREE.CylinderGeometry(0.3, 0.36, 0.95, 14), 0, 1.4);                                              // body
  for (const x of [-1, 1]) part(new THREE.CylinderGeometry(0.1, 0.09, 0.85, 10), 0.43 * x, 1.4, 0.28 * x);    // arms, down at the sides
  part(new THREE.SphereGeometry(0.28, 16, 12), 0, 2.15);                                                      // head
  if (lead) {
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1.4, 32), new THREE.MeshBasicMaterial({ color: css(PERSONA_VAR[kind]), transparent: true, opacity: 0.35 }));
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.03;
    g.add(disc);
  }
  g.scale.setScalar(scale);
  return g;
}
// The card of a person: above the head, with its bottom edge there (center 0.5, 1) and a pointer down to the person,
// so that it never covers the figure. Its edge has the colour of the person.
function personTag(kind, content, lead = false) {
  const tag = new CSS2DObject(el("div", { class: `city-label persona${lead ? " lead" : ""}`, style: `--who:${css(PERSONA_VAR[kind])}` }, content));
  tag.center.set(0.5, 1);
  tag.position.set(0, 2.75, 0);
  return tag;
}
// Who leads a journey: the lead of the data, else the customer, else (organisation staff only) the officer. A batch run has no
// lead at the start: the customer waits at the end of the path.
const leadOf = (u) => (u?.persona?.customerAt === "end" ? "customer" : u?.persona?.lead?.kind || (u?.persona?.customer ? "customer" : "officer"));
const walker = figure("customer", 0.55);
walker.visible = false;
scene.add(walker);

const known = (id) => index.has(id) || pIndex.has(id);

// ---------------------------------------------------------------- Show (the check boxes of the view panel)
// Each group hides zones, the buildings of one kind in the GEN code city, or the integration items of one status.
// A hidden item is removed from the scene, the arcs, the flow paths and the pick; it is not only faded. The URL keeps
// the hidden groups (hide=z:landscape,k:datastore). A search or a link to a hidden item shows its group again.
const kZone = (pred) => (knowledge?.zones || []).filter(pred).map((z) => z.id);
const SHOW_ZONES = [
  ["z:city", "GEN code city", ["city"], "--series-2"],
  ["z:gen", "GEN pipeline", platform?.zones.map((z) => z.id) || [], "--series-1"],
  ["z:leg", "Legislation pipeline", kZone((z) => z.id.startsWith("leg-")), "--neutral"],
  ["z:cards", "Legislation rule cards", kZone((z) => z.id === "cards"), "--critical"],
  ["z:kbase", "knowledge base answers", kZone((z) => z.id === "kbase"), "--good"],
  ["z:rules", "Business rules", kZone((z) => z.id === "rules"), "--seq-300"],
  ["z:lifecycle", "Life cycle", kZone((z) => z.place === "back"), "--series-3"],
  ["z:landscape", "Integrations", landscape ? ["landscape"] : [], "--warning"],
].filter(([, , zones]) => zones.length);
const SHOW_KINDS = Object.keys(KIND_LABEL).filter((k) => nodes.some((n) => n.kind === k)).map((k) => [`k:${k}`, KIND_LABEL[k], k, KIND_VAR[k]]);
const SHOW_STATUS = landscape ? Object.keys(STATUS_LABEL).map((k) => [`s:${k}`, STATUS_LABEL[k], k, STATUS_VAR[k]]) : [];
const SHOW_IDS = new Set([...SHOW_ZONES, ...SHOW_KINDS, ...SHOW_STATUS].map((g) => g[0]));
const groupOfZone = new Map(SHOW_ZONES.flatMap(([gid, , zones]) => zones.map((z) => [z, gid])));
const zoneShown = (zid) => !state.hide.has(groupOfZone.get(zid || "city"));
const nodeShown = (n) => zoneShown("city") && !state.hide.has(`k:${n.kind}`);
const itemShown = (it) => zoneShown(pZone.get(it.id).id) && !(pZone.get(it.id).id === "landscape" && state.hide.has(`s:${it.status}`));
// An ID of the scene: a node, an item, a district, a domain district (dom:D1), a zone or "city".
function shown(id) {
  if (index.has(id)) return nodeShown(byId.get(id));
  if (pIndex.has(id)) return itemShown(pItems[pIndex.get(id)]);
  if (id === "city" || id.startsWith("dom:")) return zoneShown("city");
  if (plates.has(id)) return zoneShown(plates.get(id).zone);
  return zoneById.has(id) ? zoneShown(id) : true;
}
// The groups that hide an ID: they show again when you search for it, select it or go into it.
function groupsHiding(id) {
  const g = [];
  if (index.has(id)) { g.push(groupOfZone.get("city"), `k:${byId.get(id).kind}`); }
  else if (pIndex.has(id)) { const z = pZone.get(id).id; g.push(groupOfZone.get(z)); if (z === "landscape") g.push(`s:${pItems[pIndex.get(id)].status}`); }
  else if (plates.has(id)) g.push(groupOfZone.get(plates.get(id).zone || "city"));
  else if (zoneById.has(id)) g.push(groupOfZone.get(id));
  return g.filter((x) => x && state.hide.has(x));
}
function reveal(id) {
  const g = id ? groupsHiding(id) : [];
  for (const x of g) state.hide.delete(x);
  if (g.length) applyShow();
  return g.length > 0;
}
// Show or hide the objects of the scene for state.hide. The buildings and the items get a scale of 0 when hidden.
function applyShow() {
  for (const o of zoneObjs) o.visible = zoneShown(o.userData.zone);
  for (const r of bridgeRuns) {
    const on = zoneShown(r.b.s) && zoneShown(r.b.t);
    r.tube.visible = r.tag.visible = on;
    r.dot.visible = on && !r.b.same;
  }
  layoutBuildings();
  layoutItems();
}
function layoutItems() {
  if (!pMesh) return;
  const m = new THREE.Matrix4();
  pItems.forEach((it, i) => {
    const [x, z] = pPos.get(it.id);
    const k = itemShown(it) ? 1 : 0;
    m.makeScale((it.size || 2) * k, pHeight(it) * k || 1e-6, (it.size || 2) * k).setPosition(x, PLATE, z);
    pMesh.setMatrixAt(i, m);
  });
  pMesh.instanceMatrix.needsUpdate = true;
  pMesh.computeBoundingSphere();
  pMesh.computeBoundingBox();
}

// ---------------------------------------------------------------- levels (city-drill-through-research.md)

// The path of a level from the top: [] for the whole platform, [zone] or [zone, district].
const chainOf = (id) => (zoneById.has(id) ? [id] : plates.has(id) ? [plates.get(id).zone, id].filter(Boolean) : []);
const levelName = (id) => zoneById.get(id)?.name || plates.get(id)?.name || id;
const districtOf = (id) => (index.has(id) ? byId.get(id).domain : pIndex.has(id) ? pDistrict.get(id).id : "");
// True when the item is in the current level.
const inLevel = (id) => { const h = chainOf(districtOf(id)); return chainOf(state.in).every((x, i) => h[i] === x); };
// The parts of a level: the zones of the platform, the districts of a zone, or the buildings of a district.
function partsOf(id) {
  if (plates.has(id)) return districtById.has(id) ? districtById.get(id).items.map((it) => it.id) : nodes.filter((n) => n.domain === id).map((n) => n.id);
  if (zoneById.has(id)) return [...plates.values()].filter((p) => p.zone === id).map((p) => p.id);
  return zoneById.size ? [...zoneById.keys()] : city.districts.map((d) => d.id);
}
const countIn = (id) => (plates.has(id) ? partsOf(id).length : partsOf(id).reduce((s, d) => s + partsOf(d).length, 0));
// The 2D page of a level, or null when no page fits. pipeline-map.html is on another server, so it has no link.
function pageOf(id) {
  const s = `slice=${encodeURIComponent(slice)}`;
  if (id === "city" || (!id && !platform)) return [`index.html?${s}&view=structure`, "Open the Structure view of the System Explorer"];
  if (plates.get(id)?.zone === "city" || (!platform && plates.has(id))) return [`index.html?${s}&view=structure&zoom=${encodeURIComponent(id)}`, "Open the domain in the System Explorer"];
  if (id === "rules") return [`rules.html?${s}`, "Open the business rules"];
  if (id.startsWith("d:rule:")) return [`rules.html?${s}&category=${encodeURIComponent(id.slice(7))}`, "Open the rules of this category"];
  if (id === "cards") return [`legislation.html?${s}`, "Open the legislation rule cards"];
  if (id === "kbase" || id.startsWith("d:kbase:")) return [`index.html?${s}&view=knowledge`, "Open the Knowledge view of the System Explorer"];
  if (id === "lifecycle") return [`lifecycle.html?${s}`, "Open the life cycle"];
  if (id.startsWith("d:stage:")) return [`lifecycle.html?${s}&stage=${encodeURIComponent(id.slice(8))}`, "Open the stage in the life cycle"];
  return null;
}
// The frame of a level: the middle of its plate, and a width that fits the plate (as VIEW.city). A zone plate is
// 6 units larger.
function levelView(id) {
  const z = zoneById.get(id), r = z ? { x: z.x, z: z.z, w: z.w + 6, d: z.d + 6 } : plates.get(id);
  return { target: new THREE.Vector3(r.x, 0, r.z), width: Math.max(r.w, r.d, 16) * 1.15 + 6 };
}

// ---------------------------------------------------------------- height and colour

const HEIGHT_OF = {
  loc: (n) => n.loc ?? 0,
  decisions: (n) => n.decisions ?? 0,
  rules: (n) => n.rules?.total ?? 0,
};
function layoutBuildings() {
  const f = HEIGHT_OF[state.height];
  const max = d3.max(nodes, (n) => (n.kind === "datastore" ? 0 : f(n))) || 1;
  const m = new THREE.Matrix4();
  nodes.forEach((n, i) => {
    const [x, z] = city.nodes[n.id];
    const flat = n.kind === "datastore";
    const h = flat ? 0.12 : 0.25 + 14 * Math.sqrt(f(n) / max);
    const w = flat ? 1.3 : n.kind === "screen" || n.kind === "job" ? 1.15 : 1;
    heights[i] = h;
    const k = nodeShown(n) ? 1 : 0;
    m.makeScale(w * k, h * k || 1e-6, w * k).setPosition(x, PLATE, z);
    buildings.setMatrixAt(i, m);
  });
  buildings.instanceMatrix.needsUpdate = true;
  buildings.computeBoundingSphere();
  buildings.computeBoundingBox();
}

const COLOUR_METRIC = { rules: (n) => n.rules?.total ?? 0, p0: (n) => n.rules?.p0 ?? 0, decisions: (n) => n.decisions ?? 0 };
const PHASE_STEP = { 1: "--seq-200", 2: "--seq-300", 3: "--seq-400", 4: "--seq-500", 5: "--seq-600" };

// Where a node runs. A client layer block (-TC) is Gen Java in
// WebSphere. A the legacy system block (-TR) is Gen COBOL on z/OS: online in CICS when a screen, a server or a client layer stub reaches
// it through the calls, in batch when a job reaches it. A block can be both. This is inferred from the calls of the
// slice: a block that no screen, server or job of the slice reaches has no runtime here.
const RUNTIME_VAR = { clientlayer: "--series-4", screen: "--series-2", online: "--series-1", both: "--seq-200", batch: "--series-3",
  data: "--neutral", none: "--surface-2" };
const RUNTIME_LABEL = { clientlayer: "client layer: Gen Java, WebSphere", screen: "the legacy system 3270 screen: CICS", online: "the legacy system online: CICS",
  both: "the legacy system online and batch", batch: "the legacy system batch: z/OS", data: "DB2 table", none: "Not known from the slice" };
const runtimeOf = (() => {
  const reach = (roots) => {
    const seen = new Set(roots), todo = [...roots];
    while (todo.length) {
      for (const e of out.get(todo.pop()) || []) if ((e.k === "call" || e.k === "dispatch") && !seen.has(e.t)) { seen.add(e.t); todo.push(e.t); }
    }
    return seen;
  };
  const online = reach(sys.nodes.filter((n) => n.kind === "screen" || n.id.endsWith("-TC") || /_SVR-TR$/.test(n.id)).map((n) => n.id));
  const batch = reach(sys.nodes.filter((n) => n.kind === "job").map((n) => n.id));
  const m = new Map();
  for (const n of sys.nodes) {
    m.set(n.id, n.kind === "datastore" ? "data" : n.id.endsWith("-TC") ? "clientlayer" : !n.id.endsWith("-TR") ? "none"
      : n.kind === "screen" ? "screen" : n.kind === "job" || (batch.has(n.id) && !online.has(n.id)) ? "batch"
      : online.has(n.id) ? (batch.has(n.id) ? "both" : "online") : "none");
  }
  return (n) => m.get(n.id);
})();

function colourFn() {
  if (state.colour === "kind") return (n) => css(KIND_VAR[n.kind]);
  if (state.colour === "runtime") return (n) => css(RUNTIME_VAR[runtimeOf(n)]);
  if (state.colour === "phase") return (n) => css(PHASE_STEP[domainById.get(n.domain)?.phase] || "--surface-2");
  if (state.colour === "dead") return (n) => css(n.dead ? "--critical" : n.kind === "datastore" ? "--neutral" : "--surface-2");
  const f = COLOUR_METRIC[state.colour];
  const scale = seqColour(d3.max(nodes, f));
  return (n) => scale(f(n));
}

// The upstream and downstream items of a platform item, through all the links.
function lineage(id) {
  const walk = (map, end) => {
    const seen = new Set([id]), todo = [id];
    while (todo.length) {
      for (const l of map.get(todo.pop()) || []) if (LINEAGE.has(l.k) && !seen.has(l[end])) { seen.add(l[end]); todo.push(l[end]); }
    }
    return seen;
  };
  return { down: walk(pOut, "t"), up: walk(pIn, "s") };
}

// The Flow control has two kinds of flow. "u<n>" is a use case across the systems (platform.useCases, from the
// paths of the pipeline map; knowledge.useCases; landscape.useCases, across client layer and the legacy system, and the user journeys). "<n>" is a business
// flow of the GEN code city (sys.flows).
const USE_CASES = [...(platform?.useCases || []), ...(knowledge?.useCases || []), ...(landscape?.useCases || [])];
// The ground position of a use case stop: the GEN code city, a platform item or district, or a building of the city.
const stopAt = (id) => (id === "city" ? [0, 0] : pPos.get(id) || city.nodes[id]);
const useCase = () => (state.flow.startsWith("u") ? USE_CASES[+state.flow.slice(1)] : null);
const bizFlow = () => (state.flow !== "" && !state.flow.startsWith("u") ? sys.flows[+state.flow] : null);
// A journey is a use case with a journey ID (build_knowledge.py, from journeys.json): the business flows of RG and OM,
// and the ten user journeys of the Orders discovery (on Confluence, landscape.journeyPage). The journeys of a
// user journey use case are its number; landscape.flowJourneys gives the journeys of a business flow, by its name.
const JOURNEY_PAGE = landscape?.journeyPage;
const isJourney = (u) => !!u?.journey;
const journeysOf = (f) => f.journeys || landscape?.flowJourneys?.[f.name] || [];
const journeyText = (ns) => (ns.length ? `${ns.length === 1 ? "Journey" : "Journeys"} ${ns.join(", ")}` : "");
const journeyLink = (ns) => (JOURNEY_PAGE && ns.length ? el("p", {}, el("a", { href: JOURNEY_PAGE.url, target: "_blank", rel: "noopener" },
  `${journeyText(ns)} on the ${JOURNEY_PAGE.title} page (Confluence) ↗`)) : null);
// The thread of a journey into the other zones (build_knowledge.py): its code rules, the provisions or cards and the
// knowledge base answers that support or conflict with them, the ones that only give context, the procedure steps that name the
// rules, and the stages of the procedure life cycle that the journey goes through.
const threadOf = (u) => (isJourney(u) ? u.thread : null);
// ?journey=j2 (a link from the Life cycle page) opens the use case of that journey.
{
  const qj = new URLSearchParams(location.search).get("journey"), i = USE_CASES.findIndex((u) => qj && u.journey === qj);
  if (i >= 0) state.flow = `u${i}`;
}
// Drop the values of the URL that the data does not have. A selection outside the level moves the level to the
// district of the selection, so that the breadcrumb and the selection agree.
function checkState() {
  for (const g of [...state.hide]) if (!SHOW_IDS.has(g)) state.hide.delete(g);
  if (!known(state.selected)) state.selected = null;
  for (const id of [state.selected, state.in]) if (id) for (const g of groupsHiding(id)) state.hide.delete(g);
  if (!useCase() && !bizFlow()) state.flow = "";
  if (!chainOf(state.in).length) state.in = "";
  if (state.selected && !inLevel(state.selected)) state.in = districtOf(state.selected);
}
checkState();

// The items in focus: the selection and its neighbours (in the city) or its lineage (on the platform), or the
// nodes of the flow, or the districts of the use case. Others fade to the surface.
function focusSet() {
  const u = useCase();
  if (u) {
    const s = new Set(u.lit.flatMap((id) => districtById.get(id)?.items.map((it) => it.id) || []));
    if (u.lit.includes("city")) for (const n of nodes) s.add(n.id);
    for (const id of u.litItems || []) s.add(id);
    // A journey lights its stops, its rules, the provisions and answers that support or conflict, its procedure steps
    // (litItems) and its stages of the procedure life cycle (lit).
    return s;
  }
  if (state.flow !== "") return new Set(bizFlow().steps.flatMap((s) => s.nodes));
  if (!state.selected) return null;
  if (pIndex.has(state.selected)) {
    // The lineage, and the ends of the other links of the item. A domain district lights all of its nodes.
    const { up, down } = lineage(state.selected);
    const s = new Set([...up, ...down]);
    for (const l of [...(pOut.get(state.selected) || []), ...(pIn.get(state.selected) || [])]) {
      for (const id of [l.s, l.t]) {
        s.add(id);
        const dom = domByCode.get(id);
        if (dom) for (const n of nodes) if (n.domain === dom.id) s.add(n.id);
      }
    }
    return s;
  }
  const s = new Set([state.selected]);
  for (const e of out.get(state.selected) || []) s.add(e.t);
  for (const e of inc.get(state.selected) || []) s.add(e.s);
  return s;
}

function paint() {
  const surface = new THREE.Color(css("--surface-1"));
  scene.background = surface;
  ground.material.color.set(css("--page"));
  plateMat.color.set(css("--surface-2"));
  for (const [id, mat] of zoneMats) mat.color.set(css("--page")).lerp(new THREE.Color(css(ZONE_VAR[id] || "--neutral")), 0.12);
  outline.material.color.set(css("--text-primary"));
  pulse.material.color.set(css("--critical"));
  for (const r of bridgeRuns) {
    r.tube.material.color.set(css(r.b.back || r.b.same ? "--grid" : "--axis"));
    r.dot.material.color.set(css(r.b.back ? "--text-muted" : ZONE_VAR[r.b.s] || "--series-1"));
  }
  const f = colourFn(), focus = focusSet(), c = new THREE.Color();
  nodes.forEach((n, i) => {
    c.set(f(n));
    if (focus && !focus.has(n.id)) c.lerp(surface, 0.82);
    buildings.setColorAt(i, c);
  });
  buildings.instanceColor.needsUpdate = true;
  if (pMesh) {
    pItems.forEach((it, i) => {
      c.set(pColour(it));
      if (focus && !focus.has(it.id)) c.lerp(surface, 0.82);
      pMesh.setColorAt(i, c);
    });
    pMesh.instanceColor.needsUpdate = true;
  }
  legend();
}

// The key of Colour by, under the select in the view panel. The zones have their colours on the Show check boxes.
const colourKey = el("div", { class: "vp-key" });
function legend() {
  const colourText = document.getElementById("colour-by").selectedOptions[0].text;
  colourKey.replaceChildren(state.colour === "kind" ? legendSwatches(Object.entries(KIND_LABEL).map(([k, l]) => [l, css(KIND_VAR[k])]))
    : state.colour === "runtime" ? legendSwatches(Object.entries(RUNTIME_LABEL).map(([k, l]) => [l, css(RUNTIME_VAR[k])]))
    : state.colour === "phase" ? legendSwatches([...Object.entries(PHASE_STEP).map(([p, c]) => [`Phase ${p}`, css(c)]), ["Not in a phase", css("--surface-2")]])
    : state.colour === "dead" ? legendSwatches([["Dead-end candidate", css("--critical")], ["Other block", css("--surface-2")], ["Data store", css("--neutral")]])
    : legendRamp(colourText, "0", fmt(d3.max(nodes, COLOUR_METRIC[state.colour]))));
}

// ---------------------------------------------------------------- arcs, flow and selection

const top = (id) => {
  if (pPos.has(id)) {
    const [x, z] = pPos.get(id), i = pIndex.get(id);
    return new THREE.Vector3(x, PLATE + (i === undefined ? 0 : pHeight(pItems[i])), z);
  }
  const i = index.get(id), [x, z] = city.nodes[id];
  return new THREE.Vector3(x, PLATE + heights[i], z);
};
function arc(a, b) {
  const lift = Math.max(a.y, b.y) + 1.5 + a.distanceTo(b) * 0.3;
  const mid = a.clone().add(b).multiplyScalar(0.5).setY(lift);
  return new THREE.QuadraticBezierCurve3(a, mid, b);
}
// WebGL draws lines 1 px wide, so the main flow path is a tube.
function addArc(curve, colour, tube = false, radius = 0.14) {
  if (tube) arcs.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 32, radius, 6), new THREE.MeshBasicMaterial({ color: colour })));
  else arcs.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(32)), new THREE.LineBasicMaterial({ color: colour })));
}
let flowPath = null;
function drawArcs() {
  for (const a of arcs.children) { a.geometry.dispose(); a.material.dispose(); }
  arcs.clear();
  for (const g of people.children) g.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); if (o.isCSS2DObject) o.element.remove(); });
  people.clear();
  flowPath = null;
  if (useCase()) {
    // The use case as one path through the centres of its districts, in the order of the map.
    // A step to an Inferred stop has the warning colour.
    // A hidden stop drops out of the path; the step to the next shown stop keeps the status of that stop.
    const u = useCase(), ks = u.stops.map((id, k) => k).filter((k) => shown(u.stops[k]));
    const pts = ks.map((k) => (u.stops[k] === "city" ? new THREE.Vector3(0, PLATE, 0) : top(u.stops[k])));
    const path = new THREE.CurvePath();
    for (let j = 1; j < pts.length; j++) {
      const c = arc(pts[j - 1], pts[j]);
      addArc(c, css(u.status?.[ks[j]] === "I" ? "--warning" : "--critical"), true, 0.45);
      path.add(c);
    }
    flowPath = path.curves.length ? path : null;
    // The branches of a journey: thin lines from a stop to all that its stage touches, in the colour of the end.
    for (const b of u.branches || []) {
      if (!known(b.s) || !known(b.t) || !shown(b.s) || !shown(b.t)) continue;
      const end = b.k === "context" ? css("--axis") : pIndex.has(b.t) ? pColour(pItems[pIndex.get(b.t)]) : css(KIND_VAR[byId.get(b.t)?.kind] || "--neutral");
      addArc(arc(top(b.s), top(b.t)), end);
    }
    if (u.persona && pts.length) {
      // People stand in open ground in front of the first stop, clear of every zone (clearSpot), so that the start is
      // easy to spot. A customer does not reach the system directly: when the journey has a customer and an officer
      // (an organisation customer service officer, the staff of a user journey, or a police officer), the officer stands at the
      // counter, the customer stands beside the officer, and the path walks from the customer to the officer and
      // from the officer to the first stop. With one person, the path walks from that person. The lead (who does the
      // journey) is the larger figure, on a disc, with the card of what they do; the card of the other person shows
      // near the camera. In a batch run with no lead, the customer waits at the end of the path.
      const P = u.persona, atStart = P.customerAt !== "end", stop = atStart ? pts[0] : pts[pts.length - 1];
      const spot = clearSpot(stop.x, stop.z), lead = leadOf(u);
      const person = (kind, name, at, isLead) => {
        const g = figure(kind, isLead ? 2.8 : 1.6, isLead);
        g.position.copy(at);
        const tag = personTag(kind, isLead ? [el("b", {}, name), P.lead?.task ? el("span", {}, P.lead.task) : null] : name, isLead);
        if (!isLead) tag.userData.near = true;   // so that it does not cover the lead from far away
        g.add(tag);
        people.add(g);
      };
      const ground = (v) => v.clone().setY(PLATE);
      if (!atStart) {
        person("customer", P.customer, spot, false);
        const walk = arc(stop, ground(spot));
        addArc(walk, css(PERSONA_VAR.customer), true, 0.3);
        flowPath = path;
        flowPath.add(walk);
      } else {
        const names = { customer: lead === "customer" && P.lead ? P.lead.name : P.customer, officer: lead === "officer" && P.lead ? P.lead.name : P.officer };
        const counter = names.customer && names.officer;
        // At the counter the two stand side by side, the customer at the left, so that a card never covers the other.
        const side = counter ? clearSpot(spot.x - 12, spot.z) : spot, z = Math.max(side.z, spot.z);
        const at = counter ? { officer: new THREE.Vector3(spot.x, 0, z), customer: new THREE.Vector3(spot.x - 12, 0, z) } : { officer: spot, customer: spot };
        for (const k of ["officer", "customer"]) if (names[k]) person(k, names[k], at[k], k === lead);
        const legs = counter ? [[at.customer, at.officer, "customer"], [at.officer, null, "officer"]] : [[spot, null, lead]];
        flowPath = new THREE.CurvePath();
        for (const [from, to, k] of legs) {
          const walk = arc(ground(from), to ? ground(to) : stop);
          addArc(walk, css(PERSONA_VAR[k]), true, 0.3);
          flowPath.add(walk);
        }
        for (const c of path.curves) flowPath.add(c);
      }
    }
  } else if (state.flow !== "") {
    // The flow as one path: each node of a step goes to the first node of the next step.
    const steps = bizFlow().steps.map((s) => s.nodes.filter((id) => index.has(id) && shown(id))).filter((s) => s.length);
    const path = new THREE.CurvePath();
    steps.forEach((s, k) => {
      for (let j = 1; j < s.length; j++) addArc(arc(top(s[0]), top(s[j])), css("--text-muted"));
      if (k + 1 < steps.length) { const c = arc(top(s[0]), top(steps[k + 1][0])); addArc(c, css("--critical"), true); path.add(c); }
    });
    flowPath = path.curves.length ? path : null;
  } else if (pIndex.has(state.selected)) {
    // The lineage of the item: every link on a path up to it or down from it.
    const { up, down } = lineage(state.selected);
    for (const l of allLinks) {
      const chain = LINEAGE.has(l.k) && ((up.has(l.s) && up.has(l.t)) || (down.has(l.s) && down.has(l.t)));
      const own = !LINEAGE.has(l.k) && (l.s === state.selected || l.t === state.selected);
      if ((chain || own) && shown(l.s) && shown(l.t)) addArc(arc(top(l.s), top(l.t)), linkColour(l), l.k === "publish" || l.k === "flow", l.k === "flow" ? 0.2 : 0.14);
    }
  } else if (state.selected) {
    for (const e of out.get(state.selected) || []) if (index.has(e.t) && shown(e.t)) addArc(arc(top(e.s), top(e.t)), css(EDGE_VAR[e.k]));
    for (const e of inc.get(state.selected) || []) if (index.has(e.s) && shown(e.s)) addArc(arc(top(e.s), top(e.t)), css(EDGE_VAR[e.k]));
  }
  const walking = !!flowPath && !!useCase()?.persona;
  pulse.visible = !!flowPath && !walking;
  walker.visible = walking;
  walker.traverse((o) => o.material?.color.set(css(PERSONA_VAR[leadOf(useCase())])));
}

const nameOf = (id) => byId.get(id)?.name || pItems[pIndex.get(id)]?.name || id;
function markSelected() {
  const id = state.selected;
  if (!id || !known(id)) { selTag.visible = false; return; }
  selTag.element.textContent = nameOf(id);
  selTag.position.copy(top(id)).y += 0.6;
  selTag.visible = true;
}

// Move the camera target to a point, over about 0.6 s. The camera keeps its angle. With `dist`, it also moves to
// that distance from the target; without it, it keeps its distance.
let fly = null;
function flyTo(p, dist) {
  const off = camera.position.clone().sub(controls.target);
  if (dist) off.setLength(dist);
  fly = { t0: performance.now(), fromT: controls.target.clone(), toT: p.clone(), fromC: camera.position.clone(), toC: p.clone().add(off) };
}
// Frame the stops of a use case: the camera looks at the middle of the stops, at the distance that fits them.
// The frame of a use case: its stops, and the person who starts or ends a journey (people, from drawArcs).
function flyToStops(stops) {
  const ps = [...stops.map(stopAt).filter(Boolean), ...people.children.map((g) => [g.position.x, g.position.z])];
  const xs = ps.map((p) => p[0]), zs = ps.map((p) => p[1]);
  VIEW.stops = { target: new THREE.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, 0, (Math.min(...zs) + Math.max(...zs)) / 2),
    width: Math.max(Math.max(...xs) - Math.min(...xs), 1.6 * (Math.max(...zs) - Math.min(...zs))) + 40 };
  flyTo(VIEW.stops.target, viewDist("stops"));
}
// A view is a frame of the whole platform, so it also leaves the current level.
function showView(v) {
  const out = !!state.in;
  state.view = v;
  state.in = "";
  shell.setView(v);
  writeURL(out); renderTrail(); legend();
  if (out) renderPanel();
  flyTo(VIEW[v].target, viewDist(v));
}
// Fly to the state: the selection, else the level, else the use case, else the view.
function flyToState() {
  if (state.selected) { const p = top(state.selected); p.y = 0; flyTo(p, pIndex.has(state.selected) ? 75 : undefined); }
  else if (state.in) { VIEW.level = levelView(state.in); flyTo(VIEW.level.target, viewDist("level")); }
  else if (useCase()) flyToStops(useCase().stops);
  else flyTo(VIEW[state.view].target, viewDist(state.view));
}
// Go to a level. It clears the selection. A change of level adds a history entry.
function goIn(id) {
  reveal(id);
  const push = id !== state.in;
  state.in = id;
  state.selected = null;
  writeURL(push); paint(); drawArcs(); markSelected(); renderPanel();
  flyToState();
}
const parentOf = (id) => chainOf(id).at(-2) || "";

// A rule of a journey thread that the details panel shows while the journey stays open (threadPanel).
let panelRule = null;
function select(id, { move = true } = {}) {
  state.selected = id && known(id) ? id : null;
  panelRule = null;
  if (state.selected) state.flow = "";
  reveal(state.selected);
  if (state.selected && !inLevel(state.selected)) state.in = districtOf(state.selected);
  writeURL(); syncControls(); paint(); drawArcs(); markSelected(); renderPanel();
  if (state.selected && move) flyToState();
}

// ---------------------------------------------------------------- details panel

const nodeButton = (id) => el("button", { class: "link", onclick: () => select(id) }, nameOf(id));
function edgeList(title, edges, end) {
  if (!edges.length) return null;
  const shown = edges.slice(0, 25);
  return fold(`edges-${end}`, title, edges.length, [
    el("ul", { class: "links" }, shown.map((e) => el("li", {}, nodeButton(e[end]), el("span", { class: "n" }, EDGE_LABEL[e.k].toLowerCase())))),
    edges.length > shown.length ? el("p", { class: "muted" }, `${fmt(edges.length - shown.length)} more in the System Explorer.`) : null]);
}
function linkList(title, links, end) {
  if (!links.length) return null;
  // The strong links first (lineage), then the others. A long list shows its first 40.
  const shown = [...links].sort((a, b) => LINEAGE.has(b.k) - LINEAGE.has(a.k)).slice(0, 40);
  return fold(`links-${end}-${title}`, title, links.length, [
    links.length > shown.length ? el("p", { class: "muted" }, `The first ${shown.length} are listed.`) : null,
    el("ul", { class: "links" }, shown.map((l) => el("li", {},
      pIndex.has(l[end]) || byId.has(l[end]) ? nodeButton(l[end])
        : el("button", { class: "link", onclick: () => flyTo(top(l[end]).setY(0), 60) }, domByCode.get(l[end])?.name || l[end].replace(/^neo4j:/, "Neo4j ")),
      el("span", { class: "n" }, `${LINK_LABEL[l.k]}${l.flow ? ` ${l.flow}` : ""}${l.status ? `, ${STATUS_LABEL[l.status] || l.status}` : ""}`))))]);
}
// The differences between the dbt repo and the proposed pipeline map (build_platform.py, "check").
function checkList(c) {
  const row = (t) => el("li", { class: "secondary" }, t);
  const list = (xs, none, some) => row(xs.length ? `${some}: ${xs.join(", ")}.` : none);
  return el("ul", {}, row(`Map: ${c.map}, built ${c.mapBuilt}, read at ${c.mapReadAt.join("; ")}. ${c.components} components, ${c.flows} flows.`),
    c.objectsRead ? [
      list(c.modelsNotInMap, "Every dbt model of the repo is in the map.", "dbt models that the map does not have"),
      list(c.mapModelsNotInRepo, "Every dbt model of the map is in the repo.", "Models of the map that the repo does not have"),
      list(c.rawTablesNotReadByModels, "Every raw table is read by a model.", "Raw tables that no model reads"),
    ] : row("pipeline-map.html was not found, so the objects of each component were not checked."));
}
function zoneButton(id) {
  return el("button", { class: "link", onclick: () => goIn(id) }, zoneById.get(id).name);
}

// Breadcrumb: whole platform › zone › district › selected item, as renderTrail in code.js and system.js. Each level
// but the last is a link. A plain click stays on the page and flies; a click with Ctrl or Shift opens the URL.
function levelLink(id, text) {
  return el("a", { href: urlFor({ in: id, selected: null }).href,
    onclick: (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; e.preventDefault(); goIn(id); } }, text);
}
function renderTrail() {
  const sel = state.selected;
  // As in system.js, a selection shows its own district and zone. The selection is always in the current level.
  const levels = ["", ...chainOf(sel ? districtOf(sel) : state.in)];
  const items = levels.map((id, i) => {
    const text = id ? levelName(id) : platform ? "Whole platform" : sys.title;
    return i < levels.length - 1 || sel ? levelLink(id, text) : el("span", { "aria-current": "page" }, text);
  });
  if (sel) items.push(el("span", { "aria-current": "page" }, byId.get(sel)?.business?.businessName || nameOf(sel)));
  document.getElementById("trail").replaceChildren(...items.flatMap((x, i) => (i ? [el("span", { class: "sep", "aria-hidden": "true" }, "›"), x] : [x])));
  const back = document.getElementById("back-out");
  back.disabled = !sel && !state.in;
  back.title = sel ? "Clear the selection (Escape)" : state.in ? "Go up one level (Escape)" : "This is the top level";
}
// Escape and "Back out": clear the selection first, then go up one level.
function backOut() {
  if (state.selected) select(null, { move: false });
  else if (state.in) goIn(parentOf(state.in));
}

// The panel of a zone or a district: its parts as buttons, and the link to its 2D page.
const CAP = 40;
const count = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;
function renderLevelPanel(id) {
  const z = zoneById.get(id), p = plates.get(id), parts = partsOf(id), page = pageOf(id);
  const shown = parts.slice(0, CAP);
  const zoneOfP = p?.zone ? zoneById.get(p.zone) : null;
  panel.append(...[
    panelHead({ back: panelBack("Back out one level", backOut), kind: z ? "Zone" : "District", title: levelName(id),
      summary: z ? `${count(parts.length, "district", "districts")} and ${count(countIn(id), "building", "buildings")}.` : `${count(parts.length, "building", "buildings")}.`,
      chips: [z?.host ? el("span", { class: "chip" }, z.host) : null, zoneOfP ? el("span", { class: "chip" }, zoneOfP.name) : null],
      hint: "Double-click a district plate to go in. Click a building to select it." }),
    fold("level-parts", z ? "Districts" : "Buildings", parts.length, [
      parts.length > shown.length ? el("p", { class: "muted" }, `The first ${shown.length} are listed. Use the search box for the others.`) : null,
      el("ul", { class: "links" }, shown.map((x) => el("li", {},
        z ? el("button", { class: "link", onclick: () => goIn(x) }, levelName(x)) : nodeButton(x),
        el("span", { class: "n" }, z ? fmt(partsOf(x).length) : byId.get(x) ? KIND_LABEL[byId.get(x).kind] : pItems[pIndex.get(x)].kind))))]),
    panelLinks(page ? el("a", { href: page[0] }, page[1]) : null),
  ].flat().filter(Boolean));
}
// The data flows of an external entity, with the data that each carries and its source (DATA_FLOW_DIAGRAM.html).
function flowList(it) {
  const ids = new Set([...(pOut.get(it.id) || []), ...(pIn.get(it.id) || [])].map((l) => l.flow).filter(Boolean));
  if (!ids.size) return null;
  return fold("flows", "Data flows", ids.size, el("ul", { class: "obs" }, landscape.flows.filter((f) => ids.has(f.id)).map((f) =>
    el("li", { class: "secondary" }, el("b", {}, f.id), ` ${f.data} `, el("span", { class: "muted" }, `(${STATUS_LABEL[f.status] || f.status}. Source: ${f.src})`)))));
}
// The rule cards of the slice (rules_index.json, about 4 MB), loaded the first time a rule is shown. A code rule, a
// legislation rule card and a procedure step of the knowledge zones are rule:RULE-, card:LRULE- and step:PRULE-.
let rulesIndex = null;
const loadRules = () => (rulesIndex ||= loadJSON(`data/${slice}/rules_index.json`).then((d) => new Map(d.cards.map((c) => [c.id, c]))).catch(() => null));
const ruleOf = (id) => /^(?:rule|card|step):((?:L|P)?RULE-\d+)$/.exec(id || "")?.[1] || null;
const itemOfRule = (rid) => `${rid.startsWith("LRULE") ? "card" : rid.startsWith("PRULE") ? "step" : "rule"}:${rid}`;
// The card of a rule item, in the layout of the Life cycle step panel (common.js ruleCard). A linked rule that is in
// the city opens in the same way (`open`); one that is not opens on the Rules page.
function ruleCardPart(itemId, open) {
  const box = el("div", { class: "rule-panel" }, el("p", { class: "muted" }, "Loading the rule card …"));
  loadRules().then((byId) => {
    const c = byId?.get(ruleOf(itemId));
    box.replaceChildren(...(c ? ruleCard(c, { slice, byId, onRule: (rid) => {
      const id = itemOfRule(rid);
      if (known(id)) open(id); else location.href = `rules.html?slice=${encodeURIComponent(slice)}&inspect=${encodeURIComponent(rid)}`;
    } }) : [el("p", { class: "muted" }, byId ? "This rule is not in rules_index.json." : "No rules_index.json. Run build_rules_index.py.")]));
  });
  return box;
}
// The panel of a knowledge base answer: the link to the answer, then each rule that it links to, with the verdict of the links,
// the quote, the verdict and the reason of each judge, and the critic result. The links are AI output.
const KBASE_GROUPS = [
  ["strong", "Supports or conflicts", "Lineage: the judges agree (or 2 of 3 decide), and the critic did not find the link unsupported.",
    (l) => l.agreed && l.relation !== "context" && l.critic?.verdict !== "not supported"],
  ["context", "Context only", "Not lineage. The arc shows only while the answer is selected.", (l) => l.agreed && l.relation === "context" && l.critic?.verdict !== "not supported"],
  ["split", "The AI judges disagree", "For an SME to decide. Not lineage.", (l) => !l.agreed],
  ["refuted", "The critic found the link unsupported", "Not lineage. The critic re-read the answer and the quote does not hold the relation.",
    (l) => l.agreed && l.critic?.verdict === "not supported"],
];
const CRITIC_LABEL = { upheld: "Critic: upheld", weak: "Critic: weak", "not supported": "Critic: not supported" };
function kbaseLink(l) {
  const c = l.critic;
  return el("details", { class: `kbase-link kb-${l.agreed ? l.relation : "split"}` },
    el("summary", {}, el("button", { class: "link", onclick: (e) => { e.preventDefault(); select(`rule:${l.rule}`); } }, l.rule),
      el("span", { class: "muted" }, ` ${l.priority} · ${l.name}`), el("br"),
      el("span", { class: "chip" }, KB_RELATION[l.relation]), voteChips(l),
      el("span", { class: c ? `chip critic ${c.verdict.replace(" ", "-")}` : "chip", title: c ? c.reason : "This link is not in the sample that the critic read" },
        c ? CRITIC_LABEL[c.verdict] : "Critic: not in the sample")),
    el("blockquote", {}, l.quote),
    el("ul", { class: "kbase-judges" }, l.judges.map((j) => el("li", {}, el("b", {}, j.label), `: ${KB_RELATION[j.relation] || "No link"}`,
      j.confidence && j.relation !== "none" ? `, ${j.confidence} confidence` : "", j.quoteFound === false ? " (quote not found: counted as no link)" : "",
      `. ${j.reason || ""}`))),
    c ? el("p", { class: "secondary" }, el("b", {}, CRITIC_LABEL[c.verdict]), c.suggested ? ` (suggests: ${KB_RELATION[c.suggested] || "no link"})` : "",
      `. ${c.reason}`, c.quoteFound === false ? (c.quoteInPassage ? " The quote is in the passage that the judges read, but not in the current answer: the answer has changed." : " The quote is not in the current answer.") : "")
      : el("p", { class: "muted" }, "Not in the critic sample."),
    l.passages.length ? el("details", { class: "kbase-passage" }, el("summary", {}, "Show the passage that the judges read"),
      l.passages.map((p) => el("p", {}, el("span", { class: "muted" }, `Chunk ${p.no}. `), p.text))) : null);
}
function renderKbasePanel(it) {
  const info = knowledge.kbase, cr = info?.critic;
  panel.append(...[
    panelHead({ kind: "knowledge base answer", title: it.name,
      chips: [el("span", { class: "chip" }, it.ref.toLowerCase().replace(/_/g, " ")),
        it.general ? el("span", { class: "chip", title: "Links as context only to many rules in many domains. The rule cards list it once, in the block summary." }, "General context") : null,
        pill("AI linked"), pill("Not reviewed")],
      note: "No SME has checked these links.", tone: "info" }),
    fold("kbase-how", "How the links were made", true, el("p", { class: "secondary" }, `Two AI judges (${Object.values(info?.models?.lenses || {}).join(" and ") || "two lenses"}) read each rule card and this answer. `,
      "A judgement whose quote is not in the answer counts as no link. When the two differ, a third judge votes, and 2 of 3 decide. ",
      cr ? `Then a critic (${cr.model}) that did not make the links re-read a sample against the current answer text: ${cr.sample}. ` +
        `It upheld ${fmt(cr.verdicts.upheld)} of ${fmt(cr.reviewed)}, found ${fmt(cr.verdicts.weak)} weak and ${fmt(cr.verdicts["not supported"])} not supported in this slice.` : "No critic has read these links.")),
    KBASE_GROUPS.map(([key, title, note, keep]) => {
      const ls = it.kbase.filter(keep);
      return ls.length ? fold(`kbase-${key}`, title, ls.length, [el("p", { class: "muted" }, note), ls.map(kbaseLink)]) : null;
    }),
    panelLinks(el("a", { href: it.url, target: "_blank", rel: "noopener" }, `Open answer ${it.answerId} in knowledge base ↗`), clearLink()),
    panelFoot(`Links from the link pass, run on ${info?.generated?.slice(0, 10)}.`, cr ? ` Critic run on ${cr.at.slice(0, 10)}.` : "", " The knowledge base link works only on the corporate network."),
  ].flat().filter(Boolean));
}
const clearLink = () => el("button", { class: "link", onclick: () => select(null, { move: false }) }, "Clear the selection");
function renderPlatformPanel(it) {
  if (it.kind === "knowledge base answer") { renderKbasePanel(it); return; }
  const z = pZone.get(it.id), d = pDistrict.get(it.id);
  const kv = el("dl", { class: "kv" });
  const add = (k, v) => kv.append(el("dt", {}, k), el("dd", {}, v));
  add("Zone", z.name);
  if (d.component) add("Map component", `${d.mapName} (${d.component}, ${d.status})`);
  if (d.name !== d.mapName) add("Group", d.name);
  if (it.meta) add("Details", it.meta);
  if (it.status && STATUS_LABEL[it.status]) add("Status", STATUS_LABEL[it.status]);
  for (const [k, label] of it.facts ? landscape.facts : []) add(label, landscape.statusName[it.facts[k]] || "–");
  if (it.materialized) add("Materialized", it.materialized);
  if (it.lines) add("Lines", fmt(it.lines));
  if (it.file) add("File", el("code", {}, it.file));
  // The rule card already has the category, the priority, the confidence, the source and the SME question.
  const inCard = new Set(["Category", "Priority", "Confidence", "SME question", "Source", "Kind", "Deontic"]);
  for (const [k, v] of it.rows || []) if (v && !(ruleOf(it.id) && inCard.has(k))) add(k, v);
  const { up, down } = lineage(it.id);
  // A rule shows its card first, then where it is in the city, its lineage and its links.
  if (ruleOf(it.id)) {
    panel.append(...[
      ruleCardPart(it.id, (id) => select(id)),
      panelGroup("In the city"),
      fold("incity", "Where it is", true, [kv,
        up.size + down.size > 2 ? el("p", { class: "secondary" }, `Lineage: ${fmt(up.size - 1)} items upstream, ${fmt(down.size - 1)} downstream. The arcs show all of them.`) : null]),
      linkList("Reads from", pIn.get(it.id) || [], "s"),
      linkList("Used by", pOut.get(it.id) || [], "t"),
      panelLinks(clearLink()),
      panelFoot(knowledge.notes.join(" ")),
    ].flat().filter(Boolean));
    return;
  }
  panel.append(...[
    panelHead({ kind: it.kind, title: it.name,
      summary: it.does ? [it.does, el("span", { class: "muted" }, ` (source: ${it.doesSrc || "not given"})`)] : null,
      chips: [el("span", { class: "chip" }, z.host),
        it.inMap === false ? el("span", { class: "chip warn" }, "Not in the map") : it.inMap ? el("span", { class: "chip" }, "In the map") : null] }),
    kv.childElementCount ? (kv.classList.add("facts"), kv) : null,
    it.text ? fold("text", "Text", true, [el("p", { class: "secondary" }, it.text), el("div", { class: "pills" }, pill(it.textSource || "AI extracted"))]) : null,
    it.kind === "integration" ? el("p", { class: "secondary" }, `Height: ${fmt(it.unknown)} unknown facts. ` +
      (it.members.length ? `It has ${fmt(it.members.length)} ${it.memberKind === "block" ? "blocks" : "entity types"}; the arcs go to them in the city.` : "It lists no blocks.") +
      (it.missing?.length ? ` Not in the city: ${it.missing.join(", ")}.` : "")) : null,
    it.kind === "external entity" ? el("p", { class: "secondary" }, "The arcs are the level 1 data flows of the data flow diagram, to the domains of the city.") : null,
    it.enabledBy ? el("p", { class: "secondary" }, `Runs only when the dbt var ${it.enabledBy} is true.`) : null,
    it.kind === "node label" ? el("p", { class: "secondary" }, "The ERD of the explorer reads this label (fetch_erd_graph.py). The node count is not known, so all labels have the same height.") : null,
    up.size + down.size > 2 ? el("p", { class: "secondary" }, `Lineage: ${fmt(up.size - 1)} items upstream, ${fmt(down.size - 1)} downstream. The arcs show all of them.`) : null,
    flowList(it),
    linkList(z.id === "landscape" ? "From" : "Reads from", pIn.get(it.id) || [], "s"),
    linkList(z.id === "landscape" ? "To" : "Used by", pOut.get(it.id) || [], "t"),
    panelLinks(it.block ? el("a", { href: `${codeLink(it.block)}&tab=rules` }, "Open the rule in the Code Explorer") : null, clearLink()),
    panelFoot(["cards", "kbase", "rules", "lifecycle"].includes(z.id) ? knowledge.notes.join(" ") : null,
      z.id === "landscape" ? `${landscape.warning} From ${landscape.sources.join(" and ")}. The notes and the contacts are left out here.` : null),
  ].flat().filter(Boolean));
}
// The sections of the details panel fold (common.js fold). The panel keeps which are open (About and the path are open
// at first), so a new render keeps them.
const foldsOpen = new Set(["about", "path", "kbase-strong"]);
const fold = (key, title, count, body, o = {}) => foldPart(key, title, count, body, { ...o, open: foldsOpen });
// The thread of a journey in the details panel: one section that folds for each kind, with the count. A name flies to
// the item and keeps the journey open; a rule, a provision, a card or a step also opens its rule card in the panel,
// with a link back to the journey. An empty kind says so, because a gap is a finding too. The journey links to its
// board and its process map on the Life cycle page (?journey=).
function threadPanel(u) {
  const th = threadOf(u);
  if (!th) return null;
  const go = (id) => el("button", { class: "link", onclick: () => {
    flyTo(top(id).setY(0), 40);
    if (ruleOf(id)) { panelRule = id; renderPanel(); }
  } }, districtById.get(id)?.name || nameOf(id));
  const sect = (key, title, ids, none, { note } = {}) => fold(key, title, ids.length,
    [note ? el("p", { class: "muted" }, note) : null, el("ul", { class: "links" }, ids.map((id) => el("li", {}, go(id))))], { empty: none });
  const life = (view) => `lifecycle.html?slice=${encodeURIComponent(slice)}${view ? `&view=${view}` : ""}&journey=${encodeURIComponent(u.journey)}`;
  const kinds = u.branches?.length ? [["uses", "blocks, tables and subsystems"], ["applies", "code rules"], ["basis", "provisions and knowledge base answers that support or conflict"],
    ["context", "provisions and knowledge base answers as context only (grey)"], ["extract", "the legislation graph"]]
    .map(([k, t]) => [t, u.branches.filter((b) => b.k === k).length]).filter(([, n]) => n).map(([t, n]) => `${fmt(n)} to ${t}`).join(", ") : "";
  return [el("h3", { class: "fold-h" }, "Across the systems"),
    el("p", { class: "secondary" }, "Lit in their zones. ", kinds ? `Thin lines join the stops to what they touch: ${kinds}. ` : "", "A rule opens its card here."),
    sect("rules", "Business rules", th.rules, "No code rule cites a block of this journey."),
    sect("basis", "Legislation that supports or conflicts", th.basis, "No provision or card supports or conflicts with these rules."),
    sect("kb", "knowledge base answers that support or conflict", th.kb, "No knowledge base answer supports or conflicts with these rules."),
    sect("context", "Context only", th.context, "None.", { note: "Not lit: a context link is not lineage." }),
    sect("steps", "Procedure steps", th.steps, "No procedure step names these rules."),
    sect("stages", "Procedure life cycle stages", th.stages, kBack.length ? "The procedure does not cover this journey." : "This slice has no procedure life cycle."),
    el("p", { class: "fold-link" }, el("a", { href: life(""), title: "The board of this journey on the Life cycle page" }, "Open the journey on the Life cycle page"),
      " · ", el("a", { href: life("map"), title: "The BPMN process map of this journey" }, "its process map"))];
}
// The breadcrumb shows the level and the selection, so it changes with the panel.
function renderPanel() {
  renderTrail();
  panel.replaceChildren();
  const u = useCase();
  if (u && panelRule) {
    panel.append(panelBack(`Back to ${u.name}`, () => { panelRule = null; renderPanel(); }),
      ruleCardPart(panelRule, (id) => { panelRule = id; flyTo(top(id).setY(0), 40); renderPanel(); }));
    return;
  }
  if (u) {
    panel.append(...[
      panelHead({ kind: isJourney(u) ? (u.journeys?.length ? "User journey" : "Journey") : "Path of the pipeline map", title: u.name,
        chips: [!isJourney(u) && !u.inMap ? el("span", { class: "chip warn" }, "Not in the pipeline map") : null] }),
      fold("about", "About", true, [
        u.why ? el("p", { class: "secondary" }, u.why) : null,
        journeyLink(journeysOf(u)),
        u.source.length ? el("p", { class: "provenance" }, `Source: ${u.source.join(", ")}.`) : null]),
      u.persona ? (() => {
        // The lead first (who does the journey, and what they do), then the other people of the journey.
        const P = u.persona, lead = leadOf(u), atStart = P.customerAt !== "end";
        const rows = [...(atStart && P.lead ? [[P.lead.kind, P.lead.name, P.lead.task]] : []),
          ...[["customer", P.customer], ["officer", P.officer]].filter(([k, n]) => n && !(atStart && P.lead?.kind === k))];
        return fold("people", "People", rows.length, [
          el("ul", { class: "links" }, rows.map(([k, n, task]) => el("li", {},
            el("i", { class: "swatch", style: `background:${css(PERSONA_VAR[k])}`, "aria-hidden": "true" }), " ",
            task ? [el("b", {}, n), ` ${task}`] : n, " ", el("span", { class: "muted" }, `(${PERSONA_LABEL[k]})`)))),
          el("p", { class: "secondary" }, !atStart ? "The customer waits at the end of the path: the batch run reaches them."
            : rows.length > 1 ? "The customer does not reach the system directly: the path walks from the customer to the officer at the counter, and from the officer into the system."
              : "The path walks from this person into the system.",
            atStart ? " The person who does the journey is the larger figure, on a disc." : "", " The small figure walks the path.")]);
      })() : null,
      fold("path", "Path", u.stops.length, [
        el("p", { class: "secondary" }, u.status ? "The red path goes through the stops in order. A yellow step goes to an Inferred stop. The moving dot follows the steps."
          : "The red path goes through the districts in the order of the map. The moving dot follows the data."),
        el("ol", { class: "steps" }, u.stops.map((id, k) => {
        const d = districtById.get(id) || domByCode.get(id), z = zoneById.get(id === "city" ? "city" : null);
        const at = id === "city" ? new THREE.Vector3(0, 0, 0) : top(id).setY(0);
        const name = d ? d.name : z ? z.name : nameOf(id);
        return el("li", {}, el("button", { class: "link", onclick: () => flyTo(at, known(id) ? 40 : 70) }, name),
          d?.component ? el("span", { class: "muted" }, ` ${d.component}, ${d.status}`) : null,
          u.labels?.[k] ? el("span", { class: "muted" }, ` ${u.labels[k]}${u.status?.[k] === "I" ? " (Inferred)" : ""}`) : null);
        }))], { sub: u.status?.includes("I") ? `${fmt(u.status.filter((x) => x === "I").length)} Inferred` : "" }),
      threadPanel(u),
    ].flat().filter(Boolean));
    return;
  }
  if (state.flow !== "") {
    const f = bizFlow();
    panel.append(...[panelHead({ kind: "Business flow", title: f.name, summary: f.description, chips: [el("span", { class: "chip" }, f.persona)],
        hint: "The red path joins the first node of each step. The moving dot follows the steps in order." }),
      journeyLink(journeysOf(f)),
      fold("flow-steps", "Steps", f.steps.length, el("ol", { class: "steps" }, f.steps.map((s) => el("li", {}, s.label, el("div", {}, s.nodes.map((id) => [nodeButton(id), " "]))))),
        { open: new Set(["flow-steps"]) })].filter(Boolean));
    return;
  }
  if (pIndex.has(state.selected)) { renderPlatformPanel(pItems[pIndex.get(state.selected)]); return; }
  const n = byId.get(state.selected);
  if (!n && state.in) { renderLevelPanel(state.in); return; }
  if (!n) {
    panel.append(...[
      panelHead({ kind: "System city", title: sys.title,
        summary: `${fmt(city.districts.length)} districts (domains) and ${fmt(nodes.length)} buildings (nodes).`,
        note: "Spike page. No SME has checked this view. The 2D System Explorer shows the same data.", tone: "info",
        hint: "Click a building to see its calls, reads and writes as arcs. Use Flow to follow one business flow through the city." }),
      fold("read", "How to read the city", true, el("p", { class: "secondary" }, "Height shows the size of a block. Flat pads are data stores. Wider buildings are screens and batch jobs.",
        platform ? " Double-click a zone or a district plate to go in. Escape or Back out goes up one level." : "")),
      platform ? fold("zones", "Zones", [...zoneById.keys()].filter(zoneShown).length,
        el("ul", { class: "links" }, [...zoneById.keys()].filter(zoneShown).map((id) => el("li", {}, zoneButton(id), el("span", { class: "n" }, `${zoneById.get(id).host || ""}, ${count(partsOf(id).length, "district", "districts")}`))))) : null,
      platform ? [
        fold("pipeline", "GEN pipeline", true, [
        el("p", { class: "secondary" }, "The zones at the right follow the proposed pipeline map of the GEN dbt repo: the GEN encyclopedia goes to the S3 drop zone, then to Snowflake, then to Neo4j. Each district is one component of the map. The dots move in the direction of the data. The grey bridge at the back goes the other way: the explorer reads from the graph. Click a building to see its lineage."),
        el("ol", { class: "steps" }, el("li", {}, zoneButton("city")), platform.zones.map((z) => el("li", {}, zoneButton(z.id))))]),
        fold("bridges", "Bridges", platform.bridges.length,
          el("ul", { class: "links" }, platform.bridges.map((b) => el("li", { class: "secondary" }, el("span", {}, el("b", {}, b.short), `: ${b.label}.`))))),
        fold("check", "Check against the pipeline map", true, [checkList(platform.check),
          el("ul", { class: "obs" }, platform.notes.map((t) => el("li", { class: "muted" }, t)))]),
      ] : null,
      fold("districts", "Districts of the GEN code city", city.districts.length,
        el("ul", { class: "links" }, city.districts.map((d) => el("li", {},
          el("button", { class: "link", onclick: () => goIn(d.id) }, d.name),
          el("span", { class: "n" }, `${fmt(d.count)}${d.phase ? `, phase ${d.phase}` : ""}`))))),
      panelFoot(platform ? `Platform built ${platform.built} from ${platform.source} at commit ${platform.commit}. ` : "", `Layout built ${city.built} from ${city.source}.`),
    ].flat().filter(Boolean));
    return;
  }
  const dom = domainById.get(n.domain);
  const kv = el("dl", { class: "kv" });
  const add = (k, v) => kv.append(el("dt", {}, k), el("dd", {}, v));
  add("Runtime", RUNTIME_LABEL[runtimeOf(n)]);
  if (n.kind !== "datastore") add("Lines", fmt(n.loc));
  if (n.hasCode) add("Decisions", fmt(n.decisions));
  if (n.rules?.total) add("Business rules", `${fmt(n.rules.total)} (${fmt(n.rules.p0)} P0)`);
  kv.classList.add("facts");
  panel.append(...[
    panelHead({ kind: KIND_LABEL[n.kind], title: n.business?.businessName || n.name, code: n.business ? n.name : null, summary: n.business?.summary,
      chips: [el("span", { class: "chip" }, dom?.name), dom?.phase ? el("span", { class: "chip" }, `Phase ${dom.phase}`) : null,
        n.entry ? el("span", { class: "chip" }, "Entry point") : null, n.dead ? el("span", { class: "chip warn" }, "Dead-end candidate") : null] }),
    kv,
    edgeList("Calls and data", out.get(n.id) || [], "t"),
    edgeList("Called or used by", inc.get(n.id) || [], "s"),
    panelLinks(n.hasCode ? el("a", { href: codeLink(n.id) }, "Open in the Code Explorer") : null,
      el("a", { href: systemLink(n.id) }, "Show in the System Explorer"), clearLink()),
  ].flat().filter(Boolean));
}

// ---------------------------------------------------------------- pointer

const ray = new THREE.Raycaster();
const ptr = new THREE.Vector2();
// The node or the platform item under the pointer: { node } or { item }, or null.
function pick(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  ptr.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ptr, camera);
  const hit = ray.intersectObjects(pMesh ? [buildings, pMesh] : [buildings], false)
    .find((h) => (h.object === buildings ? nodeShown(nodes[h.instanceId]) : itemShown(pItems[h.instanceId])));
  if (!hit) return null;
  return hit.object === buildings ? { node: nodes[hit.instanceId], mesh: buildings, i: hit.instanceId }
    : { item: pItems[hit.instanceId], mesh: pMesh, i: hit.instanceId };
}
let hoverEv = null;
renderer.domElement.addEventListener("pointermove", (ev) => { hoverEv = ev; });
renderer.domElement.addEventListener("pointerleave", () => { hoverEv = null; tip.hide(); outline.visible = false; });
function hover() {
  if (!hoverEv) return;
  const ev = hoverEv; hoverEv = null;
  const h = pick(ev);
  renderer.domElement.style.cursor = h ? "pointer" : "";
  if (!h) { tip.hide(); outline.visible = false; return; }
  h.mesh.getMatrixAt(h.i, outline.matrix);
  outline.matrix.decompose(outline.position, outline.quaternion, outline.scale);
  outline.visible = true;
  if (h.item) {
    const it = h.item;
    tip.show(ev, `<b>${esc(it.name)}</b>${esc(it.kind)} · ${esc(pDistrict.get(it.id).name)}` +
      (it.materialized ? `<br>${esc(it.materialized)}, ${fmt(it.lines)} lines` : "") +
      (it.meta ? `<br>${esc(it.meta)}` : "") + (STATUS_LABEL[it.status] ? `<br>Status: ${STATUS_LABEL[it.status]}` : "") +
      (it.kind === "integration" ? `, ${fmt(it.unknown)} unknown facts` : "") + `<br>${esc(pZone.get(it.id).host)}`);
    return;
  }
  const n = h.node;
  const r = n.rules?.total ? `<br>${fmt(n.rules.total)} rules (${fmt(n.rules.p0)} P0)` : "";
  tip.show(ev, `<b>${esc(n.business?.businessName || n.name)}</b>${n.business ? esc(n.name) + "<br>" : ""}` +
    `${esc(KIND_LABEL[n.kind])} · ${esc(domainById.get(n.domain)?.name)}` +
    (n.kind !== "datastore" ? `<br>${fmt(n.loc)} lines` : "") + r);
}
// A click selects; a drag turns the camera and does not select.
let down = null;
renderer.domElement.addEventListener("pointerdown", (ev) => { down = [ev.clientX, ev.clientY]; });
renderer.domElement.addEventListener("pointerup", (ev) => {
  if (!down || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 4) return;
  const h = pick(ev);
  select(h ? (h.node || h.item).id : null, { move: false });
});
// The level under the pointer: the district plate or the zone plate at the point where the ray meets y = 0. The
// plates are not meshes in the pick, so this uses the rectangles. It gives the path of the level, as chainOf.
const GROUND = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function pickLevel() {
  const p = ray.ray.intersectPlane(GROUND, new THREE.Vector3());
  if (!p) return [];
  const inside = (r, w, d) => Math.abs(p.x - r.x) <= w / 2 && Math.abs(p.z - r.z) <= d / 2;
  for (const r of plates.values()) if (inside(r, r.w, r.d)) return chainOf(r.id);
  for (const z of zoneById.values()) if (inside(z, z.w + 6, z.d + 6)) return [z.id];
  return [];
}
// A double-click on a block with code opens it in the Code Explorer, as before. A double-click on a plate goes one
// level below the level that holds both the current level and the plate. The two clicks before it select nothing
// on a plate, so they do not undo the drill-in.
renderer.domElement.addEventListener("dblclick", (ev) => {
  const h = pick(ev);
  if (h) { if (h.node?.hasCode) location.href = codeLink(h.node.id); return; }
  const hit = pickLevel(), here = chainOf(state.in);
  let k = 0;
  while (k < here.length && here[k] === hit[k]) k++;
  if (hit[k]) goIn(hit[k]);
});
// Escape goes up one level. The nav shell (common.js) also reads Escape, for its own menus; this does not stop it.
addEventListener("keydown", (e) => {
  const t = e.target;
  if (e.key !== "Escape" || e.defaultPrevented || /INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable || t.closest?.(".snav")) return;
  backOut();
});
document.getElementById("back-out").addEventListener("click", backOut);

// ---------------------------------------------------------------- controls

const dl = document.getElementById("node-list");
for (const n of nodes) dl.append(el("option", { value: n.id }, n.business ? `${n.business.businessName} · ${n.name}` : n.name));
for (const it of pItems) dl.append(el("option", { value: it.id }, `${it.name} · ${it.kind} · ${pZone.get(it.id).name}`));
document.getElementById("search").addEventListener("change", (e) => { if (known(e.target.value)) select(e.target.value); });

// The view panel (subnav-design.md): Display (colour and height) and Flow, at the left of the canvas. The stage
// resizes with it, and the ResizeObserver below fits the renderer.
const colourSel = document.getElementById("colour-by");
if (!sys.domains.some((d) => d.phase)) colourSel.querySelector('option[value="phase"]').remove();
const heightSel = document.getElementById("height-by");
const vp = viewPanel({ id: "city", tabs: [["display", "Display"], ["flow", "Flow"]] });
document.getElementById("bar").prepend(vp.button);
document.querySelector("main").prepend(vp.el);
const colourRow = vpRow("Colour by", colourSel, { stack: true }), heightRow = vpRow("Height by", heightSel, { stack: true });
// Show: one check box for each group, with the colour that the group has in the scene, so that it is also a key.
const showBoxes = new Map();
const showRow = ([gid, label, , colour]) => {
  const box = el("input", { type: "checkbox", checked: true, onchange: () => {
    if (box.checked) state.hide.delete(gid); else state.hide.add(gid);
    applyShow(); writeURL(); syncControls(); paint(); drawArcs(); markSelected(); renderPanel();
  } });
  showBoxes.set(gid, box);
  return vpRow([el("span", { class: "sw", style: `background:var(${colour})` }), label], box, { check: true });
};
vp.pane("display").append(...vpGroup("Display", colourRow, colourKey, heightRow),
  ...vpGroup("Show: zones", ...SHOW_ZONES.map(showRow)),
  ...vpGroup("Show: buildings in the GEN code city", ...SHOW_KINDS.map(showRow)),
  ...(SHOW_STATUS.length ? vpGroup("Show: integrations by status", ...SHOW_STATUS.map(showRow)) : []),
  el("p", { class: "vp-reset" }, el("button", { type: "button", class: "link", title: "Set the colour, the height, the flow and Show to the default",
    onclick: () => { Object.assign(state, { colour: "kind", height: "loc", hide: new Set() }); applyShow(); setFlow(""); } }, "Reset the display")));
// The Flow tab: the user journeys, the other use cases across the systems, then the business flows of the GEN code
// city, each in a group that folds. The user journeys are open at first, and the group of the open flow is always open.
// A row has a second line only where it tells the rows apart: "Pipeline map", the persona, or the journeys that a use
// case or a flow is part of. The tooltip has the rest. The details panel shows the steps of the open flow, and a chip
// in the toolbar clears it.
const flowGroupsOpen = new Set(["journeys"]);
function renderFlowPane() {
  const btn = (v, name, text, title) => {
    const on = state.flow === v;
    return el("button", { type: "button", class: on ? "vp-flow on" : "vp-flow", "aria-pressed": String(on), title, onclick: () => setFlow(on ? "" : v) },
      el("b", {}, name), text ? el("span", { class: "muted" }, text) : null);
  };
  const also = (f, text) => [text, journeyText(journeysOf(f))].filter(Boolean).join(" · ");
  // A journey row says who takes part: the customer, else the staff.
  const ucRow = ([u, i]) => btn(`u${i}`, u.name, isJourney(u) ? u.persona?.customer || u.persona?.officer || "" : also(u, u.inMap ? "Pipeline map" : ""),
    isJourney(u) ? (u.journeys?.length ? "A user journey of the Orders discovery" : "A business flow of the slice map") : u.inMap ? "Path of the pipeline map" : "Not in the pipeline map");
  const groups = [
    ["journeys", JOURNEY_PAGE ? "User journeys" : "Journeys", USE_CASES.map((u, i) => [u, i]).filter(([u]) => isJourney(u)).map(ucRow), (k) => USE_CASES[k] && isJourney(USE_CASES[k]),
      JOURNEY_PAGE ? el("p", { class: "vp-gsrc" }, "Confluence: ", el("a", { href: JOURNEY_PAGE.url, target: "_blank", rel: "noopener",
        title: "The User journeys page of the Orders discovery" }, `${JOURNEY_PAGE.title} ↗`)) : null],
    ["usecases", "Use cases", USE_CASES.map((u, i) => [u, i]).filter(([u]) => !isJourney(u)).map(ucRow), (k) => USE_CASES[k] && !isJourney(USE_CASES[k])],
    ["flows", "Business flows", sys.flows.map((f, i) => btn(String(i), f.name, also(f, f.persona), f.description)), null],
  ];
  const active = state.flow === "" ? null : state.flow.startsWith("u")
    ? groups.find(([, , , has]) => has && has(+state.flow.slice(1)))?.[0] : "flows";
  if (active) flowGroupsOpen.add(active);
  vp.pane("flow").replaceChildren(btn("", "None", "", "No highlight"), ...groups.filter(([, , rows]) => rows.length).map(([key, title, rows, , link]) =>
    el("details", { class: "vp-group", open: flowGroupsOpen.has(key), ontoggle: (e) => { if (e.target.open) flowGroupsOpen.add(key); else flowGroupsOpen.delete(key); } },
      el("summary", { title: { usecases: "Use cases across the systems", flows: "Business flows in the GEN code city" }[key] },
        el("span", { class: "vp-gt" }, title), el("span", { class: "vp-gn" }, fmt(rows.length))), link, rows)));
}
// The controls show the state: the selects, the dots and the badge, the Flow tab and the flow chip.
function syncControls() {
  colourSel.value = state.colour; heightSel.value = state.height;
  markChanged(colourRow, state.colour !== "kind"); markChanged(heightRow, state.height !== "loc");
  for (const [gid, box] of showBoxes) box.checked = !state.hide.has(gid);
  const hid = (list) => list.some(([gid]) => state.hide.has(gid));
  vp.count([state.colour !== "kind", state.height !== "loc", state.flow !== "",
    hid(SHOW_ZONES), hid(SHOW_KINDS), hid(SHOW_STATUS)].filter(Boolean).length);
  renderFlowPane();
  const f = useCase() || bizFlow();
  // A long name is cut, so that the toolbar stays one row. The tooltip has the full name.
  const short = f && f.name.length > 44 ? `${f.name.slice(0, 42).trimEnd()}…` : f?.name;
  document.getElementById("flow-chip").replaceChildren(...(f ? [tbChip(`Flow: ${short}`, ["✕", "Clear the flow", () => setFlow("")], f.name)] : []));
}
function setFlow(v) {
  state.flow = v;
  panelRule = null;
  if (state.flow !== "") state.selected = null;
  writeURL(); syncControls(); paint(); drawArcs(); markSelected(); renderPanel();
  if (useCase()) flyToStops(useCase().stops);
  else if (state.flow !== "") {
    const pts = bizFlow().steps.flatMap((s) => s.nodes).filter((id) => index.has(id)).map(top);
    if (pts.length) flyTo(pts.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(pts.length).setY(0), viewDist("city"));
  }
}
colourSel.addEventListener("change", () => { state.colour = colourSel.value; writeURL(); syncControls(); paint(); });
heightSel.addEventListener("change", () => { state.height = heightSel.value; writeURL(); syncControls(); layoutBuildings(); drawArcs(); markSelected(); });
syncControls();
document.getElementById("fit").addEventListener("click", () => {
  if (useCase()) flyToStops(useCase().stops); else flyTo(VIEW[state.view].target, viewDist(state.view));
});
document.getElementById("help-slot").replaceChildren(infoIcon("Drag to turn. Right-drag to move. Wheel to zoom. Click a building. " +
  "Double-click a zone or a district to go in, or a block to open it in the Code Explorer. Escape goes up one level."));
document.getElementById("more-slot").replaceChildren(moreMenu([
  ["Open the 2D Structure view", "The checked 2D view of the same code",
    () => { location.href = `index.html?slice=${encodeURIComponent(slice)}&view=structure`; }],
  ["Copy a link to this view", "The link keeps the view, the level, the selection, the colour, the height and the flow",
    () => navigator.clipboard?.writeText(location.href)],
]));
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { paint(); drawArcs(); });
// Back and Forward: read the URL again, show it in the selects, and fly to the level (system.js does the same).
addEventListener("popstate", () => {
  readURL(); checkState();
  shell.setView(state.view); syncControls();
  applyShow(); paint(); drawArcs(); markSelected(); renderPanel();
  flyToState();
});

// ---------------------------------------------------------------- size and loop

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h);
  labels.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);
resize();
controls.target.copy(VIEW[state.view].target);
camera.position.copy(VIEW[state.view].target).addScaledVector(VIEW_DIR, viewDist(state.view));

applyShow(); paint(); drawArcs(); markSelected(); renderPanel();
if (state.selected || state.in || useCase()) flyToState();

renderer.setAnimationLoop((t) => {
  if (fly) {
    const k = Math.min(1, (performance.now() - fly.t0) / 600), e = k * (2 - k);
    controls.target.lerpVectors(fly.fromT, fly.toT, e);
    camera.position.lerpVectors(fly.fromC, fly.toC, e);
    if (k === 1) fly = null;
  }
  if (flowPath) {
    const at = flowPath.getPointAt((t / 6000) % 1);
    pulse.position.copy(at);
    walker.position.copy(at);
    walker.position.y += Math.abs(Math.sin(t / 160)) * 0.9;   // the person hops from stop to stop
  }
  for (const [i, r] of bridgeRuns.entries()) r.dot.position.copy(r.curve.getPointAt(((t / 3000) + i * 0.25) % 1));
  hover();
  controls.update();
  for (const tag of districtTags) tag.visible = zoneShown(tag.userData.zone) && camera.position.distanceTo(tag.position) < NEAR;
  for (const g of people.children) for (const tag of g.children) if (tag.userData.near) tag.visible = camera.position.distanceTo(g.position) < NEAR * 0.6;
  renderer.render(scene, camera);
  labels.render(scene, camera);
  declutter(t);
});
