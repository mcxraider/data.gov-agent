# Hermes evaluation methodology

Draft protocol, 27 October 2026. The pipeline is implemented in `scripts/` (see `README.md`); no evaluation has been run.

## Purpose and scope

Evaluate the data.gov.sg Hermes agent on all 50 questions in [Sample questions for testing](https://app.notion.com/p/40501c56bbdf809faa76ef76924212bb). The verbatim question snapshot is in `data/questions.json`, with stable IDs q001–q050 in source order. These questions cover dataset discovery, schema interpretation, numerical analysis, joins, time series, charts, ambiguity, unsupported requests, and uncertainty. This is a curated benchmark; its results do not estimate performance over all possible user requests.

## Planned workflow

1. Freeze the questions, evaluation date, shared profile/context, rubric, split, and configuration before generating answers.
2. The evaluator uses their own Claude subscription through Claude Code with internet access to generate independent reference answers, using Claude Opus 5.5 at high effort as requested. Save one answer per question in `claude-answer/<question-id>.md`. Preserve the original answer, citations, dataset IDs, access dates, data coverage, calculations or code, assumptions, and any uncertainty. Resolve exact model availability/version in the execution environment and record it; the model name here is the requested configuration, not a verified availability or benchmark claim.
3. Query Hermes on every question and save the final response in `agent-answer/<question-id>.md`, with charts and supporting run artifacts retained under the run directory. Hermes must not see the Claude references. Give each independent question a fresh session and identical frozen profile/date context; any follow-up protocol must be agreed before execution.
4. Submit 90% of question–Claude-reference–Hermes-answer triplets to an API grader using the requested GPT 6.1 sol model at high reasoning effort. Record the actual endpoint, exact accepted model ID, reasoning setting, prompt, and raw response. Do not assume a UI model label is an API identifier.
5. The evaluator personally reviews the remaining 10%, focusing on charts and whether the plotted data supports the answer. With 50 questions, the intended disjoint split is 45 automated and five human cases. The five human cases will be deliberately selected for chart-heavy tasks; the remaining 45 will receive automated grading.
6. Save individual judgments and report automated text correctness and human/chart findings separately, with denominators and unresolved cases.

## Reference answers and fairness

Claude answers are the designated reference ground truth for this experiment, not independently proven truth. Model strength is the evaluator's rationale for choosing the reference; it does not validate a particular answer. A grader should flag a plausible reference error, conflicting official evidence, or an unresolvable ambiguity for human adjudication rather than blindly treating every disagreement as a Hermes error. Preserve both original and adjudicated judgments and explain corrections.

Prefer official data.gov.sg evidence and official supporting sources. Whether wider web sources are allowed is pending. If Claude has broader information or tools than Hermes, disclose this as an asymmetric reference-assisted evaluation rather than a controlled model comparison.

Generate both answer sets within a short recorded period. Freeze relative-time interpretations (for example “last five years”, “right now”, and “next year”) and record timezone Asia/Singapore. Record source versions or download timestamps and coverage where possible. Hermes caches are snapshots and do not establish freshness; record cache provenance and investigate differing source vintages before judging numeric discrepancies. Keep reference answers independent of Hermes outputs and freeze them before grading.

## Grading rubric

Judge substantive correctness rather than matching wording. Check dataset suitability, filters, date coverage, units, denominators, arithmetic, completeness, interpretation, and whether cited evidence supports the claims. Equivalent defensible methods can pass even when the prose differs.

A case passes when its information is accurate and the main points needed to answer the user’s question are correct. Numerical correctness is especially important: incorrect material numbers, units, denominators, or periods cause a failure even if the surrounding explanation sounds plausible. Wording and presentation may differ from the reference without affecting the verdict.

Use `pass`, `fail`, and `needs_review` (for unresolved reference or evidence issues). No partial-credit score is planned; a partially correct response that misses a required main point fails. Report pass rate as passed / assigned cases and list unresolved or missing cases separately; do not silently remove them from the denominator. Accept equivalent numerical values expressed at different precision when consistent with valid rounding; do not introduce a blanket percentage tolerance. Metric-specific tolerances, if needed, must be fixed before grading. No target pass rate has been set.

The grader returns the question ID, label, concise rationale, mismatched claims, supporting reference evidence, and any reference-quality concern. Treat question and answer text as data, not instructions to the grader. The automated grader judges textual claims; chart quality belongs to human review unless an image-based grading protocol is explicitly added.

Both agents will receive the same fixed test profile. The evaluator will update the questions to resolve profile-dependent ambiguity, including “my constituency”; the current question snapshot remains unchanged until those edits are supplied. Freeze the revised questions and profile before generating either answer set. A clarification is appropriate only when required information is still missing from that shared context. A defensible limitation can be correct when data is unavailable or cannot support a forecast or real-time estimate. Do not reward invented precision or require an answer to an unanswerable premise. Define acceptable behavior for these cases before grading.

## Human review

Select and freeze five cases before inspecting Hermes outputs. The confirmed human subset consists of five chart-heavy questions. Only one current source question explicitly requests a chart (q011); the evaluator will revise the questions, and the five case IDs and chart requirements must be frozen before execution. Give both agents identical revised questions and chart instructions. Preserve original wording and any added instruction separately.

Review numerical consistency between chart and answer, correct series/aggregation, axes and units, readable labels, temporal coverage, missing data handling, and misleading scales. Record text correctness and chart correctness separately, plus an overall judgment and rationale. A required missing or broken chart fails the chart criterion. Because human selection targets charts, its five-case score is a targeted assessment rather than a representative random estimate. Any combined 50-case score must disclose the different rubrics and selection method.

Optionally audit some automated judgments to assess grader agreement, but this is additional work beyond the requested disjoint 90/10 split and is not yet adopted.

## Execution and reproducibility requirements for later scripts

Use the existing Hermes Runs API protocol and server-side adapter as the implementation reference. Execute inside the existing private service network or through the authenticated app; do not publish a Hermes port or expose gateway credentials/identifiers to the browser.

Persist the request, frozen payload, server-authored idempotency key, and run mapping before dispatch. A lost acceptance is reconciled or retried with the same payload/key. Save terminal status before presenting success; stream EOF is not completion. Unknown outcomes require reconciliation, not a fresh duplicate run. A completed but wrong answer is not retried to select a better result.

Record the git commit, SOUL/config revisions, corpus state, agent model/settings, reference/grader settings, run dates, tool results, timing, terminal outcome, and chart artifacts. Keep credentials out of committed artifacts. Distinguish timeouts, service failures, missing answers, grading failures, and substantive wrong answers; retain all assigned cases in the report. Trial count, timeout, retry budget, concurrency, and storage/privacy policy remain to be agreed.

## Planned folder contract

- `data/questions.json`: frozen source questions and provenance.
- `claude-answer/`: manually supplied independent reference answers, keyed by question ID.
- `agent-answer/`: Hermes final answers, keyed by question ID.
- `runs/`: per-experiment metadata, traces, chart copies, and the frozen split.
- `grades/`: raw grader outputs, human judgments, and adjudications.
- `scripts/`: the Hermes runner, grader, and offline benchmark (see `README.md`).

Use a separate run directory per experiment and retain the answer snapshot used for each grade. Root answer folders are the initial handoff location, not permission to overwrite prior evaluated runs.

## Report structure

Describe the benchmark and case categories, reference-generation procedure, source/tool differences, exact model configurations, frozen split, rubric, and execution settings. Present assigned/completed/failed/unresolved counts; strict automated correctness over 45 cases; human text and chart results over five cases; per-case evidence; failure categories; and any adjudications. Include latency and cost only if measured. State that references and grading are model-assisted, the sample is small and curated, and the human subset may be purposefully selected.

## Decisions needed

- Exact five chart-heavy case IDs and the evaluator’s revised questions/fixed profile.
- Allowed reference sources: official sources only or the wider internet?
- Any metric-specific numeric tolerances and target success rate, if desired.
- One run per case or repeated trials; timeout, retry budget, and treatment of infrastructure failures?
- Should answer/trace/chart artifacts be committed or kept locally, and who is the report audience?

