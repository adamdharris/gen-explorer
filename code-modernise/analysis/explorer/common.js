// Shared helpers for the SAMPLE explorer prototype. d3 is loaded as a global from vendor/.

export const css = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();

export const KIND_LABEL = { module: "Action block", screen: "Screen (procedure step)", job: "Batch job", datastore: "Data store (entity type)" };
export const KIND_VAR = { module: "--series-1", screen: "--series-2", job: "--series-3", datastore: "--neutral" };
export const EDGE_LABEL = { call: "Calls", read: "Reads", write: "Writes", dispatch: "Dispatch (client layer to the legacy system)", view: "Uses through a view" };
export const EDGE_VAR = { call: "--series-1", read: "--series-3", write: "--series-2", dispatch: "--neutral", view: "--series-4" };
export const CATEGORIES = ["Validation", "Policy", "Lifecycle", "Calculation"];
export const CATEGORY_VAR = { Validation: "--series-1", Policy: "--series-2", Lifecycle: "--series-3", Calculation: "--series-4" };
export const SEQ = ["--seq-100", "--seq-200", "--seq-300", "--seq-400", "--seq-500", "--seq-600", "--seq-700"];

// Source pills (business-descriptions-plan.md section 7.3). One origin pill for each text, and a review
// pill for AI text. Words carry the meaning; the pills are neutral outlines, never status colours.
const PILL_TITLE = {
  "Designer text": "Quoted from the CA Gen encyclopaedia, as the designers wrote it.",
  "Code comment": "Quoted from a NOTE statement in the code. No AI. It can be out of date.",
  "AI summary": "AI wrote this from the code and the analysis. It passed the automatic checks: every name and number occurs in its inputs.",
  "AI extracted": "AI agents extracted this rule card from the code. A referee agent checked each citation.",
  "Pattern match": "Tagged by a text pattern, not by AI and not by a person.",
  "Not legal advice": "An AI judge linked this provision to the rule. It is not a legal interpretation. A legal officer or the SME group must confirm it.",
  "AI linked": "A full-text search found this knowledge base answer. An AI judge linked it to the rule, and a second AI pass (the critic) checked the link. The script checked that the quote is in the answer. No SME has checked the link.",
  "Not reviewed": "No SME has reviewed this text yet.",
  "Out of date": "The inputs of this text changed after it was written. Write it again or review it.",
};
export function pill(label, title) {
  const icon = label.startsWith("SME confirmed") ? "✓ " : label === "Out of date" ? "! " : "";
  const review = label === "Not reviewed" || label === "Out of date" || label.startsWith("SME");
  return el("span", { class: review ? "pill review" : "pill", title: title || PILL_TITLE[label] || label }, icon + label);
}
// The vote chips of a link: "2 of 3 judges" when the third judge settled it, "One judge sees a conflict" when a
// single conflicts vote keeps the link, and "AI judges disagree" when the link is not settled.
export function voteChips(x) {
  return [x.agreed === false ? el("span", { class: "chip" }, x.votes === "no majority" ? "AI judges disagree: no majority" : "AI judges disagree") : null,
    x.agreed !== false && x.votes ? el("span", { class: "chip", title: "The first two judges differed. The third judge (change impact) settled it." }, `${x.votes} judges`) : null,
    x.conflictMinority ? el("span", { class: "chip", title: "One judge sees a conflict. The other judges do not. An SME must decide." }, "One judge sees a conflict") : null];
}
// How a knowledge base answer relates to a rule card (the link pass).
export const KB_RELATION = { supports: "Supports the rule", conflicts: "May conflict with the rule", context: "Context only" };
// The SME verdict of a rule card, in the words of record_reviews.py: "Right", "Wrong, or not wanted", "Not sure".
// The data holds only the verdict word, so a tooltip says what the entry says and never claims an approval.
const VERDICT = { confirmed: "SME: right", wrong: "SME: wrong", discuss: "SME: not sure" };
const VERDICT_WORDS = { confirmed: "right", wrong: "wrong, or not wanted", discuss: "not sure" };
export const REVIEW_PROVENANCE_NOTE = "This page cannot show who made the review entry, or when.";
// Scoped wording for relationships that AI linked (knowledge base answers, legislation, other rule links).
export const LINK_STATUS_NOTE = "AI-linked. No SME has reviewed these links.";
export function reviewTitle(verdict) {
  if (!verdict) return PILL_TITLE["Not reviewed"];
  const t = `An SME review entry says: ${VERDICT_WORDS[verdict] || verdict}.`;
  return `${t}${verdict === "confirmed" ? "" : " This is not an approval."} ${REVIEW_PROVENANCE_NOTE}`;
}
export function reviewPill(verdict, note) {
  if (!verdict) return pill("Not reviewed");
  return pill(VERDICT[verdict] || `SME: ${verdict}`, note ? `${reviewTitle(verdict)} Note: ${note}` : reviewTitle(verdict));
}
// Pills for a business record: its origin, then its review state, then "Out of date" when it applies.
export function businessPills(b) {
  if (!b) return [];
  const review = b.review && b.review !== "Not reviewed" ? `SME ${b.review.replace(/^SME /, "")}` : "Not reviewed";
  return [pill(b.origin || "AI summary"), pill(review, b.reviewNote || undefined), b.stale ? pill("Out of date") : null];
}
// The result of the read-only comparison with OpenGrok PROD (compare_production.py). Line 1, the export
// header, is left out of the comparison. `checked` is the date of the check.
export function productionLabel(p) {
  if (!p) return "Production not checked";
  if (p.status === "same") return "Same as production";
  if (p.status === "same-except-zzz") return "Same as production except zzz_ calls";
  if (p.status === "differs") return `Differs from production: ${p.changed ?? p.changedLines} line${(p.changed ?? p.changedLines) === 1 ? "" : "s"}`;
  if (p.status === "missing") return "Not in production";
  return "Production check failed";
}
export function productionPill(p, checked) {
  const when = checked ? ` Checked in OpenGrok PROD on ${checked}.` : "";
  const zzz = p?.zzz ?? p?.zzzLines;
  const title = !p ? "No comparison with production has run for this block."
    : p.status === "same" ? `Every line but the export header is the same as in production.${when}`
    : p.status === "same-except-zzz" ? `${zzz} ${zzz === 1 ? "line differs" : "lines differ"} only by a zzz_ prefix on a name in development, for example zzz_so_get_ab_name and so_get_ab_name in production.${when}`
    : p.status === "differs" ? `${p.changed ?? p.changedLines} ${(p.changed ?? p.changedLines) === 1 ? "line differs" : "lines differ"} from production${zzz ? `, and ${zzz} more differ only by a zzz_ prefix` : ""}.${when}`
    : p.status === "missing" ? `OpenGrok PROD has no file ${p.prodFile || "for this block"}.${when}`
    : `The check failed: ${p.detail || "no detail"}.${when}`;
  return pill(productionLabel(p), title);
}

// The origin of the technical description: describe_nodes.py text is AI; describe_from_notes.py quotes a comment.
export const techOrigin = (src) => (src === "checked" ? "AI summary" : src === "notes" ? "Code comment" : null);
export const AI_FOOTER = "AI wrote parts of this content from the code. Check it before you use it for a decision.";

export const DESC_SOURCE = {
  checked: "Written from the code and checked: every name and number occurs in the source (describe_nodes.py).",
  notes: "Inferred from the developer notes in the code. Not confirmed by an SME (describe_from_notes.py).",
};

