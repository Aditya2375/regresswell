// Run orchestration, comparison and drift. No model loading here: the caller
// injects the embedder so the browser and the CLI run identical code.
import { CASES, CATEGORIES } from "./cases.js";
import { buildIndex, classify } from "./feature.js";
import { categoryPass, factsRecall, summaryFaithful, summaryPolicy, percentile, calibration } from "./scorers.js";

export const THRESHOLDS = { warnPct: 3, criticalPct: 8, overallCriticalPct: 5 };

const rate = (n, d) => (d === 0 ? 0 : n / d);

export function aggregate(results) {
  const byCat = {};
  for (const cat of CATEGORIES) {
    const rows = results.filter((r) => r.cat === cat);
    byCat[cat] = { n: rows.length, pass: rows.filter((r) => r.pass).length, rate: rate(rows.filter((r) => r.pass).length, rows.length) };
  }
  const tags = {};
  for (const r of results) for (const t of r.tags || []) {
    tags[t] = tags[t] || { n: 0, pass: 0 };
    tags[t].n++; if (r.pass) tags[t].pass++;
  }
  for (const t of Object.keys(tags)) tags[t].rate = rate(tags[t].pass, tags[t].n);
  const passes = results.filter((r) => r.pass).length;
  return {
    n: results.length,
    pass: passes,
    passRate: rate(passes, results.length),
    byCategory: byCat,
    byTag: tags,
    factsRecall: results.reduce((a, r) => a + r.factsRecall, 0) / (results.length || 1),
    faithfulRate: rate(results.filter((r) => r.summaryFaithful).length, results.length),
    policyRate: rate(results.filter((r) => r.summaryPolicy.ok).length, results.length),
    calibration: calibration(results),
    p50ms: percentile(results.map((r) => r.ms), 50),
    p95ms: percentile(results.map((r) => r.ms), 95),
    ruleFirings: results.filter((r) => r.ruleFired).length,
    ruleChanges: results.filter((r) => r.ruleChanged).length
  };
}

export async function runEval({ config, cases = CASES, embed }) {
  const index = await buildIndex(config, embed);
  const vectors = await embed(cases.map((c) => c.text));
  const results = cases.map((c, i) => {
    const t0 = performance.now();
    const r = classify(vectors[i], c.text, config, index);
    const ms = performance.now() - t0;
    return {
      id: c.id, cat: c.cat, expected: c.cat, got: r.category, confidence: r.confidence,
      ruleFired: r.ruleFired, ruleChanged: r.ruleChanged, pass: categoryPass(r, c.cat), factsRecall: factsRecall(r, c.facts),
      summaryFaithful: summaryFaithful(r.summary, c.text), summaryPolicy: summaryPolicy(r.summary, config),
      summary: r.summary, ms, tags: c.tags
    };
  });
  return { configId: config.id, at: new Date().toISOString(), cases: results, aggregates: aggregate(results) };
}

const sev = (deltaPts, t = THRESHOLDS) => (deltaPts <= -t.criticalPct ? "critical" : deltaPts <= -t.warnPct ? "warn" : "ok");

export function compareRuns(baseline, current, t = THRESHOLDS) {
  const categories = CATEGORIES.map((cat) => {
    const b = baseline.aggregates.byCategory[cat];
    const c = current.aggregates.byCategory[cat];
    const deltaPts = (c.rate - b.rate) * 100;
    return { cat, base: b.rate, cur: c.rate, deltaPts, severity: sev(deltaPts, t) };
  });
  const baseById = new Map(baseline.cases.map((r) => [r.id, r]));
  const newlyFailing = current.cases.filter((r) => !r.pass && baseById.get(r.id) && baseById.get(r.id).pass).map((r) => r.id);
  const newlyPassing = current.cases.filter((r) => r.pass && baseById.get(r.id) && !baseById.get(r.id).pass).map((r) => r.id);
  const overallDeltaPts = (current.aggregates.passRate - baseline.aggregates.passRate) * 100;
  const worst = categories.reduce((a, b) => (b.deltaPts < a.deltaPts ? b : a), categories[0]);
  const verdict = worst.severity === "critical" || overallDeltaPts <= -t.overallCriticalPct ? "critical"
    : categories.some((c) => c.severity === "warn") || overallDeltaPts < 0 ? "warn" : "pass";
  return { categories, newlyFailing, newlyPassing, overallDeltaPts, worst, verdict };
}

// Slow drift: a run that is individually fine but a trend that is not.
export function drift(runs, window = 5) {
  const recent = runs.slice(-window);
  if (recent.length < 3) return { flagged: false, slopePts: 0, points: recent.map((r) => r.aggregates.passRate) };
  const xs = recent.map((_, i) => i);
  const ys = recent.map((r) => r.aggregates.passRate * 100);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const slope = xs.reduce((acc, x, i) => acc + (x - mx) * (ys[i] - my), 0) / xs.reduce((acc, x) => acc + (x - mx) ** 2, 0);
  return { flagged: slope <= -1, slopePts: slope, points: ys };
}
