// `node --test app/turns.test.ts` from web/. Pure functions, so no gateway and no filesystem.
import assert from "node:assert";
import { test } from "node:test";
import type { Chat, Turn } from "./users.ts";
import type { RunEvent, RunView } from "./hermes.ts";
import { type AppEvent, activeTurn, applyView, finalEvent, isSettled, render, translate, translateStream } from "./turns.ts";

const turn = (over: Partial<Turn> = {}): Turn => ({
  requestId: "req-1",
  key: "k",
  payload: { input: "hi", session_id: "app-1", instructions: "" },
  msgIndex: 1,
  created: 0,
  admission: "admitted",
  runId: "run_1",
  ...over,
});

const chat = (t: Turn): Chat => ({
  id: "c1",
  title: "t",
  messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "" }],
  updated: 0,
  session: "app-1",
  turns: [t],
});

test("a completed run renders its answer with no banner", () => {
  const t = turn({ status: "completed", output: "42" });
  assert.equal(render(t), "42");
});

test("working turns never persist a false failure banner that hides stream text", () => {
  for (const status of ["queued", "running", "stopping", "waiting_for_approval"] as const) {
    const t = turn();
    const c = chat(t);
    applyView(c, t, { status });
    assert.equal(c.messages[1].content, "");
    assert.equal(render(turn({ status, output: "work so far" })), "work so far");
  }
});

test("a failed partial run keeps its usable text and adds the failure", () => {
  const t = turn({ status: "failed", output: "half an answer", partial: true, error: "ran out of turns" });
  assert.match(render(t), /^half an answer\n\n\*\*Something went wrong:\*\* ran out of turns$/);
});

test("unknown and interrupted are visible even with no output", () => {
  assert.match(render(turn({ status: "unknown" })), /Outcome unknown/);
  assert.match(render(turn({ status: "interrupted" })), /Interrupted/);
  assert.equal(isSettled(turn({ status: "unknown" })), false);
  assert.equal(isSettled(turn({ status: "interrupted" })), true);
});

test("applyView upserts exactly one assistant message, however many times it runs", () => {
  const t = turn();
  const c = chat(t);
  applyView(c, t, { status: "running" });
  applyView(c, t, { status: "completed", output: "42" });
  applyView(c, t, { status: "completed", output: "42" }); // repeated terminal delivery
  assert.equal(c.messages.length, 2);
  assert.deepEqual(c.messages[1], { role: "assistant", content: "42" });
});

test("applyView never downgrades details a later projection omits", () => {
  const t = turn();
  const c = chat(t);
  // Terminal event: full detail.
  applyView(c, t, { status: "failed", output: "partial text", error: "budget", partial: true });
  // Canonical polling omits partial/error, and an expired lookup reads back as `unknown`.
  applyView(c, t, { status: "unknown" });
  assert.equal(t.status, "failed");
  assert.equal(t.error, "budget");
  assert.equal(t.partial, true);
  assert.equal(t.output, "partial text");
});

test("message.interim is dropped when it was already streamed", () => {
  assert.deepEqual(translate({ event: "message.interim", text: "x", already_streamed: true }), []);
  assert.deepEqual(translate({ event: "message.interim", text: "x" }), [{ type: "text", delta: "x", seq: undefined }]);
});

test("tool events carry the call id when Hermes supplies one", () => {
  assert.deepEqual(translate({ event: "tool.started", tool: "mcp__qmd__query", tool_call_id: "c1" }), [
    { type: "tool", name: "mcp__qmd__query", id: "c1" },
  ]);
  // Fallback when the backend sends only a name.
  assert.deepEqual(translate({ event: "tool.completed", tool: "run_sql" }), [
    { type: "tool", name: "run_sql", id: undefined, done: true },
  ]);
});

test("a replay gap becomes a recovering event, not more deltas", () => {
  assert.equal(translate({ event: "replay.truncated", oldest_retained_seq: 40 })[0].type, "recovering");
});

