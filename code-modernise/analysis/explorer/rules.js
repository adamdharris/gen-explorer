// The Rules page: every rule of a slice in one list, whatever its type, in one card shape. Today the types are the
// code rules (RULE-NNN, from the CA Gen code), the legislation rules (LRULE-NNN, from the law) and the
// procedure rules (PRULE-NNN, from the client layer procedure for sample orders). A card lists the rules of the other types
// that it links to, and a click opens that card. The data is data/<slice>/rules_index.json (build_rules_index.py).
// The rules and links are AI output, not legal advice.
import { el, pill, loadJSON, pickSlice, navShell, AI_FOOTER, ruleClauses, stateBlock, errorState, rememberFocus, tablistKeys,
  reviewPill, REVIEW_PROVENANCE_NOTE, LINK_STATUS_NOTE, panelHead } from "./common.js";

const q = new URLSearchParams(location.search);
const { slices, slice, has } = await pickSlice();
const ALL_TYPES = "code,legislation,procedure";
const TYPE_LABEL = { code: "Code", legislation: "Legislation", procedure: "Procedure" };
const state = { types: (q.get("types") || ALL_TYPES).split(",").filter(Boolean), category: q.get("category") || "",
  priority: q.get("priority") || "", linked: q.get("linked") || "", find: q.get("find") || "", id: q.get("id") || "",
  inspect: q.get("inspect") || "", ptab: q.get("ptab") || "rule", shown: 150 };

const shell = navShell({ page: "rules", slices, slice });
document.getElementById("ai-note").textContent = `${AI_FOOTER} The legislation rules and links are not legal advice.`;
const main = document.getElementById("main");

// This page shows verdicts; it never records them. The review skill records the verdicts of the code rules.
const READ_ONLY = "Read-only in this browser";
const READ_ONLY_TITLE = "This page shows the stored review entries. It cannot record a verdict.";
const FOOT_PILLS = () => [pill("AI linked", LINK_STATUS_NOTE), pill(READ_ONLY, READ_ONLY_TITLE), pill("Not legal advice")];
// The SME review of a card: its stored entry (or "Not reviewed") and the supported route to record a verdict.
function reviewBlock(c) {
  return el("div", { class: "rule-review" },
    el("div", {}, el("b", {}, "SME review: "), reviewPill(c.review, c.reviewNote), " ", el("span", { class: "read-only" }, READ_ONLY)),
    c.reviewNote ? el("div", {}, el("b", {}, "Review note: "), c.reviewNote) : null,
    el("p", { class: "muted" }, c.type === "code"
      ? ["A person gives each verdict: Right, Wrong or not wanted, or Not sure. An AI suggestion is not a verdict. ",
        "To record a verdict, ask the person who runs the SME review sessions to run the review skill of the ca-gen-explorer plugin ",
        "(/ca-gen-explorer:review) in Claude Code. The reviewer must be listed with the SME role. ",
        c.review ? REVIEW_PROVENANCE_NOTE : ""].join("")
      : `No review route exists yet for ${TYPE_LABEL[c.type].toLowerCase()} rules. The review skill records verdicts for code rules only.`));
}

// The prototype tests that name a code rule (data/<slice>/tests.json, build_tests.py), when the slice has them.
let tests = null;
const TESTS_NOTE = "Tests of the reimagined prototype, run on fictional data. They are not tests of CA Gen.";
function testsBlock(c) {
  const rows = c.type === "code" && tests?.rules?.[c.id];
  if (!rows?.length) return null;
  const run = rows.filter((t) => t.status), failed = run.filter((t) => t.status === "failed").length;
  const state = run.length ? ` · ${run.length - failed} passed, ${failed} failed in the last report` : " · not run in a report";
  return el("details", { class: "rule-tests" },
    el("summary", {}, el("b", {}, "Tests: "), `${rows.length} prototype ${rows.length === 1 ? "test names" : "tests name"} this rule`,
      el("span", { class: "muted" }, state)),
    el("p", { class: "muted" }, TESTS_NOTE),
    el("ul", {}, rows.map((t) => el("li", {}, el("code", {}, `${t.file}:${t.line}`), ` ${t.name}`,
      t.status ? el("span", { class: "muted" }, ` (${t.status})`) : null))));
}