// "no-cache" makes the browser ask the server whether a data file changed, so a new build shows at the next load.
// A failure throws an Error with `url`, `status` (the HTTP status, 0 when there was no response) and `kind`:
// "missing" (404), "server" (any other HTTP error), "network" (no response) or "invalid" (the file is not JSON).
export async function loadJSON(url) {
  const fail = (kind, status, msg) => Object.assign(new Error(`${url}: ${msg}`), { url, kind, status });
  let r;
  try { r = await fetch(url, { cache: "no-cache" }); } catch (e) { throw fail("network", 0, `network error (${e.message})`); }
  if (!r.ok) throw fail(r.status === 404 ? "missing" : "server", r.status, `HTTP ${r.status}`);
  try { return await r.json(); } catch (e) { throw fail("invalid", r.status, `invalid JSON (${e.message})`); }
}

// A loading, empty or failure message in place of content. `kind` is "loading" (role=status, aria-busy), "empty"
// (role=status), "missing" or "error" (role=alert). `actions` are nodes or [text, onclick, title] for buttons.
export function stateBlock({ kind = "empty", title, detail, actions = [] } = {}) {
  const alert = kind === "missing" || kind === "error";
  return el("div", { class: `state state-${kind}`, role: alert ? "alert" : "status", "aria-busy": kind === "loading" ? "true" : null },
    title ? el("p", { class: "state-title" }, title) : null,
    detail ? el("p", { class: "state-detail" }, detail) : null,
    actions.length ? el("div", { class: "state-actions" }, actions.map((a) => (a instanceof Node ? a
      : el("button", { type: "button", class: "tb-btn", title: a[2], onclick: a[1] }, a[0])))) : null);
}
// The state block for an error of loadJSON(). `what` names the data ("the rules index"); `retry` adds "Try again".
export function errorState(err, { what = "the data", retry, actions = [] } = {}) {
  const file = err?.url ? ` (${err.url})` : "", What = `${what[0]?.toUpperCase() || ""}${what.slice(1)}`;
  const [kind, title, detail] = {
    missing: ["missing", `${What} is not in this build`, `The data file is not on the server${file}. It may not be built for this slice.`],
    server: ["error", `The server could not send ${what}`, `HTTP ${err?.status}${file}. Try again. If it fails again, tell the explorer maintainer.`],
    network: ["error", "Could not reach the server", `Check that the explorer server is running and the network is up, then try again${file}.`],
    invalid: ["error", `${What} is damaged`, `The data file is not valid JSON${file}. Build it again.`],
  }[err?.kind] || ["error", `Could not show ${what}`, String(err?.message || err || "Unknown error")];
  return stateBlock({ kind, title, detail, actions: [...(retry && kind === "error" ? [["Try again", retry]] : []), ...actions] });
}

// Focus return for a panel or overlay. Call it when the panel opens; call the result when it closes. The result
// focuses the element that had the focus at the open if it is still on the page and visible, else `fallback`
// (given tabindex=-1 if it cannot take the focus).
export function rememberFocus() {
  const prev = document.activeElement;
  return (fallback) => {
    const t = prev && prev !== document.body && prev.isConnected && prev.getClientRects().length ? prev : fallback;
    if (!t) return;
    if (t.tabIndex < 0 && !t.hasAttribute("tabindex")) t.setAttribute("tabindex", "-1");
    t.focus();
  };
}

