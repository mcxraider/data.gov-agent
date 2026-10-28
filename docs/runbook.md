# Operator runbook

The browser stack: `web` → `hermes-api` (Hermes gateway, native Runs API) → `qmd` + `datagov-mcp`.
Nothing is mocked. `README.md` holds setup, credentials and the API quirks; this file is only what
an operator does to the running stack.

## Start the stack

One-time prerequisites are in README's Setup and macOS sections: `.env` with the four external values
(the app secrets have dev defaults — override them before any tunnel), and `SSL_CERT_FILE` exported
on a corporate-CA network. The qmd image fetches its source from GitHub during the build; no sibling
checkout is needed.

```bash
docker compose up --build -d --wait --wait-timeout 1800
```

To redeploy after pushing to `main`, run `./deploy.sh`: pull, build, `up --wait`, prune dangling images.

`--wait` gates on healthchecks, which is the point: `hermes-api` reports healthy only once
`preflight.sh --quick` passes, and it depends on `qmd` and `datagov-mcp` being healthy first, and
`web` depends on `hermes-api`. So a successful return means the browser has something that can
answer.

The 1800s timeout is for first boot. `qmd` embeds ~4,660 documents before it serves MCP (~10-15
min, including a lazily downloaded ~300 MB tokenizer), which is why its `start_period` is 1200s.
A warm `data/cache` gets there in seconds. The indexer runs first, as a one-shot dependency.

Only `web` publishes a port, on `127.0.0.1:3000`. `qmd` and `datagov-mcp` ports are commented out
in `docker-compose.yml`; uncomment them to poke an MCP server by hand. `hermes-api` publishes
nothing at all — `web` reaches it over the compose network with `API_SERVER_KEY` as a bearer token,
which never leaves the server side.

The CLI is behind the `cli` profile: `docker compose run --rm hermes`.

## Readiness and logs

| Service | What its log tells you |
|---|---|
| `indexer` | Dataset count, and the no-description count. |
| `qmd` | `qmd update` then `qmd embed --timeout 0` progress, then the pending-count gate, then `qmd: index ready (BM25 + vectors); starting MCP on :8181`. |
| `hermes-api` | `hermes config check` failures, the installed revision, and the one-shot startup preflight. |
| `web` | Next.js only. Run failures surface in the browser, not here. |

Re-run the full readiness check at any time:

```bash
docker compose exec hermes-api /app/preflight.sh
```

It inspects `/health/detailed` (which returns 200 even while saying "degraded", so the JSON is
what matters) and `/v1/capabilities`, calls qmd retrieval and datagov schema over their actual MCP
protocol, then submits one real model run. Empty retrieval, tool errors, or an unusable schema
fail startup. Vector completeness is gated by qmd's entrypoint before MCP serving.
`--quick` checks gateway health/capabilities and requires the success marker from the full check;
it makes no MCP or model calls during the routine 15-second healthcheck.

At startup the entrypoint runs the full check in the background against the gateway it just
`exec`ed into. It clears `/tmp/hermes-preflight-ready` on each start; only full success recreates
that marker. A failure is logged and leaves health red, blocking web startup. Restart the gateway
after correcting a startup dependency failure, or rerun the full check above. SIGTERM reaches the
gateway directly so it can drain and preserve state.

**The qmd pending-count gate.** `qmd embed` exits 0 in several ways that leave the index
incomplete (session cap expiring, every chunk failing remotely, a concurrent embed holding the
lock), so the entrypoint checks `qmd status` for a `Pending:` line instead of trusting the exit
code. If it fails, the container exits 1 after printing the pending documents. Restart it —
embedding is incremental on content hash and resumes where it stopped. Repeated failures with the
same count mean the embedding provider is rejecting calls; check `QMD_API_KEY` (mapped from
`CUSTOM_KEY`) and `CUSTOM_URL`.

**Which Hermes is running.** The image installs from `HERMES_REPO_REF` — a branch name follows its
tip, so two builds a week apart are different code. The commit that actually landed is recorded in
the image and echoed on every start:

```bash
docker compose exec hermes-api cat /opt/hermes-revision
```

It defaults to `main` and a plain build refetches when `main` moves. Pin `HERMES_REPO_REF` to a SHA
in `.env` for a reproducible build. Put that revision in any bug
report.

## Refresh the corpus

```bash
docker compose up --build indexer     # rewrites data/corpus/<agency>/<d_id>.md, ~12s
docker compose restart qmd            # update, then embed, then the pending gate
```

The restart is enough now: the qmd entrypoint runs `qmd update` (BM25 into SQLite/FTS, no vectors)
and then `qmd embed --timeout 0` before serving. Order matters and the entrypoint enforces it;
declaring the collection indexes nothing. Only changed documents cost anything, so a refresh is
minutes, not the first-boot 15.

