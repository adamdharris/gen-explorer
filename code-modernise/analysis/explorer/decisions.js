// The decision review deck (decision-context-design.md, sections 6.1 and 6.2). One record at a time: a decision, a
// permitted action, or a candidate that the referee rejected. The quotes of the sources and the rule cards of the code
// are side by side. An SME gives a verdict (Right, Wrong or not wanted, Not sure) and a note in their own words.
// The data is data/<slice>/decisions.json (build_decisions.py). The verdicts go to analysis/<slice>/DECISION_REVIEWS.json:
// through the explorer service when it serves this page (service/decision_reviews.py: a vote on the SME group route, which
// writes the file when 2 SMEs agree), else as drafts in this browser and a download of the file. A downloaded file is a
// draft only: build_gates.py counts an entry only when the service's item log has its decided item. The page never
// changes the records themselves.
import { el, pill, loadJSON, pickSlice, navShell, AI_FOOTER, ruleClauses, stateBlock, errorState, reviewPill, segmented } from "./common.js";

const q = new URLSearchParams(location.search);
const { slices, slice } = await pickSlice();
const state = { mode: q.get("mode") === "blind" ? "blind" : "deck", stage: q.get("stage") || "", topic: q.get("topic") || "",
  group: q.get("group") || "", todo: q.get("todo") === "1", record: q.get("record") || "" };
const shell = navShell({ page: "decisions", slices, slice, view: state.mode, onView: (v) => { state.mode = v; state.record = ""; shell.setView(v); render(true); } });
document.getElementById("ai-note").textContent = `${AI_FOOTER} Every record on this page is AI output until an SME reviews it. The legislation quotes are not legal advice.`;
const main = document.getElementById("main");
const filters = document.getElementById("filters");

const KIND = { decision: "Decision", action: "Permitted action", reject: "Referee reject" };
const VERDICT_TEXT = { confirmed: "Right", wrong: "Wrong, or not wanted", discuss: "Not sure" };
// For a reject, the verdict is on the referee (build_decisions.py).
const REJECT_TEXT = { confirmed: "Right: the referee was right to leave it out", wrong: "Wrong: the referee was wrong, the record is real",
  discuss: "Not sure" };
const GROUP_WHY = {
  1: "Only the code supports this record. No knowledge base answer or provision states it. Is it a real business rule?",
  2: "The referee rejected this candidate on a judgement of scope or kind, not because a quote failed. The referee can be wrong.",
  3: "This record rests on a P0 rule card.",
  4: "",
};
const DRAFTS = `explorer.decisionDrafts.${slice}`;
const readDrafts = () => { try { return JSON.parse(localStorage.getItem(DRAFTS)) || {}; } catch { return {}; } };

