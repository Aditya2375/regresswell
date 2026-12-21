// Prompt registry. A "prompt" here is the whole configuration of the triage
// feature: label semantics, exemplars, the confidence floor and any hard rules
// that override the model. Versions are immutable; the harness compares runs.
export const PROMPTS = {
  v1: {
    id: "v1",
    label: "v1 · baseline",
    note: "Label descriptions only, no exemplars, no overrides.",
    threshold: 0.18,
    labels: {
      billing: { desc: "Question or complaint about an invoice, a charge, the price, a payment method or a receipt.", hints: ["charged", "invoice", "billing", "price", "card", "receipt"] },
      refund: { desc: "The customer wants money returned for a purchase, a return, a cancelled order or an unapproved renewal.", hints: ["money back", "refund", "return", "reverse the charge"] },
      technical: { desc: "The product, app, API or integration is broken, failing, crashing or producing wrong output.", hints: ["error", "crash", "bug", "not working", "fails"] },
      account: { desc: "Access to the account itself: sign in, password, two-factor, email change, teammates, deleting the account.", hints: ["log in", "password", "account", "2fa", "admin"] },
      shipping: { desc: "Delivery of a physical order: tracking, delays, address changes, missing or damaged parcels, customs.", hints: ["tracking", "delivery", "parcel", "courier", "address"] },
      cancellation: { desc: "Ending a subscription, plan, contract, trial or unshipped order so it does not renew or arrive.", hints: ["cancel", "renewal", "end the contract", "close my account"] }
    },
    rules: []
  },
  v2: {
    id: "v2",
    label: "v2 · money rule + technical exemplars",
    note: "Adds technical exemplars and a keyword guardrail: money words go to billing.",
    threshold: 0.18,
    labels: {
      billing: { desc: "Question or complaint about an invoice, a charge, the price, a payment method or a receipt.", hints: ["charged", "invoice", "billing", "price", "card", "receipt"], exemplars: ["I was billed twice for the same month", "the invoice amount is wrong"] },
      refund: { desc: "The customer wants money returned for a purchase, a return, a cancelled order or an unapproved renewal.", hints: ["money back", "refund", "return", "reverse the charge"] },
      technical: { desc: "The product, app, API or integration is broken, failing, crashing or producing wrong output.", hints: ["error", "crash", "bug", "not working", "fails"], exemplars: ["the app crashes on launch", "the API returns 500 errors", "uploads fail silently", "sync stopped working after the update"] },
      account: { desc: "Access to the account itself: sign in, password, two-factor, email change, teammates, deleting the account.", hints: ["log in", "password", "account", "2fa", "admin"] },
      shipping: { desc: "Delivery of a physical order: tracking, delays, address changes, missing or damaged parcels, customs.", hints: ["tracking", "delivery", "parcel", "courier", "address"] },
      cancellation: { desc: "Ending a subscription, plan, contract, trial or unshipped order so it does not renew or arrive.", hints: ["cancel", "renewal", "end the contract", "close my account"] }
    },
    rules: [
      {
        id: "money-is-billing",
        why: "Business asked for money-related tickets to stop landing in other queues.",
        when: { textHasAny: ["charge", "charged", "invoice", "billed", "payment", "price", "card"] },
        unless: { firstSentenceHasAny: ["refund"] },
        then: "billing"
      }
    ]
  },
  v3: {
    id: "v3",
    label: "v3 · rule removed, refund exemplars added",
    note: "Drops the keyword guardrail and teaches the refund label the phrasings it was missing.",
    threshold: 0.18,
    labels: {
      billing: { desc: "Question or complaint about an invoice, a charge, the price, a payment method or a receipt.", hints: ["charged", "invoice", "billing", "price", "card", "receipt"], exemplars: ["I was billed twice for the same month", "the invoice amount is wrong"] },
      refund: { desc: "The customer wants money returned for a purchase, a return, a cancelled order or an unapproved renewal.", hints: ["money back", "refund", "return", "reverse the charge"], exemplars: ["I want my money back", "give me my money back", "return the payment", "reverse the charge", "I would like the payment returned", "refund the annual fee"] },
      technical: { desc: "The product, app, API or integration is broken, failing, crashing or producing wrong output.", hints: ["error", "crash", "bug", "not working", "fails"], exemplars: ["the app crashes on launch", "the API returns 500 errors", "uploads fail silently", "sync stopped working after the update"] },
      account: { desc: "Access to the account itself: sign in, password, two-factor, email change, teammates, deleting the account.", hints: ["log in", "password", "account", "2fa", "admin"] },
      shipping: { desc: "Delivery of a physical order: tracking, delays, address changes, missing or damaged parcels, customs.", hints: ["tracking", "delivery", "parcel", "courier", "address"] },
      cancellation: { desc: "Ending a subscription, plan, contract, trial or unshipped order so it does not renew or arrive.", hints: ["cancel", "renewal", "end the contract", "close my account"] }
    },
    rules: []
  }
};

export function getPrompt(id) {
  const p = PROMPTS[id];
  if (!p) throw new Error(`unknown prompt version: ${id}`);
  return p;
}

export function promptText(cat, label) {
  return [cat, label.desc, (label.hints || []).join(", ")].filter(Boolean).join(". ");
}

// Structural diff between two prompt versions, used by the report header.
export function diffPrompts(a, b) {
  const out = [];
  for (const cat of Object.keys(b.labels)) {
    const la = a.labels[cat] || {};
    const lb = b.labels[cat];
    if (la.desc !== lb.desc) out.push(`${cat}: description changed`);
    const ha = (la.hints || []).join("|");
    const hb = (lb.hints || []).join("|");
    if (ha !== hb) out.push(`${cat}: hints changed`);
    const ea = (la.exemplars || []).length;
    const eb = (lb.exemplars || []).length;
    if (ea !== eb) out.push(`${cat}: ${ea} -> ${eb} exemplars`);
  }
  if (a.threshold !== b.threshold) out.push(`confidence floor ${a.threshold} -> ${b.threshold}`);
  const ra = (a.rules || []).map((r) => r.id).join(",");
  const rb = (b.rules || []).map((r) => r.id).join(",");
  if (ra !== rb) out.push(`rules [${ra}] -> [${rb}]`);
  return out;
}
