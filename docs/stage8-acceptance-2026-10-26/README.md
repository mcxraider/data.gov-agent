# Stage 8 local acceptance

Completed 27 October 2026 (Singapore); testing began 26 October. **All 15 original matrix rows passed after the repairs below.** A subsequent uncached rebuild of all five browser-stack images also passed (`from-scratch-build.log`). The user cancelled the second empty-state startup before it began and requested the existing app be started for manual testing. The original cold-start evidence remains the cold-start result. This establishes the trusted localhost release gate. Stage 9 shared-access hardening remains pending.

## Results

| Required scenario | Result and evidence |
|---|---|
| Fresh data / retained startup | PASS, real isolated Compose stack: initially empty corpus/cache/app, 4,664 datasets; 4,633 embedded chunks from 4,622 unique documents. Readiness in 393.1 seconds, embedding 5m6s. Retained down/up reused all embeddings. `cold-start.log`, `cold-timing.json`, `retained-down-up.log`, `retained-qmd.log` |
| Dengue discovery | PASS, real qmd query/get; no row loading. `dengue-events.jsonl`, `cold-answer.md`, `cold-correlation.json` |
| HDB SQL/chart/arithmetic | PASS, real schema/load/SQL/chart. Loaded 243,500 rows; 27,832 transactions in 2024. All seven displayed counts/means match independent pandas recomputation to cents. Chart loaded at 1189×662. `hdb-events.jsonl`, `hdb-answer.md`, `hdb-independent.json`, `hdb-arithmetic-check.json`, `hdb-browser.png` |
| Four-room follow-up | PASS, same chat/session; 11,988 transactions, S$627,378.13 mean. `followup-check.json`, `followup-answer.md` |
| Two users / ownership | PASS under prototype app identity: separate server sessions; six cross-owner status/events/stop/resolve/chat/title operations returned 404; client-supplied remote identity ignored. `ownership-capacity.json`, `same-opening-b-correlation.json` |
| Duplicate / lost acceptance | PASS: concurrent requests converge to one run/turn; changed payload conflicts. Real duplicate test plus browser synthetic accepted-response loss. Multiple HTTP replay attempts are expected; one execution is the assertion. `duplicate-capacity-admission.json`, `doubleclick-check.json`, `browser-fault-run-counts.json` |
| Refresh / navigation | PASS with deterministic slow browser fixture: restored prefix once, same run after reload and chat navigation. Initial reload bug reproduced and repaired. `browser-faults.json` |
| Web restart | PASS, real model completes while web stopped; owned read reconciles one saved assistant result. `completed-while-web-down.json`, `web-down-recovery.json` |
| Replay gap / expiry | PASS, synthetic browser stream truncation and event 404 trigger status recovery without a new execution. `browser-faults.json`, `browser-fault-run-counts.json` |
| Stop / gateway restart | PASS, real Stop settles cancelled. Graceful restart observed cancelled. SIGKILL produces unknown, blocks admission (409), explicit acknowledgement settles interrupted. `live-stop-status.json`, `graceful-restart.json`, `abrupt-restart.json` |
| Failed / partial | PASS, deterministic browser fixture preserves useful output and failure notice after reload. `browser-faults.json` |
| Approval / clarification | PASS, browser fixture stops unsupported controls. Final clarification uses canonical running status plus pending_controls kind clarify. `canonical-clarification.txt`, `canonical-clarification.png` |
| Admission / tool concurrency | PASS, real capacity 429 includes visible busy error; simultaneous chart calls have separate stdout and distinct valid PNGs. `duplicate-capacity-admission.json`, `live-tool-concurrency.json`, `live-chart-concurrency-check.json` |
| Missing chart / sources | PASS, synthetic missing chart displays explanation. Real internal dataset page and official data.gov.sg source open successfully. `missing-chart.png`, `source-navigation.txt`, `official-source.txt` |
| Failed ingestion / warm cache | PASS, dataset tests cover failure cleanup/atomic publication; real warm load reports cached rows. Existing cache freshness remains a limitation. `dataset-tests.log`, `warm-cache.json` |

## Verification and repairs

- Web: **71 passed**, including canonical clarification regression (`web-tests.log`). Final Docker web build passed (`final-web-build.log`).
- Dataset: **69 passed, 2 skipped** (`dataset-tests.log`): missing model credential and opt-in spill. Spill was checked in earlier work, not rerun in this acceptance pass.
- Indexer: **4 passed** (`indexer-tests.log`). Readiness: **14 shell checks + 4 Python MCP tests passed** (`readiness-tests.log`). Missing gateway key rejected (`missing-key.log`).

Five repairs made during acceptance:

1. Capacity errors were saved but absent from the response and assistant slot. Both now contain the busy explanation; regression covered by store test.
2. The generic API platform hint prohibited Markdown, overriding browser instructions. Config now delegates rendering to SOUL. The subsequent HDB answer renders fenced code, table, chart and sources. The initial cold answer predates this fix and remains as evidence.
3. Active-chat recovery ran before asynchronous history arrived and did not rerun. Effect dependencies now include the loaded chat and turn identity; browser reload/navigation verified.
4. Canonical clarification remains running with pending_controls, rather than a waiting status. Adapter detects that shape, with a regression test and final browser check.
5. Shell checks shared an out.txt path. Output is now isolated per test workspace; rerun passed all checks.

`browser-faults.json` contains before/after snapshots. Some exploratory commands failed: non-TTY tool summary (`tool-surface.log`) requires a terminal; early assertions expecting exactly one HTTP POST/Stop were too strict for idempotent retries. Recorded counts show one distinct run per fixture scenario. These diagnostic failures are not silently presented as passing tests. The fixture gateway was restarted between phases, so its local run IDs are only unique within a phase.

## Reproduction and provenance

From repository root, run the README Compose setup and test commands. `acceptance.py` is the inspection helper, not a single automated acceptance runner. `fault_gateway.py` is a synthetic Runs service for deterministic browser faults; it uses no real model/data credentials and separate app storage. Native model execution, arithmetic, capacity, ownership and restart checks used the real services.

Independent arithmetic can be rerun against the retained cached input:

```sh
docker compose exec -T datagov-mcp python - < docs/stage8-acceptance-2026-10-26/verify_hdb.py
```

The captured Parquet SHA-256 is `f4acd59d1bfd719ae1a5bb7905d1941629693d4702fec628ad910cacf764c31d`; a changed input can legitimately change the result. Actual Hermes revision: `81f598775154c3e3c5e79eb8c427d36db8e746f6`; actual session model: `gpt-6.1-sol` (`session-model.json`). Build configuration still tracks a moving ref; pin the recorded revision for reproducibility. `final-manifest.json` captures source hashes; `runtime-isolation.json` captures runtime image IDs from the original acceptance run. App/native correlation files contain test identifiers, not bearer keys.

Temporary cold-stack containers/network/volumes were removed using only its separate project. Temporary fault containers were removed separately. Original application volumes, corpus, cache and histories were preserved. Generated test bind directories remain under gitignored data/.

## Limits

These checks do not establish exactly-once execution through arbitrary outages. Uncertain admissions older than the 23-hour safety cutoff remain blocked; backend retention bounds recovery. Unknown requires explicit resolution, never automatic resubmission. Keep app and API state together.

A cache hit does not establish freshness or the completeness of a pre-existing untrusted file. Arithmetic was verified against the captured cache, not a guarantee of today's full upstream dataset. Identity remains a shared password and unsigned cookie; chart ownership is not enforced. Use one web process, preserve execution/container restrictions, and keep localhost binding. The CLI is outside the API concurrency cap. Stage 9 is required before widening access.