const drain = async (events: RunEvent[], io: Parameters<typeof translateStream>[1]) => {
  const out: AppEvent[] = [];
  for await (const e of translateStream((async function* () { yield* events; })(), io)) out.push(e);
  return out;
};

const io = (saved: RunView[] = [], stops: number[] = []) => ({
  saved,
  stops,
  save: async (v: RunView) => {
    saved.push(v);
    const t = turn({ status: v.status, output: v.output, error: v.error, partial: v.partial });
    return t;
  },
  stop: async () => void stops.push(1),
});

test("the terminal event saves before the snapshot is presented", async () => {
  const bag = io();
  const out = await drain(
    [
      { event: "message.delta", delta: "four", seq: 0 },
      { event: "run.completed", output: "forty two", seq: 1 },
    ],
    bag,
  );
  assert.deepEqual(bag.saved, [{ status: "completed", output: "forty two" }]);
  assert.deepEqual(out, [
    { type: "text", delta: "four", seq: 0 },
    { type: "final", status: "completed", content: "forty two" },
  ]);
});

test("a failed terminal event keeps its partial output", async () => {
  const bag = io();
  const out = await drain([{ event: "run.failed", output: "half", partial: true, error: "boom", seq: 0 }], bag);
  assert.deepEqual(bag.saved, [{ status: "failed", output: "half", error: "boom", partial: true }]);
  assert.equal(out.at(-1)!.type, "final");
  assert.match((out.at(-1) as { content: string }).content, /half/);
});

test("a save failure reports a save error instead of a final answer", async () => {
  const out = await drain([{ event: "run.completed", output: "x", seq: 0 }], {
    save: async () => {
      throw new Error("disk full");
    },
    stop: async () => {},
  });
  assert.deepEqual(out, [{ type: "detached", message: "Could not save the result: disk full" }]);
});

test("duplicate and out-of-order seqs are dropped, so a reconnect cannot double a delta", async () => {
  const out = await drain(
    [
      { event: "message.delta", delta: "a", seq: 5 },
      { event: "message.delta", delta: "a", seq: 5 },
      { event: "message.delta", delta: "old", seq: 2 },
      { event: "message.delta", delta: "b", seq: 6 },
    ],
    io(),
  );
  assert.deepEqual(
    out.map((e) => (e as { delta: string }).delta),
    ["a", "b"],
  );
});

test("an approval request is explained and the run is stopped, never silently awaited", async () => {
  const bag = io();
  const out = await drain([{ event: "approval.request", seq: 0 }], bag);
  assert.equal(bag.stops.length, 1);
  assert.match((out[0] as { text: string }).text, /cannot grant/);
});

test("two parallel same-name tools both reach the stream, keyed by call id", async () => {
  const out = await drain(
    [
      { event: "tool.started", tool: "run_pandas", tool_call_id: "a", seq: 0 },
      { event: "tool.started", tool: "run_pandas", tool_call_id: "b", seq: 1 },
      { event: "tool.completed", tool: "run_pandas", tool_call_id: "a", seq: 2 },
    ],
    io(),
  );
  assert.deepEqual(out.map((e) => (e as { id: string }).id), ["a", "b", "a"]);
});

test("unknown events are ignored rather than crashing the translation", async () => {
  assert.deepEqual(await drain([{ event: "something.new", seq: 0 }], io()), []);
});

test("finalEvent reports the status and the rendered body together", () => {
  const e = finalEvent(turn({ status: "cancelled", output: "partial" }));
  assert.equal(e.status, "cancelled");
  assert.match(e.content, /partial[\s\S]*Stopped/);
});

// ---- Stage 5: what the browser is told about an unresolved turn -------------------------------

test("an unknown status keeps the turn unresolved and explains itself", () => {
  const t = turn({ status: "unknown", admissionId: "adm_1", generation: 3 });
  assert.equal(isSettled(t), false);
  assert.match(render(t), /Outcome unknown[\s\S]*Recheck/);
  // activeTurn is what blocks the composer.
  assert.ok(activeTurn(chat(t)));
});

