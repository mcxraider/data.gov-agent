# Connect the frontend to Hermes

Verified against the working tree on 26 October 2026 and sibling Hermes checkout
`67cd401bef0733016328fb457cc6fa01ce41d19a`. This is an implementation plan; no runtime wiring
was changed and no browser-to-Hermes integration test was run for this document.

## Verdict on the proposed approach

The architecture is right: keep the browser on `/api/chat`, proxy server-side to a persistent
Hermes API server, and let Hermes use the existing qmd and datagov MCP connections. No browser
MCP client, new retrieval layer, or CORS configuration is needed.

The claim “one service, one route, two SOUL lines” describes a happy-path demo. Reliable chat
also needs session isolation, stream failure handling, approval handling, and startup checks.

| Claim | Verification / correction |
|---|---|
| The frontend is mocked and already streams NDJSON | Correct. The route header specifies five event types, including `status` and `error`, plus tool completion edges. See [route](../web/app/api/chat/route.ts). |
| Hermes exposes streaming `POST /v1/chat/completions` on port 8642 | Correct. Enable with `API_SERVER_ENABLED=true`, bind `API_SERVER_HOST=0.0.0.0`, and configure a usable key of at least 16 characters. |
| Compose command is `gateway run` | **Incomplete for this image.** Use `command: ["hermes", "gateway", "run"]`. The [entrypoint](../services/hermes/entrypoint.sh) executes `"$@"`; it does not prepend `hermes`. |
| No published Hermes port is needed | Correct. Web connects to `http://hermes-api:8642` on the Compose network, authenticating with a Bearer key. |
| Text, reasoning, and tool events map to existing UI events | Correct, but also translate status, tool completion, and terminal failures; skip SSE keepalive comments. Mapping below. |
| Replay messages or use a session header | Both are supported, but replay is **not stateless**. Headerless requests derive a session ID from system prompt + first user message + profile. Identical openings can share backend session identity. |
| Charts and source chips need prompt changes | Correct. Existing rendering expects `/api/charts/<file>` image URLs and `/datasets/<id>` links. Current SOUL instead requests chart filenames and external source links. Reconcile those existing instructions. |
| Existing tool surface applies to API server | Correct in the inspected source/config. Keep global exclusions, MCP include filters, eager qmd tools, and the sandbox ceiling. Verify the installed image too. |
| Approvals are unlikely to matter | Do not assume this. Streaming completions emit `approval.request`, and the current UI cannot answer it. `execute_code` remains enabled; Hermes documents whole-script approval for API/gateway contexts. |

Primary sources: [Compose](../docker-compose.yml), [Hermes Dockerfile](../services/hermes/Dockerfile),
[Hermes config](../services/hermes/config.yaml), [SOUL](../services/hermes/SOUL.md),
[chat client](../web/app/chat/ChatApp.tsx), [Markdown renderer](../web/app/chat/Markdown.tsx),
[chart endpoint](../web/app/api/charts/[file]/route.ts).
Hermes API references are in the sibling checkout:
[adapter](../../hermes-agent-TAP/gateway/platforms/api_server.py),
[OpenAI routes](../../hermes-agent-TAP/gateway/platforms/api_server_openai_routes.py),
[configuration](../../hermes-agent-TAP/gateway/config.py),
[API documentation](../../hermes-agent-TAP/website/docs/user-guide/features/api-server.md),
[security documentation](../../hermes-agent-TAP/website/docs/user-guide/security.md).

## 1. Add the long-lived service and server-only settings

Add `hermes-api` using the same build, CA settings, model variables, root-gateway opt-in,
and two healthy MCP dependencies as `hermes`. Keep the existing CLI service under its `cli`
profile. Factor shared configuration into a YAML anchor if helpful.

The API service needs these additional settings (fragment, not a complete service):

