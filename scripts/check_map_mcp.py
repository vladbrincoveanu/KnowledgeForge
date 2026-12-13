# /// script
# requires-python = ">=3.11"
# dependencies = ["mcp==1.30.0"]
# ///
"""Run with uv run scripts/check_map_mcp.py to exercise the stdio connection."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


class TestMapTools(unittest.IsolatedAsyncioTestCase):
    async def test_pinned_snapshot(self) -> None:
        snapshot = {
            "system_context": {"name": "Orders", "owner": "private-user"},
            "containers": [{"name": name} for name in ("API", "Queue", "Mail")],
            "components": [{"name": "send()", "source_file": "mail.py"}],
            "relationships": {
                "containers": [
                    {"from": "API", "to": "Queue"},
                    {"from": "Queue", "to": "Mail"},
                    {"from": "Queue", "to": "API"},
                    {"from": "Mail", "to": "missing"},
                ]
            },
        }
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "orders.json"
            path.write_text(json.dumps(snapshot))
            params = StdioServerParameters(
                command=sys.executable,
                args=[str(Path(__file__).with_name("map_mcp.py")), str(path)],
            )
            async with stdio_client(params) as streams, ClientSession(
                *streams
            ) as client:
                await client.initialize()
                path.unlink()
                tools = (await client.list_tools()).tools
                self.assertEqual(
                    {tool.name for tool in tools},
                    {"search_map", "inspect_node", "trace_path"},
                )
                self.assertTrue(all(tool.annotations.readOnlyHint for tool in tools))
                found = await client.call_tool("search_map", {"query": "mail.py"})
                self.assertEqual(
                    found.structuredContent["matches"][0]["name"], "send()"
                )
                all_nodes = await client.call_tool("search_map", {})
                self.assertNotIn("private-user", str(all_nodes))
                node = await client.call_tool(
                    "inspect_node", {"view": "Container", "node": "mail"}
                )
                self.assertEqual(node.structuredContent["incoming"], ["Queue"])
                self.assertEqual(node.structuredContent["outgoing"], [])
                args = {"view": "Container", "source": "API", "target": "Mail"}
                trace = await client.call_tool("trace_path", args)
                self.assertEqual(
                    trace.structuredContent["path"], ["API", "Queue", "Mail"]
                )
                args.update(source="Mail", target="API")
                reverse = await client.call_tool("trace_path", args)
                self.assertEqual(reverse.structuredContent["path"], [])
                missing = await client.call_tool(
                    "inspect_node", {"view": "Container", "node": "unknown"}
                )
                self.assertTrue(missing.isError)


if __name__ == "__main__":
    unittest.main()
