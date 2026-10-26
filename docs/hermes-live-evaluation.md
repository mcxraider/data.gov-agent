# Hermes live evaluation — 26 October 2026

**Assessment: Share with caveats.** All three exact prompts produced numerically correct answers against the inspected inputs, with appropriate interpretations, dataset IDs and pandas code. Retrieval and analysis worked without intervention. The most important problems are in dataset-cache trust, rather than these answers’ arithmetic: cached data loses its truncation flag and has no freshness/provenance validation. These issues should be fixed before treating the agent as a reliable general-purpose government analyst.

This is an audit of three live runs, not an accuracy estimate for the whole agent. No implementation fixes were made during evaluation.

## Answers and verdicts

### 1. “Did Category A COE prices rise after the May 2022 rule change?”

**Hermes answered yes over an explicitly chosen six-month comparison:** the mean auction premium rose from **S$62,127.58** in November 2021–April 2022 to **S$78,672.58** in May–October 2022: **+S$16,545.00 (+26.63%)**, with 12 equally weighted auctions in each window.

It also reported the essential counterpoints: the first affected auction rose from S$68,699 to S$70,901 (+3.21%), but May’s monthly mean of S$69,451 was below April’s S$70,847.50. Prices were already rising before May. It explicitly said the comparison does **not** establish causation, does not control for quota supply or demand, and spans a change in eligible vehicle mix.

