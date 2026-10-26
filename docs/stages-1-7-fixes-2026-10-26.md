# Stages 1–7 bug fixes — 26 October 2026

All P1/P2 findings from the [review](stages-1-7-review-2026-10-26.md) are addressed, including the three fixes that arrived during review.

## Startup fixes

- The Hermes image installs the complete system Python standard library and asserts JSON/HTTP imports during build. The original image reproduced `ModuleNotFoundError: No module named 'json'`; the rebuilt image imports both successfully.
- Quick readiness requires a full-preflight success marker. The gateway entrypoint removes stale readiness on every start; failed full checks remove/leave the marker absent, so healthy gateway HTTP responses cannot start web prematurely.
- Full preflight now calls actual qmd retrieval and datagov schema tools using MCP initialization and tool calls. It rejects empty retrieval, MCP errors, and unusable schemas independently of model answer text. The existing model run remains a separate gateway/provider check.
- The corrected gateway command match reaches `exec`. Process inspection found the gateway Python directly beneath docker-init. A normal Compose stop delivered SIGTERM; the next gateway startup reported no unclean-exit warning. CLI transcript export remains on its separate path.

## Admission and browser fixes

- Expired uncertain admissions stay unresolved without another POST. A regression ages an uncertain admission 25 hours and verifies both status recovery and repeated submit make zero dispatch calls.
- Running/queued/stopping/approval states preserve provisional output without false failure banners. A regression covers all four states.
- Polling an unsupported approval or clarification now records a visible explanation and explicit Stop intent, sends Stop outside the store lock, and keeps the chat blocked until an actual terminal outcome. A failed Stop is retried if later status still reports the unsupported wait.
- Browser fetch/read exceptions start bounded status polling. Clean EOF with unresolved execution also starts recovery. Failed status requests consume the bounded retry schedule instead of ending it immediately. A Recheck action is available for unresolved non-streaming turns.

## Verification

- `npm test`: **70 passed**.
- Production web build: passed on host and in Docker; final Docker build includes exception and EOF recovery changes.
- `sh services/hermes/test/test_preflight.sh`: **14 passed**, including readiness-marker gating and failed-check marker removal.
- `python3 services/hermes/test/test_preflight_mcp.py`: **4 passed**, including empty retrieval and MCP/schema errors.
- Rebuilt `hermes-api` and `web`; retained-state Compose startup passed, including a second gateway start after the graceful stop test. Logs show successful qmd/schema checks followed by model preflight success.
- Existing dataset/indexer checks from the preceding review remain applicable: 69 dataset tests passed, two skipped; the opt-in spill test and four indexer tests passed. This fix does not change those services.

### Real browser fault test

Dedicated local user: `startup-recovery-test`. The browser submitted a real HDB discovery/schema question, then web was restarted while the run was active. The browser visibly reported `Lost the connection: network error` and exposed Recheck. Without a browser refresh, Recheck click, or resubmission, polling recovered the complete answer and restored the composer.

- Chat: `47308bc0-2ea2-4ef5-b01b-c01ba756de9b`
- Request: `5b229070-f7cb-4985-865c-4c3dc017820a`
- Run before and after restart: `run_b19791d0edcb4b46b9eb0678bd27a008`
- Stored turns after recovery: **1**; status: **completed**; authoritative answer: **1,803 characters**.
- Dataset: `d_8b84c4ee58e3cfc0ece0d773c8ca6abc`.

![Recovered browser answer after web restart](startup-recovery-2026-10-26.png)

Existing cache, histories, and named volumes were preserved. The dedicated test user's chat remains as evidence. This is targeted verification of the reviewed bugs, not the full Stage 8 acceptance matrix or an isolated cold-data startup. The build still requests Hermes `main`; the observed installed revision is `81f598775154c3e3c5e79eb8c427d36db8e746f6`.
