// The legislation coverage page: the legislation rule cards (LRULE-NNN) of legislation_map.py, and the SAMPLE code
// rules that they link to. Two lists show the gaps: legislation rules that no code rule carries out, and code rules
// with no legal basis. The data is data/<slice>/legislation_rules.json. The links are AI output, not legal advice.
import { el, pill, loadJSON, pickSlice, navShell, AI_FOOTER, ruleClauses } from "./common.js";

const q = new URLSearchParams(location.search);
const { slices, slice, has } = await pickSlice();
const state = { view: q.get("view") || (q.get("lrule") ? "all" : "gaps"), instrument: q.get("instrument") || "",
  priority: q.get("priority") || "", find: q.get("find") || "", lrule: q.get("lrule") || "", shown: 150 };

const shell = navShell({ page: "legislation", slices, slice });
document.getElementById("ai-note").textContent = `${AI_FOOTER} The legislation links are not legal advice.`;
const PILLS = [pill("AI linked"), pill("Not reviewed"), pill("Not legal advice")];
shell.foot({ pills: PILLS });
const main = document.getElementById("main");

let data;
try {
  if (has("legislation")) data = await loadJSON(`data/${slice}/legislation_rules.json`);
} catch { /* the message below */ }
if (!data) {
  main.append(el("p", {}, `This slice has no legislation map. Run legislation_map.py ${slice} with --publish.`));
}
if (data) { shell.foot({ pills: PILLS, built: data.generated }); start(); }

