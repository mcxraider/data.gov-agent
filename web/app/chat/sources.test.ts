// `node --test app/chat/sources.test.ts` from web/.
import assert from "node:assert";
import { test } from "node:test";
import { parseSources } from "./sources.ts";

const a = "d_" + "a".repeat(32), b = "d_" + "b".repeat(32), c = "d_" + "c".repeat(32);
const line = (id: string, name: string, agency = "LTA") => JSON.stringify({ id, name, agency });

test("parses every source in order and strips the block", () => {
  const body = ["Answer.", "", "```sources", line(a, "A"), line(b, "B"), line(c, "C"), "```"].join("\n");
  const { sources, text } = parseSources(body);
  assert.deepEqual(sources.map((s) => s.id), [a, b, c]);
  assert.equal(sources[0].agency, "LTA");
  assert.equal(text, "Answer.");
});

test("merges two blocks and dedupes by id", () => {
  const body = ["x", "```sources", line(a, "A"), "```", "y", "```sources", line(a, "A2"), line(b, "B"), "```"].join("\n");
  const { sources, text } = parseSources(body);
  assert.deepEqual(sources.map((s) => s.name), ["A", "B"]);
  assert.equal(text, "x\ny");
});

test("streaming: unclosed block keeps complete lines, skips the partial one", () => {
  const body = ["Answer.", "```sources", line(a, "A"), '{"id": "d_bb'].join("\n");
  assert.deepEqual(parseSources(body).sources.map((s) => s.id), [a]);
  assert.equal(parseSources(body).text, "Answer.");
});

test("drops bad ids and malformed lines", () => {
  const body = ["```sources", line("d_123", "short"), "not json", line(b, "B"), "```"].join("\n");
  assert.deepEqual(parseSources(body).sources.map((s) => s.id), [b]);
});

test("no block: no sources, body unchanged", () => {
  const body = "## Sources\n- Old style (d_x)";
  assert.deepEqual(parseSources(body), { sources: [], text: body });
});
