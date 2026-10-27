// `node --test app/runStore.test.ts` from web/. Admission, recovery and reconciliation against a
// stubbed gateway: these are the paths that decide whether a question can be asked twice.
import assert from "node:assert";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, beforeEach, test } from "node:test";

let store: typeof import("./users.ts");
let runs: typeof import("./runStore.ts");

// Every /v1/runs POST this test saw, plus the canned replies to hand back.
type Call = { path: string; method: string; key?: string; body: unknown };
let calls: Call[] = [];
let reply: (c: Call) => Response | Promise<Response>;

before(async () => {
  process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "runstore-test-"));
  process.env.HERMES_API_URL = "http://hermes.test";
  process.env.HERMES_API_KEY = "k";
  globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    const call: Call = {
      path: new URL(String(url)).pathname,
      method: init.method ?? "GET",
      key: headers.get("Idempotency-Key") ?? undefined,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    return reply(call);
  }) as typeof fetch;
  store = await import("./users.ts");
  runs = await import("./runStore.ts");
});

const json = (body: object, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

let user: import("./users.ts").User;
let chatId: string;

beforeEach(async () => {
  calls = [];
  reply = () => json({ run_id: "run_1", status: "started" }, 202);
  const name = `u${Math.random().toString(36).slice(2, 10)}`;
  await store.ensureUser(name);
  chatId = "chat-1";
  await store.mutate(name, (u) => {
    u.chats.push({ id: chatId, title: "New chat", messages: [], updated: 0, session: "app-1", turns: [] });
  });
  user = (await store.getUser(name))!;
});

const reload = async () => (await store.getUser(user.username))!;
const turnOf = async () => (await reload()).chats[0].turns!.at(-1)!;

test("status-only approval requests are explained and explicitly stopped", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  reply = (c) => json(c.method === "GET" ? { status: "waiting_for_approval" } : {});
  const fresh = await runs.refresh(user.username, chatId, await turnOf());
  assert.equal(fresh.status, "stopping");
  assert.match(fresh.notice ?? "", /cannot grant/);
  assert.equal(calls.filter(c => c.path === "/v1/runs/run_1/stop").length, 1);
  assert.equal((await runs.admit(await reload(), chatId, "req-2", "next")).status, 409);
});

test("a failed status-only Stop preserves intent and retries on the next read", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  reply = (c) => {
    if (c.method === "GET") return json({ status: "waiting_for_approval" });
    throw new TypeError("offline");
  };
  await runs.refresh(user.username, chatId, await turnOf());
  const fresh = await runs.refresh(user.username, chatId, await turnOf());
  assert.equal(fresh.stopRequested, true);
  assert.equal(calls.filter(c => c.path.endsWith("/stop")).length, 2);
});

test("an expired uncertain key is never dispatched by refresh or a repeated submit", async () => {
  reply = () => { throw new TypeError("lost acceptance"); };
  await runs.admit(user, chatId, "req-1", "q");
  await runs.patch(user.username, chatId, "req-1", t => { t.created -= 25 * 60 * 60 * 1000; });
  calls = [];
  reply = () => json({ run_id: "would-be-a-duplicate" }, 202);
  assert.equal((await runs.refresh(user.username, chatId, await turnOf())).status, "unknown");
  await runs.admit(await reload(), chatId, "req-1", "q");
  assert.equal(calls.length, 0);
});

test("status-only clarification requests also stop without discarding output", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  reply = c => json(c.method === "GET"
    ? { status: "running", last_event: "clarification.request", output: "work so far" } : {});
  const fresh = await runs.refresh(user.username, chatId, await turnOf());
  assert.equal(fresh.status, "stopping");
  assert.equal(fresh.output, "work so far");
  assert.equal(calls.filter(c => c.path.endsWith("/stop")).length, 1);
});

