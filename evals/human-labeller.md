# Human labeller checklist — tap-eval-001

Everything the evaluator provides, in order. Paths are relative to `evals/`. Run commands from
the repo root in a normal terminal (they drive Docker). `py=evals/.venv/bin/python`.

`$py evals/scripts/eval.py status --experiment tap-eval-001` lists every remaining blocker at any
point. Field-level detail is in [README.md](README.md).

## 1. Before freeze

### `inputs/tap-eval-001/experiment.json`

- [x] `status`: `"complete"`
- [x] `evaluation_date`: `2026-10-28` (timezone stays `Asia/Singapore`)
- [x] `profile.role`: `Policy maker` (no constituency; `profile.instructions` optional)
- [x] `human_case_ids`: `["q002", "q007", "q011", "q017", "q032"]` (from the Notion page)
- [x] `source_policy`: `"official_only"` or `"wider_web"`
- [x] `metric_tolerances`: `{}` if none
- [x] `reference.model` `claude-opus-5-5`, `reference.effort` `high` (`internet_access` optional)
- [x] `grader.model` `gpt-6.1-sol`; confirm this is the exact API id on the grader endpoint: the grader's exact API model ID (`reasoning_effort` stays `high`)

### `inputs/tap-eval-001/question-overrides.json`

For each of the 50 questions:

- [x] `revised_question`: filled from the Notion page (q002, q007, q011, q017, q032 are the
      chart rewrites; q013 now names Ang Mo Kio). Never edit `original_question`.
- [x] `added_instructions`: e.g. the chart instruction for the five human cases (`""` if none)
- [x] `chart_required`: `true` for the five human cases, `false` for the other 45
- [x] `relative_time`: the interpretation (e.g. "last five years = 2021–2025") or `"not_applicable"`
- [x] `behaviour_class`: `standard` | `ambiguous` | `unavailable_data` | `forecasting` | `real_time`
- [x] `acceptable_behaviour`: required for any class other than `standard`
- [ ] `expectations`: optional notes for the grader

`relative_time` reaches the grader only. If Hermes and the reference author should see an
interpretation, write it into `revised_question`.

Then:

```bash
$py evals/scripts/eval.py validate --experiment tap-eval-001 --stage preparation
$py evals/scripts/eval.py freeze --experiment tap-eval-001
$py evals/scripts/eval.py run --experiment tap-eval-001 --smoke --only q006
$py evals/scripts/eval.py run --experiment tap-eval-001
```

Optional first: re-embed qmd (4633 of 4664 datasets currently have vectors) so the freeze records
a complete index.

## 2. After `run`: Claude references

Write them from `runs/tap-eval-001/reports/reference-packet.md`, never from Hermes output.

- [ ] `claude-answer/q001.md` … `q050.md`: replace each placeholder with the original Claude
      answer (citations, dataset IDs, calculations or code, assumptions, uncertainty)
- [ ] `inputs/tap-eval-001/claude-metadata.json`, per question: `status: "complete"`, actual
      `model`, `effort`, `generated_at`, `accessed_at`, `source_coverage`, `dataset_ids`,
      `supporting_artifacts` (paths relative to `evals/`), `source_policy_exceptions`,
      `known_limitations`

```bash
$py evals/scripts/eval.py import-references --experiment tap-eval-001
```

## 3. Grading

- [ ] Set `GRADER_URL` (OpenAI-compatible, `/v1`-equivalent like `CUSTOM_URL`) and `GRADER_KEY`

```bash
$py evals/scripts/grade.py --experiment tap-eval-001 --check
$py evals/scripts/grade.py --experiment tap-eval-001
```

## 4. Human reviews (five cases)

Packets: `runs/tap-eval-001/reports/human/<qid>.md`. For each `grades/tap-eval-001/human/<qid>.json`:

- [ ] `status`: `"complete"`
- [ ] `reviewer`, `reviewed_at`
- [ ] `text_label`, `chart_label`: `pass` | `fail` | `needs_review` (a missing or broken
      required chart is `fail`)
- [ ] every `checklist` item: `pass` | `fail` | `n/a`
- [ ] `rationale`, `evidence`, `reference_concerns`
- [ ] leave `reviewed_inputs` exactly as the packet wrote it; the overall label is derived

## 5. Optional: adjudications

Copy `templates/adjudication.json` to `grades/tap-eval-001/adjudications/<n>.json`:

- [ ] `supersedes.judgment_id`: from the `judgment_id` column of
      `runs/tap-eval-001/reports/cases.csv` (generate it with `benchmark.py --allow-incomplete`)
- [ ] `corrected_label` (automated) or `corrected_text_label` / `corrected_chart_label` (human)
- [ ] `rationale`, `evidence`, `reviewer`, `reviewed_at`, `input_hashes`, `status: "complete"`

## 6. Finish

```bash
$py evals/scripts/eval.py validate --experiment tap-eval-001 --stage final
$py evals/scripts/benchmark.py --experiment tap-eval-001
```

Reports land in `runs/tap-eval-001/reports/`.
