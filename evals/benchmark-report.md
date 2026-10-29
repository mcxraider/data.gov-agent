# Evaluation benchmark — tap-eval-001

**45 of 50 cases passed (90%) after AI adjudication.** All 50 Hermes runs completed, with five failures, no unresolved judgments and no grading errors. This measures textual correctness on a curated question set; it is not a chart-quality score or a general accuracy guarantee.

Hermes ran on 28 October 2026. Reference answers, grading and adjudications were completed on 29 October 2026 (Asia/Singapore).

## Results

| Measure | Initial API grading | After AI adjudication |
|---|---:|---:|
| Passed | 39 / 50 (78%) | **45 / 50 (90%)** |
| Failed | 5 | 5 |
| Needs review | 6 | 0 |
| Ungraded | 0 | 0 |

All cases stay in the denominator. Median Hermes execution time was **53.3 seconds**; the maximum was **166.8 seconds**. These are execution measurements, not end-to-end user experience measurements. Provider cost was not recorded.

## Method

The benchmark uses [50 curated questions](data/questions.json), covering dataset discovery, metadata, numerical analysis, joins, time series, chart requests, ambiguity and unavailable data. Each case received one independent, single-turn Hermes run with a fresh session, a fixed policy-maker profile and a frozen evaluation date. The effective questions include revisions documented in the local frozen run; the linked source snapshot preserves the original wording.

- **Agent:** configured model `gpt-6.1-sol`, using qmd retrieval and data.gov.sg MCP tools. No general web search or browser access.
- **Ground-truth references:** Generated using the **Claude Code harness with Claude Opus 5.5 at high effort and full internet access**, with sources accessed on 29 October 2026, as confirmed by the evaluator. References are designated comparison answers, not independently proven ground truth.
- **API grader:** `gpt-6.1-sol` at high reasoning effort, judging text against the reference and frozen case notes. It received no chart images or external tools.
- **Rubric:** pass requires substantively correct main points and material numbers. Missing required main points fail; reference conflicts and unreconciled source differences initially receive `needs_review`.
- **Review:** two Codex subagents investigated the six unresolved cases against official sources and retained evidence. A further Codex review examined all five failures. These are AI adjudications, not human labels. Original judgments were preserved.
- **Execution:** 1,200-second case deadline, concurrency one, recovery retries only. No answer was rerun to improve its score.

The original protocol assigned 45 cases to AI grading and five to human chart review. On 29 October, after answer generation, the evaluator changed it to AI text grading for all 50. The local run preserves the original frozen protocol and a dated amendment. The resulting 90% is an **AI-adjudicated text score**, not a score under the original mixed-review protocol.

## Why six unresolved cases became passes

