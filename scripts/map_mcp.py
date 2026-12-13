# /// script
# requires-python = ">=3.11"
# dependencies = ["mcp==1.30.0"]
# ///
"""Expose one selected KnowledgeForge JSON map to a local MCP client via stdio."""

import argparse
import json
from collections import deque
from pathlib import Path
from typing import Any, Literal

from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations

View = Literal["Portfolio", "Context", "Container", "Component"]
Record = dict[str, Any]
READ_ONLY = ToolAnnotations(
    readOnlyHint=True, destructiveHint=False, idempotentHint=True, openWorldHint=False
)


def index_map(snapshot: Record) -> dict[str, dict[str, Record]]:
    """Project just the graph. Exclude repository URLs, contributors and run metadata."""
    system = snapshot["system_context"]
    views: dict[str, dict[str, Record]] = {}
    groups = {
        "Portfolio": [system],
        "Context": [
            system,
            *system.get("actors", []),
            *system.get("external_dependencies", []),
        ],
        "Container": snapshot.get("containers", []),
        "Component": snapshot.get("components", []),
    }
    for view, entries in groups.items():
        nodes: dict[str, Record] = {}
        views[view] = nodes
        for item in entries:
            name = item.get("name")
            if not isinstance(name, str) or not name.strip():
                continue
            key = name.casefold()
            if key in nodes:
                raise ValueError(f"Ambiguous node names in {view} view")
            nodes[key] = {
                "view": view,
                "name": name,
                "description": item.get("description") or item.get("purpose", ""),
                **{
                    k: item[k]
                    for k in ("technology", "container", "source_file")
                    if item.get(k)
                },
                "incoming": [],
                "outgoing": [],
            }
        level = {
            "Context": "context",
            "Container": "containers",
            "Component": "components",
        }.get(view)
        for link in snapshot.get("relationships", {}).get(level, []):
            src = nodes.get(str(link.get("from") or link.get("source")).casefold())
            dst = nodes.get(str(link.get("to") or link.get("destination")).casefold())
            if src and dst and dst["name"] not in src["outgoing"]:
                src["outgoing"].append(dst["name"])
                dst["incoming"].append(src["name"])
    if not views["Portfolio"]:
        raise ValueError("Missing system name")
    return views


def build_server(snapshot: Record) -> FastMCP:
    views = index_map(snapshot)
    server = FastMCP("KnowledgeForge", log_level="ERROR")

    def lookup(view: View, name: str) -> Record:
        item = views[view].get(name.strip().casefold())
        if not item:
            raise ValueError("Unknown node in this view. Use search_map to get names.")
        return item

    @server.tool(annotations=READ_ONLY)
    def search_map(query: str = "", view: View | None = None) -> Record:
        """Find nodes by name, description or source path in one saved scan."""
        matches = []
        for level, nodes in views.items():
            if view and view != level:
                continue
            for node in nodes.values():
                fields = ("name", "description", "source_file")
                if any(
                    query.casefold() in str(node.get(k, "")).casefold() for k in fields
                ):
                    matches.append({k: node[k] for k in ("view", *fields) if k in node})
        return {"matches": matches[:100], "total": len(matches)}

    @server.tool(annotations=READ_ONLY)
    def inspect_node(view: View, node: str) -> Record:
        """Inspect a node, its evidence and its incoming and outgoing dependencies."""
        return lookup(view, node)

    @server.tool(annotations=READ_ONLY)
    def trace_path(view: View, source: str, target: str) -> Record:
        """Find a shortest directed path in the saved graph, or [] if none is recorded."""
        start = lookup(view, source)["name"]
        end = lookup(view, target)["name"]
        queue = deque([start])
        parents: dict[str, str | None] = {start: None}
        while queue:
            current = queue.popleft()
            if current == end:
                path = [current]
                while (parent := parents[path[-1]]) is not None:
                    path.append(parent)
                return {"view": view, "path": path[::-1]}
            for neighbor in lookup(view, current)["outgoing"]:
                if neighbor not in parents:
                    parents[neighbor] = current
                    queue.append(neighbor)
        return {"view": view, "path": []}

    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path, help="A saved C4 extraction JSON file")
    args = parser.parse_args()
    try:
        mcp = build_server(json.loads(args.snapshot.read_text(encoding="utf-8")))
    except (OSError, KeyError, ValueError, TypeError, AttributeError):
        parser.error(
            "Choose a readable KnowledgeForge map with unique names in each view."
        )
    mcp.run(transport="stdio")