Serving between the two steps is what the gate prevents: `SOUL.md` sends `vec` and `hyde` slots on
every query, and with no vectors qmd drops those two slots silently — a different ranking that
reads like a normal result.

## After a config.yaml or SOUL.md change

Both files are `COPY`ed into the image at build time and then copied over `$HERMES_HOME` by the
entrypoint at every start. The entrypoint copies the *image's* copy, not the repo's, so a restart
alone picks up nothing — rebuild:

```bash
docker compose up --build -d --wait hermes-api
```

A CLI session picks up the same change on its next `docker compose run --rm hermes` after the
build. `HERMES_KEEP_LOCAL_CONFIG=1` opts one session out, and then the repo copy stops applying;
copy anything worth keeping back into `services/hermes/config.yaml`.

Changing `services/datagov-mcp/` means `docker compose up --build -d datagov-mcp`; no corpus
rebuild, no embed, no cache deletion.

## Reconcile an unresolved turn

A gateway restart mid-turn leaves the turn `unknown`: Hermes cannot say whether it ran. The chat
stays blocked and the turn stays visible across reloads, which is deliberate — it is what keeps
the same question from being run twice.

The browser offers two actions on that banner:

- **Recheck** re-polls status, recovers an uncertain admission with the stored idempotency key, and
  settles the turn if the answer did arrive. Safe to press repeatedly; it never submits a new
  question.
- **Acknowledge as lost** re-polls first (the identity must be the pair Hermes published most
  recently, or it answers 409 `stale_generation`), then calls `resolve-unknown` to release the
  session FIFO and records the turn as `interrupted`. **It does not re-ask the question** — the
  result is forfeit, and the officer must retype the question if they still want the answer.

If the backend does not advertise `run_unknown_resolution`, acknowledging returns 409 and the
browser shows "This backend cannot resolve an unknown run. See the runbook: the chat stays
blocked." The same 409 covers a pre-canonical admission with no recoverable owner. `preflight.sh`
prints a note when the capability is absent — it is a documented degradation, not a failure, so
preflight still passes. Without a recoverable resolution identity, keep the original chat blocked.
Preserve the app JSON and Hermes API state together, inspect the run ledger/transcript, and
establish whether execution remains active before making any operator recovery decision.
Editing only the app status cannot cancel remote work or release the backend session FIFO.
After retention expires, do not replay the old request with a new key. An explicit new chat is a
separate analysis decision after the original result is forfeited; it is not recovery of that turn.

## State to preserve

`docker compose down` keeps named volumes and every bind mount. `docker compose down -v` destroys
the named volumes — Hermes history on both sides, the run idempotency ledger, and qmd's config.

| State | Where | Lost by `down -v` |
|---|---|---|
| Per-user profile + chat history (one JSON per user, including turn identity) | `./data/app` bind mount | No |
| API sessions + run admission/status ledger | `hermes-api-state` volume | Yes |
| CLI sessions (`state.db`) | `hermes-state` volume | Yes |
| qmd SQLite index, vectors, downloaded models; dataset parquet cache | `./data/cache` bind mount | No |
| Chart PNGs | `./data/charts` bind mount | No |
| Corpus markdown | `./data/corpus` bind mount | No |
| qmd config | `qmd-config` volume | Yes |

**`./data/app` and `hermes-api-state` must be preserved together.** The app's side of a turn is its
stored idempotency key and run id; Hermes' side is the admission ledger those resolve against.
Destroying either half alone breaks turn correlation: every in-flight turn becomes permanently
unresolvable, and a retry can no longer be proved to be a replay rather than a second execution.
The two stores cannot commit together, which is exactly why both halves are needed.

## Retention limits that bound recovery

Recovery is bounded, not unlimited. These are the backend's limits and what each one costs an
operator:

| Mechanism | Limit | Operator consequence |
|---|---|---|
| Event replay | At most 1,000 in-memory entries per run | A reattach to a long run cannot rebuild the whole answer from events. `replay.truncated` says so; final status is then the authoritative text. |
| Orphan event transport | Swept 300s after creation when never subscribed | A browser that attaches more than five minutes after admission gets no stream. Status polling still settles the turn. |
| In-memory terminal status | 1 hour | After that a finished run 404s on status. The app treats 404 as unresolved, not failed, and leaves the turn alone. |
| Keyed durable admission/status | 24 hours after the last status update | Within the window an exact retry replays instead of re-running. Past it, the key is gone: **an outage longer than 24 hours means manual reconciliation** of every turn still in flight, by the procedure above. |
| Gateway restart | Event buffers are gone | Recover through status, never a stored cursor alone. |