// Keyboard for a tablist (WAI-ARIA tabs, automatic activation). `list` is a role=tablist element. Its tabs are
// role=tab elements that select themselves on click and set aria-selected="true" when selected. Left and Right
// (Up and Down with aria-orientation=vertical) wrap; Home and End go to the ends. Each moves the focus and calls
// .click() on the new tab. Only the selected tab (else the first) has tabindex=0; the others have -1. This follows
// aria-selected and added tabs by itself. Apply it once to each tablist element; a new element needs a new call.
export function tablistKeys(list) {
  const tabs = () => [...list.querySelectorAll('[role="tab"]')].filter((t) => !t.disabled && !t.hidden && t.closest('[role="tablist"]') === list);
  const sync = () => {
    const ts = tabs(), sel = ts.find((t) => t.getAttribute("aria-selected") === "true") || ts[0];
    for (const t of ts) if (t.tabIndex !== (t === sel ? 0 : -1)) t.tabIndex = t === sel ? 0 : -1;
  };
  list.addEventListener("keydown", (e) => {
    const ts = tabs(), i = ts.indexOf(e.target.closest('[role="tab"]'));
    if (i < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    const v = list.getAttribute("aria-orientation") === "vertical";
    const j = { [v ? "ArrowDown" : "ArrowRight"]: i + 1, [v ? "ArrowUp" : "ArrowLeft"]: i - 1, Home: 0, End: ts.length - 1 }[e.key];
    if (j === undefined) return;
    e.preventDefault();
    const t = ts[(j + ts.length) % ts.length];
    t.focus(); t.click(); sync();
  });
  new MutationObserver(sync).observe(list, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-selected", "hidden", "disabled"] });
  sync();
  return { sync };
}

export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === undefined || c === null || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

export function tooltip() {
  const t = el("div", { class: "tooltip", role: "tooltip" });
  document.body.append(t);
  return {
    show(ev, html) {
      t.innerHTML = html;
      t.style.display = "block";
      const pad = 14, w = t.offsetWidth, h = t.offsetHeight;
      let x = ev.clientX + pad, y = ev.clientY + pad;
      if (x + w > innerWidth - 8) x = ev.clientX - w - pad;
      if (y + h > innerHeight - 8) y = ev.clientY - h - pad;
      t.style.left = `${x}px`; t.style.top = `${y}px`;
    },
    hide() { t.style.display = "none"; },
  };
}

// Text measure for labels, so that a label never runs into its neighbour. Same face as the CSS.
const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
const ctx2d = document.createElement("canvas").getContext("2d");
export function textWidth(s, size = 11, weight = 400) {
  ctx2d.font = `${weight} ${size}px ${FONT}`;
  return ctx2d.measureText(String(s)).width;
}
// The longest start of s that fits in max pixels, with "…". Empty if fewer than 3 characters fit.
export function fitText(s, max, size = 11, weight = 400) {
  s = String(s);
  if (textWidth(s, size, weight) <= max) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (textWidth(`${s.slice(0, m)}…`, size, weight) <= max) lo = m; else hi = m - 1;
  }
  return lo >= 3 ? `${s.slice(0, lo)}…` : "";
}

// Slices: data/slices.json lists them (slices.py); the page keeps the choice in ?slice= and in local storage.
// `has(part)` says if the slice has data for a part of the explorer (the "has" map of slices.py, for example
// "legislation" or "city"). A page asks it before it loads an optional file, so that it never asks for a file that the
// slice does not have. With no "has" map (an older slices.json), it says true and the page finds out from the load.
export async function pickSlice() {
  const { slices } = await loadJSON("data/slices.json");
  let id = new URLSearchParams(location.search).get("slice") || localStorage.getItem("explorer.slice");
  if (!slices.some((s) => s.id === id)) id = slices[0].id;
  localStorage.setItem("explorer.slice", id);
  const info = slices.find((s) => s.id === id);
  return { slices, slice: id, info, has: (part) => sliceHas(info, part) };
}
// A list of parts is any of them (the life cycle page shows a procedure life cycle or journeys).
export const sliceHas = (info, part) => !info?.has || [part].flat().some((p) => !!info.has[p]);
// pickSlice() and the system.json of the slice.
export async function loadSlice() {
  const picked = await pickSlice();
  return { ...picked, sys: await loadJSON(`data/${picked.slice}/system.json`) };
}

// ---------------------------------------------------------------- side nav (nav-shell-design.md)
// The pages of the explorer, in groups. Every page builds its nav from this list, so the links cannot drift.
// `views` are the sub-views of a page: they show under the page when it is open. `needs` is the part of the "has" map
// (slices.py) that the page shows: the nav marks the page "no data" for a slice that does not have it.
export const NAV = [
  { group: "Learn", pages: [
    { id: "learn", label: "Docs and learning", href: "home.html", icon: "learn" },
  ] },
  { group: "Code", pages: [
    { id: "system", label: "System Explorer", href: "index.html", icon: "system",
      views: [["structure", "Structure"], ["dependencies", "Dependencies"], ["data", "Data use"], ["table", "Table"], ["knowledge", "Knowledge"]] },
    { id: "code", label: "Code Explorer", href: "code.html", icon: "code",
      views: [["logic", "Logic and conditions"], ["usage", "Action block usage"], ["reach", "Who reaches this block"], ["graph", "Graph"], ["entities", "Entity usage"], ["comments", "Developer comments"], ["rules", "Business rules"]] },
    { id: "erd", label: "ERD", href: "erd.html", icon: "erd", needs: "erd" },
    { id: "city", label: "System city (3D spike)", href: "system-city.html", icon: "city", needs: "city",
      views: [["platform", "Whole platform"], ["city", "GEN code city"], ["integrations", "Integrations"], ["knowledge", "Legislation and rules"], ["kbase", "knowledge base answers"], ["lifecycle", "Life cycle"]] },
  ] },
  { group: "Rules", pages: [
    { id: "rules", label: "Rules", href: "rules.html", icon: "rules", needs: "rules" },
    { id: "legislation", label: "Legislation", href: "legislation.html", icon: "legislation", needs: "legislation" },
  ] },
  { group: "Process", pages: [
    { id: "lifecycle", label: "Life cycle", href: "lifecycle.html", icon: "lifecycle", needs: ["lifecycle", "journeys"], views: [["board", "Life cycle"], ["map", "Process map"]] },
    { id: "decisions", label: "Decision review", href: "decisions.html", icon: "decisions", needs: "decisions", views: [["deck", "Review deck"], ["blind", "Blind sample"]] },
  ] },
];
const ICON = {
  panel: '<rect x="2" y="2.5" width="12" height="11" rx="2.5"/><path d="M6.5 2.5v11"/>',
  system: '<circle cx="8" cy="8" r="5.5"/><circle cx="6.5" cy="7" r="1.6"/><circle cx="10" cy="9.5" r="1.3"/>',
  code: '<path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5"/>',
  erd: '<rect x="1.5" y="2.5" width="5" height="4" rx="1"/><rect x="9.5" y="9.5" width="5" height="4" rx="1"/><path d="M6.5 4.5h2.5v7h.5"/>',
  city: '<path d="M1.5 14h13M3 14V7h3v7M7 14V3h3v11M11 14V9h2.5v5"/>',
  rules: '<path d="M3 4h10M3 8h10M3 12h6"/>',
  legislation: '<path d="M8 2v12M4 14h8M3 5h10M3 5l-1.5 4h3zM13 5l-1.5 4h3z"/>',
  lifecycle: '<circle cx="3" cy="8" r="1.5"/><circle cx="13" cy="8" r="1.5"/><path d="M4.5 8h7M9.5 6l2 2-2 2"/>',
  decisions: '<path d="M8 1.5 14.5 8 8 14.5 1.5 8z"/><path d="M5.5 8.2 7.3 10l3.2-3.6"/>',
  learn: '<path d="M2 3.5h4.5a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 0-1.5-1.5H2zM14 3.5H9.5A1.5 1.5 0 0 0 8 5v8.5A1.5 1.5 0 0 1 9.5 12H14z"/>',
};
const icon = (k) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("class", "i"); s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("aria-hidden", "true");
  s.innerHTML = ICON[k];
  return s;
};
// The short code of a slice for the collapsed nav: the text in brackets at the end of the title, for example "RG".
const sliceCode = (s) => s.title.match(/\(([^)]+)\)\s*$/)?.[1] || s.id.slice(0, 2).toUpperCase();
const builtText = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(+d) ? iso : d.toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
};
const NAV_KEY = "explorer.nav";
const NARROW = matchMedia("(max-width: 1099px)");