test("canonical pending clarification controls are stopped even when status remains running", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  reply = c => json(c.method === "GET"
    ? { status: "running", pending_controls: [{ kind: "clarify", request_id: "prompt-1" }] } : {});
  const fresh = await runs.refresh(user.username, chatId, await turnOf());
  assert.equal(fresh.status, "stopping");
  assert.equal(calls.filter(c => c.path.endsWith("/stop")).length, 1);
});

test("a turn is stored before any run is created", async () => {
  // The order matters more than the result: the question must be recoverable even if the
  // gateway call never returns.
  let storedWhenCalled: number | undefined;
  reply = async () => {
    storedWhenCalled = (await reload()).chats[0].messages.length;
    return json({ run_id: "run_1", status: "started" }, 202);
  };
  const res = await runs.admit(user, chatId, "req-1", "how many flats?");
  assert.equal(res.status, 202);
  assert.equal(storedWhenCalled, 2); // user message + reserved assistant slot
  const turn = await turnOf();
  assert.equal(turn.runId, "run_1");
  assert.equal(turn.admission, "admitted");
});

test("re-submitting the same requestId converges on one run", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  const again = await runs.admit(await reload(), chatId, "req-1", "q");
  assert.equal(again.status, 202);
  const posts = calls.filter((c) => c.path === "/v1/runs");
  assert.equal(posts.length, 1, "the second submit must not create a second run");
  assert.equal((await reload()).chats[0].messages.length, 2);
});

test("the same requestId with different text is a client bug, not a retry", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  const changed = await runs.admit(await reload(), chatId, "req-1", "a different question");
  assert.equal(changed.status, 409);
});

test("a second question while one is unresolved is refused", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  const second = await runs.admit(await reload(), chatId, "req-2", "another");
  assert.equal(second.status, 409);
  assert.match(String((second.body as { error: string }).error), /previous question/);
});

test("a lost admission response stays uncertain, and recovery retries the exact same key", async () => {
  reply = () => {
    throw new TypeError("socket hang up");
  };
  const res = await runs.admit(user, chatId, "req-1", "q");
  assert.equal(res.status, 202);
  assert.equal((res.body as { uncertain?: boolean }).uncertain, true);
  const pending = await turnOf();
  assert.equal(pending.admission, "admitting");
  assert.equal(pending.runId, undefined);

  // Hermes had in fact admitted it: the keyed retry replays the original run id.
  reply = () => json({ run_id: "run_original", status: "running" }, 202, { "Idempotency-Replayed": "true" });
  const recovered = await runs.refresh(user.username, chatId, pending);
  assert.equal(recovered.runId, "run_original");
  const keys = calls.filter((c) => c.path === "/v1/runs").map((c) => c.key);
  assert.equal(keys[0], keys[1], "a lost response must never mint a new idempotency key");
});

test("the frozen payload survives a profile edit between attempts", async () => {
  reply = () => {
    throw new TypeError("socket hang up");
  };
  await runs.admit(user, chatId, "req-1", "q");
  const first = calls.find((c) => c.path === "/v1/runs")!.body;
  // The officer edits their preferences while the turn is unresolved.
  await store.mutate(user.username, (u) => {
    u.instructions = "answer in Malay";
  });
  reply = () => json({ run_id: "run_1", status: "running" }, 202);
  await runs.refresh(user.username, chatId, await turnOf());
  const second = calls.filter((c) => c.path === "/v1/runs").at(-1)!.body;
  assert.deepEqual(second, first, "a changed payload would make Hermes answer 409 instead of replaying");
});

test("capacity rejection surfaces as 429 and unblocks the chat", async () => {
  reply = () => json({ error: { code: "concurrency_limited" } }, 429);
  const res = await runs.admit(user, chatId, "req-1", "q");
  assert.equal(res.status, 429);
  assert.match((res.body as { error: string }).error, /busy/);
  assert.match((await reload()).chats[0].messages[1].content, /busy/);
  const turn = await turnOf();
  assert.equal(turn.admission, "rejected");
  // Rejected means nothing is owed, so the officer can ask again.
  const next = await runs.admit(await reload(), chatId, "req-2", "q again");
  assert.equal(next.status, 429);
});

