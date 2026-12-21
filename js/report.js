// Standalone HTML report: one file, no network, safe to attach to a PR.
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pct = (x) => (x * 100).toFixed(1) + "%";

export function renderReport({ run, baseline, cmp }) {
  const rows = cmp.categories.map((c) => {
    const cls = c.severity === "critical" ? "bad" : c.severity === "warn" ? "warn" : "ok";
    return `<tr class="${cls}"><td>${esc(c.cat)}</td><td>${pct(c.base)}</td><td>${pct(c.cur)}</td><td>${(c.deltaPts >= 0 ? "+" : "") + c.deltaPts.toFixed(1)} pts</td><td>${c.severity}</td></tr>`;
  }).join("");
  const failing = run.cases.filter((r) => !r.pass).map((r) => `<tr><td>${esc(r.id)}</td><td>${esc(r.expected)}</td><td>${esc(r.got)}</td><td>${r.ruleFired ? esc(r.ruleFired) : "—"}</td><td>${esc(r.summary)}</td></tr>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Regression report ${esc(run.configId)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:2rem;color:#111}table{border-collapse:collapse;margin:1rem 0}td,th{border:1px solid #ddd;padding:.35rem .6rem;text-align:left;font-size:14px}.bad{background:#fde8e8}.warn{background:#fff6e0}.ok{background:#eefaf0}h1{font-size:1.3rem}code{background:#f4f4f4;padding:0 .25rem}</style></head><body>
<h1>Model regression report · ${esc(run.configId)} → ${esc(baseline.configId)}</h1>
<p>Verdict: <strong>${esc(cmp.verdict)}</strong> · overall ${(cmp.overallDeltaPts >= 0 ? "+" : "") + cmp.overallDeltaPts.toFixed(1)} points · generated ${esc(run.at)}</p>
<h2>By category</h2><table><tr><th>Category</th><th>Baseline</th><th>Current</th><th>Delta</th><th>Severity</th></tr>${rows}</table>
<h2>Cases failing on ${esc(run.configId)} (${run.cases.filter((r) => !r.pass).length})</h2>
<table><tr><th>Case</th><th>Expected</th><th>Predicted</th><th>Rule</th><th>Summary</th></tr>${failing}</table>
<h2>Run metrics</h2><p>faithful summaries ${pct(run.aggregates.faithfulRate)} · fact recall ${pct(run.aggregates.factsRecall)} · p95 ${run.aggregates.p95ms.toFixed(1)}ms · confidence ${run.aggregates.calibration.correctMean.toFixed(2)} on correct vs ${run.aggregates.calibration.wrongMean.toFixed(2)} on wrong · rule overrides ${run.aggregates.overrides}</p>
</body></html>`;
}