// Fill the empty <nav class="snav"> of the page. `page` is the NAV page ID and `view` the open sub-view. `links`
// replaces the link of a page, for example the System Explorer link of the Code Explorer selects the open block.
// `onView(id)` runs when the user picks a sub-view. `pills`, `trust` and `built` fill the foot; `foot()` sets them later.
// The nav collapses to icons with the panel button or the [ key, and the choice is kept in local storage. Below a
// window width of 1100 px it collapses too, but the stored choice does not change: then the button opens it over the page.
export function navShell({ page, slices, slice, view, onView, links = {}, hide = [], pills = [], trust = "", built = "" }) {
  const nav = document.querySelector("nav.snav");
  const body = document.body;
  const q = (id) => `?slice=${encodeURIComponent(id)}`;
  const tog = el("button", { type: "button", class: "tog", "aria-controls": "snav-body" }, icon("panel"));
  const cur = slices.find((s) => s.id === slice) || slices[0];
  const sel = el("select", { "aria-label": "Slice", title: "Slice" }, slices.map((s) =>
    el("option", { value: s.id, selected: s.id === slice ? true : null, title: `${fmt(s.blocks)} blocks` }, s.title)));
  const here = NAV.flatMap((g) => g.pages).find((p) => p.id === page);
  sel.addEventListener("change", () => { location.href = here.href + q(sel.value); });

  const subs = new Map();
  let fly = null, flyFrom = null;
  const closeFly = () => { fly?.classList.remove("fly"); fly = null; };
  const groups = NAV.map((g) => [
    el("div", { class: "snav-sec" }, g.group),
    g.pages.map((p) => {
      const on = p.id === page;
      const none = p.needs && !sliceHas(cur, p.needs);
      const a = el("a", { href: links[p.id] || p.href + q(slice), class: none ? "nodata" : null, "aria-current": on ? "page" : null,
        title: none ? `${p.label}: no data for ${cur.title} yet` : p.label },
        icon(p.icon), el("span", {}, p.label, none ? el("small", {}, " · no data") : null));
      if (!on || !p.views) return a;
      const list = el("div", { class: "snav-subs", role: "group", "aria-label": `${p.label} views` }, p.views.map(([id, label]) => {
        const b = el("button", { type: "button", class: "sub", "data-view": id, hidden: hide.includes(id) ? true : null,
          onclick: () => { closeFly(); onView?.(id); } }, label);
        subs.set(id, b);
        return b;
      }));
      // Collapsed, the page icon opens the sub-views as a flyout beside it.
      a.addEventListener("click", (e) => {
        if (!body.classList.contains("nav-mini")) return;
        e.preventDefault();
        if (fly) { closeFly(); return; }
        const r = a.getBoundingClientRect();
        list.style.top = `${r.top}px`; list.style.left = `${r.right + 6}px`;
        list.classList.add("fly"); fly = list; flyFrom = a;
      });
      return [a, list];
    }),
  ]);
  const pillSlot = el("div", { class: "pills" });
  const builtSlot = el("span", { class: "txt" });
  const info = el("span", { class: "mini-i", tabindex: "0" }, "i");
  nav.id = "snav";
  nav.setAttribute("aria-label", "Explorer pages");
  nav.replaceChildren(
    el("div", { class: "snav-head" }, tog, el("a", { class: "snav-brand", href: "home.html" + q(slice), title: "Docs and learning" }, el("strong", {}, "CA Gen explorer"))),
    el("div", { class: "snav-slice" }, sel, el("div", { class: "chip", title: `Slice: ${cur.title}. Expand the navigation to change it.` }, sliceCode(cur))),
    el("div", { class: "snav-body", id: "snav-body" }, groups),
    el("div", { class: "snav-foot" }, pillSlot, builtSlot, info));

  // Collapsed or not: the stored choice, but always collapsed in a narrow window unless the user opens it there.
  let over = false, restoreOver = null;
  const apply = () => {
    const mini = NARROW.matches ? !over : localStorage.getItem(NAV_KEY) === "mini";
    body.classList.toggle("nav-mini", mini);
    body.classList.toggle("nav-over", NARROW.matches && over);
    tog.setAttribute("aria-expanded", String(!mini));
    tog.title = `${mini ? "Expand" : "Collapse"} the navigation ([)`;
    tog.setAttribute("aria-label", mini ? "Expand the navigation" : "Collapse the navigation");
    closeFly();
  };
  const toggle = () => {
    if (NARROW.matches) { over = !over; restoreOver = over ? rememberFocus() : null; }
    else localStorage.setItem(NAV_KEY, body.classList.contains("nav-mini") ? "full" : "mini");
    apply();
  };
  tog.addEventListener("click", toggle);
  NARROW.addEventListener("change", () => { over = false; apply(); });
  addEventListener("keydown", (e) => {
    const t = e.target;
    if (e.key === "Escape") {
      // The focus goes back to the page icon of the flyout, or to the control that opened the nav over the page.
      if (fly) { const inFly = fly.contains(document.activeElement); closeFly(); if (inFly) flyFrom?.focus(); }
      if (over) { const inNav = nav.contains(document.activeElement); over = false; apply(); if (inNav) restoreOver?.(tog); }
    }
    if (e.key !== "[" || e.ctrlKey || e.altKey || e.metaKey || /INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable) return;
    e.preventDefault(); toggle();
  });
  document.addEventListener("click", (e) => {
    if (fly && !nav.contains(e.target)) closeFly();
    if (over && !nav.contains(e.target)) { over = false; apply(); }
  });
  apply();

  const api = {
    setView(id) { for (const [k, b] of subs) b.setAttribute("aria-current", String(k === id)); },
    // A sub-view that cannot open: greyed, with the reason as its tooltip.
    disable(id, why) { const b = subs.get(id); if (b) { b.disabled = true; b.title = why; } },
    foot({ pills: p = [], trust: t = "", built: d = "" } = {}) {
      pillSlot.replaceChildren(...p.filter(Boolean));
      pillSlot.title = t;
      builtSlot.textContent = d ? `Data built ${builtText(d)}` : "";
      const words = [...p.filter(Boolean).map((x) => x.textContent), t, builtSlot.textContent].filter(Boolean);
      info.title = words.map((w) => (/[.!?]$/.test(w) ? w : `${w}.`)).join(" ");
      info.hidden = !words.length;
    },
  };
  api.setView(view);
  api.foot({ pills, trust, built });
  return api;
}

// Zoom and pan for one diagram: mouse wheel, drag, and the − / + / Fit buttons that this returns.
// By default the transform goes on `g`. A view that redraws itself at each zoom (to keep its text a
// constant size) passes `apply: false` and handles `onZoom`. `fitTransform` replaces the measured fit.
// `labelPx` is the smallest font of a diagram that scales with the zoom: when it would be less than
// 6 px on screen, the labels hide (they cannot be read, and tiny glyphs can touch). Tooltips stay.
// `wheelPans` (for list-like diagrams): the wheel moves the view, Shift + wheel moves it sideways, and
// Ctrl + wheel zooms.
export function zoomable(svgSel, g, { min = 0.1, max = 16, apply = true, onZoom, fitTransform, pad = 16, labelPx, wheelPans = false } = {}) {
  const hint = el("span", { class: "zoom-hint muted", style: "display:none" }, "Zoom in to read the labels");
  const zoom = d3.zoom().scaleExtent([min, max]).on("zoom", (ev) => {
    if (apply) g.attr("transform", ev.transform);
    if (labelPx) {
      const tiny = ev.transform.k * labelPx < 6;
      svgSel.classed("zoom-tiny", tiny);
      hint.style.display = tiny ? "" : "none";
    }
    onZoom?.(ev.transform, ev);
  });
  if (wheelPans) {
    zoom.filter((ev) => (ev.type === "wheel" ? ev.ctrlKey : !ev.ctrlKey && !ev.button));
    // d3 multiplies the step by 10 when Ctrl is held. Here Ctrl is the normal way to zoom, so use one step size.
    zoom.wheelDelta((ev) => -ev.deltaY * (ev.deltaMode === 1 ? 0.05 : ev.deltaMode ? 1 : 0.002));
  }
  svgSel.call(zoom).on("dblclick.zoom", null);
  if (wheelPans) {
    svgSel.on("wheel.pan", (ev) => {
      if (ev.ctrlKey) return;
      ev.preventDefault();
      const k = d3.zoomTransform(svgSel.node()).k;
      const dx = ev.shiftKey && !ev.deltaX ? ev.deltaY : ev.deltaX, dy = ev.shiftKey ? 0 : ev.deltaY;
      svgSel.call(zoom.translateBy, -dx / k, -dy / k);
    });
  }
  const frame = () => {
    const vb = svgSel.node().viewBox.baseVal, r = svgSel.node().getBoundingClientRect();
    return vb && vb.width ? { x: vb.x, y: vb.y, w: vb.width, h: vb.height } : { x: 0, y: 0, w: r.width, h: r.height };
  };
  const fitted = () => {
    if (fitTransform) return fitTransform();
    const b = g.node().getBBox(), f = frame();
    if (!b.width || !b.height) return d3.zoomIdentity;
    const k = Math.max(min, Math.min(max, (f.w - 2 * pad) / b.width, (f.h - 2 * pad) / b.height));
    return d3.zoomIdentity.translate(f.x + f.w / 2 - k * (b.x + b.width / 2), f.y + f.h / 2 - k * (b.y + b.height / 2)).scale(k);
  };
  const api = {
    zoom,
    set(t, ms = 0) { (ms ? svgSel.transition().duration(ms) : svgSel).call(zoom.transform, t); },
    fit(ms = 450) { api.set(fitted(), ms); },
    by(f) { svgSel.transition().duration(200).call(zoom.scaleBy, f); },
  };
  api.controls = el("span", { class: "zoom-ctl", role: "group", "aria-label": "Zoom" },
    el("button", { type: "button", title: "Zoom out", "aria-label": "Zoom out", onclick: () => api.by(1 / 1.5) }, "−"),
    el("button", { type: "button", title: "Zoom in", "aria-label": "Zoom in", onclick: () => api.by(1.5) }, "+"),
    el("button", { type: "button", title: "Fit the whole diagram in the frame", onclick: () => api.fit() }, "Fit"));
  api.controls = el("span", { class: "zoom-wrap" }, api.controls, " ", hint);
  return api;
}

export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const fmt = (n) => (n === null || n === undefined ? "–" : d3.format(",")(n));