**Verdict: Pass.** Independently recomputed the window means from a fresh production fetch of LTA dataset [`d_69b3380ad7e51aff3a7dcc84eba52b8a`](https://data.gov.sg/datasets/d_69b3380ad7e51aff3a7dcc84eba52b8a/view). The trace shows schema inspection, full 1,990-row loading, dtype checks, 12-auction window assertions and a duplicate-auction check. The six-month window was an agent-selected descriptive default, not part of the question; it was clearly disclosed. A different window could yield a different magnitude, so +26.63% must retain its window label.

The policy context is supported by [LTA’s official circular](https://onemotoring.lta.gov.sg/content/dam/onemotoring/pdf/Circulars%20to%20ESAs/2022/VRL_04_2022.pdf): the fully electric Category A power threshold changed from 97kW to 110kW from the first May 2022 bidding exercise.

[Full answer and pandas code](live-tests-2026-10-26/01-coe-answer.txt) · [Tool transcript](live-tests-2026-10-26/01-coe-transcript.json) · [Chart](../data/charts/42fadf6a18bc.png)

### 2. “What was average daily MRT ridership in 2024?”

**Hermes answered 3,412,000 daily rides.** It correctly described this as the published annual average daily ridership, rather than an annual total or unique commuters.

**Verdict: Pass.** Independently fetched LTA dataset [`d_75248cf2fbf340de6a746dc91ec9223c`](https://data.gov.sg/datasets/d_75248cf2fbf340de6a746dc91ec9223c/view), selected the single 2024/MRT row, and matched the answer. LTA’s independently inspected [yearly ridership PDF](https://www.lta.gov.sg/content/dam/ltagov/who_we_are/statistics_and_publications/statistics/pdf/PT_Ridership_Yearly_2015-2025.pdf) reports 3,412 in thousands for 2024. The trace confirms selection by year and mode, numeric conversion and an exactly-one-row assertion. It correctly avoided dividing the already-daily figure by days in the year or combining MRT with LRT. No chart was needed for this single-number question.

[Full answer and pandas code](live-tests-2026-10-26/02-mrt-answer.txt) · [Tool transcript](live-tests-2026-10-26/02-mrt-transcript.json)

### 3. “How has the median 4-room resale price in Punggol changed from 2017 to 2024?”

**Hermes answered that the annual median rose from S$443,944 to S$640,000: +S$196,056 (+44.2%).** It supplied this full series:

| Registration year | Median resale price (S$) | Transactions |
|---|---:|---:|
| 2017 | 443,944 | 776 |
| 2018 | 448,000 | 858 |
| 2019 | 460,000 | 648 |
| 2020 | 468,888 | 955 |
| 2021 | 495,944 | 1,432 |
| 2022 | 550,000 | 1,048 |
| 2023 | 595,000 | 1,058 |
| 2024 | 640,000 | 1,005 |

**Verdict: Pass for computation and interpretation; cache provenance caveat.** Independently recomputed every annual median, count and endpoint change from the retained 243,500-row parquet snapshot of HDB dataset [`d_8b84c4ee58e3cfc0ece0d773c8ca6abc`](https://data.gov.sg/datasets/d_8b84c4ee58e3cfc0ece0d773c8ca6abc/view). All match. This checks arithmetic against the same snapshot; it is **not** independent certification that the snapshot equals the latest complete production dataset.

The trace filters `PUNGGOL`, `4 ROOM` and January 2017–December 2024, checks numeric/nonmissing prices, verifies every year and all 12 months, and computes medians from individual transactions rather than averaging monthly medians. The answer correctly identifies registration-date basis, nominal prices and changing sale mix; it does not misrepresent the result as appreciation of the same flat. Having all months represented does not prove every transaction was downloaded. Its unconditional “download was complete” statement relies on the defective cache completeness signal described below.

[Full answer and pandas code](live-tests-2026-10-26/03-punggol-answer.txt) · [Tool transcript](live-tests-2026-10-26/03-punggol-transcript.json) · [Chart](../data/charts/69b37d14b094.png)

## Evaluation coverage

Completeness: **Complete for the three requested runs and their retained evidence.** The independent reviewer inspected all final answers, relevant tool calls/results, primary source definitions and both generated chart images. Totals below count the scoped questions or chart artifacts; they are not a whole-system verification or statistical accuracy measure. Categories overlap and must not be summed into an accuracy percentage.

### Answer usefulness and presentation

| Category | Observed defects | Assessment |
|---|---|---|
| Requested answer completeness | 0 / 3 | All exact questions answered directly; HDB includes annual progression, not only endpoints. |
| Analytical clarity | 0 / 3 | Units, aggregation and interpretation fit the questions; COE temporal association is separated from causation. |
| Chart presentation | 0 / 2 | Both PNGs visually inspected: readable titles/axes/units, matching values and appropriate line plots. MRT intentionally has no chart. |

### Analytical correctness and robustness

| Category | Observed defects | Assessment |
|---|---|---|
| Source authority and definition | 0 / 3 | Relevant LTA/HDB datasets selected; policy and MRT figures additionally checked against official LTA publications. |
| Numeric accuracy | 0 / 3 | Independent calculations match; HDB check uses the retained snapshot, not a fresh full download. |
| Within-chart agreement | 0 / 2 | COE monthly means and HDB annual medians agree with the answers and tool outputs. |
| Recoverable calculation evidence | 0 / 3 | Dataset IDs, code and tool results retained. Cache provenance is assessed separately. |
| Cross-answer consistency | N/A | The three answers concern different measures; no shared numeric reconciliation is implied. |
| Data-quality controls | 1 / 3 | HDB answer unconditionally calls a retained cache complete although completeness metadata is not persisted. Fresh independent COE/MRT fetches were complete. |
| Conclusion support | 0 / 3 | No observed unsupported causal claim or confusion between medians, averages, totals, rides or unique people. |

## Prioritized problems and minimal improvements

1. **P1 — A cached partial dataset is reported as complete. Demonstrated bug.** In `services/datagov-mcp/server.py`, `_frame` returns `(cached_frame, False)` whenever a parquet file exists. An isolated reproduction returned `truncated=True` on first load and `truncated=False, note='complete'` on the second load of the same synthetic partial data, without another fetch. Real caches were untouched. This can turn a disclosed limitation into a confidently wrong population claim on the next session; HDB’s completeness wording shows the agent trusts the signal, although no missing HDB rows were demonstrated here. **Proposed fix:** persist the truncation flag and fetched row cap alongside parquet; return the saved state on cache hits. Existing caches without that metadata must report completeness as unknown, or be revalidated. Add a regression test for first load followed by cached load. [Reproduction output](live-tests-2026-10-26/cache-truncation-reproduction.txt).

2. **P1 — Cache freshness is never checked. Verified code finding; no stale numeric answer demonstrated.** `_frame` uses the dataset ID as its only cache key, stores no source revision/fetch timestamp, and never compares the cached data with `lastUpdatedAt`. Live schema metadata can therefore describe a newer source than the dataframe being analysed. HDB deliberately reused an existing snapshot in this evaluation. **Proposed fix:** persist fetched-at time, source `lastUpdatedAt`, observed date bounds and row count; compare source revision before reuse and expose cache provenance in `load_dataset`. If refresh fails, return an explicit stale-cache status that SOUL requires the answer to disclose. Do not imply metadata coverage proves cached rows cover that range.

3. **P2 — Portable evidence and telemetry need small improvements. Observed presentation/measurement limitations.** COE calls `/data/charts/...` a “host path”, although it is a container path; both answers also give the usable `./data/charts/` location. Code snippets assume the tool-bound `df`, so they are reproducible in the MCP workflow but are not standalone download-and-run scripts. Session `ended_at` remains null after successful CLI exit, and reported token counts do not establish total billed usage. **Proposed fix:** describe container/host chart locations accurately; retain a small run manifest with dataset revisions, tool code and outputs; record CLI start/end/exit and reliable provider usage if available. No new retrieval layer is needed.

4. **P2 — The benchmark covers three successful examples, not difficult failure handling. Coverage gap.** Every question selected the appropriate dataset in one qmd search, so these runs do not establish retry quality, cross-split joins, missing-period handling, row-cap disclosures, remote-service outage behavior or robustness to ambiguous metrics. **Proposed fix:** keep these as golden end-to-end examples and add a small deliberately difficult set covering a split HDB period, an out-of-coverage year, a capped dataset followed by cache reuse, an ambiguous ridership definition and one gateway/reranker failure. Assert dataset choice, computation, limitations and recovery, rather than exact answer wording.

No retrieval failure was observed. Prompt or reranker rewrites are not justified by these three runs. Preserve the successful behaviors: search first; short metadata-oriented query; schema inspection; numeric computation; code disclosure; explicit definition and causality caveats.

**Addendum (26 October 2026).** These three runs did not exercise the query-rewriting section at all: each sent a plain `query` string (`"COE bidding results premiums"`, `"MRT average daily ridership"`, `"HDB resale flat prices"`) and used the server's own expansion, not the four typed `searches` `SOUL.md` mandates. The wider evidence — 70 sessions in `data/runs/cli/` plus direct probes against the live index — did justify a prompt rewrite, and `SOUL.md`'s retrieval sections were revised accordingly. What it found, against the P2 coverage gap flagged above: `lex` ANDs its terms, so an over-long slot 1 returns zero rather than a worse ranking; a wrong agency name in slot 1 zeroes the slot, and a right one adds nothing; slot 1 is close to decisive, as slots 2-4 never recovered a slot-1 miss; the one logged retrieval failure returned ten plausible-but-wrong results rather than zero, so the old zero-results-only retry trigger did not fire and the agent had to violate the one-query rule to answer; `mcp__qmd__metadata` and the `filter` parameter are both inert on this corpus. The three questions above were re-checked under the revised protocol and still rank their documented datasets first (92%, 80%, 86%).

## Execution evidence and limits

The exact user prompts ran sequentially in fresh Hermes one-shot sessions using `gpt-6.1-sol`. Both MCP services were running; the HDB cache was intentionally retained. All three CLI runs exited successfully. [Manifest](live-tests-2026-10-26/manifest.json) records source hashes and the image identifier captured by the runner.

| Question | Recorded response time | Tool responses |
|---|---:|---:|
| COE | 61.4 s | 8 |
| MRT | 29.9 s | 5 |
| Punggol | 41.4 s | 6 |

Times are session-start to final recorded message, excluding container/CLI setup; they are single observations, not latency benchmarks. Counts include tool discovery and, for COE, an official-source web search. Token/cost estimates are omitted because session counters were not independently validated. Fresh sessions still share persistent dataset caches.

[Independent verification script](live-tests-2026-10-26/verify_answers.py) and [actual results](live-tests-2026-10-26/independent-checks.txt) preserve the arithmetic checks. Run from the repository root:

```bash
docker compose exec -T datagov-mcp python - < docs/live-tests-2026-10-26/verify_answers.py
```

The script fetches COE and MRT through the repository’s `datagov.py` and reads the existing HDB parquet; it does not update caches. Raw answers and tool transcripts are preserved separately. Chart files live under generated, gitignored `data/charts/`; copy those images with the document if distributing it outside this checkout. This audit does not certify all historical source rows, causality, adversarial safety, concurrent-user isolation, overall retrieval quality, or live freshness of the retained HDB cache.
