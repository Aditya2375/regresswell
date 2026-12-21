import { PROMPTS, getPrompt, diffPrompts } from "./js/prompts.js";
import { getEmbedder } from "./js/model.js";
import { runEval, compareRuns, drift } from "./js/evalrun.js";
import { renderReport } from "./js/report.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"'`]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" }[c]));
const pct = (x) => (x * 100).toFixed(1) + "%";
const signed = (x) => (x >= 0 ? "+" : "") + x.toFixed(1);
const RUNS_KEY = "regresswell.runs";
const state = { run: null, cmp: null, filter: "all", runs: JSON.parse(localStorage.getItem(RUNS_KEY) || "[]") };

const baselines = {};
async function loadBaseline(id) {
  if (baselines[id]) return baselines[id];
  const res = await fetch(`runs/${id}.json`);
  if (!res.ok) throw new Error(`no stored baseline for ${id}`);
  baselines[id] = await res.json();
  return baselines[id];
}

function setStatus(text, bad = false) {
  $("status").textContent = text;
  $("status").className = "pill" + (bad ? " err" : "");
}

function renderCards() {
  if (!state.run) return;
  const a = state.run.aggregates;
  const cmp = state.cmp;
  const cards = [
    ["Overall pass", pct(a.passRate)],
    ["Against baseline", cmp ? signed(cmp.overallDeltaPts) + " pts" : "—"],
    ["Verdict", cmp ? `<span class="badge ${cmp.verdict}">${cmp.verdict}</span>` : "—"],
    ["Faithful summaries", pct(a.faithfulRate)],
    ["Fact recall", pct(a.factsRecall)],
    ["Rule firings", String(a.ruleFirings)]
  ];
  $("cards").innerHTML = cards.map(([k, v]) => `<div class="card"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("");
}

function renderCats() {
  const body = $("cats").querySelector("tbody");
  if (!state.cmp) { body.innerHTML = ""; return; }
  body.innerHTML = state.cmp.categories.map((c) => {
    const cls = c.deltaPts < 0 ? "neg" : c.deltaPts > 0 ? "pos" : "";
    return `<tr><td>${c.cat}</td><td class="num">${pct(c.base)}</td><td class="num">${pct(c.cur)}</td><td class="num delta ${cls}">${signed(c.deltaPts)} pts</td><td><span class="badge ${c.severity}">${c.severity}</span></td></tr>`;
  }).join("");
}

function renderCases() {
  const body = $("cases").querySelector("tbody");
  if (!state.run) { body.innerHTML = ""; return; }
  const flipped = new Set(state.cmp ? state.cmp.newlyFailing : []);
  const fixed = new Set(state.cmp ? state.cmp.newlyPassing : []);
  const rows = state.run.cases.filter((r) => {
    if (state.filter === "failing") return !r.pass;
    if (state.filter === "flipped") return flipped.has(r.id);
    if (state.filter === "fixed") return fixed.has(r.id);
    return true;
  });
  body.innerHTML = rows.map((r) => `<tr class="${r.pass ? "dim" : ""}">
    <td>${r.id}${flipped.has(r.id) ? ' <span class="badge critical">new</span>' : ""}${fixed.has(r.id) ? ' <span class="badge pass">fixed</span>' : ""}</td>
    <td>${r.expected}</td><td>${r.got}</td><td>${esc(r.ruleFired || "—")}</td>
    <td class="num">${r.confidence.toFixed(2)}</td><td>${esc(r.summary)}</td></tr>`).join("")
    || `<tr><td colspan="6">Nothing in this view.</td></tr>`;
}

function renderSpark() {
  const runs = state.runs.slice(-16);
  $("spark").innerHTML = runs.map((r) => `<i style="height:${Math.max(4, r.rate * 34)}px" title="${esc(r.config)} ${pct(r.rate)}"></i>`).join("");
  const d = drift(state.runs.map((r) => ({ aggregates: { passRate: r.rate } })));
  $("drift").textContent = state.runs.length < 3 ? "need 3 runs to trend" : d.flagged ? `slow drift ${d.slopePts.toFixed(1)} pts/run` : `trend ${d.slopePts.toFixed(1)} pts/run`;
  $("drift").className = "pill" + (d.flagged ? " err" : "");
}

async function run() {
  const configId = $("config").value;
  const baselineId = $("baseline").value;
  const config = getPrompt(configId);
  $("note").textContent = `${config.label} — ${config.note}${configId === baselineId ? " (baseline and candidate are the same version; the delta will be zero)" : ""}`;
  $("run").disabled = true;
  try {
    setStatus("loading model…");
    const embed = await getEmbedder((p) => {
      if (p.status === "progress" && p.file) setStatus(`loading ${p.file.split("/").pop()} ${Math.round(p.progress || 0)}%`);
    });
    setStatus("running 96 cases…");
    const started = performance.now();
    const current = await runEval({ config, embed });
    const baseline = await loadBaseline(baselineId);
    state.run = current;
    state.cmp = compareRuns(baseline, current);
    state.runs.push({ at: Date.now(), config: configId, rate: current.aggregates.passRate });
    state.runs = state.runs.slice(-40);
    localStorage.setItem(RUNS_KEY, JSON.stringify(state.runs));
    renderCards(); renderCats(); renderCases(); renderSpark();
    setStatus(`${((performance.now() - started) / 1000).toFixed(1)}s · ${state.cmp.verdict}`, state.cmp.verdict === "critical");
  } catch (err) {
    setStatus(String(err.message || err), true);
  } finally {
    $("run").disabled = false;
  }
}

$("run").addEventListener("click", run);
$("tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-filter]");
  if (!b) return;
  state.filter = b.dataset.filter;
  for (const btn of $("tabs").querySelectorAll("button")) btn.setAttribute("aria-pressed", String(btn === b));
  renderCases();
});
$("report").addEventListener("click", () => {
  if (!state.run || !state.cmp) return;
  const html = renderReport({ run: state.run, baseline: baselines[$("baseline").value], cmp: state.cmp });
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const a = document.createElement("a");
  a.href = url; a.download = `regresswell-${state.run.configId}.html`; a.click();
  URL.revokeObjectURL(url);
});
$("slack").addEventListener("click", async () => {
  if (!state.cmp) return;
  const c = state.cmp;
  const text = `:rotating_light: Prompt ${state.run.configId} regressed against ${$("baseline").value}: overall ${signed(c.overallDeltaPts)} pts. Worst: ${c.worst.cat} ${signed(c.worst.deltaPts)} pts (${c.worst.severity}). Newly failing: ${c.newlyFailing.join(", ") || "none"}.`;
  await navigator.clipboard.writeText(JSON.stringify({ text }, null, 2));
  $("slack").textContent = "Copied";
  setTimeout(() => ($("slack").textContent = "Copy Slack alert"), 1500);
});
renderSpark();