// On the dark surface the ramp runs dark to light, so that more is always further from the surface.
const isDark = () => document.documentElement.dataset.theme === "dark" ||
  (document.documentElement.dataset.theme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
const seqSteps = () => (isDark() ? [...SEQ].reverse() : SEQ);

// A sequential colour for a magnitude, on the one-hue blue ramp. Zero stays the surface-2 tone.
export function seqColour(max) {
  const steps = seqSteps().map(css);
  return (v) => {
    if (!v) return css("--surface-2");
    const i = Math.min(steps.length - 1, Math.floor((Math.sqrt(v) / Math.sqrt(max || 1)) * (steps.length - 1) + 0.0001));
    return steps[Math.max(1, i)];
  };
}

export function legendSwatches(items) {
  return el("div", { class: "legend" }, items.map(([label, colour]) =>
    el("span", {}, el("span", { class: "sw", style: `background:${colour}` }), label)));
}

export function legendRamp(label, lo, hi) {
  return el("div", { class: "legend" }, el("span", {}, label, " ", lo,
    el("span", { class: "ramp" }, seqSteps().slice(1).map((v) => el("i", { style: `background:${css(v)}` }))), hi));
}

// A section of a details panel that folds (explorer.css .fold): a chevron, the title, a short note, and the count at
// the right, so that long text stays short until it is asked for. `open` is a Set of the keys of the open sections,
// which the page keeps, so a new render keeps them. A section with nothing in it is a dashed row with the reason, so
// that a gap is still easy to see. A count of true is a section with no count (one block of text). Every details
// panel uses it, with the panel parts below.
export function fold(key, title, count, body, { sub = "", empty = "", open } = {}) {
  if (!count) return el("div", { class: "fold empty" }, el("div", { class: "fold-head" }, title, el("span", { class: "vp-gn" }, "0")),
    empty ? el("div", { class: "fold-why" }, empty) : null);
  return el("details", { class: "fold", open: open?.has(key) ? "" : null, ontoggle: (e) => { if (!open) return; if (e.target.open) open.add(key); else open.delete(key); } },
    el("summary", {}, el("span", { class: "fold-title" }, title, sub ? el("span", { class: "fold-sub" }, ` · ${sub}`) : null),
      count === true ? null : el("span", { class: "vp-gn" }, fmt(count))),
    el("div", { class: "fold-body" }, body));
}

// The standard parts of a details panel (explorer.css .ph, .facts, .panel-links, .panel-foot). Every page builds its
// right panel from these and fold(), so the panels look and read the same: a head, the key facts, the sections that
// fold, the links out, and the source line at the foot.
// panelHead: the kind of item in small type, the title, the code name under a business name, a one-line summary,
// the chips and pills in one row, a note in a bar (`tone` "warn", or "info" for a plain status) and a hint (what to do next, muted).
// Empty parts are left out.
export function panelHead({ kind, title, code, summary, chips = [], note, tone = "warn", hint, back } = {}) {
  const row = [chips].flat(Infinity).filter(Boolean);
  return el("header", { class: "ph" },
    back || null,
    kind ? el("div", { class: "ph-kind" }, kind) : null,
    el("h2", { tabindex: "-1" }, title),
    code ? el("div", { class: "ph-code" }, code) : null,
    summary ? el("p", { class: "ph-sum" }, summary) : null,
    row.length ? el("div", { class: "ph-chips" }, row) : null,
    note ? el("div", { class: `ph-note ${tone}` }, note) : null,
    hint ? el("p", { class: "ph-hint" }, hint) : null);
}
// A "Back to …" link above the head.
export const panelBack = (label, onclick) => el("button", { class: "link ph-back", onclick }, label);
// The key facts of an item as a grid of term and value. `rows` are [term, value]; a row with no value is left out.
export function facts(rows) {
  const keep = rows.filter((r) => r && r[1] !== undefined && r[1] !== null && r[1] !== "" && r[1] !== false);
  return keep.length ? el("dl", { class: "kv facts" }, keep.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])) : null;
}
// A heading for a group of sections (uppercase, muted), with an optional note under it.
export const panelGroup = (title, note) => [el("h3", { class: "fold-h" }, title), note ? el("p", { class: "secondary ph-gnote" }, note) : null];
// The links out of the panel (to other pages), in one row with dots between them.
export function panelLinks(...links) {
  const ls = links.flat(Infinity).filter(Boolean);
  return ls.length ? el("p", { class: "panel-links" }, ls.flatMap((a, i) => (i ? [" · ", a] : [a]))) : null;
}
// The source and the build date, at the foot of the panel.
export const panelFoot = (...text) => (text.flat().filter(Boolean).length ? el("p", { class: "provenance panel-foot" }, text) : null);
// A list of named items in a section: [label node, the note at the right (a count or a kind)].
export const itemList = (items, cls = "links") => el("ul", { class: cls }, items.map(([a, n, sub]) =>
  el("li", {}, a, n !== undefined && n !== null && n !== "" ? el("span", { class: "n" }, n) : null, sub ? el("div", { class: "muted li-sub" }, sub) : null)));

// Given, When and Then of a rule card, one clause on each row. Each extra sentence of Then gets an "And" row, so the
// card reads as a rule. Used by the Rules, Legislation and Code Explorer pages (the .gwt styles are in explorer.css).
export function ruleClauses(c) {
  const sentences = (t) => String(t || "").split(/(?<=[.!?])\s+(?=[A-Z(])/).map((x) => x.trim()).filter(Boolean);
  const then = sentences(c.then);
  const rows = [["Given", c.given], ["When", c.when], ["Then", then[0] || ""], ...then.slice(1).map((x) => ["And", x])]
    .filter(([, v]) => v);
  return el("div", { class: "gwt" }, rows.flatMap(([k, v]) => [el("span", { class: "gwt-k" }, k), el("span", {}, v)]));
}

// One rule card of rules_index.json in a details panel, in the layout of the step panel of the Life cycle page: the
// type and the numbers, the ID and the name, the legal basis of a code rule, Plain English, Given/When/Then, the quote,
// the SME question, the block or the source, and the linked rules. `byId` has the cards of rules_index.json.
// `onRule(id)` opens a linked rule; without it, a link opens the Rules page. Used by the System city.
export const RULE_TYPE = { code: "Code rule", legislation: "Legislation rule", procedure: "Procedure rule" };
export const RULE_REL = { supports: "supports", conflicts: "may conflict", context: "context only", "depends on": "depends on", "depended on by": "depended on by" };
// The sections of a rule card that are open (the Linked rules at first). It is kept from one card to the next.
const RC_OPEN = new Set(["rc-links"]);
export function ruleCard(c, { slice, byId, onRule }) {
  const s = encodeURIComponent(slice);
  const rulesHref = (id) => `rules.html?slice=${s}&inspect=${encodeURIComponent(id)}`;
  const codeHref = c.source?.block ? `code.html?slice=${s}&block=${encodeURIComponent(c.source.block)}&tab=rules&rule=${encodeURIComponent(c.id)}` : null;
  const link = (id) => el("a", { href: rulesHref(id), title: `Open ${id}`,
    onclick: onRule ? (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); onRule(id); } : null }, id);
  const strong = (c.links || []).filter((x) => x.relation !== "context"), weak = (c.links || []).filter((x) => x.relation === "context");
  const legal = strong.filter((x) => byId.get(x.to)?.type === "legislation" && (x.relation === "supports" || x.relation === "conflicts"));
  const source = c.type === "code" ? (codeHref ? el("a", { href: codeHref }, c.source.label) : c.source?.label)
    : c.source?.url ? el("a", { href: c.source.url, target: "_blank", rel: "noopener" }, `↗ ${c.source.label}`) : c.source?.label;
  return [
    panelHead({ kind: `${[c.category, c.priority, `confidence ${c.confidence || "–"}`].filter(Boolean).join(" · ")}`,
      title: c.name, code: el("a", { href: rulesHref(c.id), title: "Open this card on the Rules page" }, c.id),
      chips: [el("span", { class: `rule-type ${c.type}` }, RULE_TYPE[c.type] || c.type)],
      note: c.type === "code" ? (legal.length
        ? [el("b", { class: "rc-mark supports" }, "●"), ` Legal basis: ${legal.length} ${legal.length === 1 ? "provision" : "provisions"} linked`]
        : [el("b", { class: "rc-mark none" }, "○"), " No provision linked: the legal basis is not known"]) : null,
      tone: legal.length ? "info" : "warn" }),
    el("div", { class: "leg-body rule-card" },
      c.plainEnglish ? el("div", {}, el("b", {}, "Plain English: "), c.plainEnglish) : null,
      ruleClauses(c),
      c.parameters ? el("div", {}, el("b", {}, "Parameters: "), c.parameters) : null,
      c.quote ? el("blockquote", {}, c.quote) : null,
      c.smeQuestion?.trim() ? el("div", { class: "sme-q" }, el("b", {}, "SME question: "), c.smeQuestion.trim()) : null,
      source ? el("div", {}, el("b", {}, c.type === "code" ? "Block: " : "Source: "), source) : null),
    fold("rc-links", "Linked rules", strong.length, el("ul", { class: "rule-links" }, strong.map((x) => el("li", {},
      el("span", { class: `rel ${x.relation}` }, RULE_REL[x.relation] || x.relation), link(x.to), ` ${byId.get(x.to)?.name || ""}`,
      x.linkType ? el("span", { class: "muted" }, ` · ${x.linkType}`) : null,
      x.why && x.relation !== "depended on by" ? el("div", { class: "muted" }, x.why) : null))),
      { empty: "No confirmed link to a rule of another type.", open: RC_OPEN }),
    weak.length ? fold("rc-context", "Context only, a weak hint", weak.length, el("p", { class: "muted" },
      weak.slice(0, 12).flatMap((x, i) => (i ? [", ", link(x.to)] : [link(x.to)])), weak.length > 12 ? " …" : ""), { open: RC_OPEN }) : null,
    panelLinks(codeHref ? el("a", { href: codeHref }, "Open in the Code Explorer") : null,
      el("a", { href: rulesHref(c.id) }, "Open this card on the Rules page")),
  ].filter(Boolean);
}

