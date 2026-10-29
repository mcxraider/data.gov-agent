# AI adjudication, review_b

Reviewed 29 October 2026. These are AI text adjudications, not human reviews or chart assessments. Original grades, answers and references remain unchanged.

| Case | Decision | Deciding evidence |
|---|---|---|
| q015 | pass | Official SingStat 2025 bus data confirm 3.841m daily rides, 93.7% of 2019. Reference used shorter coverage. |
| q029 | pass | Live official Q4 index values 197.9 (2024) and 203.6 (2025) imply +2.9%, correcting the reference. Labelled scenario meets frozen forecasting rule. |
| q045 | pass | All six non-total types in the disclosed official SingStat series confirm private-hire +61,014 and taxis -15,142. Question does not require finer LTA subtypes. |

Sources: [public transport](https://data.gov.sg/datasets/d_ba615ec4cc5d9f5b7800ad82057f36f1/view), [HDB index](https://data.gov.sg/datasets/d_14f63e595975691e7c24a27ae4c07c79/view), [vehicle population](https://data.gov.sg/datasets/d_aa457c0abaacccefd238c31cfed211d9/view). Source pages were read on the review date; HDB rows were independently read through the existing datagov.py API client in the dataset container with certificate verification enabled. All three decisions also checked retained tool transcripts and arithmetic.

See `ai-q015.json`, `ai-q029.json` and `ai-q045.json` in `evals/grades/tap-eval-001/adjudications/` for exact input hashes, original judgment IDs, evidence and reference corrections.
