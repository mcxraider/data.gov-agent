# Evaluation pipeline

Implements `methodology.md`. Python only; one Hermes run per question, 50 AI-graded
cases, an offline benchmark at the end. Everything under `inputs/`, `claude-answer/`,
`agent-answer/`, `runs/` and `grades/` is local and gitignored. The completed experiment’s
[sanitised evidence snapshot](evidence/tap-eval-001/README.md) is published separately, including
an offline verifier; see the [benchmark report](benchmark-report.md) for results.

## Published result

[tap-eval-001 benchmark report](benchmark-report.md): **45/50 passed (90%) after AI adjudication**, five failures and no unresolved judgments. All 50 executions completed. The report includes original results (39 passes, six unresolved), review evidence and limitations; chart images were not graded. Ground-truth references were generated using the **Claude Code harness with Claude Opus 5.5 at high effort and full internet access**. Raw evidence remains local and gitignored.

## Setup

```bash
python3 -m venv evals/.venv && evals/.venv/bin/pip install -r evals/requirements-dev.txt
docker compose --profile eval build evals     # the private runner; publishes no port
```

The stack (`docker compose up -d --wait`) must be up and **used only by the evaluation** while
`run` executes: no CLI sessions, no tester chats. `eval.py` calls `docker compose`, so run it
outside any sandbox that blocks the Docker socket.

## Sequence

```bash
E=tap-eval-001
py=evals/.venv/bin/python

$py evals/scripts/eval.py init --experiment $E                       # placeholders, never overwrites
# fill the preparation inputs (table below)
$py evals/scripts/eval.py validate --experiment $E --stage preparation
$py evals/scripts/eval.py freeze --experiment $E                     # immutable; writes reference packet

$py evals/scripts/eval.py run --experiment $E --smoke --only q006    # one live smoke case, never benchmarked
$py evals/scripts/eval.py run --experiment $E                        # 50 cases, resumable

# write the 50 Claude references from runs/$E/reports/reference-packet.md (NOT from Hermes output)
$py evals/scripts/eval.py import-references --experiment $E          # writes human packets only for legacy human assignments

export GRADER_URL=... GRADER_KEY=...                                 # OpenAI-compatible, /v1-equivalent
$py evals/scripts/grade.py --experiment $E --check                   # synthetic contract check
$py evals/scripts/grade.py --experiment $E

# no human reviews required for all-AI experiments; optional adjudications
$py evals/scripts/eval.py validate --experiment $E --stage final
$py evals/scripts/benchmark.py --experiment $E                       # offline; reports in runs/$E/reports/
```

`eval.py status --experiment $E` lists every blocker at any point. `benchmark.py --allow-incomplete`
writes a marked draft with the fixed denominators.

## What the evaluator fills

| When | File | What |
|---|---|---|
| Before freeze | `inputs/<E>/experiment.json` | `status: "complete"`, `evaluation_date`, `profile.role` / `.instructions`, `human_case_ids: []` for all-AI grading, `source_policy` (`official_only` / `wider_web`), `metric_tolerances` (`{}` if none), `reference.model` / `.effort` / `.internet_access`, `grader.model` (exact API id). |
| Before freeze | `inputs/<E>/question-overrides.json` | Per question: edit `revised_question` (prefilled with the original; never edit `original_question`), `added_instructions` (e.g. the chart instruction), `chart_required`, `relative_time` (interpretation or `not_applicable`), `behaviour_class`, and `acceptable_behaviour` for any non-`standard` class. `expectations` is optional grader guidance. |
| After `run` | `claude-answer/q001.md … q050.md` | Replace each placeholder with the original Claude answer. |
| After `run` | `inputs/<E>/claude-metadata.json` | Per question: `status: "complete"`, actual `model`, `effort`, `generated_at`, `accessed_at`, `source_coverage`, `dataset_ids`, `supporting_artifacts` (paths relative to `evals/`), `source_policy_exceptions`, `known_limitations`. |
| Optional | `grades/<E>/adjudications/<n>.json` | Copy `templates/adjudication.json`. `supersedes.judgment_id` is the original judgment's id (the `judgment_id` column of `runs/<E>/reports/cases.csv`; write a draft with `--allow-incomplete` to see it) or, to correct a correction, `common.sha256_obj` of the previous adjudication file. `input_hashes` = current `{answer_sha256, reference_sha256}`. |

Relative-time interpretations are not sent to Hermes or the reference author: they reach the
grader only. If an interpretation must be shared, write it into `revised_question`.

## Guarantees and where they live

- `run_hermes.py` (in the `evals` container): `request.json` is fsynced before the first POST; a
  lost acceptance replays the exact key and payload (2/5/10 s, honouring `Retry-After`, never past
  23 h); terminal snapshot before answer; EOF and `unknown` are not success; 20-minute deadline
  then Stop and 60 s reconciliation; a run that may still be active **halts** the collection
  (exit 3). Re-running resumes; a case with an outcome is never re-dispatched.
- `eval.py collect` (host): exact-session `hermes sessions export --format jsonl --redact`,
  charts by strict `<12 hex>.png` name only, dataset cache snapshot hashes. Failures are recorded
  in `evidence.json`, not skipped.
- `grade.py`: exact model id and reasoning effort or a recorded error; strict JSON contract; three
  transport retries; invalid replies stay errors until `--retry-errors`; stale grades refused.
- `benchmark.py`: no network; fixed denominator 50 for all-AI grading (legacy 45/5 experiments remain supported); original and adjudicated results
  side by side; byte-identical output for unchanged inputs.

## Tests

```bash
evals/.venv/bin/python -m pytest evals/tests -q     # no network, no paid models
```

All-AI grading assesses text only. Chart images are not sent to the grader. Informal policymaker feedback is separate from the scored benchmark.