Do not treat any of this as exactly-once execution across arbitrary outages. It is bounded
recovery with an explicit operator step at the edge.

## Charts and cache permissions

`datagov-mcp` runs as `user: "1000:1000"` (it execs model-written pandas, so it is the one service
locked down) and writes `./data/charts` and `./data/cache`. `web` mounts `./data/charts` read-only
and serves it at `/api/charts/<file>`.

On Linux, check those host directories are writable by uid 1000:

```bash
ls -ld data/charts data/cache
sudo chown -R 1000:1000 data/charts data/cache   # if they are not
```

On macOS with Colima the VM maps ownership, so this does not come up. A chart that renders in a
tool result but 404s in the browser is this permission, not the chart code.

## Exposing it through Cloudflare Quick Tunnel

Current temporary public URL: **https://trailers-countries-cells-breaking.trycloudflare.com**.
The public URL returned HTTP 200 after following the login redirect during setup.
Full chat and chart behavior through this tunnel has not been verified.

Start the application first and confirm http://127.0.0.1:3000 works. On the Mac, run:

```bash
brew install cloudflared  # once; already installed on this Mac
cloudflared tunnel --url http://127.0.0.1:3000
```

Keep this process running. It provides a free HTTPS URL without a domain registration or DNS
record. Target `127.0.0.1` explicitly because `localhost` can resolve to an unrelated IPv6
Node service on this Mac.

- A push to `main` alone does not deploy changes or restart the tunnel.
- Pulling changes and rebuilding/restarting the app container keeps the same public URL while
  this tunnel process remains running and the app uses host port 3000. Expect brief downtime
  during the app restart.
- If the tunnel exits or the Mac reboots, rerun the command and copy the new URL it prints.
  Update this documented URL and any shared links when that happens.
- Keep the Mac awake and its container runtime running. The installed Cloudflare named-tunnel
  system service is separate and does not restore this Quick Tunnel or its temporary URL.

Quick Tunnels have no uptime guarantee and do not support SSE, so chat progress streaming may
be affected. For details, see [Cloudflare's documentation](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).

## Exposing it through ngrok

Public URL: **https://volant-harriett-louder.ngrok-free.dev** (the account's free static dev
domain; it is permanent).

Only `web` (`127.0.0.1:3000`) goes through the tunnel. Hermes, qmd and datagov-mcp stay on the
compose network; charts and chat state are read from `./data` on this machine, and every browser
request is a relative `/api/...` path, so nothing else changes behind a public URL.

### Config

ngrok is installed with Homebrew and the auth token is already set. The tunnel lives in
`~/Library/Application Support/ngrok/ngrok.yml` (`ngrok config check` validates it):

```yaml
version: "3"
agent:
    authtoken: <set by `ngrok config add-authtoken`>
tunnels:
    web:
        proto: http
        addr: 127.0.0.1:3000
        url: volant-harriett-louder.ngrok-free.dev
```

### Bring it up

1. Set `APP_PASSWORD`, `SESSION_SECRET` and `API_SERVER_KEY` in `.env` — the compose defaults are
   public, and the password is the only gate on the public URL — then restart `web`:

   ```bash
   docker compose up -d web
   ```

2. Test in the foreground. On the public URL: log in, check the session cookie is `Secure` in
   devtools, and ask for a chart (progress streams, the chart loads). Ctrl-C when done.

   ```bash
   ngrok start web
   ```

3. This Mac uses a **per-user LaunchAgent**, installed on 27 October 2026:
   `~/Library/LaunchAgents/sg.govtech.tap.ngrok.plist`. It starts at login and restarts ngrok
   after an exit. It runs `/usr/bin/caffeinate -s /opt/homebrew/bin/ngrok start web` with the
   explicit config path above; caffeinate prevents idle system sleep on AC while it runs.
   It does not require an administrator password. Do not also install a system ngrok service
   or start a second foreground tunnel for the same domain.

   ```bash
   # Status / restart
   launchctl print gui/$(id -u)/sg.govtech.tap.ngrok
   launchctl kickstart -k gui/$(id -u)/sg.govtech.tap.ngrok
   # Stop (until the next login)
   launchctl bootout gui/$(id -u) "$HOME/Library/LaunchAgents/sg.govtech.tap.ngrok.plist"
   # Start again
   launchctl bootstrap gui/$(id -u) "$HOME/Library/LaunchAgents/sg.govtech.tap.ngrok.plist"
   # Logs / active tunnel
   tail -n 50 "$HOME/Library/Logs/ngrok/web.log"
   curl -fsS http://127.0.0.1:4040/api/tunnels
   ```

   To uninstall, boot it out, then remove that plist. Logs are in `~/Library/Logs/ngrok/`.
   System-wide boot-before-login hosting remains a separate administrator setup; the current
   tunnel and Colima start **after this user logs in**, not before login or after logout.

