# AI adjudication: q001, q005, q011

Reviewed 29 October 2026 by **Codex AI adjudicator (review_a)**. These are AI text judgments, not human reviews or chart-image grades. Original answers, references and automated grades were preserved. The three `ai-q*.json` records bind to original judgment IDs and current answer/reference hashes.

| Case | Original | Adjudicated | Deciding evidence |
|---|---|---|---|
| q001 | needs_review | pass | The HDB resident-age dataset overlooked by the reference exists with the exact historical fields and coverage Hermes described. |
| q005 | needs_review | pass | Live national annual completion rows sum to 211,445; HDB's annual report independently confirms the disputed FY2020 value of 8,234, excluding DBSS. |
| q011 | needs_review | pass | Hash-matched original cache reproduces Hermes. A fresh official download reproduces the reference, and exactly ten added October rows account for the difference. |

## q001: suitable historical alternative

The [official HDB resident-age dataset](https://data.gov.sg/datasets/d_c6edbb9c9c3ed1642a89e7515a6baca7/view) contains 364 rows with `shs_year`, `town_estate`, `age_group`, and `percentage`, covering 2013–2018. The original schema result is retained in `cases/q001/transcript.jsonl`. The reference's assertion that no HDB-only resident-age table by area exists on data.gov.sg is therefore incorrect. Hermes's proposed historical pairing with HDB property completion years is defensible and explicitly discusses temporal and geographic limitations. The frozen question does not require a current-year analysis or the particular Census sources in the reference.

## q005: directly published completion flow

Read the original, hash-matched Parquet cache independently with DuckDB, and retrieved the [same national dataset](https://data.gov.sg/datasets/d_582672d2f972194786d01efe151892b7/view) live through existing `datagov.fetch_rows` in the dataset container. Filtering `type='HDB Flats'`, `status='Completed'`, and FY2008–FY2020 yielded:

`1769, 7050, 11888, 17947, 11541, 16881, 26723, 23716, 25530, 31325, 15748, 13093, 8234` → **211,445**.

The [HDB Annual Report 2020/21](https://assets.hdb.gov.sg/about-us/news-and-publications/annual-report/2021/assets/ebooks/annual-report-2021.pdf), printed page 15, breaks FY2020 completions into 7,117 BTO + 810 SERS + 307 rental = 8,234. Its [statistical highlights](https://assets.hdb.gov.sg/about-us/news-and-publications/annual-report/2021/assets/ebooks/key-statistics.pdf) independently specifies the exclusion of DBSS. This corroborates Hermes's disputed figure over the reference's town-series total. The cause of the town/cumulative-series disagreement remains unproven; stock differences are not a substitute for the directly published flow.

Cache SHA256: `57e30a5cede40b6ea05ffc344606626e239e47c6bfa9b38aee4fbb43f5dd5bbb` (matches run evidence).

## q011: source vintages reconciled by rows

The [official registration-date source](https://data.gov.sg/datasets/d_8b84c4ee58e3cfc0ece0d773c8ca6abc/view) updates daily. The original transcript records `cachedAt=2026-10-26T10:16:39+00:00`. Its retained cache SHA256 is `f4acd59d1bfd719ae1a5bb7905d1941629693d4702fec628ad910cacf764c31d`, matching run evidence.

Independent DuckDB computation for `town='ANG MO KIO'`, `flat_type='3 ROOM'`, and months 2021-11 through 2026-10 gives 2,585 transactions and 60 monthly groups. November 2021 has 43 transactions and median S$340,000; October 2026 has 27 and median S$415,000, reproducing Hermes exactly.

A fresh bulk export on 29 October using existing `datagov.download_dataset` gives 2,595 transactions, with October 37 and median S$425,000, reproducing the reference exactly. Full-column row multiset comparison reports **10 additions, zero removals**, all additions in October. The added prices are:

`388000, 395000, 408000, 410888, 458000, 470000, 473888, 480000, 700000, 770000`.

Every selected row outside October is unchanged. The shared cache was not refreshed; fresh CSVs were temporary and deleted. The reference's newer count and median require no factual correction. Hermes clearly identifies its older snapshot and incomplete month, so the snapshot difference does not constitute an erroneous calculation under the frozen text rubric. This does not establish a general guarantee that cached data is fresh. Chart pixels were not graded.

## Reproduction and limitations

Recomputation used read-only queries in the existing `datagov-mcp` container and its existing HTTP client, preserving TLS verification. Initial host Python requests failed CA verification; container requests succeeded. No Hermes run or original grade was repeated. The adjudication is independent AI review of the deciding facts, not a new reference-generation run. Input hashes and detailed evidence are in `evals/grades/tap-eval-001/adjudications/ai-q001.json`, `ai-q005.json`, and `ai-q011.json`.