let data = null, deck = null, byId = new Map(), service = null, reviews = {}, built = {};
async function load() {
  main.replaceChildren(stateBlock({ kind: "loading", title: "Loading the decision deck…", detail: `Reading the decisions of ${slice}.` }));
  main.setAttribute("aria-busy", "true");
  try {
    data = await loadJSON(`data/${slice}/decisions.json`);
  } catch (err) {
    main.removeAttribute("aria-busy");
    main.replaceChildren(err.kind === "missing"
      ? stateBlock({ kind: "missing", title: "This slice has no decision deck", detail: `Run mine_decisions.py for a stage of ${slice}, then build_decisions.py ${slice}.` })
      : errorState(err, { what: "the decision deck", retry: load }));
    return;
  }
  // The explorer service writes the verdicts. A plain web server cannot: then the verdicts are drafts in this browser.
  try {
    const h = await fetch("/api/health", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
    if (h?.writes?.includes("decision reviews")) service = await loadJSON(`/api/decision-reviews?slice_id=${encodeURIComponent(slice)}`);
  } catch { service = null; }
  main.removeAttribute("aria-busy");
  built = data.reviews || {};
  reviews = service ? service.reviews : { ...built, ...readDrafts() };
  deck = data.stages.find((s) => s.id === state.stage) || data.stages[0];
  state.stage = deck.id;
  byId = new Map(deck.records.map((r) => [r.id, r]));
  shell.foot({ pills: [pill("AI extracted", "AI agents mined these decisions and actions from knowledge base, the legislation and the rule cards. A referee agent checked each quote."), pill("Not reviewed")], built: data.generated });
  document.getElementById("stage").textContent = `${deck.journeyName} · ${deck.id}: ${deck.title}`;
  saveRoute();
  start();
}
load();

// Where a verdict goes: a pill in the header says it in words.
function saveRoute() {
  const box = document.getElementById("save-route");
  box.replaceChildren(service
    ? el("span", { class: "dr-route on", title: `The explorer service writes each verdict to ${service.file} at once.` }, `Saves to ${service.file}`)
    : el("span", { class: "dr-route", title: "This web server cannot write files. Each verdict stays in this browser until you download DECISION_REVIEWS.json and put it in the analysis folder of the slice." },
      "Drafts in this browser: download to save"));
}

function start() {
  render(!state.record);
  document.addEventListener("keydown", (e) => {
    const t = e.target;
    if (e.ctrlKey || e.altKey || e.metaKey || /INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable) return;
    if (e.key === "n" || e.key === "j") { e.preventDefault(); step(1); }
    else if (e.key === "p" || e.key === "k") { e.preventDefault(); step(-1); }
    else if (["1", "2", "3"].includes(e.key)) {
      const r = main.querySelectorAll('.dr-verdict input[type="radio"]')[+e.key - 1];
      if (r) { e.preventDefault(); r.checked = true; r.focus(); }
    }
  });
}

// The records of the open view, in review order. The blind sample keeps its own order and leaves out the rejects.
function queue() {
  if (state.mode === "blind") return deck.blind.map((id) => byId.get(id)).filter(Boolean);
  return deck.records.filter((r) => (!state.topic || r.topic === state.topic) && (!state.group || String(r.group) === state.group)
    && (!state.todo || !reviews[r.id] || r.id === state.record));
}
function step(d) {
  const list = queue(), i = list.findIndex((r) => r.id === state.record);
  const next = list[Math.max(0, Math.min(list.length - 1, i + d))];
  if (next && next.id !== state.record) { state.record = next.id; render(false, true); }
}

function writeURL() {
  const u = new URL(location); u.search = "";
  u.searchParams.set("slice", slice);
  if (data.stages.length > 1) u.searchParams.set("stage", state.stage);
  if (state.mode === "blind") u.searchParams.set("mode", "blind");
  else {
    if (state.topic) u.searchParams.set("topic", state.topic);
    if (state.group) u.searchParams.set("group", state.group);
    if (state.todo) u.searchParams.set("todo", "1");
  }
  if (state.record) u.searchParams.set("record", state.record);
  history.replaceState(null, "", u);
}

// The filter row: topic, group, "not reviewed only", the reviewer, the progress and the download.
function renderFilters() {
  const blind = state.mode === "blind";
  const sel = (label, value, options, on) => el("label", {}, label, el("select", { "aria-label": label, onchange: (e) => on(e.target.value) },
    options.map(([v, t]) => el("option", { value: v, selected: v === value ? true : null }, t))));
  const topicTitle = (t) => `${t.topic} (${t.decisions + t.actions + t.rejects})`;
  const reviewer = localStorage.getItem("explorer.reviewer") || "";
  const who = service
    ? sel("Reviewer", reviewer, [["", "Choose…"], ...service.reviewers.map((p) => [p, p])], (v) => { localStorage.setItem("explorer.reviewer", v); })
    : el("label", {}, "Reviewer", el("input", { type: "text", value: reviewer, placeholder: "Your name", "aria-label": "Reviewer", size: 16,
      oninput: (e) => localStorage.setItem("explorer.reviewer", e.target.value.trim()) }));
  const list = queue(), done = list.filter((r) => reviews[r.id]).length;
  const drafts = Object.entries(readDrafts()).filter(([id, e]) => JSON.stringify(built[id]) !== JSON.stringify(e)).length;
  filters.replaceChildren(...[
    segmented([["deck", "Review deck", "Every record, in review order"], ["blind", "Blind sample", "20 records with no agent verdict, lenses or agreement"]],
      state.mode, (v) => { state.mode = v; state.record = ""; shell.setView(v); render(true); }, "Mode").el,
    blind ? el("span", { class: "muted" }, `${deck.blind.length} records (${deck.blindRule}). The lenses, the referee and the agreement are hidden.`) : [
      sel("Topic", state.topic, [["", `All (${deck.records.length})`], ...deck.topics.map((t) => [t.key, topicTitle(t)])], (v) => { state.topic = v; state.record = ""; render(true); }),
      sel("Group", state.group, [["", "All"], ...Object.entries(data.groups).map(([g, t]) => [g, `${g}. ${t} (${deck.records.filter((r) => String(r.group) === g && (!state.topic || r.topic === state.topic)).length})`])],
        (v) => { state.group = v; state.record = ""; render(true); }),
      el("label", {}, el("input", { type: "checkbox", checked: state.todo ? true : null, onchange: (e) => { state.todo = e.target.checked; state.record = ""; render(true); } }), "Not reviewed only")],
    who,
    el("span", { class: "spacer" }),
    el("span", { class: "muted", role: "status", id: "progress" }, `${done} of ${list.length} reviewed`),
    service ? null : el("button", { type: "button", class: "tb-btn", onclick: download,
      title: "Download DECISION_REVIEWS.json: the verdicts of the last build and the drafts of this browser. Put it in the analysis folder of the slice." },
    `Download DECISION_REVIEWS.json${drafts ? ` (${drafts} new)` : ""}`)].flat().filter(Boolean));
}

function download() {
  const file = { system: slice, version: 1, reviews: Object.fromEntries(Object.entries(reviews).sort(([a], [b]) => a.localeCompare(b))) };
  const a = el("a", { href: URL.createObjectURL(new Blob([JSON.stringify(file, null, 1)], { type: "application/json" })), download: "DECISION_REVIEWS.json" });
  document.body.append(a); a.click(); a.remove();
}

// The queue at the left: the records in review order, under their group, with a mark for each verdict.
function renderQueue(list) {
  const mark = (r) => {
    const v = reviews[r.id]?.verdict;
    return el("span", { class: `dr-mark ${v || "none"}`, "aria-hidden": "true" }, { confirmed: "✓", wrong: "✗", discuss: "?" }[v] || "·");
  };
  const item = (r) => el("li", {}, el("button", { type: "button", class: "dr-item", "aria-current": r.id === state.record ? "true" : null,
    onclick: () => { state.record = r.id; render(false, true); } }, mark(r),
  el("span", { class: "dr-item-t" }, el("span", { class: "muted" }, `${KIND[r.kind]} · ${r.topic.split("/").pop()}`), el("br"), r.title),
  el("span", { class: "sr-only" }, reviews[r.id] ? ` (${VERDICT_TEXT[reviews[r.id].verdict]})` : " (not reviewed)")));
  if (state.mode === "blind") return el("ol", { class: "dr-queue-list" }, list.map(item));
  return d3.groups(list, (r) => r.group).map(([g, rs]) => [el("h3", {}, `${g}. ${data.groups[g]} (${rs.length})`), el("ol", { class: "dr-queue-list" }, rs.map(item))]);
}

let restoreQueueFocus = false;
function render(resetRecord = false, focusCard = false) {
  const list = queue();
  if (resetRecord || !list.some((r) => r.id === state.record)) state.record = list.find((r) => !reviews[r.id])?.id || list[0]?.id || "";
  writeURL();
  renderFilters();
  const r = byId.get(state.record);
  const qBox = el("nav", { class: "dr-queue", "aria-label": "Records to review" }, list.length ? renderQueue(list)
    : stateBlock({ kind: "empty", title: "No record in this view", detail: state.todo ? "Every record of these filters has a verdict." : "Try another topic or group.",
      actions: [["Show every record", () => { state.topic = ""; state.group = ""; state.todo = false; render(true); }]] }));
  main.replaceChildren(qBox, el("section", { class: "dr-card", "aria-label": "Record" }, r ? card(r) : null));
  requestAnimationFrame(() => qBox.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" }));
  if (focusCard) main.querySelector(".dr-card h2")?.focus();
  if (restoreQueueFocus) { restoreQueueFocus = false; qBox.querySelector('[aria-current="true"]')?.focus(); }
}

const link = (href, text, title) => el("a", { href, title, target: href.startsWith("http") ? "_blank" : null, rel: href.startsWith("http") ? "noopener" : null }, text);
const list = (xs) => (xs?.length ? el("ul", {}, xs.map((x) => el("li", {}, x))) : el("span", { class: "muted" }, "none given"));
const field = (k, v) => (v === undefined || v === null || v === "" ? null : el("div", { class: "dr-field" }, el("b", {}, `${k}: `), v));

// One record: what it says, what the agents did (not in the blind sample), the quotes and the code side by side, and the verdict.
function card(r) {
  const blind = state.mode === "blind";
  const kind = r.kind === "reject" ? r.candidateKind : r.kind;
  const topic = deck.topics.find((t) => t.key === r.topic);
  const pos = queue().findIndex((x) => x.id === r.id) + 1, total = queue().length;
  const follows = r.decisionId && byId.get(r.decisionId);
  const rev = reviews[r.id];
  return [
    el("div", { class: "dr-head" },
      el("span", { class: `dr-kind ${r.kind}` }, KIND[r.kind]), " ",
      el("span", { class: "chip", title: topic?.title }, `Topic: ${r.topic.split("/").pop()}`), " ",
      !blind ? el("span", { class: "chip" }, `Group ${r.group}: ${data.groups[r.group]}`) : null, " ",
      r.p0 && !blind ? el("span", { class: "chip p0", title: "A rule card of this record is P0." }, "P0 rule") : null, " ",
      r.kind === "reject" && rev ? pill(`SME: ${{ confirmed: "referee right", wrong: "referee wrong", discuss: "not sure" }[rev.verdict]}`,
        `An SME review entry says: ${REJECT_TEXT[rev.verdict]}.${rev.note ? ` Note: ${rev.note}` : ""}`) : reviewPill(rev?.verdict, rev?.note),
      el("span", { class: "spacer" }),
      el("span", { class: "muted" }, `${pos} of ${total}`), " ",
      el("button", { type: "button", class: "tb-btn", disabled: pos <= 1 ? true : null, onclick: () => step(-1), title: "Previous record (P)" }, "Previous"), " ",
      el("button", { type: "button", class: "tb-btn", disabled: pos >= total ? true : null, onclick: () => step(1), title: "Next record (N)" }, "Next")),
    el("h2", { tabindex: "-1" }, r.title),
    el("div", { class: "muted mono" }, r.id),
    !blind && GROUP_WHY[r.group] ? el("p", { class: "dr-why" }, GROUP_WHY[r.group]) : null,
    el("div", { class: "dr-fields" },
      kind === "decision" ? [field("Question", r.question), field("Decider", r.decider), field("Outcomes", list(r.outcomes)), field("Inputs", list(r.inputs))]
        : [field("Actor", r.actor), field("Limits", r.limits || el("span", { class: "muted" }, "none given")),
          field("Follows the decision", follows ? el("button", { type: "button", class: "link", onclick: () => { state.record = follows.id; render(false, true); }, title: "Open the decision" }, follows.title) : r.decision)]),
    blind ? el("p", { class: "dr-blind-note" }, "Blind sample: the agents' lenses, the referee and the agreement are hidden, so that you judge the record on its sources and its code.")
      : agents(r),
    el("div", { class: "dr-side" },
      el("section", { "aria-labelledby": "dr-src-h" }, el("h3", { id: "dr-src-h" }, `What the sources say (${r.quotes.length})`),
        r.quotes.length ? r.quotes.map(quote) : el("p", { class: "muted" }, "No quote. Only the code supports this record.")),
      el("section", { "aria-labelledby": "dr-code-h" }, el("h3", { id: "dr-code-h" }, `What the code does (${r.rules.length} rule ${r.rules.length === 1 ? "card" : "cards"})`),
        r.rules.length ? r.rules.map(rule) : el("p", { class: "muted" }, "No rule card."))),
    verdictForm(r),
  ];
}

// What the agents did: the lenses that found it, the agreement, the referee and the note of the agents for the SME.
function agents(r) {
  const n = (data.lenses || []).length || 3;
  return el("div", { class: "dr-agents" },
    el("h3", {}, "What the agents did"),
    r.kind === "reject"
      ? [field("Referee", el("span", {}, el("b", { class: "dr-rej" }, "rejected it. "), r.referee)),
        field("Kind of reject", r.rejectKind === "judgement" ? "a judgement of scope or kind (a doubtful reject)" : "a quote did not hold, or it is the same as another record"),
        field("Found by", `the ${r.lenses.join(", ")} lens, in round ${r.round}`)]
      : [field("Found by", `${r.lenses.length} of ${n} lenses (${r.lenses.join(", ")})`),
        field("Agreement", r.agreement === "agreed" ? "agreed (two or more lenses)" : r.agreement),
        field("Referee", el("span", {}, el("b", {}, "kept it. "), r.referee))],
    field("Source of the record", r.noBusinessSource ? "code only (no business source)" : (r.origin || []).join(", ")),
    r.note ? field("Note of the agents for the SME", r.note) : null);
}

function quote(x) {
  const kind = x.kind === "legislation" ? "Legislation" : x.kind === "kbase" ? "knowledge base" : x.kind || "Source";
  return el("figure", { class: "dr-quote" },
    el("blockquote", {}, x.quote),
    el("figcaption", {}, el("span", { class: "chip" }, kind), " ",
      x.url ? link(x.url, `${x.title}`, x.kind === "kbase" ? "Opens the knowledge base answer (corporate network only)" : "Opens the provision on the legislation website") : x.title,
      x.kind === "legislation" ? [" ", pill("Not legal advice")] : null,
      x.holds === false ? el("div", { class: "dr-warn" }, "The script did not find this quote in the source.") : null));
}

function rule(id) {
  const c = deck.rules[id];
  if (!c) return el("div", { class: "dr-rule" }, el("b", {}, id), el("span", { class: "muted" }, ": not in the rules index"));
  return el("article", { class: "dr-rule" },
    el("div", {}, link(`rules.html?slice=${encodeURIComponent(slice)}&inspect=${encodeURIComponent(id)}`, id, "Open the rule card on the Rules page"), ": ",
      el("b", {}, c.name), " ", el("span", { class: c.priority === "P0" ? "chip p0" : "chip" }, c.priority), " ", el("span", { class: "muted" }, c.kind || ""),
      c.onStage ? null : el("span", { class: "muted" }, " · not on this stage")),
    el("div", {}, c.plainEnglish),
    ruleClauses(c),
    c.smeQuestion ? el("div", { class: "dr-sme-q" }, el("b", {}, "SME question of the rule card: "), c.smeQuestion) : null,
    c.block ? el("div", {}, link(`code.html?slice=${encodeURIComponent(slice)}&block=${encodeURIComponent(c.block)}&tab=rules&rule=${encodeURIComponent(id)}`,
      `Open the code: ${c.block.replace(/-TR$/, "")}`, "Open the block and the lines of this rule in the Code Explorer")) : null);
}

// The verdict: three radio buttons and a note. For a reject, the words say that the verdict is on the referee.
function verdictForm(r) {
  const rev = reviews[r.id], words = r.kind === "reject" ? REJECT_TEXT : VERDICT_TEXT;
  const name = `verdict-${r.id}`;
  const note = el("textarea", { id: "dr-note", rows: 3, maxlength: 2000, placeholder: "Why, in your words. For example the knowledge base answer or the section that settles it." });
  note.value = rev?.note || "";
  const status = el("p", { class: "dr-status", role: "status" });
  // The service route of a decision vote (service/routes.json, decision-review-group): an SME group, a reason, and a
  // hit policy that a decision table needs. One vote does not decide the record: the votes so far are shown.
  const route = service?.route, open = service?.open?.[r.id];
  const needReason = !!route?.reasonRequired;
  const policies = r.kind === "decision" ? route?.fields?.hit_policy || [] : [];
  const policy = policies.length ? el("select", { id: "dr-hit" }, el("option", { value: "" }, "Not given"), policies.map((h) => el("option", { value: h }, h))) : null;
  const sofar = open?.votes?.length
    ? el("p", { class: "muted" }, `Votes so far (${open.votes.length} of ${open.quorum} the same needed): `
      + open.votes.map((x) => `${x.actor}: ${VERDICT_TEXT[x.outcome]}${x.fields?.hit_policy ? `, ${x.fields.hit_policy}` : ""}${x.blind ? " (blind sample)" : ""}`).join("; ") + ".")
    : null;
  const save = async (next) => {
    const v = form.querySelector(`input[name="${CSS.escape(name)}"]:checked`)?.value;
    const actor = (localStorage.getItem("explorer.reviewer") || "").trim();
    if (!v) { status.textContent = "Choose Right, Wrong or Not sure first."; form.querySelector("input")?.focus(); return; }
    if (!actor) { status.textContent = "Give the reviewer's name first, in the row above."; document.querySelector('#filters [aria-label="Reviewer"]')?.focus(); return; }
    const blind = state.mode === "blind";
    if (service && needReason && !note.value.trim()) { status.textContent = "Give the reason first: this vote needs one."; note.focus(); return; }
    if (service) {
      status.textContent = "Saving…";
      try {
        const res = await fetch(`/api/decision-reviews/${encodeURIComponent(r.id)}`, { method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ verdict: v, note: note.value, actor, blind, hit_policy: policy?.value || "", slice_id: slice }) });
        const body = await res.json();
        if (!res.ok) { status.textContent = `Not saved: ${body.error || `HTTP ${res.status}`}`; return; }
        service.open = { ...service.open };
        if (body.open) service.open[r.id] = body.open; else delete service.open[r.id];
        if (body.entry) {
          reviews[r.id] = body.entry;
          status.textContent = body.state === "no_consensus"
            ? `Saved. The SMEs did not give the same verdict, so ${body.file} has Not sure for this record.`
            : `Saved. ${body.entry.quorum} SMEs gave the same verdict, and it is written to ${body.file}.`;
        }
        else status.textContent = `Your vote is saved. ${body.open ? `${body.open.quorum} SMEs must give the same verdict before ${body.file} gets it.` : ""}`;
      } catch (e) { status.textContent = `Not saved: the explorer service did not answer (${e.message}).`; return; }
    } else {
      const entry = { verdict: v, at: new Date().toISOString(), title: r.title, reviewer: actor, via: "decision review deck (download)",
        ...(note.value.trim() ? { note: note.value.trim() } : {}), ...(blind ? { blind: true } : {}) };
      const d = readDrafts(); d[r.id] = entry; localStorage.setItem(DRAFTS, JSON.stringify(d));
      reviews[r.id] = entry;
      status.textContent = "Kept in this browser. Download DECISION_REVIEWS.json to save it.";
    }
    if (next) { const was = state.record; step(1); if (state.record === was) render(); }
    else { restoreQueueFocus = false; const msg = status.textContent; render(); main.querySelector(".dr-status").textContent = msg; main.querySelector(".dr-verdict button")?.focus(); }
  };
  const form = el("form", { class: "dr-verdict", onsubmit: (e) => { e.preventDefault(); save(false); } },
    el("fieldset", {},
      el("legend", {}, r.kind === "reject" ? "Your verdict on the referee's reject" : "Your verdict on this record"),
      Object.entries(words).map(([v, t], i) => el("label", { class: "dr-radio" },
        el("input", { type: "radio", name, value: v, checked: rev?.verdict === v ? true : null }), ` ${t} `, el("kbd", { "aria-hidden": "true" }, String(i + 1))))),
    el("label", { for: "dr-note", class: "dr-note-l" }, service && needReason ? "Reason (required)" : "Note (optional)"), note,
    policy ? el("label", { for: "dr-hit", class: "dr-note-l" }, "Hit policy, if you confirm (a decision table needs the group to agree on one)") : null, policy,
    sofar,
    el("div", { class: "dr-actions" },
      el("button", { type: "submit", class: "tb-btn" }, service ? "Save" : "Keep the verdict"),
      el("button", { type: "button", class: "tb-btn primary", onclick: () => save(true) }, service ? "Save and next" : "Keep and next"),
      rev ? el("span", { class: "muted" }, `Last verdict: ${VERDICT_TEXT[rev.verdict]}, ${rev.reviewer || "reviewer not given"}, ${String(rev.at).slice(0, 16).replace("T", " ")}${rev.blind ? ", blind sample" : ""}.`) : null),
    status,
    el("p", { class: "muted dr-keys" }, "Keys outside the note: N or J next, P or K previous, 1, 2 or 3 choose a verdict. An AI suggestion is not a verdict: only a person gives one."));
  return form;
}
