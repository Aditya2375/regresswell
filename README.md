# regresswell

A regression test for the behaviour of an AI feature.

You change a prompt. Three examples look better, so you ship it. Two days later billing complaints are landing in the refund queue. A normal test suite cannot see that, because the API still returns 200 and the code still compiles. This is version control for model behaviour: a human-labelled golden set, per-category scoring, a diff against the last known-good run, and a CI check that refuses a change when a category gets meaningfully worse.

**Live demo:** https://aditya2375.github.io/regresswell/ — pick a prompt version, run the evaluation in your browser, and read the regression report. The embedding model runs locally in WebAssembly; no ticket text leaves the page.

## What the demo shows

The feature under test is a support-ticket triage model: 96 hand-written, hand-labelled tickets across six categories (billing, refund, technical, account, shipping, cancellation), tagged by difficulty family (easy, edge, multi-issue, angry, Hinglish, PII).

Three prompt versions are compared against the same set:

| Version | What changed |
|---|---|
| v1 | Label descriptions only. The baseline. |
| v2 | Technical exemplars added, plus a keyword guardrail: any money word goes to billing unless the first sentence says "refund". |
| v3 | The guardrail is removed and the refund label is taught the phrasings it was missing. |

### v1, the baseline

| Category | Pass rate | Cases |
|---|---|---|
| billing | 62.5% | 16 |
| refund | 93.8% | 16 |
| technical | 62.5% | 16 |
| account | 87.5% | 16 |
| shipping | 87.5% | 16 |
| cancellation | 100.0% | 16 |

Overall **82.3%**, faithful summaries 93.8%, fact recall 100.0%.

### v2 against v1: the regression this tool exists to catch

| Category | Pass rate | Cases |
|---|---|---|
| billing | 87.5% | 16 |
| refund | 56.3% | 16 |
| technical | 62.5% | 16 |
| account | 87.5% | 16 |
| shipping | 87.5% | 16 |
| cancellation | 93.8% | 16 |

- billing **+25.0 pts**, because the guardrail works on its intended target
- refund **-37.5 pts**, critical, past the 8-point threshold
- cancellation -6.3 pts, a warning
- overall 79.2% (-3.1 pts)
- verdict **CRITICAL**, exit code 2

The cause is not what the change looks like it is doing. The guardrail fires on 18 tickets and changes the answer on **none** of them: by then the new billing exemplars ("I was billed twice", "the invoice amount is wrong") already pull every money-shaped ticket into billing, including refunds phrased as "my money back" or "the payment returned". The rule that was written to fix billing is decoration; the exemplars next to it caused the damage. That is exactly the class of change an eyeball review approves and a per-category gate refuses.

### v3 against v1: a fix that still has a cost

| Category | Pass rate | Cases |
|---|---|---|
| billing | 68.8% | 16 |
| refund | 100.0% | 16 |
| technical | 75.0% | 16 |
| account | 81.3% | 16 |
| shipping | 87.5% | 16 |
| cancellation | 100.0% | 16 |

Overall +3.1 pts, refund back to 100%, technical +12.5 pts, but account **-6.3 pts**: a receipt request and an authenticator question now read as technical. The gate reports the warning instead of hiding it inside an average, which is the point.

## How it works

- **Prompt registry** (`js/prompts.js`): each version is an immutable object holding label descriptions, exemplars, a confidence floor and optional hard rules. `diffPrompts` prints the structural delta between two versions.
- **Feature under test** (`js/feature.js`): embeds the ticket with `all-MiniLM-L6-v2`, scores it against each label description and exemplar, applies the rules, extracts order ids and amounts, and writes a one-line summary carrying those facts.
- **Scorers** (`js/scorers.js`): category match, fact recall, summary faithfulness (every identifier in the summary must exist in the ticket), summary policy (length cap, no leaked emails or phone numbers), confidence calibration (mean confidence on right versus wrong), latency percentiles.
- **Comparison** (`js/evalrun.js`): per-category pass-rate delta with the 3-point warning and 8-point critical thresholds from the build spec, newly failing and newly passing case lists, and slow-drift detection over the last five runs.
- **Report** (`js/report.js`): one standalone HTML file, no network, safe to attach to a pull request.
- **CI gate** (`eval.mjs`): the same code path, headless. `node eval.mjs --config v2 --baseline runs/v1.json` exits 2 on a critical regression, so a workflow can block the merge.

## Run it

```sh
npm install
npm test                                      # 23 unit tests, no model download
node eval.mjs --config v1 --out runs/v1.json  # produce a baseline
node eval.mjs --config v2 --baseline runs/v1.json --report runs/report-v2.html
echo $?                                       # 2: critical regression
```

Open `index.html` behind any static server for the browser version (`python3 -m http.server`).

## Limits, stated plainly

- The feature under test is a small local embedding classifier, not a frontier model. That is deliberate: it keeps the demo free, offline and deterministic, and the harness does not care what the feature is. The same scorers, comparison and gate apply to any function that maps a ticket to a label and a summary.
- 96 cases is enough to catch a 6-point category shift and not enough to prove a 1-point one. The thresholds come from the build spec; they are not a statistical claim.
- The confidence number is a softmax over label scores, so it is comparable within a run. It is not a calibrated probability of correctness and this README does not pretend otherwise.
- Drift detection is a least-squares slope over the last five runs. It flags a trend; it does not prove a cause.

## Licence

MIT. Copyright (c) 2026 Aditya Kulkarni.
