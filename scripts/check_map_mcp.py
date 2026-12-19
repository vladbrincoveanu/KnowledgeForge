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
            "metadata": {"coverage": {"revision": "1" * 40}},
            "components": [
                {
                    "name": "send()",
                    "source_file": "mail.py",
                    "container": "Mail",
                    "files": ["mail.py", "messages/subject.py"],
                    "symbols": [{"source_file": "mail.py", "name": "send"}],
                    "calls": [
                        {
                            "from": "send",
                            "to": "read",
                            "evidence": {"target_file": "in.py"},
                        }
                    ],
                },
                {
                    "name": "ingest",
                    "source_file": "in.py",
                    "files": ["in.py"],
                    "symbols": [{"source_file": "in.py", "name": "read"}],
                    "container": "Mail",
                },
            ],
            "cross_imports": [[2, 1, 7]],
            "relationships": {
                "components": [{"from": "ingest", "to": "send()", "label": "imports"}],
                "containers": [
                    {"from": "API", "to": "Queue"},
                    {
                        "from": "Queue",
                        "to": "Mail",
                        "label": "depends_on",
                        "source_profiles": ["full"],
                        "evidence": {
                            "source_file": "compose.yaml",
                            "line": 7,
                            "unrelated": "private-user",
                        },
                    },
                    {"from": "Queue", "to": "API"},
                    {"from": "Mail", "to": "missing"},
                ],
            },
        }
        snapshot["containers"][0].update(
            evidence={"source_file": "app/main.py", "line": 3},
            deployment={"source_file": "compose.yaml", "line": 1},
        )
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
                    {"search_map", "inspect_node", "trace_path", "review_diff"},
                )
                self.assertTrue(all(tool.annotations.readOnlyHint for tool in tools))
                found = await client.call_tool("search_map", {"query": "mail.py"})
                self.assertEqual(
                    found.structuredContent["matches"][0]["name"], "send()"
                )
                code = await client.call_tool(
                    "inspect_node", {"view": "Code", "node": "in.py#read"}
                )
                self.assertEqual(code.structuredContent["incoming"], ["mail.py#send"])
                all_nodes = await client.call_tool("search_map", {})
                self.assertNotIn("private-user", str(all_nodes))
                node = await client.call_tool(
                    "inspect_node", {"view": "Container", "node": "mail"}
                )
                self.assertEqual(node.structuredContent["incoming"], ["Queue"])
                self.assertEqual(node.structuredContent["outgoing"], [])
                expected = [
                    {
                        "from": "Queue",
                        "to": "Mail",
                        "label": "depends_on",
                        "source_profiles": ["full"],
                        "source_file": "compose.yaml",
                        "line": 7,
                    }
                ]
                self.assertEqual(
                    node.structuredContent["connection_evidence"], expected
                )
                queue = await client.call_tool(
                    "inspect_node", {"view": "Container", "node": "Queue"}
                )
                self.assertEqual(
                    queue.structuredContent["connection_evidence"], expected
                )
                impact = await client.call_tool(
                    "review_diff",
                    {
                        "changed_paths": ["messages/subject.py", "new file.py"],
                        "base_revision": "2" * 40,
                    },
                )
                report = impact.structuredContent
                self.assertEqual(report["unmapped"], ["new file.py"])
                self.assertEqual(report["affected"][0]["component"], "send()")
                self.assertEqual(report["affected"][0]["dependents"], ["ingest"])
                self.assertEqual(
                    report["affected"][0]["upstream_containers"], ["Queue"]
                )
                self.assertEqual(report["revision_status"], "mismatch")
                self.assertNotIn("private-user", str(report))
                self.assertTrue(
                    (
                        await client.call_tool(
                            "review_diff", {"changed_paths": ["../secret"]}
                        )
                    ).isError
                )
                self.assertEqual(
                    report["file_imports"],
                    [{"from": "in.py", "to": "messages/subject.py", "line": 7}],
                )
                source = await client.call_tool(
                    "inspect_node", {"view": "Code", "node": "messages/subject.py"}
                )
                self.assertEqual(source.structuredContent["incoming"], ["in.py"])
                exact = await client.call_tool(
                    "review_diff",
                    {"changed_paths": ["in.py", "in.py"], "base_revision": "1" * 40},
                )
                self.assertEqual(exact.structuredContent["files_changed"], 1)
                self.assertEqual(exact.structuredContent["revision_status"], "match")
                self.assertEqual(
                    exact.structuredContent["affected"][0]["dependencies"], ["send()"]
                )
                deployment = await client.call_tool(
                    "review_diff", {"changed_paths": ["compose.yaml"]}
                )
                self.assertEqual(deployment.structuredContent["unmapped"], [])
                self.assertEqual(
                    deployment.structuredContent["changed_containers"][0]["container"],
                    "API",
                )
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
