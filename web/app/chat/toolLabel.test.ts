// `node --test app/chat/toolLabel.test.ts` from web/ — Node strips the types, no runner needed.
import assert from "node:assert";
import { test } from "node:test";
import { toolLabel } from "./toolLabel.ts";

test("strips Hermes' mcp__<server>__ prefix before the label lookup", () => {
  assert.equal(toolLabel("mcp__qmd__query"), "Searching datasets");
  assert.equal(toolLabel("mcp__qmd__query", true), "Searched datasets");
  assert.equal(toolLabel("mcp__datagov__run_pandas"), "Running pandas");
  assert.equal(toolLabel("mcp__datagov__run_sql"), "Querying with SQL");
  // The underscore in the tool's own name must survive.
  assert.equal(toolLabel("mcp__datagov__get_dataset_schema"), "Reading the schema");
  // So must an underscore in the server's name — this is what a greedy [^_]+ got wrong.
  assert.equal(toolLabel("mcp__datagov_mcp__load_dataset"), "Loading the data");
});

test("passes through un-namespaced and unknown tools", () => {
  assert.equal(toolLabel("run_pandas"), "Running pandas");
  assert.equal(toolLabel("web_fetch"), "web_fetch");
  assert.equal(toolLabel("mcp__qmd__something_new"), "something_new");
});
