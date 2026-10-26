import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import preflight_mcp


class ToolChecks(unittest.TestCase):
    def test_both_tools_must_succeed(self):
        with patch.object(preflight_mcp, "call", side_effect=[
            {"results": [{"file": "dataset.md"}]}, {"status": "ok", "columns": ["price"]}
        ]) as call:
            preflight_mcp.check()
            self.assertEqual([c.args[1] for c in call.call_args_list], ["query", "get_dataset_schema"])

    def test_empty_retrieval_is_not_ready(self):
        with patch.object(preflight_mcp, "call", return_value={"results": []}):
            with self.assertRaisesRegex(RuntimeError, "no datasets"):
                preflight_mcp.check()

    def test_datagov_error_is_not_ready(self):
        with patch.object(preflight_mcp, "call", side_effect=[
            {"results": [{}]}, {"status": "error", "message": "unavailable"}
        ]):
            with self.assertRaisesRegex(RuntimeError, "no usable schema"):
                preflight_mcp.check()

    def test_mcp_error_is_not_ready(self):
        with patch.object(preflight_mcp, "rpc", side_effect=[({}, "session"), ({}, "session"),
                                                               ({"isError": True}, "session")]):
            with self.assertRaisesRegex(RuntimeError, "MCP error"):
                preflight_mcp.call("http://test", "query", {})


if __name__ == "__main__":
    unittest.main()
