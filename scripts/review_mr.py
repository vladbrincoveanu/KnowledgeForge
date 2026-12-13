# /// script
# requires-python = ">=3.11"
# dependencies = ["mcp==1.30.0"]
# ///
"""Ask a fresh local MCP server to review Git paths. Writes a JSON report to stdout."""

import argparse
import asyncio
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


def git(*args: str) -> bytes:
    return subprocess.check_output(["git", *args])


def commit(ref: str) -> str:
    return (
        git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}")
        .decode("ascii")
        .strip()
    )


async def review(
    snapshot: Path, paths: list[str], revision: str | None
) -> dict[str, Any]:
    params = StdioServerParameters(
        command=sys.executable,
        args=[str(Path(__file__).with_name("map_mcp.py")), str(snapshot.resolve())],
    )
    async with stdio_client(params) as streams, ClientSession(*streams) as client:
        await client.initialize()
        result = await client.call_tool(
            "review_diff", {"changed_paths": paths, "base_revision": revision}
        )
        if result.isError or result.structuredContent is None:
            raise RuntimeError(
                "Unable to review this map and diff. Check the input and the path limit."
            )
        return result.structuredContent


def safe_label(value: str) -> str:
    """Keep untrusted repository names out of Markdown, log commands and mentions."""
    return re.sub(r"[^a-zA-Z0-9._/() +\-]", "?", value)[:120]


def summary(report: dict[str, Any]) -> str:
    def count(value: int, noun: str) -> str:
        return f"{value} {noun}" + ("" if value == 1 else "s")

    def names(values: list[str], cap: int = 5) -> str:
        shown = ", ".join(safe_label(value) for value in values[:cap])
        if len(values) > cap:
            shown += f" (+{len(values)-cap} more)"
        return shown or "none recorded"

    result = ["## KnowledgeForge architecture review", ""]
    snapshots = (
        [("Merge base", report["before"]), ("Proposed changes", report["after"])]
        if "before" in report
        else [("Snapshot", report)]
    )
    for label, item in snapshots:
        result.extend(
            [
                f"### {label}",
                "",
                f"    {safe_label(item['system'])} | {count(item['files_changed'],'changed path')} | revision {item['revision_status']}",
                f"    {count(len(item['affected']),'affected module')} | {count(len(item['unmapped']),'unmapped path')}",
            ]
        )
        changed = {path for row in item["affected"] for path in row["changed_files"]}
        incoming = [l for l in item["file_imports"] if l["to"] in changed]
        outgoing = [
            l
            for l in item["file_imports"]
            if l["from"] in changed and l["to"] not in changed
        ]
        result.append(
            f"    Recorded file imports - {len(incoming)} into changed files, {len(outgoing)} to other files"
        )
        for link in incoming[:4] + outgoing[:4]:
            result.append(
                f"    Import - {safe_label(link['from'])} L{link['line']} -> {safe_label(link['to'])}"
            )
        for row in item["affected"][:12]:
            result.extend(
                [
                    f"    {safe_label(row['container'] or 'unknown')} / {safe_label(row['component'])}",
                    f"      Changed files - {names(row['changed_files'],3)}",
                    f"      Module used by - {names(row['dependents'])}",
                    f"      Module depends on - {names(row['dependencies'])}",
                ]
            )
        if len(item["affected"]) > 12:
            result.append("    More affected modules in the JSON report.")
        for unit in item["changed_containers"][:10]:
            result.append(
                f"    Configuration - {safe_label(unit['container'])} ({safe_label(unit['changed_file'])})"
            )
        if item["unmapped"]:
            result.append("    Check manually - " + names(item["unmapped"]))
        result.extend(["    " + warning for warning in item["warnings"]])
        result.append("")
    if "before" in report:

        def dependencies(snapshot: dict[str, Any]) -> set[tuple[str, str]]:
            return {(link["from"], link["to"]) for link in snapshot["file_imports"]}

        old = dependencies(report["before"])
        new = dependencies(report["after"])
        result.extend(["### Change in recorded file dependencies", ""])
        for title, links in [("Added", new - old), ("Removed", old - new)]:
            result.append(f"    {title} - {len(links)}")
            for src, dst in sorted(links)[:6]:
                result.append(f"      {safe_label(src)} -> {safe_label(dst)}")
        result.append("")
    result.append(
        "See the JSON artifact for the complete recorded dependencies and evidence. Missing links do not establish safety."
    )
    return "\n".join(result) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--base", default=os.getenv("CI_MERGE_REQUEST_DIFF_BASE_SHA"))
    parser.add_argument(
        "--head",
        default=os.getenv("CI_MERGE_REQUEST_SOURCE_BRANCH_SHA")
        or os.getenv("CI_COMMIT_SHA")
        or "HEAD",
    )
    parser.add_argument(
        "--head-map",
        type=Path,
        help="Also query the proposed revision to include new files and links.",
    )
    parser.add_argument(
        "--summary",
        type=Path,
        help="Write the human-readable job summary to this file.",
    )
    parser.add_argument(
        "--paths",
        nargs="+",
        help="Try specific repository-relative paths without reading Git.",
    )
    args = parser.parse_args()
    if not args.snapshot.is_file():
        parser.error("Provide the exported KnowledgeForge map for the target branch.")
    if args.head_map and args.paths:
        parser.error("--head-map requires a Git diff.")
    if args.paths:
        paths = args.paths
        revision = args.base
    else:
        if not args.base:
            parser.error(
                "Use --base <target-branch> or run inside a GitLab merge request job."
            )
        head = commit(args.head)
        revision = git("merge-base", commit(args.base), head).decode("ascii").strip()
        # Keep both the old and new names for renames. Never execute diff drivers.
        raw = git(
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--name-only",
            "-z",
            revision,
            head,
            "--",
        )
        paths = [name.decode("utf-8") for name in raw.split(b"\0") if name]
    result = asyncio.run(review(args.snapshot, paths, revision))
    if args.head_map:
        after = asyncio.run(review(args.head_map, paths, head))
        if result["revision_status"] != "match" or after["revision_status"] != "match":
            parser.error("Unable to verify both snapshots against the diff revisions.")
        result = {"before": result, "after": after}
    if args.summary:
        args.summary.write_text(summary(result), encoding="utf-8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
