# Hermes transport architecture reassessment

Inspected the sibling Hermes checkout on 26 October 2026. This is source review, not runtime validation of the remotely built image.

## Recommendation

Keep Next.js as the authenticated browser backend and Hermes as the sole execution/conversation engine. Prefer Hermes' native **Runs API** for the normal browser flow: `POST /v1/runs`, `GET /v1/runs/{id}`, `GET /v1/runs/{id}/events`, and `POST /v1/runs/{id}/stop`. This adds a few small web endpoints, but removes the need to invent execution tracking and reconnection around Chat Completions. No queue service, new database server, direct browser MCP connection, or gateway WebSocket is necessary for this application.

Explicit-session Chat Completions remains a defensible first smoke test. It is the shortest route to seeing live text. It is not the strongest foundation when refreshing/reopening a chat should preserve a long dataset analysis.

| Choice | Strength | Cost / gap |
|---|---|---|
| Full replay through Chat Completions | Smallest request adapter | Replays only browser-visible history, omitting executed tool results; headerless identity is derived rather than isolated; HTTP disconnect interrupts execution. Poor default for analytical continuation. |
| Explicit-session Chat Completions | Preserves Hermes transcript; existing stream maps closely to frontend | Execution tied to stream lifetime; no independent reconnectable event feed; browser refresh requires reconciliation of interrupted/partially persisted turns. |
| Native Runs with explicit `session_id` | Independent admission, observation, polling, stop, bounded event replay, durable keyed duplicate suppression | Needs run metadata in app persistence and several backend routes; replay is bounded and cannot be treated as a durable event log. Recommended. |
| Gateway WebSocket | Shared live ownership of CLI/Desktop/messaging chats | Unneeded scope: this app creates its own API sessions. Use only if attaching to another surface's existing live conversation is a requirement. |

## Minimal reliable flow

1. Create an app chat server-side and assign an opaque Hermes API session ID owned by that app user. Keep backend IDs and credentials out of client authority.
2. Before dispatch, durably save the user turn, a unique request/idempotency key, and a pending run record. A retry uses the exact same key and exact normalized payload.
3. Next sends `{input, session_id, instructions}` to `POST /v1/runs`, with `Idempotency-Key`. Omit `conversation_history` and `previous_response_id`: Hermes should load its own complete execution transcript. Store the accepted `run_id` before returning it to the browser.
4. Browser observes an authenticated same-origin event endpoint that proxies Hermes' event stream, carrying sequence IDs. Keep the current NDJSON presentation format if useful, but add explicit run/session IDs, sequence cursor, and terminal state. Native events have an `event` field; do not reuse the Chat Completions named-event parser mapping unchanged.
5. Persist final output and terminal status server-side when observing or reconciling status; an always-on app worker is unnecessary for a local instance. Browser saves are not the authoritative commit. On any terminal event, retain any final `output` even when the run failed or was partial. Use terminal output as the authoritative answer rather than assuming token deltas equal it; interim text can also appear in `message.delta` / `message.interim`.
6. On navigation or refresh, detach observation and leave the run executing. Reopen by loading the saved run record, polling status, then reconnecting with `Last-Event-ID` or `last_seq`. Explicit Stop calls the server-owned run's stop endpoint. Present `stopping` until a terminal outcome arrives.
7. On missing/expired event buffers or `replay.truncated`, fetch status and reconcile its final `output`; never automatically submit a replacement execution. A gateway restart may produce `interrupted`, or canonical `unknown`, which requires an explicit reconciliation decision. Do not automatically acknowledge unknown outcomes and retry.

The server still needs one-turn-at-a-time UX and duplicate-submit protection. Hermes also serializes session writers; that is a safety net, not a reason to let the browser enqueue accidental repeat questions. All event, status, stop, approval and clarification endpoints must verify app user/chat/run ownership.

## Exact guarantees and limits

