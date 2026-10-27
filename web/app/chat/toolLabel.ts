// MCP tool name -> what the user sees. [while running, once done]. Unknown tools show their raw name.
const TOOL_LABELS: Record<string, [string, string]> = {
  query: ["Searching datasets", "Searched datasets"],
  get: ["Reading dataset details", "Read dataset details"],
  metadata: ["Checking the catalogue", "Checked the catalogue"],
  status: ["Checking the catalogue", "Checked the catalogue"],
  get_dataset_schema: ["Reading the schema", "Read the schema"],
  load_dataset: ["Loading the data", "Loaded the data"],
  run_sql: ["Querying with SQL", "Queried with SQL"],
  run_pandas: ["Running pandas", "Ran pandas"],
  make_chart: ["Drawing a chart", "Drew a chart"],
  tool_search: ["Looking up tools", "Looked up tools"],
  tool_describe: ["Reading tool details", "Read tool details"],
};

// Hermes namespaces MCP tools as mcp__<server>__<tool> (agent/codex_runtime.py:371); TOOL_LABELS is
// keyed on the bare name. Non-greedy, so a server whose own name contains "_" still strips right.
export const toolLabel = (name: string, done = false) => {
  const bare = name.replace(/^mcp__.*?__/, "");
  return TOOL_LABELS[bare]?.[done ? 1 : 0] ?? bare;
};
