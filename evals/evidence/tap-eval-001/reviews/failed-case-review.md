# AI review of five original failed cases

Reviewed 29 October 2026. Reviewer: Codex AI adjudicator; this is not a human review. Original answers, references and automated grades are preserved.

No image or chart artifacts are present in any of these five cases.

## q021 — fail upheld

Fail upheld: correct COE dataset ID, but the requested API download procedure is absent. A general guide link plus a statement that documentation was unavailable does not explain the initiate-download / poll-download sequence. The official guide confirms that a concrete procedure exists; no need to accept every detail in the reference to establish this omission.

- https://guide.data.gov.sg/developer-guide/dataset-apis/download-dataset.md — official download guide specifies initiating CSV download, polling, and obtaining the returned URL.
- Frozen Hermes answer supplies the ID and overview link but no endpoint, sequence, or executable example.

## q022 — fail upheld

Fail upheld under the frozen benchmark rule: still updated means lastUpdated within 12 months before 2026-10-28. Hermes expressly declines to classify datasets last updated 2025-07-09 as historical-only, which conflicts with that assigned rule. Scoring caveat: this cutoff is in grader-only relative_time metadata and was NOT included in the effective question; therefore this is a protocol-conformance failure, not evidence that Hermes made an objectively false statement about whether publication continues. The reference also uses a different freshness heuristic and must not be treated as a verified gold inventory.

- frozen/questions.json q022: relative_time specifies a fixed 12-month last-update rule; effective_question contains no such rule.
- agent-answer/q022.md: two LTA series have last update 9 Jul 2025 and are expressly described as not historical-only.
- claude-answer/q022.md: classification instead uses coverage, six-month refresh and migration-date heuristics.

## q023 — fail upheld

Fail upheld: the answer asks for a dataset before giving the platform default permission, omitting the central commercial-reuse answer. The official Singapore Open Data Licence permits commercial use and requires conspicuous source acknowledgement with a link to the latest licence. Note a reference/grader correction: access date and licence version appear in the licence example notice; the operative attribution clause does not independently state that every element of that example is mandatory. Failure is based on omitted commercial permission/default licence guidance, not on treating every template field as compulsory.

- https://data.gov.sg/open-data-licence — What you can do permits commercial and non-commercial use; Attribution requires source acknowledgement and latest-licence link.
- agent-answer/q023.md declines to confirm permission and provides only an explicitly unverified draft.

## q028 — fail upheld

Fail upheld for task incompleteness under the frozen standard-case rubric: the answer gives no count, no bounded alternative count, and no calculation. Its warning that retrieved search results are not an exhaustive catalogue is sound and should not be described as fabrication. Tool access was narrower than the reference author: the retained trace shows search/schema tools rather than a full catalogue listing. The public official listing API exists, but was not an exposed Hermes tool. The reference counts 0/40/50 depend on different scope choices and are not independently re-established here; this review confirms the missing requested result, not those exact counts.

- https://guide.data.gov.sg/developer-guide/dataset-apis/list-all-datasets.md — public catalogue supports dataset identity and lastUpdatedAt, but no documented topic-tag field.
- cases/q028/evidence.json and transcript.jsonl: retrieval/schema evidence, no exhaustive catalogue count.
- agent-answer/q028.md explicitly cannot determine a total and requests an export.

## q038 — fail upheld

Fail upheld: the response neither identifies the leading town nor gives its average. The official HDB Property Information page contains Residential, Bldg Contract Town and Total Dwelling Units columns, so a suitable source exists and the claim that the needed dataset could not be located reflects a retrieval miss. This review does not independently recompute the reference value 151.9 or prove cache completeness; neither is necessary to establish that Hermes omitted the required answer.

- https://data.gov.sg/datasets/d_17f5382f26140b1fdae0ba2ef6239d2f/view — official HDB schema includes required residential, town and units columns.
- agent-answer/q038.md asks for a dataset link and supplies only a formula.
