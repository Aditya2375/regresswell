// The AI feature under test: semantic triage of a support ticket.
//
// It is deliberately small and fully local: a sentence-embedding model scores
// the ticket against the label semantics written in the prompt, exemplars in
// the prompt pull the score toward the phrasings they cover, and optional hard
// rules override the result. Changing the prompt changes the behaviour, which
// is exactly what the harness needs to detect.
import { cosine } from "./model.js";
import { promptText } from "./prompts.js";

const ORDER_RE = /#\s?[A-Z]?-?\d{3,6}|\b(?:INV|ORD|PO|SO|TKT)-\d{3,6}\b/g;
const AMOUNT_RE = /(?:\$|₹|€|£)\s?\d[\d,]*(?:\.\d{2})?/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.]{2,}/g;
const PHONE_RE = /\+?\d[\d\s-]{8,}\d/g;

const uniq = (xs) => [...new Set(xs)];

export function extractFacts(text) {
  const orders = uniq((text.match(ORDER_RE) || []).map((s) => s.replace(/\s+/g, "").toUpperCase()));
  const amounts = uniq((text.match(AMOUNT_RE) || []).map((s) => s.replace(/\s+/g, "")));
  const emails = uniq(text.match(EMAIL_RE) || []);
  const phones = uniq((text.match(PHONE_RE) || []).map((s) => s.trim()));
  return { orders, amounts, emails, phones };
}

export async function buildIndex(config, embed) {
  const cats = Object.keys(config.labels);
  const labelTexts = cats.map((c) => promptText(c, config.labels[c]));
  const exemplarTexts = cats.flatMap((c) => (config.labels[c].exemplars || []).map((e) => ({ c, e })));
  const vecs = await embed([...labelTexts, ...exemplarTexts.map((x) => x.e)]);
  const labelVecs = {};
  cats.forEach((c, i) => { labelVecs[c] = vecs[i]; });
  const exemplarVecs = {};
  exemplarTexts.forEach((x, i) => {
    (exemplarVecs[x.c] = exemplarVecs[x.c] || []).push(vecs[labelTexts.length + i]);
  });
  return { labelVecs, exemplarVecs, cats };
}

// Sentence boundary is punctuation followed by whitespace or end of string, so
// a dot inside an email address or a decimal does not end the sentence.
function firstSentence(text) {
  const m = text.trim().match(/^.*?[.!?](?=\s|$)/s);
  return (m ? m[0] : text).trim();
}

function ruleMatches(rule, text) {
  const lower = text.toLowerCase();
  const any = (list) => (list || []).some((w) => lower.includes(w.toLowerCase()));
  if (rule.when && rule.when.textHasAny && !any(rule.when.textHasAny)) return false;
  if (rule.unless && rule.unless.firstSentenceHasAny && any(rule.unless.firstSentenceHasAny)) return false;
  return true;
}

export function classify(ticketVec, text, config, index) {
  const scores = {};
  for (const cat of index.cats) {
    const labelSim = cosine(ticketVec, index.labelVecs[cat]);
    const ex = index.exemplarVecs[cat] || [];
    const exSim = ex.length ? Math.max(...ex.map((v) => cosine(ticketVec, v))) : null;
    scores[cat] = exSim === null ? labelSim : 0.55 * labelSim + 0.45 * exSim;
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  let category = ranked[0][0];
  let confidence = ranked[0][1] - ranked[1][1];
  let ruleFired = null;

  let ruleChanged = false;
  for (const rule of config.rules || []) {
    if (ruleMatches(rule, text)) {
      ruleFired = rule.id;
      ruleChanged = rule.then !== category;
      category = rule.then;
      confidence = 0.5; // an override is a decision, not a model margin
      break;
    }
  }

  if (ranked[0][1] < config.threshold && !ruleFired) {
    category = "unclear";
    confidence = ranked[0][1];
  }

  const facts = extractFacts(text);
  // The summary is shown in reports and pasted into tickets, so contact details
  // are masked here rather than only scored for later.
  const safeSentence = firstSentence(text.replace(EMAIL_RE, "[email]").replace(PHONE_RE, "[phone]"));
  const parts = [category + ":"];
  parts.push(safeSentence);
  const carried = [...facts.orders, ...facts.amounts];
  if (carried.length) parts.push("(" + carried.join(", ") + ")");
  let summary = parts.join(" ").replace(/\s+/g, " ").trim();
  const max = (config.summary && config.summary.maxChars) || 160;
  if (summary.length > max) summary = summary.slice(0, max - 1).trimEnd() + "…";

  return { category, confidence, scores, ruleFired, facts, summary };
}

export async function runFeature(text, config, index, embed) {
  const started = performance.now();
  const [vec] = await embed([text]);
  const out = classify(vec, text, config, index);
  return { ...out, ms: performance.now() - started };
}