test("a definitive 400 marks the turn failed with a visible reason", async () => {
  reply = () => json({ error: { code: "invalid_params" } }, 400);
  const res = await runs.admit(user, chatId, "req-1", "q");
  assert.equal(res.status, 502);
  const turn = await turnOf();
  assert.equal(turn.status, "failed");
  assert.match(turn.error!, /400/);
});

test("refresh polls status and saves the answer once", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  reply = (c) =>
    c.method === "GET"
      ? json({ status: "completed", output: "4,500 datasets." })
      : json({ run_id: "run_1" }, 202);
  await runs.refresh(user.username, chatId, await turnOf());
  await runs.refresh(user.username, chatId, await turnOf()); // reconciling twice must be a no-op
  const chat = (await reload()).chats[0];
  assert.equal(chat.messages.length, 2);
  assert.equal(chat.messages[1].content, "4,500 datasets.");
});

test("an expired status lookup leaves a settled answer alone", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  reply = (c) => (c.method === "GET" ? json({ status: "completed", output: "done" }) : json({ run_id: "run_1" }, 202));
  await runs.refresh(user.username, chatId, await turnOf());
  reply = () => json({ error: { code: "not_found" } }, 404); // past the one-hour retention
  const after = await runs.refresh(user.username, chatId, await turnOf());
  assert.equal(after.status, "completed");
  assert.equal(after.output, "done");
});

test("a legacy display-only chat cannot be continued", async () => {
  await store.mutate(user.username, (u) => {
    u.chats.push({ id: "legacy", title: "old", messages: [{ role: "user", content: "hi" }], updated: 0 });
  });
  const res = await runs.admit(await reload(), "legacy", "req-1", "q");
  assert.equal(res.status, 409);
  assert.equal(calls.filter((c) => c.path === "/v1/runs").length, 0);
});

test("a chat the user does not own is a 404, not an execution", async () => {
  const res = await runs.admit(user, "someone-elses-chat", "req-1", "q");
  assert.equal(res.status, 404);
  assert.equal(calls.length, 0);
});

test("the dispatch payload carries only input, session and instructions", async () => {
  await store.mutate(user.username, (u) => {
    u.displayName = "Jerry";
    u.role = "analyst";
  });
  await runs.admit(await reload(), chatId, "req-1", "q");
  const body = calls.find((c) => c.path === "/v1/runs")!.body as Record<string, unknown>;
  assert.deepEqual(Object.keys(body).sort(), ["input", "instructions", "session_id"]);
  // No conversation_history / previous_response_id: Hermes loads its own transcript.
  assert.equal(body.session_id, "app-1");
  // The display name is deliberately not sent: role and preferences only.
  assert.doesNotMatch(String(body.instructions), /Jerry/);
  assert.match(String(body.instructions), /analyst/);
});

// ---- Stage 5: restart, uncertainty and unknown-outcome recovery -------------------------------

test("a run that completed while web was down reconciles on the next read", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  // Simulate the restart: nothing polls until this read, and Hermes has long since finished.
  reply = (c) => (c.method === "GET" ? json({ status: "completed", output: "finished offline" }) : json({ run_id: "run_1" }, 202));
  const after = await runs.refresh(user.username, chatId, await turnOf());
  assert.equal(after.status, "completed");
  assert.equal((await reload()).chats[0].messages[1].content, "finished offline");
});

