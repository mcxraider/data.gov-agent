"""Bounded startup checks against the two actual MCP tools (stdlib only)."""
import json
import urllib.request


def rpc(url, method, params, session=None):
    headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream",
               "MCP-Protocol-Version": "2025-03-26"}
    if session:
        headers["Mcp-Session-Id"] = session
    payload = {"jsonrpc": "2.0", "method": method, "params": params}
    if not method.startswith("notifications/"):
        payload["id"] = 1
    request = urllib.request.Request(url, json.dumps(payload).encode(), headers)
    with urllib.request.urlopen(request, timeout=45) as response:
        body = response.read().decode()
        session = response.headers.get("Mcp-Session-Id", session)
    if not body:
        return {}, session
    if body.startswith("event:") or body.startswith("data:"):
        body = next(line[5:].strip() for line in body.splitlines() if line.startswith("data:"))
    message = json.loads(body)
    if "error" in message:
        raise RuntimeError(message["error"])
    return message["result"], session


def call(url, tool, arguments):
    _, session = rpc(url, "initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                                         "clientInfo": {"name": "startup-preflight", "version": "1"}})
    rpc(url, "notifications/initialized", {}, session)
    result, _ = rpc(url, "tools/call", {"name": tool, "arguments": arguments}, session)
    if result.get("isError"):
        raise RuntimeError(f"{tool} returned an MCP error")
    structured = result.get("structuredContent")
    if structured is None:
        structured = json.loads(next(c["text"] for c in result["content"] if c["type"] == "text"))
    return structured


def check():
    result = call("http://qmd:8181/mcp", "query", {"searches": [
        {"type": "lex", "query": "HDB resale"},
        {"type": "vec", "query": "HDB resale flat prices"},
        {"type": "hyde", "query": "Resale flat transactions with prices and flat types"},
        {"type": "lex", "query": "resale prices"}], "candidateLimit": 10})
    if not result.get("results"):
        raise RuntimeError("qmd returned no datasets")
    schema = call("http://datagov-mcp:8000/mcp", "get_dataset_schema",
                  {"dataset_id": "d_8b84c4ee58e3cfc0ece0d773c8ca6abc"})
    if schema.get("status") != "ok" or not schema.get("columns"):
        raise RuntimeError("datagov returned no usable schema")
    print("preflight: qmd retrieval and datagov schema succeeded", flush=True)


if __name__ == "__main__":
    check()
