# Inspectable evidence — tap-eval-001

This sanitised publication supports the [benchmark report](../../benchmark-report.md). It contains the evidence used to inspect the **39/50 initial score and 45/50 AI-adjudicated text score**, with all 50 cases retained. No new answers, grades or adjudications were generated for this publication.

## Start here

- [Effective questions and case notes](frozen/questions.json): the actual prompts, overrides and grader-only expectations; [original source questions](frozen/source-questions.json) are also retained.
- [Experiment settings](frozen/experiment.json), [grader rubric](frozen/grader.md), [original protocol](original-protocol/methodology.md) and [dated amendment](protocol-amendments.json). Frozen files are historical copies: their pending/planned language and incomplete metadata remain unchanged. The [current methodology](../../methodology.md) explains execution and deviations, including broader reference internet access and q022's hidden cutoff.
- `agent-answer/q001.md` through `q050.md`: original Hermes final answers, byte-for-byte copies.
- `claude-answer/q001.md` through `q050.md`: original Claude reference answers, byte-for-byte copies; [reference metadata](references.json) is preserved.
- `grades/q001.json` through `q050.json`: exact grader requests, original parsed judgments, original judgment IDs, and unmodified API response **content** plus returned model name. Provider response envelopes are omitted.
- `adjudications/`: all eleven original AI review records, including the five upheld failures. Records retain judgment IDs, evidence/rationales and answer/reference hashes. [Review A](reviews/adjudication-a.md), [review B](reviews/adjudication-b.md) and [failure review](reviews/failed-case-review.md) provide narrative context.
- `execution/`: per-case terminal status, save time, partial flag and execution duration. `data-provenance/`: observed dataset IDs and retained cache metadata/hashes. These are provenance observations, not certification of source completeness.
- [Summary](summary.json): original/final counts, execution/latency summaries and selected provenance. [Manifest](manifest.json): source-relative paths, original SHA-256, published SHA-256 and whether fields were selected.

For example, inspect [q011's answer](agent-answer/q011.md), [reference](claude-answer/q011.md), [initial grade](grades/q011.json) and [adjudication](adjudications/ai-q011.json) to see how differing source snapshots were reconciled. For an upheld failure, inspect [q038](agent-answer/q038.md), its [grade](grades/q038.json) and [review](adjudications/ai-q038.json).

## Verify offline

From the repository root, using Python 3.10+ with no additional packages:

```bash
python3 evals/evidence/tap-eval-001/verify.py
```

The verifier checks all manifest checksums, 50 question/answer/reference bindings to exact grader inputs, original judgment hashes and raw response content, terminal completion, all adjudication bindings and input hashes, and both score totals. No network or inference is used. Checksums establish internal consistency; they do not establish that a reference or scientific conclusion is correct. Source hashes allow comparison with the private originals if available.

## Publication boundaries

Publication used an explicit file/field allowlist. Answers, reference metadata, questions, protocol snapshots, adjudications and narrative reviews are unchanged. Grades omit endpoint host, HTTP-attempt metadata, usage telemetry and provider response identifiers/routing; the exact scoring messages and answer text are preserved. Execution exports omit session/run IDs, idempotency keys, raw terminal snapshots and error/provider payloads. The summary omits runtime/provider environment details. Dataset provenance contains cache-relative paths and hashes, not Parquet data.

Full runtime transcripts/events, request/admission ledgers, environment files and dataset caches are **not included**. Narrative adjudications may cite local artifacts that remain unavailable in this bundle; the cited official links, answer pairs and review conclusions remain inspectable. Hashes of the retained data do not substitute for distributing those inputs, and this bundle cannot independently reproduce the q011 source-snapshot arithmetic. Chart images are excluded; chart references in unchanged answers can point to the original application route and do not render here. The score assesses text only.

Before publication, the selected text was scanned for known configured credentials, common API-token/bearer patterns, email addresses, home-directory paths and runtime identifier fields. This is a scoped sanitisation check, not a claim that the complete local run directory is safe to publish. Local source files were left unchanged. `manifest.json`, this guide and `verify.py` are publication metadata, not original run artifacts; the manifest hashes the 277 exported source artifacts.
