// `node --test app/hermes.test.ts` from web/. The adapter against a fake gateway: SSE frames in,
// app events and saved turns out. This is the Hermes-facing half of what the events route does.
import assert from "node:assert";
import { test } from "node:test";
import { HermesError, observe, view } from "./hermes.ts";
import type { RunView } from "./hermes.ts";
import { type AppEvent, translateStream } from "./turns.ts";

process.env.HERMES_API_URL = "http://hermes.test";
process.env.HERMES_API_KEY = "k";

/** Serve one SSE body, recording the request so header assertions are possible. */
function serve(chunks: string[], status = 200) {
  const seen: { headers: Headers }[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit = {}) => {
    seen.push({ headers: new Headers(init.headers) });
    if (status !== 200) return new Response("nope", { status });
    const enc = new TextEncoder();
    return new Response(
      new ReadableStream({
        start(c) {
          for (const s of chunks) c.enqueue(enc.encode(s));
          c.close();
        },
      }),
      { status: 200, headers: { "Content-Type": "text/event-stream" } },
    );
  }) as typeof fetch;
  return seen;
}

const frame = (obj: object, seq?: number) =>
  (seq === undefined ? "" : `id: ${seq}\n`) + `data: ${JSON.stringify(obj)}\n\n`;

const drain = async (chunks: string[], lastSeq?: number) => {
  const saved: RunView[] = [];
  const out: AppEvent[] = [];
  serve(chunks);
  const events = observe("run_1", lastSeq, new AbortController().signal);
  for await (const e of translateStream(events, {
    save: async (v) => {
      saved.push(v);
      return {
        requestId: "r",
        key: "k",
        payload: { input: "", session_id: "", instructions: "" },
        msgIndex: 1,
        created: 0,
        admission: "admitted" as const,
        status: v.status,
        output: v.output,
        error: v.error,
        partial: v.partial,
      };
    },
    stop: async () => {},
  }))
    out.push(e);
  return { out, saved };
};

test("a whole run: keepalives, tools, deltas, then the authoritative answer", async () => {
  const { out, saved } = await drain([
    ": open\n\n",
    frame({ event: "run.started", run_id: "run_1" }, 0),
    frame({ event: "tool.started", tool: "mcp__qmd__query", tool_call_id: "c1" }, 1),
    ": keepalive\n\n",
    frame({ event: "tool.completed", tool: "mcp__qmd__query", tool_call_id: "c1", duration: 1.2 }, 2),
    frame({ event: "message.delta", delta: "Median " }, 3),
    frame({ event: "message.delta", delta: "price rose." }, 4),
    frame({ event: "run.completed", output: "Median price rose.", usage: {} }, 5),
    ": stream closed\n\n",
  ]);
  assert.deepEqual(
    out.map((e) => e.type),
    ["thinking", "tool", "tool", "text", "text", "final"],
  );
  assert.deepEqual(saved, [{ status: "completed", output: "Median price rose." }]);
  assert.equal((out.at(-1) as { content: string }).content, "Median price rose.");
});

test("the payload's seq wins over the SSE id, and both are forwarded", async () => {
  // Hermes stamps seq into the JSON and mirrors it as `id:`; a proxy could drop the id line.
  const { out } = await drain([frame({ event: "message.delta", delta: "a", seq: 11 })]);
  assert.equal((out[0] as { seq: number }).seq, 11);
});

test("a reconnect sends Last-Event-ID so retained events are not replayed from zero", async () => {
  const seen = serve([frame({ event: "run.completed", output: "x" }, 9)]);
  const events = observe("run_1", 8, new AbortController().signal);
  for await (const _ of events) break;
  assert.equal(seen[0].headers.get("Last-Event-ID"), "8");
});

test("no Last-Event-ID on a first attach", async () => {
  const seen = serve([frame({ event: "run.completed", output: "x" }, 0)]);
  for await (const _ of observe("run_1", undefined, new AbortController().signal)) break;
  assert.equal(seen[0].headers.get("Last-Event-ID"), null);
});

test("a malformed frame is skipped, not fatal", async () => {
  const { out, saved } = await drain([
    "data: {not json\n\n",
    frame({ event: "message.delta", delta: "ok" }, 1),
    frame({ event: "run.completed", output: "ok" }, 2),
  ]);
  assert.deepEqual(out.map((e) => e.type), ["text", "final"]);
  assert.equal(saved.length, 1);
});

test("a replay gap stops the deltas being trusted and the snapshot settles it", async () => {
  const { out } = await drain([
    frame({ event: "replay.truncated", oldest_retained_seq: 40 }),
    frame({ event: "message.delta", delta: "tail only" }, 40),
    frame({ event: "run.completed", output: "the whole answer" }, 41),
  ]);
  assert.deepEqual(out.map((e) => e.type), ["recovering", "text", "final"]);
  assert.equal((out.at(-1) as { content: string }).content, "the whole answer");
});

test("EOF without a terminal event yields no final — the caller must poll", async () => {
  const { out, saved } = await drain([frame({ event: "message.delta", delta: "half" }, 0)]);
  assert.deepEqual(out.map((e) => e.type), ["text"]);
  assert.equal(saved.length, 0, "stream EOF alone must never be recorded as success");
});

test("an interrupted run is saved with its outcome, not as a success", async () => {
  const { saved, out } = await drain([
    frame({ event: "run.interrupted", error: "Gateway shutdown interrupted the run." }, 0),
  ]);
  assert.deepEqual(saved, [{ status: "interrupted", error: "Gateway shutdown interrupted the run." }]);
  assert.match((out[0] as { content: string }).content, /Interrupted/);
});

test("a non-200 events response is an error, not an empty stream", async () => {
  serve([], 404);
  await assert.rejects(async () => {
    for await (const _ of observe("run_1", undefined, new AbortController().signal)) void _;
  }, HermesError);
});

test("view keeps only fields actually present", () => {
  assert.deepEqual(view({ status: "running", output: "", error: null }), { status: "running" });
  assert.deepEqual(view({ status: "failed", output: "x", partial: true, error: "boom" }), {
    status: "failed",
    output: "x",
    error: "boom",
    partial: true,
  });
  // A projection with no status at all is unresolved, never silently completed.
  assert.deepEqual(view({}), { status: "unknown" });
});