| Case | Issue resolved | Deciding evidence |
|---|---|---|
| q001 | Reference overlooked a suitable historical dataset. | The [official HDB resident-age table](https://data.gov.sg/datasets/d_c6edbb9c9c3ed1642a89e7515a6baca7/view) contains the historical area/age fields Hermes described. Its disclosed geographic and temporal limitations were acceptable. |
| q005 | Conflicting HDB completion figures. | The [national completion series](https://data.gov.sg/datasets/d_582672d2f972194786d01efe151892b7/view) sums to 211,445 for the selected years. The [HDB Annual Report 2020/21](https://assets.hdb.gov.sg/about-us/news-and-publications/annual-report/2021/assets/ebooks/annual-report-2021.pdf), printed page 15, independently supports the disputed FY2020 figure of 8,234. |
| q011 | Different transaction-data snapshots. | Hash-matched retained data reproduce Hermes's October count/median of 27 / S$415,000. A fresh [official download](https://data.gov.sg/datasets/d_8b84c4ee58e3cfc0ece0d773c8ca6abc/view) reproduces the reference's 37 / S$425,000. Exactly ten added October rows explain the difference; Hermes disclosed its snapshot limitation. |
| q015 | Reference used shorter bus-ridership coverage. | The [official annual series](https://data.gov.sg/datasets/d_ba615ec4cc5d9f5b7800ad82057f36f1/view) confirms 2025 average daily bus ridership of 3.841 million, 93.7% of 2019. |
| q029 | Reference growth rate was wrong. | The [official HDB resale index](https://data.gov.sg/datasets/d_14f63e595975691e7c24a27ae4c07c79/view) gives Q4 values of 197.9 for 2024 and 203.6 for 2025: growth of 2.9%, matching Hermes. Its explicitly labelled scenario also meets the frozen forecasting allowance. |
| q045 | Different vehicle-category granularity. | Hermes correctly ranks the six non-total categories in its disclosed [official annual series](https://data.gov.sg/datasets/d_aa457c0abaacccefd238c31cfed211d9/view). The question did not require the reference's finer subtype split. |

These changes correct the evaluation of the existing answers; they do not represent improved answers or new agent runs. The unadjudicated result remains visible as 39/50.

## Five remaining failures

| Case | Requested task | Review finding |
|---|---|---|
| q021 | Identify the COE dataset and explain API download. | Correct ID, but no download sequence or endpoints; only a general documentation link. The [official download guide](https://guide.data.gov.sg/developer-guide/dataset-apis/download-dataset) describes the initiate/poll flow. |
| q022 | Identify updated versus historical transport datasets. | Does not follow the frozen 12-month last-update cutoff. **Protocol caveat:** that cutoff appeared only in grader metadata, not in the prompt Hermes saw. This failure is retained under the fixed rubric, but is weak evidence of a user-facing capability defect. The reference also used a different freshness heuristic. |
| q023 | Explain commercial reuse and attribution. | Asks for a dataset link without explaining default commercial permission and licence guidance available in the [Singapore Open Data Licence](https://data.gov.sg/open-data-licence). The review distinguishes mandatory source acknowledgement/licence linking from the example attribution template. |
| q028 | Count transport datasets not updated since 2017. | Supplies no count. The warning that search is not an exhaustive inventory is reasonable, but Hermes lacked the full-catalogue listing tool used by the reference author. Exact reference counts depend on the chosen definition of “transport” and were not independently recomputed in this review. |
| q038 | Identify the HDB town with the highest average dwelling units per residential block. | A retrieval miss: gives only a formula and asks for a dataset link. The [official HDB Property Information table](https://data.gov.sg/datasets/d_17f5382f26140b1fdae0ba2ef6239d2f/view) contains the needed town, residential and dwelling-unit fields. |

All five were re-reviewed and their labels retained. None contains a chart-image artifact.

## Limitations and implications

**Documentation and tool coverage.** General web search and extraction are deliberately disabled in this deployment. The agent can search indexed dataset descriptions and query datasets, but cannot freely look up API instructions or licence text. This plausibly contributes to q021 and q023; the benchmark does not isolate causation. q028 needs a complete catalogue capability, while q038 points to dataset retrieval. These findings concern this configured application, not an inherent limitation of the Hermes framework or its model.

**Asymmetric evidence access.** The Claude Code reference-generation harness had full internet access, while Hermes had no general web search or browser access. Reference generation and adjudication used official web evidence beyond the agent's tool surface. This is an application benchmark with reference-assisted review, not a controlled comparison between models with equal tools.

**Model-assisted judgment.** Both references and grading can be wrong, as the six adjudications demonstrate. No independent human agreement rate was measured. Informal positive feedback from policymaker colleagues is qualitative feedback and is not part of the 90% score.

**Chart quality is unmeasured.** Some questions request charts, but images were excluded from this grading protocol. Passing text does not establish that a chart is correct or readable.

**Freshness and protocol.** A cached dataset is a snapshot, not proof of completeness or freshness. q011 was reconciled specifically; that does not certify other caches. q022's hidden cutoff and the post-generation protocol change should be considered when interpreting the result.

**Coverage.** Fifty curated cases with one trial each do not establish reliability across all public-sector questions, repeated runs or production conditions. Time saved and policy decision quality were not measured.

## Reproducibility and retained evidence

Experiment: `tap-eval-001`. Execution provenance records repository commit `70da0d7477140d501b3a4ba8ef9918ea1b0b5a4f` with a dirty working tree, 4,664 corpus documents and corpus fingerprint prefix `652a44c0191a8884`. The commit alone does not reproduce the dirty tree or mutable upstream datasets.

The local run retains frozen questions/configuration, source and answer snapshots, transcripts, chart artifacts, raw API grades, input hashes, the original protocol, and eleven AI review records (six resolved cases plus five upheld failures). These full raw directories remain gitignored. A [sanitised, version-controlled evidence bundle](evidence/tap-eval-001/README.md) now includes all 50 original answer/reference pairs, exact grader requests, initial judgments and response content, eleven adjudications, frozen questions/protocols, and selected execution/cache provenance. Its offline verifier recomputes the original and final scores. Full runtime transcripts, provider envelopes, charts and source datasets are excluded; this is scoring evidence, not a complete replay environment.

From the repository root, with that local evidence present:

```bash
evals/.venv/bin/python evals/scripts/eval.py validate --experiment tap-eval-001 --stage final
evals/.venv/bin/python evals/scripts/benchmark.py --experiment tap-eval-001
```

Final validation passed after all adjudications. The generator writes the detailed local report and machine-readable case results under `evals/runs/tap-eval-001/reports/`; it does not overwrite this curated report.

## Per-case outcomes

All 50 executions completed. Final failures: **q021, q022, q023, q028, q038**. Every other case passed. Initially unresolved cases were **q001, q005, q011, q015, q029, q045**; all six passed after AI adjudication.