test("applyView stores the resolution identity only while unknown", () => {
  const t = turn();
  const c = chat(t);
  applyView(c, t, { status: "unknown", admissionId: "adm_1", generation: 3 });
  assert.equal(t.admissionId, "adm_1");
  applyView(c, t, { status: "completed", output: "done" });
  assert.equal(t.admissionId, undefined, "a stale generation must never be submittable");
  assert.equal(t.generation, undefined);
});

test("an unknown run with no resolution identity is still blocked, not silently resolved", () => {
  // The backend does not advertise run_unknown_resolution.
  const t = turn();
  const c = chat(t);
  applyView(c, t, { status: "unknown" });
  assert.equal(t.admissionId, undefined);
  assert.ok(activeTurn(c), "no identity to acknowledge with means the chat stays blocked");
});

test("tool events become a trace, keyed by call id, saved with the terminal view", async () => {
  const traces: unknown[] = [];
  const started = { event: "tool.started", tool: "mcp__qmd__query", tool_call_id: "a", timestamp: 10, preview: "", seq: 0 };
  await drain(
    [
      started,
      { ...started }, // replayed duplicate seq: must not add a second step
      { event: "tool.started", tool: "mcp__datagov__make_chart", tool_call_id: "b", timestamp: 11, preview: "plt.bar()", seq: 1 },
      { event: "tool.completed", tool: "mcp__qmd__query", tool_call_id: "a", timestamp: 12.5, error: false, seq: 2 },
      { event: "tool.completed", tool: "mcp__datagov__make_chart", tool_call_id: "b", timestamp: 13, error: true, seq: 3 },
      { event: "run.completed", output: "done", seq: 4 },
    ],
    { save: async (v, trace) => (traces.push(trace), turn({ status: v.status })), stop: async () => {} },
  );
  assert.deepEqual(traces, [
    [
      { id: "a", tool: "mcp__qmd__query", start: 10000, end: 12500 },
      { id: "b", tool: "mcp__datagov__make_chart", start: 11000, preview: "plt.bar()", end: 13000, error: true },
    ],
  ]);
});

test("applyView never shrinks a stored trace and stamps finished once", () => {
  const long = [{ id: "a", tool: "x", start: 1 }, { id: "b", tool: "y", start: 2 }];
  const t = turn({ status: "running", created: 100 });
  const c = chat(t);
  applyView(c, t, { status: "completed", output: "ok" }, long);
  const first = t.finished!;
  assert.ok(first >= 100);
  applyView(c, t, { status: "completed" }, [long[0]]);
  assert.equal(t.trace!.length, 2);
  assert.equal(t.finished, first);
  assert.deepEqual(finalEvent(t).trace, long);
  assert.equal(finalEvent(t).ms, first - 100);
});

test("text before a tool call is saved as a narration note; text after the last one is the answer", async () => {
  const traces: unknown[] = [];
  const events: RunEvent[] = [
    { event: "message.delta", delta: "I'll compare ", seq: 0 },
    { event: "message.delta", delta: "the windows.", seq: 1 },
    { event: "tool.started", tool: "mcp__datagov__run_sql", tool_call_id: "a", timestamp: 20, seq: 2 },
    { event: "tool.completed", tool: "mcp__datagov__run_sql", tool_call_id: "a", timestamp: 21, seq: 3 },
    { event: "message.delta", delta: "Yes, prices rose.", seq: 4 },
    { event: "run.completed", output: "Yes, prices rose.", seq: 5 },
  ];
  const out = await drain(events, {
    save: async (v, trace) => (traces.push(trace), turn({ status: v.status, output: v.output })),
    stop: async () => {},
  });
  assert.deepEqual(traces, [
    [
      { id: "note-2", note: "I'll compare the windows.", start: 20000 },
      { id: "a", tool: "mcp__datagov__run_sql", start: 20000, end: 21000 },
    ],
  ]);
  // The wire contract is unchanged: the browser still sees every delta and applies the same rule.
  assert.deepEqual(out.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta), [
    "I'll compare ",
    "the windows.",
    "Yes, prices rose.",
  ]);
});