let data = null;
async function load() {
  main.replaceChildren(stateBlock({ kind: "loading", title: "Loading the rules…", detail: `Reading the rules index of ${slice}.` }));
  main.setAttribute("aria-busy", "true");
  try {
    data = await loadJSON(`data/${slice}/rules_index.json`);
    tests = has("tests") ? await loadJSON(`data/${slice}/tests.json`).catch(() => null) : null;
  } catch (err) {
    main.removeAttribute("aria-busy");
    shell.foot({ pills: FOOT_PILLS() });
    main.replaceChildren(err.kind === "missing"
      ? stateBlock({ kind: "missing", title: "This slice has no rules index", detail: `Run build_rules_index.py ${slice}.` })
      : errorState(err, { what: "the rules index", retry: load }));
    return;
  }
  main.removeAttribute("aria-busy");
  shell.foot({ pills: FOOT_PILLS(), built: data.generated });
  start();
}
load();

function start() {
  const byId = new Map(data.cards.map((c) => [c.id, c]));
  const present = Object.keys(data.types).filter((t) => data.cards.some((c) => c.type === t));
  const count = (t) => data.cards.filter((c) => c.type === t).length;
  document.getElementById("types").append(...Object.entries(data.types).map(([t, label]) => el("label", {},
    el("input", { type: "checkbox", value: t, checked: state.types.includes(t) ? true : null, disabled: present.includes(t) ? null : true,
      onchange: (e) => { state.types = e.target.checked ? [...state.types, t] : state.types.filter((x) => x !== t); state.shown = 150; render(); } }),
    ` ${label} (${count(t)})`)));
  const cat = document.getElementById("category");
  cat.append(el("option", { value: "" }, "All"), ...[...new Set(data.cards.map((c) => c.category))].sort().map((c) => el("option", { value: c }, c)));
  for (const k of ["category", "priority", "linked"]) {
    const s = document.getElementById(k);
    s.value = state[k];
    s.addEventListener("change", () => { state[k] = s.value; state.shown = 150; render(); });
  }
  const find = document.getElementById("find");
  find.value = state.find;
  find.addEventListener("input", () => { state.find = find.value; state.shown = 150; state.id = ""; render(); });

  const open = (id) => { state.id = id; state.find = ""; find.value = "";
    const c = byId.get(id);
    if (c && !state.types.includes(c.type)) state.types.push(c.type);
    for (const k of ["category", "priority", "linked"]) { state[k] = ""; document.getElementById(k).value = ""; }
    document.querySelectorAll("#types input").forEach((i) => { i.checked = state.types.includes(i.value); });
    render(); };
  // A linked rule or a context rule opens in the inspection panel, so the list keeps its place. The card ID in
  // the panel header opens the card in the list. The panel keeps a short history for "Back".
  const panel = document.getElementById("inspect");
  const trail = [];
  // The focus goes back to the control that opened the panel when it closes (Esc or ×). A panel opened from the URL
  // has no opener, so the focus goes to the card in the list, else to the list.
  let restoreFocus = null;
  const ruleLink = (id) => el("a", { href: `?slice=${encodeURIComponent(slice)}&inspect=${encodeURIComponent(id)}`,
    title: `Open ${id} in the panel`, onclick: (e) => { e.preventDefault(); const a = e.currentTarget; inspect(id, true);
      if (!a.isConnected) panel.querySelector(".inspect-head .ph-code a")?.focus(); } }, id);
  function inspect(id, push) {
    const c = byId.get(id);
    if (!c) return;
    if (push && state.inspect && state.inspect !== id) trail.push(state.inspect);
    if (panel.hidden || !restoreFocus) restoreFocus = rememberFocus();
    state.inspect = id;
    panel.hidden = false;
    // A fixed header (it stays at the top when the panel scrolls), then the tabs Rule, Links and Evidence. The panel
    // keeps the last tab when it opens the next card.
    const tabs = panelTabs(c);
    if (!tabs[state.ptab]) state.ptab = "rule";
    const tablist = el("div", { class: "tabs inspect-tabs", role: "tablist", "aria-label": `${c.id} details` },
      Object.entries(tabs).map(([k, t]) => el("button", { type: "button", role: "tab", id: `ptab-${k}`, "aria-controls": "ptab-panel",
        class: k === state.ptab ? "on" : null, "aria-selected": k === state.ptab ? "true" : "false",
        onclick: () => { if (state.ptab === k) return; state.ptab = k; inspect(id, false); panel.querySelector('[role="tab"][aria-selected="true"]')?.focus(); } }, t.label)));
    panel.replaceChildren(
      el("div", { class: "inspect-head" },
        el("div", { class: "inspect-bar" },
          trail.length ? el("button", { type: "button", onclick: () => { inspect(trail.pop(), false); panel.querySelector(".inspect-bar button")?.focus(); } }, `Back to ${trail[trail.length - 1]}`) : null,
          el("span", { class: "spacer" }),
          el("button", { type: "button", "aria-label": "Close the panel", title: "Close (Esc)", onclick: () => closePanel() }, "×")),
        // The standard panel head (common.js panelHead): the type and the numbers, the name, the ID (it shows the card
        // in the list), then the review and the other chips.
        panelHead({ kind: `${[c.category, c.priority, `confidence ${c.confidence || "–"}`].filter(Boolean).join(" · ")}`,
          title: c.name,
          code: el("a", { href: `?slice=${encodeURIComponent(slice)}&id=${encodeURIComponent(id)}`, title: "Show this rule in the list",
            onclick: (e) => { e.preventDefault(); closePanel(false); open(id); document.querySelector(`[id="${CSS.escape(id)}"] summary`)?.focus(); } }, c.id),
          chips: [el("span", { class: `rule-type ${c.type}` }, TYPE_LABEL[c.type]), reviewPill(c.review, c.reviewNote), ...chips(c)] }),
        tablist),
      el("div", { class: "leg-body inspect-body", role: "tabpanel", id: "ptab-panel", "aria-labelledby": `ptab-${state.ptab}` }, tabs[state.ptab].body()));
    tablistKeys(tablist);
    layout.classList.add("inspecting");
    panel.scrollTop = 0;
    writeURL();
  }
  // A round "back to top" button for the list and one for the panel. Each shows after one screen of scroll, and a
  // click scrolls up smoothly.
  const layout = document.querySelector(".rules-layout");
  function topButton(box, where) {
    const b = el("button", { type: "button", class: `to-top ${where}`, "aria-label": "Back to top", title: "Back to top",
      onclick: () => box.scrollTo({ top: 0, behavior: "smooth" }) }, "↑");
    const show = () => b.classList.toggle("on", box.scrollTop > box.clientHeight);
    box.addEventListener("scroll", show, { passive: true });
    return b;
  }
  function closePanel(restore = true) {
    const id = state.inspect;
    state.inspect = ""; trail.length = 0; panel.hidden = true; panel.replaceChildren(); layout.classList.remove("inspecting"); writeURL();
    const back = restoreFocus; restoreFocus = null;
    if (restore && back) back(document.querySelector(`[id="${CSS.escape(id)}"] summary`) || main);
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) closePanel(); });
  const REL = { supports: "supports", conflicts: "may conflict", context: "context only", "depends on": "depends on", "depended on by": "depended on by" };
  // The links to the other types: legal basis, procedure steps and conflicts. "Context" is a weak hint only.
  const other = (c) => c.links.filter((x) => byId.get(x.to)?.type !== c.type);
  const hard = (c, type) => other(c).filter((x) => (x.relation === "supports" || x.relation === "conflicts") && (!type || byId.get(x.to)?.type === type));

  function sourceLine(c) {
    if (c.type === "code") return el("a", { href: `code.html?slice=${encodeURIComponent(slice)}&block=${encodeURIComponent(c.source.block || "")}&tab=rules&rule=${encodeURIComponent(c.id)}` },
      `Code: ${c.source.label}`);
    if (!c.source.url) return c.source.label;
    return el("a", { href: c.source.url, target: "_blank", rel: "noopener" }, `${c.source.label}`);
  }
  const screenLink = (id) => el("a", { href: `index.html?slice=${encodeURIComponent(slice)}&select=${encodeURIComponent(id)}` }, id.replace(/-TR$/, ""));
  // The chip of a card: its AI links (supports or conflicts), by the type of the other rule.
  const chips = (c) => Object.keys(TYPE_LABEL).filter((t) => t !== c.type).map((t) => {
    const n = hard(c, t).length;
    return n ? el("span", { class: "chip" }, `${n} ${TYPE_LABEL[t].toLowerCase()} ${n === 1 ? "link" : "links"}`) : null;
  });

  // The tabs of the panel. Rule: what the rule says. Links: the other rules, in a table by group. Evidence: where the
  // rule comes from and how it was checked.
  function panelTabs(c) {
    const order = ["supports", "conflicts", "depends on", "depended on by", "context"];
    const links = [...c.links].sort((a, b) => order.indexOf(a.relation) - order.indexOf(b.relation));
    const strong = links.filter((x) => x.relation !== "context"), weak = links.filter((x) => x.relation === "context");
    const table = (rows, why) => el("table", { class: "link-table" },
      el("thead", {}, el("tr", {}, el("th", {}, "Rule"), el("th", {}, "Name"), el("th", {}, "Relation"), el("th", {}, "Type"))),
      el("tbody", {}, rows.flatMap((x) => {
        const o = byId.get(x.to);
        return [el("tr", { class: "rel-row" },
          el("td", {}, ruleLink(x.to)), el("td", {}, o?.name || ""),
          el("td", {}, el("span", { class: `rel ${x.relation}` }, REL[x.relation] || x.relation)),
          el("td", { class: "muted" }, o ? TYPE_LABEL[o.type] + (x.linkType ? ` · ${x.linkType}` : "") : x.linkType)),
        why && x.why && x.relation !== "depended on by" ? el("tr", { class: "why-row" }, el("td", {}), el("td", { colspan: 3, class: "muted" }, x.why)) : null].filter(Boolean);
      })));
    return {
      rule: { label: "Rule", body: () => [
        el("div", {}, el("b", {}, "Plain English: "), c.plainEnglish),
        ruleClauses(c),
        c.parameters ? el("div", {}, el("b", {}, "Parameters: "), c.parameters) : null,
        c.edgeCases ? el("div", {}, el("b", {}, "Edge cases: "), c.edgeCases) : null,
        c.smeQuestion ? el("div", { class: "sme-q" }, el("b", {}, "SME question: "), c.smeQuestion) : null,
        testsBlock(c),
        reviewBlock(c)].filter(Boolean) },
      links: { label: `Links (${links.length})`, body: () => [
        el("h3", {}, `Linked rules, AI-linked (${strong.length})`),
        el("p", { class: "muted" }, LINK_STATUS_NOTE),
        strong.length ? table(strong, true) : el("p", { class: "muted" }, "No linked rule, other than context links."),
        el("h3", {}, `Context only, a weak hint (${weak.length})`),
        weak.length ? table(weak, false) : el("p", { class: "muted" }, "No context link.")] },
      evidence: { label: "Evidence", body: () => [
        el("div", {}, el("b", {}, "Source: "), sourceLine(c), c.source.version ? el("span", { class: "muted" }, ` · version ${c.source.version}`) : null),
        c.type === "legislation" ? el("div", { class: "muted" }, `Kind: ${c.kind} · BPMN type: ${c.ruleType} · deontic: ${c.deontic}`) : null,
        c.quote ? el("blockquote", {}, c.quote) : null,
        c.suspectedSourceDefect ? el("div", {}, el("b", {}, "Suspected source defect: "), c.suspectedSourceDefect) : null,
        c.screens?.length ? el("div", {}, el("b", {}, "Screens: "), c.screens.flatMap((id, i) => (i ? [", ", screenLink(id)] : [screenLink(id)]))) : null,
        c.edm?.some((e) => e.path) ? el("div", {}, el("b", {}, "EDM names: "), c.edm.filter((e) => e.path).map((e, i) =>
          el("span", {}, i ? "; " : "", `${e.term} = `, el("code", {}, e.path.split("/").slice(-2).join("/")), el("span", { class: "muted" }, ` (${e.match})`)))) : null,
        c.debate?.decision ? el("div", {}, el("b", {}, "Debate: "), `${c.debate.decision}. `, el("span", { class: "muted" }, c.debate.reason || "")) : null,
        el("div", {}, el("b", {}, "Confidence: "), c.confidence || "–")].filter(Boolean) },
    };
  }

  // The fields of a card, for the list.
  function body(c) {
    const links = [...c.links].sort((a, b) => ["supports", "conflicts", "depends on", "depended on by", "context"].indexOf(a.relation)
      - ["supports", "conflicts", "depends on", "depended on by", "context"].indexOf(b.relation));
    const strong = links.filter((x) => x.relation !== "context"), weak = links.filter((x) => x.relation === "context");
    return [
          el("div", {}, el("b", {}, "Source: "), sourceLine(c), c.source.version ? el("span", { class: "muted" }, ` · version ${c.source.version}`) : null),
          c.type === "legislation" ? el("div", { class: "muted" }, `Kind: ${c.kind} · BPMN type: ${c.ruleType} · deontic: ${c.deontic}`) : null,
          el("div", {}, el("b", {}, "Plain English: "), c.plainEnglish),
          ruleClauses(c),
          c.parameters ? el("div", {}, el("b", {}, "Parameters: "), c.parameters) : null,
          c.edgeCases ? el("div", {}, el("b", {}, "Edge cases: "), c.edgeCases) : null,
          c.quote ? el("blockquote", {}, c.quote) : null,
          c.suspectedSourceDefect ? el("div", {}, el("b", {}, "Suspected source defect: "), c.suspectedSourceDefect) : null,
          c.screens?.length ? el("div", {}, el("b", {}, "Screens: "), c.screens.flatMap((id, i) => (i ? [", ", screenLink(id)] : [screenLink(id)]))) : null,
          c.edm?.some((e) => e.path) ? el("div", {}, el("b", {}, "EDM names: "), c.edm.filter((e) => e.path).map((e, i) =>
            el("span", {}, i ? "; " : "", `${e.term} = `, el("code", {}, e.path.split("/").slice(-2).join("/")), el("span", { class: "muted" }, ` (${e.match})`)))) : null,
          c.debate?.decision ? el("div", { class: "muted" }, el("b", {}, "Debate: "), `${c.debate.decision}. ${c.debate.reason || ""}`) : null,
          el("div", {}, el("b", {}, "Confidence: "), c.confidence || "–"),
          c.smeQuestion ? el("div", {}, el("b", {}, "SME question: "), c.smeQuestion) : null,
          testsBlock(c),
          reviewBlock(c),
          el("div", {}, el("b", {}, "Linked rules: "), strong.length ? el("span", { class: "muted" }, LINK_STATUS_NOTE) : "none, other than context links"),
          strong.length ? el("ul", { class: "rule-links" }, strong.map((x) => el("li", {},
            el("span", { class: `rel ${x.relation}` }, REL[x.relation] || x.relation), ruleLink(x.to), ` ${byId.get(x.to)?.name || ""}`,
            x.linkType ? el("span", { class: "muted" }, ` · ${x.linkType}`) : null,
            x.why && x.relation !== "depended on by" ? el("div", { class: "muted" }, x.why) : null))) : null,
          weak.length ? el("div", { class: "muted" }, el("b", {}, `Context only, a weak hint (${weak.length}): `),
            weak.slice(0, 20).flatMap((x, i) => (i ? [", ", ruleLink(x.to)] : [ruleLink(x.to)])), weak.length > 20 ? " …" : "") : null];
  }

  function card(c) {
    return el("li", { id: c.id, class: `type-${c.type}${c.priority === "P0" ? " p0" : ""}${hard(c).some((x) => x.relation === "conflicts") ? " conflict" : ""}${c.id === state.id ? " focus" : ""}` },
      el("details", { open: c.id === state.id ? true : null },
        el("summary", {}, el("span", { class: `rule-type ${c.type}` }, TYPE_LABEL[c.type]),
          el("b", {}, `${c.id}: `), c.name, el("span", { class: "muted" }, ` · ${c.category} · ${c.priority}`), " ", reviewPill(c.review, c.reviewNote), ...chips(c)),
        el("div", { class: "leg-body" }, body(c))));
  }

  // The tiles are filters: a click sets the type and the link filter, and a second click clears them. A tile counts
  // with the same test as the list, so its number and the list always agree.
  const TILES = [
    { label: "code rules", types: ["code"], linked: "" },
    { label: "legislation rules", types: ["legislation"], linked: "" },
    { label: "procedure rules", types: ["procedure"], linked: "" },
    { label: "code rules with a legal basis", types: ["code"], linked: "basis" },
    { label: "legislation rules with a code rule", types: ["legislation"], linked: "basis" },
    { label: "procedure rules with a code rule", types: ["procedure"], linked: "basis" },
    { label: "code rules with a procedure step", types: ["code"], linked: "procedure" },
    { label: "code rules that may conflict", types: ["code"], linked: "conflicts" },
  ].filter((t) => t.types.every((x) => present.includes(x)));
  // "basis": a code rule with a supports link to a legislation rule, or a legislation or procedure rule with a code rule.
  const linkTest = (c, linked) => !linked || (linked === "basis" ? (c.type === "code" ? hard(c, "legislation").some((x) => x.relation === "supports") : hard(c, "code").length > 0)
    : linked === "procedure" ? hard(c, "procedure").length > 0
    : linked === "conflicts" ? hard(c).some((x) => x.relation === "conflicts") : !hard(c).length);
  const tileOn = (t) => state.types.join() === t.types.join() && state.linked === t.linked;
  function tile(t) {
    const n = data.cards.filter((c) => t.types.includes(c.type) && linkTest(c, t.linked)).length;
    return el("button", { type: "button", class: `leg-stat${tileOn(t) ? " on" : ""}`, "aria-pressed": tileOn(t) ? "true" : "false",
      title: `Show the ${t.label}`, onclick: () => {
        const on = tileOn(t);
        state.types = on ? [...present] : [...t.types];
        state.linked = on ? "" : t.linked;
        state.shown = 150; state.id = "";
        document.getElementById("linked").value = state.linked;
        document.querySelectorAll("#types input").forEach((i) => { i.checked = state.types.includes(i.value); });
        render();
      } }, el("b", {}, String(n)), t.label);
  }

  function writeURL() {
    const u = new URL(location); u.search = "";
    u.searchParams.set("slice", slice);
    if (state.types.join(",") !== ALL_TYPES) u.searchParams.set("types", state.types.join(","));
    for (const k of ["category", "priority", "linked", "find", "id", "inspect"]) if (state[k]) u.searchParams.set(k, state[k]);
    if (state.inspect && state.ptab !== "rule") u.searchParams.set("ptab", state.ptab);
    history.replaceState(null, "", u);
  }

  // No rule matches the search and the filters: say so, and offer to clear them.
  function noMatch() {
    const filtered = !present.every((t) => state.types.includes(t)) || state.category || state.priority || state.linked;
    const actions = [];
    if (state.find) actions.push(["Clear search", () => { state.find = ""; find.value = ""; state.shown = 150; render(); find.focus(); }, "Clear the search text"]);
    if (filtered) actions.push(["Clear filters", () => {
      state.types = [...present]; state.shown = 150;
      for (const k of ["category", "priority", "linked"]) { state[k] = ""; document.getElementById(k).value = ""; }
      document.querySelectorAll("#types input").forEach((i) => { i.checked = state.types.includes(i.value); });
      render(); find.focus();
    }, "Show every type, category, priority and link"]);
    return stateBlock({ kind: "empty", title: state.find ? `No rule matches "${state.find.trim()}"` : "No rule matches these filters",
      detail: [state.find ? "The search looks in the rule ID, name, plain English and source. Try a shorter word or a rule ID such as RULE-001." : null,
        filtered ? "The type, category, priority or link filters hide some rules." : null].filter(Boolean).join(" ") || "Try another search.",
      actions });
  }

  function render() {
    writeURL();
    const text = state.find.trim().toLowerCase();
    const list = data.cards.filter((c) => state.types.includes(c.type)
      && (!state.category || c.category === state.category) && (!state.priority || c.priority === state.priority)
      && linkTest(c, state.linked)
      && (!text || `${c.id} ${c.name} ${c.plainEnglish} ${c.source.label}`.toLowerCase().includes(text)));
    if (state.id) {
      const i = list.findIndex((c) => c.id === state.id);
      if (i >= state.shown) state.shown = i + 20;
    }
    document.getElementById("count").textContent = `${list.length} rules`;
    const reviewed = data.cards.filter((c) => c.review).length;
    main.replaceChildren(...[
      el("div", { class: "leg-head" }, el("p", {}, "Each rule has the same card, whatever its type. ",
        "Code rules come from the CA Gen code of the legacy system. ",
        has("legislation") ? "Legislation rules come from the legislation in the dev graph. " : "This slice has no legislation rules yet. ",
        has("procedureRules") ? "Procedure rules come from the client layer procedure for sample orders. " : "This slice has no procedure rules yet. ",
        "\"Linked rules\" lists the legal basis or the procedure steps of a code rule, or the code rules that carry out a legislation or procedure rule. ",
        `A "context" link is a weak hint only. The rules and links are AI output. ${LINK_STATUS_NOTE} `,
        `Each card shows its own SME review entry: ${reviewed} of ${data.cards.length} have one, and the rest say "Not reviewed".`),
        el("p", { class: "review-handoff" }, el("b", {}, `${READ_ONLY}. `),
          "This page shows the review entries but cannot record a verdict. A person records verdicts on code rules with the review skill ",
          "of the ca-gen-explorer plugin (/ca-gen-explorer:review) in Claude Code. Open a card and see \"SME review\" for the steps."),
        el("div", { class: "leg-stats" }, TILES.map(tile))),
      list.length ? el("ul", { class: "leg-list" }, list.slice(0, state.shown).map(card)) : noMatch(),
      list.length > state.shown ? el("div", { class: "leg-more" }, el("button", { type: "button", onclick: () => { state.shown += 300; render(); } },
        `Show ${Math.min(300, list.length - state.shown)} more of ${list.length - state.shown}`)) : null].filter(Boolean));
    if (state.id) document.getElementById(state.id)?.scrollIntoView({ block: "start" });
  }
  render();
  layout.append(topButton(main, "for-list"), topButton(panel, "for-panel"));
  if (state.inspect) inspect(state.inspect, false);
}