function start() {
  const cards = new Map(data.cards.map((c) => [c.id, c]));
  const rules = new Map(data.codeRules.map((r) => [r.id, r]));
  const instrument = (c) => c.provision.split(",")[0];
  const insts = [...new Set(data.cards.map(instrument))].sort();
  const sel = document.getElementById("instrument");
  sel.append(el("option", { value: "" }, "All"), ...insts.map((i) => el("option", { value: i }, i)));
  for (const k of ["view", "instrument", "priority"]) {
    const s = document.getElementById(k);
    s.value = state[k];
    s.addEventListener("change", () => { state[k] = s.value; state.shown = 150; state.lrule = ""; render(); });
  }
  const find = document.getElementById("find");
  find.value = state.find;
  find.addEventListener("input", () => { state.find = find.value; state.shown = 150; render(); });

  const codeLink = (rid) => {
    const r = rules.get(rid);
    return el("a", { href: `code.html?slice=${encodeURIComponent(slice)}&block=${encodeURIComponent(r?.block || "")}&tab=rules&rule=${encodeURIComponent(rid)}`,
      title: r ? r.name : rid }, rid);
  };
  const lruleLink = (id) => el("a", { href: `#${id}`, onclick: (e) => { e.preventDefault(); state.view = "all"; state.lrule = id; state.find = "";
    document.getElementById("view").value = "all"; find.value = ""; render(); } }, id);
  const join = (items) => items.flatMap((x, i) => (i ? [", ", x] : [x]));

  function writeURL() {
    const u = new URL(location); u.search = "";
    u.searchParams.set("slice", slice);
    for (const k of ["view", "instrument", "priority", "find", "lrule"]) if (state[k]) u.searchParams.set(k, state[k]);
    history.replaceState(null, "", u);
  }

  function cardItem(c) {
    const hard = c.implementedBy || [];
    const conflict = hard.some((x) => x.relation === "conflicts");
    return el("li", { id: c.id, class: `${c.priority === "P0" ? "p0" : ""}${conflict ? " conflict" : ""}${c.id === state.lrule ? " focus" : ""}` },
      el("details", { open: c.id === state.lrule ? true : null },
        el("summary", {}, el("b", {}, `${c.id}: `), c.name, " ",
          el("span", { class: "muted" }, `· ${c.provision} · ${c.priority} · ${c.kind}`),
          hard.length ? el("span", { class: "chip" }, `${hard.length} code ${hard.length === 1 ? "rule" : "rules"}`) : null),
        el("div", { class: "leg-body" },
          el("div", {}, el("b", {}, "Source: "), el("a", { href: c.url, target: "_blank", rel: "noopener" }, `${c.source}`),
            el("span", { class: "muted" }, ` · version ${c.version} · ${c.heading}`)),
          el("div", {}, el("b", {}, "BPMN type: "), `${c.ruleType} · deontic: ${c.deontic} · category: ${c.category}`),
          el("div", {}, el("b", {}, "Plain English: "), c.plainEnglish),
          ruleClauses(c),
          c.parameters ? el("div", {}, el("b", {}, "Parameters: "), c.parameters) : null,
          c.edgeCases ? el("div", {}, el("b", {}, "Edge cases: "), c.edgeCases) : null,
          el("blockquote", {}, c.quote),
          c.dependsOn?.length ? el("div", {}, el("b", {}, "Depends on: "), join(c.dependsOn.map((d) => el("span", {},
            `${d.type}: `, el("a", { href: d.url, target: "_blank", rel: "noopener" }, d.label),
            d.lruleIds?.length ? [" (", join(d.lruleIds.map(lruleLink)), ")"] : null, el("span", { class: "muted" }, ` · ${d.origin}`))))) : null,
          c.dependedOnBy?.length ? el("div", {}, el("b", {}, "Related legislation (depends on this card): "), join(c.dependedOnBy.map(lruleLink))) : null,
          el("div", {}, el("b", {}, "Implemented by: "), hard.length ? join(hard.map((x) => el("span", {}, codeLink(x.rule),
            ` (${x.relation === "conflicts" ? "may conflict" : "supports"}, ${x.linkType}): ${x.why}`))) : "no code rule found (possible gap)"),
          c.contextFor?.length ? el("div", { class: "muted" }, el("b", {}, "Context for (a weak hint only): "), join(c.contextFor.map(codeLink))) : null,
          c.suspectedSourceDefect ? el("div", {}, el("b", {}, "Suspected source defect: "), c.suspectedSourceDefect) : null,
          el("div", {}, el("b", {}, "Confidence: "), `${c.confidence}. ${c.confidenceWhy || ""}`),
          c.smeQuestion ? el("div", {}, el("b", {}, "SME question: "), c.smeQuestion) : null,
          el("div", { class: "muted" }, `In scope because: ${(c.inScopeBecause || []).join("; ")}`))));
  }

  function ruleItem(r) {
    const ids = (k) => join(r[k].map(lruleLink));
    return el("li", { class: r.conflicts.length ? "conflict" : "" },
      el("b", {}, codeLink(r.id)), ` ${r.name} `, el("span", { class: "muted" }, `· ${r.priority} · ${r.category}`),
      r.supports.length ? el("div", {}, el("b", {}, "Legal basis: "), ids("supports")) : null,
      r.conflicts.length ? el("div", {}, el("b", {}, "May conflict: "), ids("conflicts")) : null,
      r.context.length ? el("div", { class: "muted" }, el("b", {}, "Context only: "), ids("context")) : null,
      r.relatedThrough.length ? el("div", { class: "muted" }, el("b", {}, "Related through called blocks: "), join(r.relatedThrough.map(codeLink))) : null);
  }

  function render() {
    writeURL();
    const text = state.find.trim().toLowerCase();
    const match = (s) => !text || s.toLowerCase().includes(text);
    const cardText = (c) => [c.id, c.name, c.provision, c.plainEnglish, c.quote, ...(c.implementedBy || []).map((x) => x.rule)].join(" ");
    const cardOk = (c) => (!state.instrument || instrument(c) === state.instrument) && (!state.priority || c.priority === state.priority) && match(cardText(c));
    const ruleOk = (r) => (!state.priority || r.priority === state.priority) && match(`${r.id} ${r.name}`)
      && (!state.instrument || [...r.supports, ...r.conflicts, ...r.context].some((id) => cards.get(id) && instrument(cards.get(id)) === state.instrument));
    let list, item, what;
    if (state.view === "gaps") [list, item, what] = [data.cards.filter((c) => !(c.implementedBy || []).length && cardOk(c)), cardItem, "legislation rules with no code rule"];
    else if (state.view === "covered") [list, item, what] = [data.cards.filter((c) => (c.implementedBy || []).length && cardOk(c)), cardItem, "legislation rules with a code rule"];
    else if (state.view === "all") [list, item, what] = [data.cards.filter(cardOk), cardItem, "legislation rules"];
    else if (state.view === "nobasis") [list, item, what] = [data.codeRules.filter((r) => !r.supports.length && !r.conflicts.length && ruleOk(r)), ruleItem, "code rules with no legal basis"];
    else if (state.view === "basis") [list, item, what] = [data.codeRules.filter((r) => r.supports.length && ruleOk(r)), ruleItem, "code rules with a legal basis"];
    else [list, item, what] = [data.codeRules.filter((r) => r.conflicts.length && ruleOk(r)), ruleItem, "code rules that may conflict with a provision"];
    if (state.lrule) {
      const i = list.findIndex((c) => c.id === state.lrule);
      if (i >= state.shown) state.shown = i + 20;
    }
    document.getElementById("count").textContent = `${list.length} ${what}`;
    const withRule = data.cards.filter((c) => (c.implementedBy || []).length).length;
    // Each tile is a filter: a click shows its list, and a second click goes back to the default list.
    const stat = (n, label, view) => el("button", { type: "button", class: `leg-stat${state.view === view ? " on" : ""}`,
      "aria-pressed": state.view === view ? "true" : "false", title: `Show the ${label}`,
      onclick: () => { state.view = state.view === view && view !== "gaps" ? "gaps" : view; state.shown = 150; state.lrule = "";
        document.getElementById("view").value = state.view; render(); } }, el("b", {}, String(n)), label);
    main.replaceChildren(...[
      el("div", { class: "leg-head" },
        el("p", {}, `AI extracted ${data.cards.length} legislation rules from the legislation in the dev graph, `,
          `and matched them with ${data.checkedCodeRules} code rules of the slice (generated ${data.generated.slice(0, 10)}). `,
          "A legislation rule with no code rule is a possible gap in the system. A code rule with no legal basis can be policy or practice. ",
          "Commonwealth law (for example a consumer protection Act) is not in the graph, so many code rules can have no legal basis."),
        el("div", { class: "leg-stats" },
          stat(data.cards.length, "legislation rules", "all"), stat(withRule, "legislation rules with a code rule", "covered"),
          stat(data.cards.length - withRule, "possible gaps", "gaps"),
          stat(data.codeRules.filter((r) => r.supports.length).length, "code rules with a legal basis", "basis"),
          stat(data.codeRules.filter((r) => r.conflicts.length).length, "code rules that may conflict", "conflicts"))),
      el("ul", { class: "leg-list" }, list.slice(0, state.shown).map(item)),
      list.length > state.shown ? el("div", { class: "leg-more" }, el("button", { type: "button", onclick: () => { state.shown += 300; render(); } },
        `Show ${Math.min(300, list.length - state.shown)} more of ${list.length - state.shown}`)) : null].filter(Boolean));
    if (state.lrule) document.getElementById(state.lrule)?.scrollIntoView({ block: "start" });
  }
  render();
}
