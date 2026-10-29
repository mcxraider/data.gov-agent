# Hermes evaluation methodology

Completed experiment: **tap-eval-001**. Hermes answers were collected on 28 October 2026; references, grading and AI adjudications were completed on 29 October 2026 (Asia/Singapore). See the [benchmark report](benchmark-report.md) for results and the [published evidence](evidence/tap-eval-001/README.md) for per-case materials and offline verification.

This document describes the completed procedure. The [original 45/5 protocol](evidence/tap-eval-001/original-protocol/methodology.md) and [frozen amended snapshot](evidence/tap-eval-001/frozen/methodology.md) are retained unchanged as historical records; their prospective wording is not the current execution status.

## Purpose and scope

The benchmark assesses whether the application selects suitable public datasets and produces defensible answers, rather than merely fluent prose. It covers 50 curated cases: dataset discovery, schema/coverage interpretation, numerical analysis, joins, time series, chart requests, ambiguity, unavailable data and uncertainty. This matches the intended officer workflow but does not estimate reliability across all public-sector questions.

The [source snapshot](data/questions.json) preserves the original questions and provenance. The [effective questions and case notes](evidence/tap-eval-001/frozen/questions.json) preserve the actual wording, overrides, expectations and assignments used in this experiment. Reviewers should use those effective questions when assessing an answer; they are not necessarily identical to the original source wording.

## Completed procedure

1. Freeze the experiment configuration, effective questions, shared context, rubric and initial assignment before Hermes execution. Run one trial per case, each in a fresh session, with the policy-maker profile and evaluation date 28 October 2026. Preserve the question and answer used for grading; do not rerun a wrong answer to select a better result.
2. Generate independent comparison references using the evaluator's Claude subscription through **Claude Code with Claude Opus 5.5 at high effort and full internet access**, as confirmed by the evaluator. Reference generation and source access were dated 29 October 2026; exact times were not recorded. Hermes did not receive these references. Retain original reference answers and their metadata, including limitations.
3. Grade all 50 question–reference–Hermes triplets with **`gpt-6.1-sol` at high reasoning effort** through the API. The grader received the effective question, shared context, frozen case notes and text answers; it had no external tools or chart images. Preserve its exact request, response text and original judgment.
4. Investigate all six `needs_review` cases with two Codex AI adjudicators using official evidence and retained artifacts. A further Codex review examined all five failures. Preserve original grades and append adjudications bound to judgment IDs and answer/reference hashes. Six unresolved judgments became passes; five failures were upheld. These are AI adjudications, not human labels.
5. Report original and adjudicated passes over all 50 assigned cases. Missing, failed and unresolved cases remain in the denominator. All 50 executions and grades completed in this experiment; the original score was 39/50 and the AI-adjudicated score was 45/50.

## Protocol amendment and fairness

The initial protocol assigned 45 cases to automated grading and five to human chart review. On 29 October, after Hermes execution and reference generation, the evaluator changed this to AI text grading for all 50 cases. The [dated amendment](evidence/tap-eval-001/protocol-amendments.json), original assignment and amended assignment are published. The final score is not a result under the original mixed-review protocol. Chart-image correctness remains unmeasured.

Reference-agent access was broader than Hermes access. The frozen experiment's `source_policy` says `official_only`, while its reference internet-access field was left null. The evaluator subsequently confirmed full internet access for reference generation; that confirmation does not retroactively change the frozen configuration. Hermes had dataset retrieval/analysis tools but no general web search or browser. This is an asymmetric application benchmark with reference-assisted review, not a controlled model comparison. Adjudication relied on official supporting sources; model-generated references are designated comparison answers, not independently proven truth.

Both answerers were intended to use the same frozen profile/date and effective prompt. Some case interpretations were supplied only to the grader. In particular, q022's 12-month freshness cutoff was not shown to Hermes. Its failure is retained under the frozen rubric but is weak evidence of a user-facing defect. Do not describe every case expectation as shared context. The next benchmark should put consequential interpretations directly in the user-visible question before collecting answers.

Hermes caches are snapshots. Record access dates, local cache times and hashes where available, and investigate differing vintages before judging numerical discrepancies. q011 required explicit reconciliation of a retained snapshot against a newer official download; that correction does not validate freshness or completeness of other caches.

## Grading rubric

Judge substantive correctness rather than wording. Check dataset suitability, filters, date coverage, units, denominators, arithmetic, completeness, interpretation and support for claims. Equivalent defensible methods can pass.

- **Pass:** the information and required main points are substantively correct, including material numbers.
- **Fail:** a material numerical/definition/period error, an omitted required main point, invented precision, or an unsupported answer to an unanswerable premise. There is no partial credit.
- **Needs review:** the reference plausibly contains an error, evidence conflicts, source vintages cannot be reconciled, or ambiguity prevents a defensible verdict. Disagreement alone is not an agent error.

No blanket percentage tolerance or target pass rate was set. Equivalent values at valid rounding precision are accepted. The frozen configuration has no metric-specific tolerances. A justified limitation or clarification can pass when required context or data is unavailable; it must not be replaced by fabricated precision. See the [actual grader prompt](evidence/tap-eval-001/frozen/grader.md) and per-case grader requests for the exact scoring instructions. That prompt retains a reference to human chart review from the initial plan; no scored human/chart review was performed after the amendment.

## Execution and retained evidence

Execution used the Hermes Runs API inside the private Compose network, with concurrency one and a 1,200-second case deadline. Recovery retries reused the frozen payload/idempotency key; a completed answer was not regenerated. Stop allowed 60 seconds for reconciliation. Terminal outcomes were persisted, and EOF/unknown were not treated as success. The [frozen execution settings](evidence/tap-eval-001/frozen/experiment.json) include retry timing and the retention cutoff. Implementation and rerun commands are in [the pipeline guide](README.md).

The [sanitised evidence bundle](evidence/tap-eval-001/README.md) publishes all 50 answer/reference pairs, effective questions, exact grader requests, original judgments and response content, eleven adjudications, execution summaries and cache provenance. Source/published hashes document copies and field selection. Full runtime transcripts, admission/state ledgers, provider response envelopes and dataset caches remain local; this is inspectable scoring evidence, not a full replay environment. The recorded execution commit had a dirty tree, and upstream datasets/model behaviour are mutable.

## Interpretation and qualitative feedback

Report the original and adjudicated scores together, failures, protocol deviations and unresolved evidence limits. Latency is recorded execution time, not end-to-end browser latency; provider cost was not measured. The sample is small, curated and run once per case. Neither time saved nor policy decision quality was measured. Informal policymaker feedback is qualitative and separate from the score; no human agreement rate or chart-quality score is claimed.
