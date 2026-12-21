#!/usr/bin/env node
// Headless runner. This is the CI gate: it exits non-zero when the current
// prompt regresses against a stored baseline, so a pull request cannot merge.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { getEmbedder } from "./js/model.js";
import { getPrompt } from "./js/prompts.js";
import { runEval, compareRuns, THRESHOLDS } from "./js/evalrun.js";
import { renderReport } from "./js/report.js";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf("--" + name);
  return i === -1 ? fallback : args[i + 1];
};
const configId = opt("config", "v1");
const baselinePath = opt("baseline", null);
const outPath = opt("out", `runs/${configId}.json`);
const reportPath = opt("report", null);
const slackUrl = opt("slack", process.env.REGRESSWELL_SLACK_WEBHOOK || null);

const pct = (x) => (x * 100).toFixed(1) + "%";
const config = getPrompt(configId);
const embed = await getEmbedder();
const run = await runEval({ config, embed });

mkdirSync("runs", { recursive: true });
writeFileSync(outPath, JSON.stringify(run, null, 2));

console.log(`regresswell · config ${configId} · ${run.aggregates.n} cases`);
console.log(`overall ${pct(run.aggregates.passRate)}  faithful ${pct(run.aggregates.faithfulRate)}  facts ${pct(run.aggregates.factsRecall)}  p95 ${run.aggregates.p95ms.toFixed(1)}ms  confidence ${run.aggregates.calibration.correctMean.toFixed(2)} right vs ${run.aggregates.calibration.wrongMean.toFixed(2)} wrong`);
console.log("");
console.log("category        pass   n");
for (const [cat, v] of Object.entries(run.aggregates.byCategory)) {
  console.log(`${cat.padEnd(14)} ${pct(v.rate).padStart(6)} ${String(v.n).padStart(4)}`);
}

let code = 0;
if (baselinePath) {
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  const cmp = compareRuns(baseline, run, THRESHOLDS);
  console.log("");
  console.log(`against ${baseline.configId}: overall ${cmp.overallDeltaPts >= 0 ? "+" : ""}${cmp.overallDeltaPts.toFixed(1)} pts`);
  for (const c of cmp.categories) {
    if (c.deltaPts !== 0) console.log(`  ${c.cat.padEnd(13)} ${(c.deltaPts >= 0 ? "+" : "") + c.deltaPts.toFixed(1)} pts  ${c.severity}`);
  }
  if (cmp.newlyFailing.length) console.log(`  newly failing: ${cmp.newlyFailing.join(", ")}`);
  if (cmp.newlyPassing.length) console.log(`  newly passing: ${cmp.newlyPassing.join(", ")}`);
  console.log(`verdict: ${cmp.verdict.toUpperCase()}`);
  if (reportPath) writeFileSync(reportPath, renderReport({ run, baseline, cmp }));
  code = cmp.verdict === "critical" ? 2 : cmp.verdict === "warn" ? 1 : 0;

  if (slackUrl) {
    const text = `regresswell: prompt ${run.configId} vs ${baseline.configId} — ${cmp.verdict.toUpperCase()}, overall ${cmp.overallDeltaPts >= 0 ? "+" : ""}${cmp.overallDeltaPts.toFixed(1)} pts, worst ${cmp.worst.cat} ${cmp.worst.deltaPts.toFixed(1)} pts. Newly failing: ${cmp.newlyFailing.join(", ") || "none"}.`;
    const res = await fetch(slackUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
    console.log(`slack: ${res.status}`);
  }
}
process.exit(code);