```yaml
command: ["hermes", "gateway", "run"]
init: true
restart: unless-stopped
environment:
  API_SERVER_ENABLED: "true"
  API_SERVER_HOST: 0.0.0.0
  API_SERVER_PORT: "8642"
  API_SERVER_KEY: ${API_SERVER_KEY:?Set API_SERVER_KEY in .env}
healthcheck:
  test: ["CMD", "curl", "-fsS", "http://localhost:8642/health"]
  interval: 10s
  timeout: 5s
  retries: 12
  start_period: 60s
```

Use a new named volume, e.g. `hermes-api-state:/root/.hermes`, rather than sharing the CLI
volume between two running gateway processes. Keep the read-only charts mount. Do not inherit
the CLI profile, TTY/stdin settings, or its transcript-export mount. The current exit exporter
filters `local-*` IDs and is not an API transcript export mechanism. API history needs its own
retention/export decision; preserve the state volume meanwhile.

Add to web's runtime environment:

```yaml
HERMES_API_URL: http://hermes-api:8642
HERMES_API_KEY: ${API_SERVER_KEY:?Set API_SERVER_KEY in .env}
```

Make web depend on healthy `hermes-api`. Keep these variables server-only, with no `NEXT_PUBLIC_`
prefix. Add `API_SERVER_KEY` to `.env.example`; generate a random secret locally with
`openssl rand -hex 32` (placeholder keys are rejected too). It is separate
from `CUSTOM_KEY`, the upstream model credential. Do not give either model key to datagov-mcp.

Important build detail: this Dockerfile installs the remote fork's branch tip, **not the sibling
checkout inspected here**. Record/check the installed `/opt/hermes` revision and verify its API
capabilities before relying on this audit. Pin the fork revision for reproducible deployment.
Config and SOUL are copied into the image: rebuild/recreate after editing them.

## 2. Choose conversation ownership explicitly

For an isolated local smoke test, replaying the full `messages` array is the smallest bridge.
Do not describe it as stateless or assume separate chats with identical first messages are isolated.
Hermes derives headerless IDs in `api_server.py::_derive_chat_session_id` and resolves them in
`api_server_openai_routes.py::_implicit_chat_session`.

For the normal frontend flow, use explicit sessions:

1. Add `chatId` to the frontend request. Resolve the logged-in user server-side; reject missing
   users even if middleware sees a cookie. Validate messages, roles, lengths, and request size.
2. Store an opaque Hermes session ID per user-owned app chat on the server. Create the chat/session
   mapping before its first model request and verify ownership on every continuation. Do not trust
   a client-supplied backend session ID or forward arbitrary session headers.
3. Send `X-Hermes-Session-Id` and the latest user message. Hermes loads previous history from its
   database when this header is present, replacing body history. Retain the returned session ID
   if it changes through continuation/compaction.
4. Keep app JSON history as the display record and Hermes history as execution context. Define
   recovery when one survives and the other is missing; do not silently replay into an existing
   session and duplicate turns. Serialize turns per chat and reject accidental double submissions.

This requires changes beyond the route: [user/chat types](../web/app/users.ts), client request,
and server persistence. A shared gateway API key does not enforce app user ownership for you.
The current client saves only after the stream ends and does not await/check persistence success;
fix that before depending on saved chat ownership for continuation.

Build the system context on the server using the user's display name, role, and preferences.
Treat preferences as user instructions subordinate to SOUL, rather than allowing client-supplied
system messages to replace the agent's rules.

## 3. Replace the mock route with the streaming bridge

Fetch `${HERMES_API_URL}/v1/chat/completions` using `Authorization: Bearer ...`, JSON content type,
and `{model: "hermes-agent", stream: true, messages: [...]}`. This model name is the API-facing
alias; the actual upstream provider/model stays in Hermes config.

Read complete SSE frames, retaining partial UTF-8 and frame buffers across network chunks.
Support CRLF, blank-frame delimiters, multiple `data:` lines, `event:` names, comment lines, and
`[DONE]`. Never assume one fetch chunk equals one event. Return newline-terminated NDJSON.

