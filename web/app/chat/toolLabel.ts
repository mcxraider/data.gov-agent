// MCP tool name -> what the user sees while it runs. Unknown tools show their raw name.
const TOOL_LABELS: Record<string, string> = {
  query: "Searching datasets",
  get: "Searching datasets",
  metadata: "Checking the catalogue",
  status: "Checking the catalogue",
  get_dataset_schema: "Reading the schema",
  load_dataset: "Loading the data",
  run_sql: "Querying with SQL",
  run_pandas: "Running pandas",
  make_chart: "Drawing a chart",
};

// Hermes namespaces MCP tools as mcp__<server>__<tool> (agent/codex_runtime.py:371); TOOL_LABELS is
// keyed on the bare name. Non-greedy, so a server whose own name contains "_" still strips right.
export const toolLabel = (name: string) => {
  const bare = name.replace(/^mcp__.*?__/, "");
  return TOOL_LABELS[bare] ?? bare;
};