- Runs admission uses a durable SQLite idempotency ledger. Identical retries return the original `run_id`; changed payloads return 409. Retention is 24 hours after last status update. Storage can fall back to memory if opening the database fails; inspect `/v1/capabilities` rather than assuming durability.
- Runs ownership is scoped to API profile/credential, not the application's logged-in users. With one gateway key, **Next.js owns user isolation**.
- Events retain at most 1,000 entries per run in memory. Slow subscribers can be disconnected; sequence cursors permit reconnect while retained. A gap emits `replay.truncated`.
- Orphan event transports are swept after five minutes from creation when no subscriber is attached; the implementation does not promise five minutes after the latest disconnection. A live subscriber prevents this sweep. Losing the buffer does not stop a live run or remove its controls.
- In-memory terminal status has a one-hour retention. Keyed durable status is separately backed by the 24-hour idempotency ledger. Event replay does not survive gateway restart.
- `/events` disconnect detaches the subscriber and leaves execution alive. `/stop` requests interruption; it is not proof that blocking MCP work has terminated. Do not promise immediate cancellation of a data-service computation merely because Hermes reports its turn stopping.
- Native Runs supports approvals and clarification controls. The first local demo may explicitly fail an unsupported approval, but shared use should expose a bounded approval interaction or remove approval-requiring tools from the configured surface. Never widen tool auto-approval as an integration workaround.
- Native Runs does **not** preserve every Chat Completions progress detail. `_make_run_event_callback` forwards tool boundaries, reasoning availability and subagent lifecycle, and deliberately drops `_thinking`; it has no `hermes.status` mapping. The canonical observer here receives delta/tool/control callbacks without an interim/status callback. Use a generic thinking indicator and tool rail; do not promise provider retry or compaction status without checking the installed implementation.
- `terminal_run_status` maps partial results and `completed: false` to `failed`, with `partial`, `completed`, `interrupted` and optional `turn_exit_reason` fields. A failed partial run can still carry useful final `output`. Canonical `run_projection` polling returns status/output/pending controls but currently omits these detailed flags, so status and terminal event payloads are not identical.
- API session IDs cannot adopt sessions owned by another surface (CLI, Desktop, messaging); that is refused before admission. API-owned sessions are exactly what this frontend needs.

## Changes to the existing deployment plan

The service/network/build/readiness and SOUL recommendations remain appropriate. Replace the transport recommendation and implementation order: establish server-owned chat/run persistence **before** connecting execution. A run-based bridge should not ship a transient happy path and bolt ownership and persistence on afterward.

For one local Compose instance, extend the existing app store with atomic writes and process-local serialization rather than introducing distributed infrastructure. If the backend later scales beyond one web process, move chat/run ownership and update coordination to transactional storage; a process-local lock is not cross-process protection. Hermes' state volume remains the execution-history source; app state stores display history and correlation, not a second reconstructed tool transcript.

Prove the chosen pinned Hermes image's capabilities and native run event schema with one authenticated run before implementation. Then test duplicate admission after a lost response, reconnect during a long tool call, replay gap recovery, explicit Stop, web restart during execution, gateway restart, terminal output reconciliation, and cross-user ownership. These are the tests that distinguish a reliable browser architecture from a live streaming demo.

## Inspected sources

- [API contract and run lifecycle](../../hermes-agent-TAP/website/docs/user-guide/features/api-server.md): Runs API, idempotency, session ownership, detached results, profiles.
- [Runs implementation](../../hermes-agent-TAP/gateway/platforms/api_server_runs.py): `_RunStream`, `_handle_runs`, `_handle_run_events`, `_handle_stop_run`, `_sweep_orphaned_runs_once`, `_run_idempotency_scope`.
- [Run ledger](../../hermes-agent-TAP/gateway/platforms/api_server_run_idempotency.py): `RunIdempotencyStore`, retention, SQLite fallback.
- [API adapter](../../hermes-agent-TAP/gateway/platforms/api_server.py): `_RUN_STREAM_TTL`, `_RUN_STATUS_TTL`, capabilities.
- [Completions implementation](../../hermes-agent-TAP/gateway/platforms/api_server_openai_routes.py): explicit history loading and `_abandon_agent_task` on SSE disconnect.

Sibling-source links require that checkout beside this repository; the actual image must be pinned and independently verified.
