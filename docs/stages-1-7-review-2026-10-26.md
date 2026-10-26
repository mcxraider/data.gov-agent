# Stages 1–7 review and rebuild verification — 26 October 2026

**Follow-up: all findings below have been addressed.** See [fixes and verification](stages-1-7-fixes-2026-10-26.md). The rest of this document preserves the original review evidence and its intermediate state.

Scope: working-tree changes against `HEAD` (`a492745`), including untracked implementation files. Spec: `frontend-hermes-deployment-plan.md`, stages 1–7. Source was reviewed without changing implementation. Existing cache, user files, and named volumes were preserved. Documentation was still changing during the review.

Source changes also arrived after the Docker build snapshot: gateway command matching, the expired-admission guard, and running-state rendering were corrected. **Findings 1, 4, and 5 below describe the tested image/earlier snapshot and are now addressed in source.** Current outstanding findings: missing JSON runtime, readiness gate, missing datagov preflight, status-only controls, and browser exception recovery. Latest web tests: 65 passed. Container verification of the later fixes remains pending.

## Standards and startup correctness

No additional architectural standards violation was found in the dataset execution changes: the shared lock covers stdout capture and the complete chart lifecycle. Startup has these correctness defects:

**[P1, reproduced in Docker] Healthcheck Python has no JSON module.** `services/hermes/Dockerfile:7` installs `python3-minimal` without the full standard library. The healthcheck's `python3` resolves to `/usr/bin/python3`, and `python3 -c 'import json'` fails with `ModuleNotFoundError: No module named 'json'`. Both preflight modes require JSON parsing. Thus the rebuilt gateway cannot become healthy and Compose never starts web. Hermes' managed Python can import JSON, but it is not the interpreter selected by the script. Install the required standard library or explicitly use the complete runtime, then test the actual image healthcheck.

1. **[P1] Gateway startup bypasses signal forwarding and full preflight.** `services/hermes/entrypoint.sh:86–87` matches the first argument against `gateway`, while Compose supplies `hermes gateway run`. The first argument is `hermes`, so execution falls through to the child-process CLI path at line 115. Neither the new `exec` nor the background full preflight runs. Match the actual command shape and verify SIGTERM delivery. This fails Stage 7's startup and graceful-shutdown requirements.

2. **[P1] Full preflight success does not gate readiness.** `services/hermes/preflight.sh:73` exits successfully for `--quick` after checking gateway health/capabilities alone. This is the only Compose healthcheck. Even if finding 1 is repaired, the entrypoint at line 101 merely logs a full-preflight failure. Failed model/retrieval checks can therefore coexist with a healthy gateway and started web app. Require a successful full startup check, reset per container start, before quick healthchecks succeed.

3. **[P2] The full preflight cannot prove datagov MCP connectivity.** `services/hermes/preflight.sh:81` asks only for dataset discovery, which SOUL deliberately answers without loading data or calling datagov. Lines 107–111 check only whether final text contains `d_`. Gateway detailed readiness does not probe either MCP server. A successful discovery answer can pass while datagov tools are unavailable. Exercise a bounded datagov operation and inspect actual tool success rather than answer text alone, as Stage 7 requires.

## Spec and browser lifecycle correctness

4. **[P1] Expired uncertain admissions can execute twice.** `web/app/runStore.ts:130–132` resubmits any admitting turn with no run ID, without checking its age against Hermes' durable idempotency retention. The same unrestricted retry exists in `admit()`. If acceptance was lost and the completed run's 24-hour ledger entry expired, the stored key is now a new admission. Keep expired uncertainty blocked for manual reconciliation (Stage 5). A temporary-store reproduction aged the turn 25 hours and observed `{"accepted":2,"posts":2,"recoveredRunId":"run_2","admission":"admitted"}`. The existing test named “past the ledger window” stubs a refusal and never advances time; it does not cover an expired key being accepted again.

5. **[P2] Healthy running turns are saved as failed answers and hide streamed text.** `web/app/turns.ts:36–45` sends `queued`, `running`, `stopping`, and `waiting_for_approval` through the failure fallback. `applyView()` persists that banner into the assistant message at line 74. After reload, `ChatApp.tsx:398` prefers that nonempty saved content over provisional stream text. A direct reproduction of `applyView(..., {status: 'running'})` stored `**Something went wrong:** the agent did not finish.` Separate lifecycle notices from actual terminal failure rendering.