// ---------------------------------------------------------------- slice graph (NVL adapter)
// system.json as a graph that a view can walk: the nodes by ID, and the edges out of and into each node.
// The Code Explorer Graph tab draws it with NVL (vendor/nvl.min.js). The System Explorer and the legislation
// map can use it later. `extra` adds edges that system.json leaves out, for example the USING view calls
// of one block (blocks/<id>.json). An edge ID is "<kind>:<source>><target>", so it is the same in every view.
export const NODE_VAR = { module: "--series-1", screen: "--series-2", job: "--series-3", datastore: "--series-4", outside: "--neutral" };
export function sliceGraph(sys, extra = []) {
  const byId = new Map(sys.nodes.map((n) => [n.id, n]));
  const out = new Map(), inc = new Map(), edges = new Map();
  const add = (s, t, k) => {
    const id = `${k}:${s}>${t}`;
    if (edges.has(id) || !byId.has(s) || !byId.has(t)) return;
    const e = { id, s, t, k };
    edges.set(id, e);
    (out.get(s) || out.set(s, []).get(s)).push(e);
    (inc.get(t) || inc.set(t, []).get(t)).push(e);
  };
  for (const e of sys.edges) add(e.s, e.t, e.k);
  for (const e of extra) add(e.s, e.t, e.k);
  const plumbingDomains = new Set(sys.plumbing || []);
  // An outside group (ext:AP) stands for a whole other subsystem. Plumbing is the rest of a plumbing domain:
  // the framework, the views and the "other" groups (ext:_framework), or the framework domains of SAMPLE.
  const isOutside = (n) => n.id.startsWith("ext:") && !n.id.startsWith("ext:_");
  const isPlumbing = (n) => plumbingDomains.has(n.domain) && !isOutside(n);
  return { byId, edges, out: (id) => out.get(id) || [], in: (id) => inc.get(id) || [], isOutside, isPlumbing };
}

// One system.json node as an NVL node. `caption` is the text to draw; `size` comes from the lines of code.
// The markers (P0 ring, SME badge, dead-code outline) are an HTML overlay: NVL draws no rings or dashes.
export function nvlNode(g, n, { caption, colour, selected, dim } = {}) {
  const kind = g.isOutside(n) || (!n.hasCode && n.kind !== "datastore") ? "outside" : n.kind;
  const html = document.createElement("div");
  html.className = "gnode";
  if (n.rules?.p0) html.classList.add("p0");
  if (n.dead) html.classList.add("dead");
  if (n.rules?.sme) html.append(el("span", { class: "badge", title: `${n.rules.sme} SME question(s)` }, "?"));
  return {
    id: n.id, caption, captionAlign: "bottom", selected: !!selected, disabled: !!dim, html,
    color: colour || css(NODE_VAR[kind] || "--neutral"),
    size: Math.round(Math.min(48, 14 + 4 * Math.sqrt((n.loc || 1) / 40))),
  };
}
// One edge as an NVL relationship. Calls are solid; NVL has no dashed lines, so a dispatch is a thinner
// neutral line with the caption "dispatch". Reads and writes take the data colours of the System Explorer.
export function nvlRel(e, { caption, width = 1, dim } = {}) {
  const v = { call: "--axis", dispatch: "--neutral", read: "--series-3", write: "--series-2" }[e.k];
  return { id: e.id, from: e.s, to: e.t, type: e.k, color: css(v), width: e.k === "dispatch" ? 1 : width,
    caption: caption ?? (e.k === "dispatch" ? "dispatch" : ""), disabled: !!dim };
}

