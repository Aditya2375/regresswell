// Scorers. Each one answers a different question and is scored independently so
// a regression can be attributed instead of averaged away.
const FACT_TOKEN = /#?\b[A-Z]?-?\d{3,6}\b|(?:\$|₹|€|£)\s?\d[\d,]*(?:\.\d{2})?/g;

export function categoryPass(result, expected) {
  return result.category === expected;
}

export function factsRecall(result, expectedFacts) {
  if (!expectedFacts || expectedFacts.length === 0) return 1;
  const pool = [...result.facts.orders, ...result.facts.amounts].map((s) => s.replace(/\s+/g, "").toUpperCase());
  const found = expectedFacts.filter((f) => pool.includes(f.replace(/\s+/g, "").toUpperCase()));
  return found.length / expectedFacts.length;
}

// A summary is faithful when every identifier or amount in it appears in the
// source ticket. This catches invented order numbers, the failure mode that
// makes a triage summary worse than useless.
export function summaryFaithful(summary, ticket) {
  const inSummary = (summary.match(FACT_TOKEN) || []).map((s) => s.replace(/\s+/g, "").toUpperCase());
  const inTicket = (ticket.match(FACT_TOKEN) || []).map((s) => s.replace(/\s+/g, "").toUpperCase());
  return inSummary.every((t) => inTicket.includes(t));
}

export function summaryPolicy(summary, config) {
  const max = (config.summary && config.summary.maxChars) || 160;
  const noPii = !/[\w.+-]+@[\w-]+\.[\w.]{2,}/.test(summary) && !/\+?\d[\d\s-]{8,}\d/.test(summary);
  return { lengthOk: summary.length <= max, noPii, ok: summary.length <= max && noPii };
}

export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

// Calibration, reported as separation rather than a single Brier number: a
// confidence score is useful when it is higher on the cases the model gets
// right than on the cases it gets wrong.
export function calibration(results) {
  const right = results.filter((r) => r.pass).map((r) => r.confidence);
  const wrong = results.filter((r) => !r.pass).map((r) => r.confidence);
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  return { correctMean: mean(right), wrongMean: mean(wrong), gap: mean(right) - mean(wrong), nWrong: wrong.length };
}
