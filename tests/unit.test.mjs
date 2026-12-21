import test from "node:test";
import assert from "node:assert/strict";
import { CASES, CATEGORIES } from "../js/cases.js";
import { extractFacts, classify, buildIndex } from "../js/feature.js";
import { summaryFaithful, summaryPolicy, factsRecall, calibration, percentile } from "../js/scorers.js";
import { aggregate, compareRuns, drift, THRESHOLDS } from "../js/evalrun.js";
import { PROMPTS, diffPrompts, promptText } from "../js/prompts.js";

// A deterministic stand-in for the embedding model: hashed bag of words.
// Tests must not download weights, and the logic under test is the harness.
const fakeEmbed = async (texts) =>
  texts.map((t) => {
    const v = new Array(64).fill(0);
    for (const w of t.toLowerCase().match(/[a-z0-9]+/g) || []) {
      let h = 0;
      for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) % 64;
      v[h] += 1;
    }
    const n = Math.hypot(...v) || 1;
    return v.map((x) => x / n);
  });

test("golden set: 96 cases, 16 per category, unique ids", () => {
  assert.equal(CASES.length, 96);
  for (const cat of CATEGORIES) assert.equal(CASES.filter((c) => c.cat === cat).length, 16, cat);
  assert.equal(new Set(CASES.map((c) => c.id)).size, CASES.length);
});

test("golden set: every expected fact really appears in its ticket", () => {
  for (const c of CASES) {
    for (const f of c.facts) {
      assert.ok(c.text.toLowerCase().includes(f.toLowerCase()), `${c.id} missing ${f}`);
    }
  }
});

test("golden set: every case carries at least one difficulty tag", () => {
  for (const c of CASES) assert.ok(c.tags.length > 0, c.id);
});

test("extractFacts pulls orders, amounts, emails and phones", () => {
  const f = extractFacts("Invoice INV-2291 says $89.00, order #A-10482, mail a@b.co or call +91 99000 12345");
  assert.deepEqual(f.orders.sort(), ["#A-10482", "INV-2291"].sort());
  assert.deepEqual(f.amounts, ["$89.00"]);
  assert.deepEqual(f.emails, ["a@b.co"]);
  assert.equal(f.phones.length, 1);
});

test("extractFacts returns empty arrays for a ticket with nothing to carry", () => {
  const f = extractFacts("The app crashes on launch.");
  assert.deepEqual(f, { orders: [], amounts: [], emails: [], phones: [] });
});

test("summaryFaithful rejects an invented identifier and accepts a carried one", () => {
  assert.equal(summaryFaithful("refund: I want my money back (INV-2291)", "please refund INV-2291"), true);
  assert.equal(summaryFaithful("refund: refund INV-9999", "please refund INV-2291"), false);
});

test("the summary masks contact details instead of echoing them", async () => {
  const cfg = { ...PROMPTS.v1, threshold: -1 };
  const index = await buildIndex(cfg, fakeEmbed);
  const text = "Mail sam@brightlane.example about the refund, or call +91 99000 12345.";
  const [vec] = await fakeEmbed([text]);
  const out = classify(vec, text, cfg, index);
  assert.ok(!out.summary.includes("sam@brightlane.example"));
  assert.ok(!out.summary.includes("99000"));
  assert.ok(out.summary.includes("[email]"));
});

test("summaryPolicy enforces the length cap and blocks leaked contact details", () => {
  const cfg = { summary: { maxChars: 40 } };
  assert.equal(summaryPolicy("billing: short and fine", cfg).ok, true);
  assert.equal(summaryPolicy("x".repeat(60), cfg).lengthOk, false);
  assert.equal(summaryPolicy("billing: mail me at a@b.co", cfg).noPii, false);
});

test("factsRecall is partial, not all-or-nothing", () => {
  const r = { facts: { orders: ["INV-2291"], amounts: [] } };
  assert.equal(factsRecall(r, ["INV-2291", "$89.00"]), 0.5);
  assert.equal(factsRecall(r, []), 1);
});

test("percentile is the nearest-rank p95", () => {
  const xs = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(xs, 50), 50);
  assert.equal(percentile(xs, 95), 95);
  assert.equal(percentile([], 95), 0);
});

test("calibration separates correct from wrong confidences", () => {
  const c = calibration([
    { pass: true, confidence: 0.9 },
    { pass: true, confidence: 0.8 },
    { pass: false, confidence: 0.2 }
  ]);
  assert.ok(Math.abs(c.correctMean - 0.85) < 1e-9);
  assert.equal(c.wrongMean, 0.2);
  assert.ok(c.gap > 0.5);
});

test("a hard rule overrides the model and is named in the result", async () => {
  const cfg = { ...PROMPTS.v2, threshold: -1 };
  const index = await buildIndex(cfg, fakeEmbed);
  const [vec] = await fakeEmbed(["I was charged twice, please check the payment"]);
  const out = classify(vec, "I was charged twice, please check the payment", cfg, index);
  assert.equal(out.category, "billing");
  assert.equal(out.ruleFired, "money-is-billing");
});