// ---------------------------------------------------------------- view panel (subnav-design.md)
// A collapsible tool panel at the left edge of a diagram, with tabs at the top. It holds the filters of the open
// view; it is not part of the nav. `id` names the view ("code.graph", "erd"), and the open or closed choice of each
// view is kept in local storage key explorer.viewpanel. With no stored choice it is open only in a window of 1600 px
// or wider, so that the diagram keeps its room; a stored choice always wins. Below a window width of
// 1100 px it is closed, and the "Filters" button opens it over the canvas; the stored choice does not change.
// `onToggle()` runs after the panel opens or closes, so the view can fit its diagram to the new width. `id` can be a
// function, for a page with one panel for many sub-views; then refresh() applies the choice of the open sub-view.
const VP_KEY = "explorer.viewpanel";
const WIDE = matchMedia("(min-width: 1600px)");
const readMap = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
const FILTER_ICON = '<path d="M2 3.5h12l-4.5 5.5v4l-3 1.5V9z"/>';
const svgIcon = (paths, size = 14) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("width", size); s.setAttribute("height", size); s.setAttribute("aria-hidden", "true");
  s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor"); s.setAttribute("stroke-width", "1.4"); s.setAttribute("stroke-linejoin", "round");
  s.innerHTML = paths;
  return s;
};
export function viewPanel({ id, label = "Filters", tabs = [["filters", "Filters"]], onToggle }) {
  const badge = el("span", { class: "vp-badge", hidden: true });
  const base = `vp-${String(typeof id === "function" ? "page" : id).replace(/\W/g, "-")}`;
  const button = el("button", { type: "button", class: "tb-btn vp-btn", "aria-controls": base },
    svgIcon(FILTER_ICON), el("span", {}, label), badge);
  const panes = new Map(), tabBtns = new Map();
  const pick = (k) => {
    for (const [t, b] of tabBtns) { b.classList.toggle("on", t === k); b.setAttribute("aria-selected", String(t === k)); }
    for (const [t, p] of panes) p.hidden = t !== k;
  };
  for (const [k, t] of tabs) {
    const kid = String(k).replace(/\W/g, "-");
    tabBtns.set(k, el("button", { type: "button", role: "tab", id: `${base}-tab-${kid}`, "aria-controls": `${base}-pane-${kid}`, onclick: () => pick(k) }, t));
    panes.set(k, el("div", { class: "vp-pane", role: "tabpanel", id: `${base}-pane-${kid}`, "aria-labelledby": `${base}-tab-${kid}` }));
  }
  const close = el("button", { type: "button", class: "vp-x", title: "Close the panel", "aria-label": "Close the panel", onclick: () => toggle() }, "✕");
  const tablist = el("div", { class: "vp-tablist", role: "tablist", "aria-label": label }, [...tabBtns.values()]);
  const aside = el("aside", { class: "vpanel", id: base, "aria-label": label },
    el("div", { class: "vp-tabs" }, tablist, close), [...panes.values()]);
  pick(tabs[0][0]);
  tablistKeys(tablist);
  // With no stored choice, the panel is open only in a wide window, so that the diagram keeps its room.
  let over = false, restore = null;
  const vid = () => (typeof id === "function" ? id() : id);
  const isOpen = () => (NARROW.matches ? over : readMap(VP_KEY)[vid()] ?? WIDE.matches);
  const apply = () => {
    const open = isOpen();
    if (!open && aside.contains(document.activeElement)) button.focus();
    aside.hidden = !open;
    aside.classList.toggle("over", NARROW.matches && open);
    button.setAttribute("aria-pressed", String(open));
    button.title = `${open ? "Hide" : "Show"} the ${label.toLowerCase()}`;
  };
  const toggle = () => {
    if (NARROW.matches) {
      over = !over; restore = over ? rememberFocus() : null;
      apply(); onToggle?.();
      if (over) tablist.querySelector('[aria-selected="true"]')?.focus();
      return;
    }
    const m = readMap(VP_KEY); m[vid()] = !isOpen(); localStorage.setItem(VP_KEY, JSON.stringify(m));
    apply(); onToggle?.();
  };
  button.addEventListener("click", toggle);
  const onNarrow = () => { over = false; apply(); onToggle?.(); };
  const onWide = () => { if (!NARROW.matches && readMap(VP_KEY)[vid()] === undefined) { apply(); onToggle?.(); } };
  const onKey = (e) => {
    if (e.key !== "Escape" || !over) return;
    const inside = aside.contains(document.activeElement);
    over = false; apply();
    if (inside || document.activeElement === document.body) restore?.(button);
  };
  NARROW.addEventListener("change", onNarrow);
  WIDE.addEventListener("change", onWide);
  addEventListener("keydown", onKey);
  apply();
  return {
    el: aside, button, pane: (k) => panes.get(k), pick, isOpen,
    refresh() { over = false; apply(); },
    // The number of filters that are not at their default, as a badge on the button.
    count(n) {
      badge.hidden = !n; badge.textContent = n;
      badge.title = `${n} ${n === 1 ? "filter is" : "filters are"} not at the default`;
    },
    destroy() { NARROW.removeEventListener("change", onNarrow); WIDE.removeEventListener("change", onWide); removeEventListener("keydown", onKey); },
  };
}
// A group heading and rows for a view panel. markChanged() puts a dot after the label of a control that is not at its default.
export const vpGroup = (title, ...rows) => [el("h3", {}, title), ...rows];
export function vpRow(label, control, { hint, stack, check } = {}) {
  const lab = el("span", { class: "vp-label" }, label, hint ? el("span", { class: "vp-hint" }, hint) : null);
  if (check) return el("label", { class: "vp-row chk" }, control, lab);
  return el(stack ? "div" : "label", { class: stack ? "vp-row stack" : "vp-row" }, lab, control);
}
export const markChanged = (row, on) => row.querySelector(".vp-label")?.classList.toggle("changed", !!on);

// The "Flow" tab of a view panel: "None", then each flow of the slice. The open flow shows its steps.
// `nameOf(id)` gives the name of a node in a step; `onPick(value)` gets "" or the index of the flow as a string.
export function flowButtons(flows, current, onPick, nameOf) {
  const btn = (v, name, text) => {
    const on = current === v;
    return el("button", { type: "button", class: on ? "vp-flow on" : "vp-flow", "aria-pressed": String(on), onclick: () => onPick(on ? "" : v) },
      el("b", {}, name), text ? el("span", { class: "muted" }, text) : null);
  };
  return [el("h3", {}, "Flows in this slice"), btn("", "None", "No highlight"), ...flows.flatMap((x, i) => [btn(String(i), x.name, x.description),
    current === String(i) ? el("ol", { class: "vp-steps" }, x.steps.map((st) => el("li", {}, st.label,
      el("span", { class: "muted" }, ` (${st.nodes.map(nameOf).join(", ")})`)))) : null]).filter(Boolean)];
}

// A two- or three-button toggle. `onPick(value)` runs on a click; `set(value)` shows a value without a callback.
export function segmented(options, value, onPick, label) {
  const btns = options.map(([v, t, title]) => el("button", { type: "button", title, "data-v": String(v), onclick: () => { api.set(v); onPick(v); } }, t));
  const api = {
    el: el("span", { class: "seg", role: "group", "aria-label": label }, btns),
    set(v) { for (const b of btns) { const on = b.dataset.v === String(v); b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); } },
  };
  api.set(value);
  return api;
}

// A "⋯" menu for the actions that you seldom use. `items` are [text, title, onclick]. A click anywhere or Escape
// closes it; Escape and a pick give the focus back to the "⋯" button.
export function moreMenu(items, label = "More actions") {
  const pop = el("span", { class: "pop", role: "menu", hidden: true }, items.map(([t, title, fn]) =>
    el("button", { type: "button", role: "menuitem", title, onclick: () => { pop.hidden = true; btn.setAttribute("aria-expanded", "false"); btn.focus(); fn(); } }, t)));
  const btn = el("button", { type: "button", class: "tb-btn", "aria-haspopup": "menu", "aria-expanded": "false", title: label, "aria-label": label,
    onclick: (e) => {
      e.stopPropagation();
      for (const p of document.querySelectorAll(".tb-menu .pop")) if (p !== pop) p.hidden = true;
      pop.hidden = !pop.hidden; btn.setAttribute("aria-expanded", String(!pop.hidden));
    } }, "⋯");
  return el("span", { class: "tb-menu" }, btn, pop);
}
document.addEventListener("click", () => {
  for (const p of document.querySelectorAll(".tb-menu .pop")) { p.hidden = true; p.previousElementSibling?.setAttribute("aria-expanded", "false"); }
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  for (const p of document.querySelectorAll(".tb-menu .pop:not([hidden])")) {
    const inside = p.contains(document.activeElement);
    p.hidden = true; p.previousElementSibling?.setAttribute("aria-expanded", "false");
    if (inside) p.previousElementSibling?.focus();
  }
});
// A short count with the full sentence in an (i) tooltip, and a warning chip that shows only when it applies.
export const infoIcon = (title) => el("span", { class: "tb-i", tabindex: "0", title, "aria-label": title }, "i");
// `kind` is "warn" (a warning outline) or "note" (a passing message).
export const tbChip = (text, action, title, kind) => el("span", { class: kind ? `tb-chip ${kind}` : "tb-chip", title: title || null },
  text, action ? el("button", { type: "button", title: action[1], onclick: action[2] }, action[0]) : null);