test("an abrupt gateway restart is preserved as interrupted, with its partial text", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  reply = (c) =>
    c.method === "GET"
      ? json({ status: "interrupted", output: "half an answer", error: "Gateway shutdown interrupted the run." })
      : json({ run_id: "run_1" }, 202);
  const after = await runs.refresh(user.username, chatId, await turnOf());
  assert.equal(after.status, "interrupted");
  const shown = (await reload()).chats[0].messages[1].content;
  assert.match(shown, /half an answer/);
  assert.match(shown, /Interrupted/);
  // Terminal, so the chat unblocks and a new question is allowed.
  const next = await runs.admit(await reload(), chatId, "req-2", "and now?");
  assert.equal(next.status, 202);
});

test("an unknown outcome blocks the chat and stores the exact resolution identity", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  reply = (c) =>
    c.method === "GET"
      ? json({ status: "unknown", admission_id: "adm_1", execution_generation: 7 })
      : json({ run_id: "run_1" }, 202);
  const after = await runs.refresh(user.username, chatId, await turnOf());
  assert.equal(after.status, "unknown");
  assert.equal(after.admissionId, "adm_1");
  assert.equal(after.generation, 7);
  // Unresolved is not terminal: a second question must stay refused.
  const next = await runs.admit(await reload(), chatId, "req-2", "another");
  assert.equal(next.status, 409);
  assert.match(String((next.body as { error: string }).error), /previous question/);
});

test("a run that un-knows itself drops the stale resolution identity", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  reply = (c) =>
    c.method === "GET"
      ? json({ status: "unknown", admission_id: "adm_1", execution_generation: 7 })
      : json({ run_id: "run_1" }, 202);
  await runs.refresh(user.username, chatId, await turnOf());
  // The next poll says it actually completed; submitting generation 7 now would be stale.
  reply = (c) => (c.method === "GET" ? json({ status: "completed", output: "done after all" }) : json({ run_id: "run_1" }, 202));
  const after = await runs.refresh(user.username, chatId, await turnOf());
  assert.equal(after.admissionId, undefined);
  assert.equal(after.generation, undefined);
  assert.equal(after.output, "done after all");
});

test("repeated refreshes of an unresolved turn never re-dispatch it", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  const before = calls.filter((c) => c.path === "/v1/runs" && c.method === "POST").length;
  reply = (c) => (c.method === "GET" ? json({ status: "running" }) : json({ run_id: "run_1" }, 202));
  for (let i = 0; i < 5; i++) await runs.refresh(user.username, chatId, await turnOf());
  const after = calls.filter((c) => c.path === "/v1/runs" && c.method === "POST").length;
  assert.equal(after, before, "polling must never look like asking again");
});

test("an admission lost past the ledger window fails loudly instead of re-asking", async () => {
  reply = () => {
    throw new TypeError("socket hang up");
  };
  await runs.admit(user, chatId, "req-1", "q");
  // 24 hours later the key is gone, and Hermes treats the retry as a brand-new admission it
  // refuses for its own reasons. A definitive refusal is recorded, not silently re-run.
  reply = () => json({ error: { code: "permission_denied" } }, 409);
  const after = runs.refresh(user.username, chatId, await turnOf());
  assert.equal((await after).admission, "rejected");
});

test("the stop route's intent survives a gateway that cannot be reached", async () => {
  await runs.admit(user, chatId, "req-1", "q");
  // The stop request itself fails, but the app must still show `stopping` and reconcile later.
  const marked = await runs.patch(user.username, chatId, "req-1", (t) => {
    t.stopRequested = true;
    t.status = "stopping";
  });
  assert.equal(marked!.status, "stopping");
  // `stopping` is not terminal, so the chat stays blocked until a real outcome arrives.
  const next = await runs.admit(await reload(), chatId, "req-2", "another");
  assert.equal(next.status, 409);
  reply = (c) => (c.method === "GET" ? json({ status: "cancelled", output: "partial" }) : json({ run_id: "run_1" }, 202));
  const settled = await runs.refresh(user.username, chatId, await turnOf());
  assert.equal(settled.status, "cancelled");
  assert.match((await reload()).chats[0].messages[1].content, /partial[\s\S]*Stopped/);
});