test("a rule's unless-clause suppresses the override", async () => {
  const cfg = { ...PROMPTS.v2, threshold: -1 };
  const index = await buildIndex(cfg, fakeEmbed);
  const text = "refund please, you charged my card twice";
  const [vec] = await fakeEmbed([text]);
  const out = classify(vec, text, cfg, index);
  assert.equal(out.ruleFired, null);
});

test("the confidence floor sends a weak match to unclear", async () => {
  const cfg = { ...PROMPTS.v1, threshold: 0.99 };
  const index = await buildIndex(cfg, fakeEmbed);
  const [vec] = await fakeEmbed(["hello"]);
  const out = classify(vec, "hello", cfg, index);
  assert.equal(out.category, "unclear");
});

const runOf = (passRate, catRate) => ({
  configId: "t",
  aggregates: {
    passRate,
    byCategory: Object.fromEntries(CATEGORIES.map((c) => [c, { n: 16, pass: Math.round(catRate * 16), rate: catRate }]))
  },
  cases: []
});

test("comparison calls a 8-point category drop critical", () => {
  const cmp = compareRuns(runOf(0.9, 0.9), runOf(0.9, 0.8));
  assert.equal(cmp.verdict, "critical");
  assert.equal(cmp.worst.severity, "critical");
});

test("comparison calls a 3-point drop a warning", () => {
  const cmp = compareRuns(runOf(0.9, 0.9), runOf(0.9, 0.86));
  assert.equal(cmp.verdict, "warn");
});

test("comparison passes a run that is no worse", () => {
  const cmp = compareRuns(runOf(0.9, 0.9), runOf(0.92, 0.9));
  assert.equal(cmp.verdict, "pass");
});

test("comparison names the cases that flipped in each direction", () => {
  const base = { configId: "a", aggregates: { passRate: 0.5, byCategory: Object.fromEntries(CATEGORIES.map((c) => [c, { n: 1, pass: 1, rate: 1 }])) }, cases: [{ id: "x", pass: true }, { id: "y", pass: false }] };
  const cur = { configId: "b", aggregates: { passRate: 0.5, byCategory: Object.fromEntries(CATEGORIES.map((c) => [c, { n: 1, pass: 1, rate: 1 }])) }, cases: [{ id: "x", pass: false }, { id: "y", pass: true }] };
  const cmp = compareRuns(base, cur);
  assert.deepEqual(cmp.newlyFailing, ["x"]);
  assert.deepEqual(cmp.newlyPassing, ["y"]);
});

test("drift flags a slow decline that no single run would call a regression", () => {
  const runs = [0.9, 0.89, 0.88, 0.87].map((p) => runOf(p, p));
  const d = drift(runs);
  assert.equal(d.flagged, true);
  assert.ok(d.slopePts < -0.5);
});

test("drift stays quiet on a flat series and on too few runs", () => {
  assert.equal(drift([0.9, 0.9, 0.9, 0.9].map((p) => runOf(p, p))).flagged, false);
  assert.equal(drift([0.9, 0.8].map((p) => runOf(p, p))).flagged, false);
});

test("aggregate counts per-category pass rates and tag breakdowns", () => {
  const rows = [
    { cat: "billing", pass: true, factsRecall: 1, summaryFaithful: true, summaryPolicy: { ok: true }, confidence: 0.5, ms: 1, tags: ["easy"] },
    { cat: "billing", pass: false, factsRecall: 0, summaryFaithful: false, summaryPolicy: { ok: true }, confidence: 0.2, ms: 3, tags: ["easy", "multi"] },
    { cat: "refund", pass: true, factsRecall: 1, summaryFaithful: true, summaryPolicy: { ok: true }, confidence: 0.6, ms: 2, tags: ["edge"] }
  ];
  const a = aggregate(rows);
  assert.equal(a.n, 3);
  assert.equal(a.byCategory.billing.rate, 0.5);
  assert.equal(a.byCategory.refund.rate, 1);
  assert.equal(a.byTag.multi.rate, 0);
  assert.equal(a.byTag.easy.rate, 0.5);
  assert.equal(a.faithfulRate, 2 / 3);
  assert.equal(a.ruleFirings, 0);
  assert.equal(a.ruleChanges, 0);
});

test("prompt diff names what changed between two versions", () => {
  const d = diffPrompts(PROMPTS.v1, PROMPTS.v2);
  assert.ok(d.some((x) => x.includes("technical")));
  assert.ok(d.some((x) => x.includes("money-is-billing")));
});

test("prompt text includes the label description and its hints", () => {
  const t = promptText("billing", PROMPTS.v1.labels.billing);
  assert.ok(t.includes("invoice"));
  assert.ok(t.includes("receipt"));
});

test("every prompt version is internally consistent", () => {
  for (const p of Object.values(PROMPTS)) {
    for (const cat of CATEGORIES) assert.ok(p.labels[cat], `${p.id} missing ${cat}`);
    for (const rule of p.rules) assert.ok(CATEGORIES.includes(rule.then), `${p.id} rule targets unknown label`);
    assert.ok(p.threshold > 0 && p.threshold < 1);
  }
  assert.deepEqual(THRESHOLDS, { warnPct: 3, criticalPct: 8, overallCriticalPct: 5 });
});