| Hermes input | Frontend output |
|---|---|
| `choices[0].delta.content` | `{type:"text", delta:...}` |
| `choices[0].delta.reasoning_content` | `{type:"thinking"}`; do not forward raw reasoning |
| `hermes.tool.progress`, `status:"running"` | `{type:"tool", name:tool}` |
| `hermes.tool.progress`, `status:"completed"` | `{type:"tool", name:tool, done:true}` |
| `hermes.status`, `{kind,text}` | `{type:"status", kind, text}` |
| Terminal `finish_reason:"stop"` | Successful completion |
| Terminal non-stop reason | Append a sanitized `error` event; preserve already streamed text |
| `finish_reason:"length"` + `hermes.error_code:"iteration_budget_exhausted"` | Preserve usable answer, then explain it stopped before finishing |
| `: keepalive` | Ignore; never JSON-parse it |
| `[DONE]` | End transport; require a terminal outcome rather than assuming every EOF is success |
| `approval.request` | Handle explicitly as described below |

Send `thinking` immediately while waiting for Hermes. Preserve namespaced tool names; existing
`toolLabel.ts` handles them. For accurate concurrent same-name tools, carry `toolCallId` into the
NDJSON contract and track active calls by ID; the current name-based rail has a documented shortcut.

Check non-2xx upstream responses before opening downstream success headers. Handle gateway down,
401, 429/503, invalid SSE, unexpected EOF, and exceptions after headers. Append failures to partial
text rather than replacing it: the client's current `catch` replaces `answer`. Set streaming
no-cache headers and ensure any reverse proxy does not buffer responses or time out long queries.
Use an explicit, generous run timeout and propagate client abort/downstream cancellation upstream.
Hermes interrupts work when its SSE client disconnects; the bridge must actually close that connection.
Do not automatically retry an ambiguous partially executed turn.

## 4. Decide how to handle approvals

Streaming completions can emit `event: approval.request`; the completion ID also identifies the run.
Hermes accepts decisions at `POST /v1/runs/{id}/approval`. Default unattended denial does not remove
these cards from streaming sessions that have an approval callback.

For the first local demo, detect such a frame, show a clear unsupported-approval error, and abort
the upstream stream so it cannot sit waiting silently. This is a failure path, not full approval support.
Verify the intended MCP-only questions finish without requesting approval. In particular, don't
confuse datagov's `run_pandas` MCP tool with Hermes' separate `execute_code` approval mechanism.

If approval-requiring tools are needed, add a card and authenticated server-side response endpoint;
map run IDs to the owning user/chat and validate offered choices. Never enable global auto-approval
just to make the demo stop waiting. The security docs explicitly describe whole-script checks for
`execute_code` on gateway/API surfaces, so the existing tool surface makes this a real test case.

## 5. Make charts and citations match the UI

Update existing SOUL instructions rather than adding conflicting lines:

- Embed charts as `![Descriptive title](/api/charts/<returned filename>)`, while retaining the
  filename for CLI users. Actual chart output is a 12-hex-character `.png`, matching the chart route.
- In Sources, include `[Dataset name](/datasets/<d_id>)`, its dataset ID, and the official
  `https://data.gov.sg/datasets/<d_id>/view` link for provenance. Only internal links render as chips.

Keep chart files on the existing shared bind mount; web reads them, datagov-mcp writes them.
No runtime filename rewriting is necessary when the prompt produces the correct Markdown.

## 6. Startup sequence after implementing the above

One-time preparation still includes `.env`, Docker/Colima, the corporate CA when applicable,
and the sibling qmd checkout required by its build. Ensure datagov-mcp can write cache/chart dirs.

