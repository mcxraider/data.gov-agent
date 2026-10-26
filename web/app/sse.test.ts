// `node --test app/sse.test.ts` from web/ — Node strips the types, no runner needed.
import assert from "node:assert";
import { test } from "node:test";
import { frames } from "./sse.ts";

/** Feed exactly these byte groups, so a frame/character split lands where the test wants it. */
const streamOf = (parts: (string | Uint8Array)[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of parts) c.enqueue(typeof p === "string" ? new TextEncoder().encode(p) : p);
      c.close();
    },
  });

const collect = async (parts: (string | Uint8Array)[]) => {
  const out = [];
  for await (const f of frames(streamOf(parts))) out.push(f);
  return out;
};

test("parses id + data frames and skips comment lines", async () => {
  const got = await collect([": open\n\n", 'id: 0\ndata: {"event":"message.delta"}\n\n', ": keepalive\n\n", 'id: 1\ndata: {"a":1}\n\n']);
  assert.deepEqual(got, [
    { id: "0", data: '{"event":"message.delta"}' },
    { id: "1", data: '{"a":1}' },
  ]);
});

test("a frame split across chunks is reassembled", async () => {
  const got = await collect(['id: 4\ndata: {"ev', 'ent":"tool.started"}', "\n\n"]);
  assert.deepEqual(got, [{ id: "4", data: '{"event":"tool.started"}' }]);
});

test("a UTF-8 character split across chunks survives", async () => {
  // "é" is two bytes; cut between them.
  const bytes = new TextEncoder().encode('data: {"t":"é"}\n\n');
  const cut = bytes.indexOf(0xc3) + 1;
  const got = await collect([bytes.slice(0, cut), bytes.slice(cut)]);
  assert.deepEqual(got, [{ id: undefined, data: '{"t":"é"}' }]);
});

test("CRLF framing and multiple data lines", async () => {
  const got = await collect(["id: 7\r\ndata: line1\r\ndata: line2\r\n\r\n"]);
  assert.deepEqual(got, [{ id: "7", data: "line1\nline2" }]);
});

test("one optional space after the colon is framing, further spaces are data", async () => {
  const got = await collect(["data:  padded\n\n"]);
  assert.deepEqual(got, [{ id: undefined, data: " padded" }]);
});

test("a data-less frame yields nothing, and EOF without a blank line still flushes", async () => {
  const got = await collect(["id: 9\n\n", "data: tail"]);
  assert.deepEqual(got, [{ id: undefined, data: "tail" }]);
});

test("rejects an unterminated frame over 1 MiB instead of buffering forever", async () => {
  await assert.rejects(() => collect(["data: " + "x".repeat(1 << 21)]), /exceeded 1 MiB/);
});
