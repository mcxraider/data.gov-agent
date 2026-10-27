// `node --test app/chat/format.test.ts` from web/.
import assert from "node:assert";
import { test } from "node:test";
import { formatMs, formatStep } from "./format.ts";

test("elapsed time reads like ChatGPT's 'Worked for'", () => {
  assert.equal(formatMs(400), "0s");
  assert.equal(formatMs(8_000), "8s");
  assert.equal(formatMs(72_000), "1m 12s");
  assert.equal(formatMs(488_000), "8m 8s");
  assert.equal(formatMs(3_780_000), "1h 3m");
  assert.equal(formatStep(320), "0.3s");
  assert.equal(formatStep(65_000), "1m 5s");
});