### Setup status — 27 October 2026

**Public hosting is blocked by the current network; the URL is not live.** The ngrok config
passes validation, but its session fails with `x509: certificate signed by unknown authority`.
An `openssl s_client` inspection of `connect.ngrok-agent.com:443` showed an issuer named
`Cloudflare Zero Trust Ephemeral Untrusted Certificate Authority`. The default ngrok trust,
`connect_cas: host`, and the project's existing combined CA bundle all failed verification.
The experimental CA overrides were removed; certificate verification remains enabled.
See [ngrok's CA configuration](https://ngrok.com/docs/gateway/agent/config/v3#connect_cas).

Ask the network administrator to allow ngrok agent connections, or use a network where ngrok
is permitted. Do not trust the intercepted certificate just to bypass this failure. Once fixed:

```bash
launchctl bootstrap gui/$(id -u) "$HOME/Library/LaunchAgents/sg.govtech.tap.ngrok.plist"
curl -fsS http://127.0.0.1:4040/api/tunnels
curl -I -H 'ngrok-skip-browser-warning: 1' https://volant-harriett-louder.ngrok-free.dev/login
```

The LaunchAgent was booted out after diagnosis to stop repeated failed connections. Its plist
remains installed and will retry at the next login. Colima's login service remains enabled.
Local `/login` was checked after recreating web. Public login, Secure-cookie behavior, streaming,
and chart delivery still require verification once the network permits the tunnel. A reboot test
has not been performed. No system-wide service, power-failure restart setting, or global sleep
setting was changed; the LaunchAgent's caffeinate only prevents idle sleep on AC while running.

First-time visitors on a free domain see ngrok's warning page once; after clicking through it
does not come back.

### Keep the host up

- `sudo pmset -a sleep 0 disksleep 0` — a sleeping Mac is a dead URL.
- System Settings → Energy → "Start up automatically after a power failure".
- Colima was registered with `brew services start colima` on 27 October 2026; it starts at login.
  Check with `brew services list`. Every long-running compose service
  is `restart: unless-stopped`.

### Credentials

On 27 October 2026, the three-character password was replaced with a generated 32-character
password and `web` was recreated with `docker compose up -d --no-deps web`. The password is in
`.env` and in `~/Library/Application Support/ngrok/web-login.txt` (both mode 0600); no credential
is recorded in this runbook. The ngrok config is also mode 0600. Use your existing username;
a new valid username creates an account. The local password note must be updated if you rotate
`APP_PASSWORD` again. `SESSION_SECRET` was preserved, so existing sessions remain valid.

- **Rotate the password:** change `APP_PASSWORD` in `.env`, `docker compose up -d web`. Existing
  sessions stay valid.
- **Log everyone out:** change `SESSION_SECRET` and restart `web`.

## Known limits worth knowing

- **A cache hit alone proves neither freshness nor provenance.** Current ingestion publishes
  atomically, and failure tests verify it does not publish a partial file. Pre-existing files are
  trusted on read and may be stale or incomplete. `cachedAt` records cache time, not source
  freshness. To force a selected reload, stop dataset execution and remove only the relevant
  versioned Parquet file under `data/cache/parquet`; preserve unrelated cache and model files.
- **`max_concurrent_runs: 1` does not cover the CLI.** It caps the API server at one analysis at a
  time — a second admission gets 429 and the browser says "the agent is busy". A
  `docker compose run --rm hermes` analysis is a *second client* of the same `datagov-mcp`, outside
  that cap, and DuckDB budgets 1.5 GiB per connection in a 2 GiB container. Run one or the other,
  not both. `_EXEC_LOCK` serializes pandas and chart execution inside the service, so concurrency
  there is correctness-safe but not parallel.
- **The stack is localhost-only on purpose.** `web`'s login is a shared password constant and an
  HMAC-signed session cookie, which is why the port
  binds to `127.0.0.1` and no backend publishes one. Do not change the bind without replacing the
  auth.
- `code_execution.sandbox_tools: []` is what actually closes the `execute_code` RPC bridge;
  `disabled_toolsets` alone leaves it falling back to every `SANDBOX_ALLOWED_TOOLS` entry. Keep the
  two in step if either is edited.

Stage 8 cold readiness took 393.1 seconds (6m33s), including 5m6s embedding on the tested host.
Retained down/up reused all embeddings. See [acceptance evidence](stage8-acceptance-2026-10-26/README.md).