```bash
docker compose config --quiet
docker compose build indexer qmd datagov-mcp hermes-api web
docker compose up -d qmd datagov-mcp
# qmd starts after indexer completes; wait for qmd health before embedding.
docker compose exec -T qmd qmd embed --timeout 0
docker compose up -d hermes-api web
docker compose ps
docker compose logs --tail 100 -f hermes-api web
```

Open `http://localhost:3000`, log in, and query through `/chat`.
Subsequent starts should be `docker compose up -d` once these services are in the default profile.
qmd health proves the MCP listener is up after ingestion, **not that vectors are embedded**.
Embedding remains an explicit preparation step; rerun it after corpus refresh. Allow several
minutes on a cold cache. Never delete the entire cache to debug a frontend connection.

Do not publish Hermes port 8642. A simple in-network connectivity check after startup is:

```bash
docker compose exec -T web node -e 'fetch(process.env.HERMES_API_URL + "/health").then(async r => { console.log(r.status, await r.text()); if (!r.ok) process.exitCode = 1; }).catch(e => { console.error(e.message); process.exitCode = 1; })'
```

That checks reachability only. Authenticated `/health/detailed` also exposes readiness; inspect
its JSON because degraded readiness can still return HTTP 200.
An authenticated completion plus observed MCP calls is the actual
readiness test. Preserve named volumes with `docker compose down` rather than `down -v`.

## 7. Tests and acceptance criteria

First add focused bridge tests using synthetic SSE, without spending model tokens: frames split
across chunks, CRLF/comments, status updates, tool start/completion, failed HTTP, failure after text,
budget exhaustion, approval requests, EOF without terminal status, and abort propagation. Exercise
same-name parallel tools if upgrading the rail to tool IDs. Run the existing checks too:

```bash
cd web
node --test app/chat/toolLabel.test.ts
npm run build
```

Then run live browser tests against the Compose stack:

| Test | Expected evidence |
|---|---|
| “Which datasets cover dengue cases in Singapore?” | Real qmd retrieval; source chips work; no dataset download for discovery-only request. |
| “Average HDB resale price by flat type in 2024. Show SQL and chart it.” | Schema/load/SQL/chart calls; fenced SQL/Python; chart request returns PNG; result independently recomputed. |
| “Now show only 4-room flats.” | Context preserved in the same chat; correct filter applied. |
| New chat, and a second user, with an identical opening question | Separate backend session IDs; no cross-chat continuation. |
| Refresh and reopen a chat, then restart Hermes/web | Saved display history and continuation still work; state volume persists. |
| Stop Hermes during a request, or simulate provider failure | Visible bounded failure; partial answer retained; composer becomes usable. |
| Disconnect the browser during a long run | Upstream request closes and agent stops; no orphan work. |
| Force an approval or iteration limit in an isolated test configuration | Explicit approval/error behavior; no indefinite spinner; usable partial text preserved. |

Capture actual response Markdown, sanitized stream events, dataset IDs, installed Hermes revision,
and independently computed comparison values. Tool-progress events alone prove activity, not correct
answers. Reuse [live evaluation](hermes-live-evaluation.md) as the evidence/report format.

## Scope before wider deployment

For a local demo, bind web to `127.0.0.1:3000:3000`; it currently publishes on all interfaces.
Before shared access, replace prototype authentication (shared password and unsigned username
cookie), enforce user/chat ownership, and address concurrent JSON writes. Charts currently share
one directory with no per-user ownership policy. Add request/concurrency limits appropriate to the
gateway and dataset-service resources.

The existing evaluation records cache completeness/freshness defects. Current supported formats
also describe snapshot caches. Confirm their current status before trusting reused cached inputs;
frontend integration does not establish freshness or completeness. Keep datagov-mcp's existing
credential isolation and container limits; model-written pandas remains in-process with ordinary
Docker egress. Wider untrusted use needs a separate sandboxing decision, as documented in README.

Suggested implementation order: service/env/readiness → bridge and parser tests → chart/source
prompt edits → explicit sessions and persistence → browser acceptance tests → shared-access work.