6. **[P2] Status-only unsupported controls never request Stop.** `web/app/runStore.ts:157–158` saves `waiting_for_approval` without the unsupported-control policy implemented in event translation. If the event is lost/expired and recovery falls back to status, the waiting run occupies the single execution slot without the specified explanation and Stop request (Stage 6). A temporary-store reproduction observed `{"status":"waiting_for_approval","stopPosts":0}`. Apply the policy through the shared status/recovery path too.

7. **[P2] Browser stream failures do not start recovery polling.** `web/app/chat/ChatApp.tsx:187–193` only records a notice and reloads saved chats after a browser fetch/read error. `pollUntilSettled()` is called for a received `detached` event, but not in this catch. `/api/chats` does not reconcile Hermes, and the reopen effect depends on chat ID rather than this failure. The completed run can leave the UI blocked indefinitely; the Recheck control is shown only for `unknown`. Start bounded recovery after stream exceptions and make unresolved recheck available (Stage 5).

Current axis totals: startup correctness 3 (worst P1); spec/lifecycle 2 (worst P2). Earlier snapshot additionally had findings 1, 4, and 5, corrected by concurrent edits during this review.

## Verification

- `docker compose config --quiet`: passed after generating the missing local `API_SERVER_KEY` in gitignored `.env`; secret value was not printed.
- `cd web && npm test`: 64 passed.
- `cd web && npm run build`: passed, including type/lint checks.
- `sh services/hermes/test/test_preflight.sh`: 13 passed. These fixtures do not test entrypoint dispatch, health/full-preflight coupling, or live MCP connectivity.
- Rebuilt dataset image, then `docker compose run --rm --no-deps datagov-mcp python -m pytest test_server.py -v`: 69 passed, 2 skipped in 109.45 seconds. Skips: model gateway credentials intentionally absent from datagov, and opt-in spill test.
- Rebuilt indexer image, then `docker compose run --rm --no-deps indexer python test_corpus.py`: 4 passed.
- Controlled reproductions established findings 4–6 independently of the passing fixtures.

- `docker compose run --rm --no-deps -e RUN_SPILL_TEST=1 datagov-mcp python -m pytest test_server.py -k large_query -v`: 1 passed in 61.61 seconds, including disk spill and cgroup memory/OOM assertions.
- `docker compose build`: all five default images built successfully, including the Docker web production build. Actual Hermes revision: `81f598775154c3e3c5e79eb8c427d36db8e746f6`. Requested build ref remains `main`, so subsequent rebuilds are not pinned.
- `docker compose up -d --wait --wait-timeout 1800`: retained-state startup reached healthy qmd and datagov, but Hermes' actual healthcheck fails with the JSON-module error above. Web remains unstarted behind its dependency gate. Native `/health` nevertheless returns HTTP 200 and `status: ok`.
- Warm qmd startup updated 4,664 unchanged documents, reused existing embeddings, and reached MCP serving. `qmd status`: 4,664 files, 4,633 embedded vectors; no pending count.
- Process inspection confirmed `/sbin/docker-init -> /bin/sh /app/entrypoint.sh hermes gateway run -> managed Python gateway`, reproducing the missed `exec` branch in finding 1.
- Diagnostic only: invoking full preflight with Hermes' complete managed Python on PATH passed, including one real model/retrieval run. This does not fix the image's normal healthcheck, establish datagov tool use, or establish browser acceptance.
- After concurrent source fixes landed, `npm test` was rerun: 65 passed; `npm run build` passed again. The Docker image predates these fixes; the missing-JSON Dockerfile defect is unchanged.
- Compose startup ultimately exited 1: `dependency failed to start: container wog-datagov-agent-hermes-api-1 is unhealthy`. Final state: qmd/datagov healthy, Hermes running but unhealthy, web created but not started. Existing cache/state remain in place.
- Current-source reference for finding 6 is `web/app/runStore.ts:184–185` after the concurrent guard insertion; finding 7 remains `ChatApp.tsx:187–193`.

No isolated empty-data startup or full browser acceptance matrix is claimed. Browser chat testing is blocked by the actual Compose readiness failure. No cache or volume was deleted, and implementation defects were left unchanged for review.