// The key (legend) of a diagram, behind a "Key" button at the lower left of the canvas. At the first visit it is
// open; after that it is closed until you open it. The choice is kept for each view in local storage key explorer.key.
const KEY_KEY = "explorer.key";
export function keyOverlay(id, ...content) {
  const m = readMap(KEY_KEY);
  let open = m[id] !== "closed";
  if (m[id] === undefined) { m[id] = "closed"; localStorage.setItem(KEY_KEY, JSON.stringify(m)); }
  const card = el("div", { class: "key-card", id: `key-${id.replace(/\W/g, "-")}` }, content);
  const btn = el("button", { type: "button", class: "tb-btn", "aria-controls": card.id });
  const apply = () => { card.hidden = !open; btn.textContent = open ? "Key ▴" : "Key ▾"; btn.setAttribute("aria-expanded", String(open)); btn.title = `${open ? "Hide" : "Show"} the key`; };
  btn.addEventListener("click", (e) => {
    e.stopPropagation(); open = !open; apply();
    const s = readMap(KEY_KEY); s[id] = open ? "open" : "closed"; localStorage.setItem(KEY_KEY, JSON.stringify(s));
  });
  apply();
  const wrap = el("div", { class: "key-wrap" }, card, btn);
  // A press on the key does not pan or zoom the diagram under it.
  for (const t of ["mousedown", "pointerdown", "wheel", "dblclick"]) wrap.addEventListener(t, (e) => e.stopPropagation());
  return { el: wrap, set(...c) { card.replaceChildren(...c.flat(Infinity).filter(Boolean)); } };
}

// ---------------------------------------------------------------- attribute usage
// Where each entity type attribute is used: data/<slice>/attribute_usage.json from build_attribute_usage.py. The
// ERD panel and the Code Explorer load it when they need it. A slice without the file gives null.
export const USE_KIND = { test: "Tested", set: "Set", read: "Read into a view", in: "Passed in", out: "Returned", use: "Used in a value" };
export const USE_TITLE = {
  test: "In an IF, ELSE IF, WHILE, UNTIL or CASE OF, or in the WHERE of a READ, READ EACH or SUMMARIZE",
  set: "The target of a SET (also in a CREATE or an UPDATE), of a MOVE or of a SUMMARIZE INTO",
  read: "A READ, READ EACH or SUMMARIZE fills the entity action view that has the attribute, or sorts by it",
  in: "A view of the block gives the attribute to a called block (USE or SET USING, WHICH IMPORTS)",
  out: "The called block sets the attribute in a view of the block (USE, WHICH EXPORTS)",
  use: "Another reference: the value of a SET, the source of a MOVE, or another statement",
};
const usageCache = new Map();
export function attributeUsage(slice) {
  if (!usageCache.has(slice)) usageCache.set(slice, loadJSON(`data/${slice}/attribute_usage.json`).then((u) => {
    const row = ([bi, line, k, vi]) => ({ block: u.blocks[bi], line, kind: u.kinds[k], view: u.views[vi] });
    let byBlock = null;
    return {
      built: u.built,
      // The uses of one attribute, as {block, line, kind, view}.
      get: (ent, attr) => (u.entities[ent]?.[attr] || []).map(row),
      count(ent, attr) {
        const r = u.entities[ent]?.[attr] || [];
        return { uses: r.length, blocks: new Set(r.map((x) => x[0])).size };
      },
      attrs: (ent) => Object.keys(u.entities[ent] || {}),
      // The uses in one block, as {ent, attr, line, kind, view}. The index is made at the first call.
      inBlock(block) {
        if (!byBlock) {
          byBlock = new Map();
          for (const [ent, as] of Object.entries(u.entities)) for (const [attr, rs] of Object.entries(as)) for (const r of rs) {
            const id = u.blocks[r[0]];
            if (!byBlock.has(id)) byBlock.set(id, []);
            byBlock.get(id).push({ ent, attr, line: r[1], kind: u.kinds[r[2]], view: u.views[r[3]] });
          }
        }
        return byBlock.get(block) || [];
      },
    };
  }).catch(() => null));
  return usageCache.get(slice);
}
// The uses of one attribute: the counts of each kind, then one row for each block with its lines by kind. A line
// opens the source line in the Code Explorer. In the current block, onLine (if given) shows the line in place.
// compact: a list in place of the table, for a narrow panel.
export function usageTable(rows, { slice, current, nameOf = (id) => id, onLine, max = 12, compact = false } = {}) {
  const kinds = Object.keys(USE_KIND);
  const by = d3.rollup(rows, (v) => v.length, (r) => r.kind);
  const lineLink = (r) => (r.block === current && onLine
    ? el("button", { type: "button", class: "link", title: "Show this line in the source", onclick: () => onLine(r.line) }, String(r.line))
    : el("a", { href: `code.html?slice=${encodeURIComponent(slice)}&block=${encodeURIComponent(r.block)}&tab=logic&line=${r.line}`,
      title: `Open line ${r.line} of ${nameOf(r.block)} in the Code Explorer` }, String(r.line)));
  const groups = d3.groups(rows, (r) => r.block).sort((x, y) => (y[0] === current) - (x[0] === current) || d3.ascending(nameOf(x[0]), nameOf(y[0])));
  const blockCell = (id) => (id === current ? el("b", { title: "This block" }, nameOf(id))
    : el("a", { href: `code.html?slice=${encodeURIComponent(slice)}&block=${encodeURIComponent(id)}&tab=entities`, title: "Open the block in the Code Explorer" }, nameOf(id)));
  const kindLines = (rs) => kinds.map((k) => {
    const ls = d3.sort(rs.filter((r) => r.kind === k), (r) => r.line);
    if (!ls.length) return null;
    return el("div", {}, el("span", { class: "muted", title: USE_TITLE[k] }, `${USE_KIND[k]}: `),
      ls.slice(0, max).flatMap((r, i) => [i ? ", " : "", lineLink(r)]),
      ls.length > max ? el("span", { class: "muted" }, ` +${ls.length - max}`) : null);
  });
  return el("div", { class: "attr-usage" },
    el("p", { class: "secondary", style: "margin:0 0 4px" }, rows.length
      ? [`${fmt(rows.length)} ${rows.length === 1 ? "use" : "uses"} in ${fmt(groups.length)} ${groups.length === 1 ? "block" : "blocks"}: `,
        kinds.filter((k) => by.get(k)).flatMap((k, i) => [i ? ", " : "", el("span", { title: USE_TITLE[k] }, `${USE_KIND[k].toLowerCase()} ${fmt(by.get(k))}`)]), "."]
      : "No block of the slice uses it."),
    !rows.length ? null : compact
      ? el("div", { class: "use-blocks" }, groups.map(([id, rs]) => el("div", { class: "use-block" }, el("div", { class: "mono" }, blockCell(id)), kindLines(rs))))
      : el("table", { class: "grid" },
        el("thead", {}, el("tr", {}, el("th", {}, "Block"), el("th", {}, "Lines by kind of use"))),
        el("tbody", {}, groups.map(([id, rs]) => el("tr", {}, el("td", { class: "mono" }, blockCell(id)), el("td", {}, kindLines(rs)))))));
}
