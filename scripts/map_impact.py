"""Read-only, offline impact lookup against one KnowledgeForge snapshot."""

from __future__ import annotations

import re
from collections import defaultdict
from typing import Any

Record = dict[str, Any]


def files_for(item: Record) -> set[str]:
    paths = {p for p in (item.get("files") or []) if isinstance(p, str)}
    if isinstance(item.get("source_file"), str):
        paths.add(item["source_file"])
    return paths


def fields(item: Record, *keys: str) -> Record:
    return {k: item[k] for k in keys if k in item}


def evidence(item: Record) -> Record:
    return fields(item, "source_file", "target_file", "line", "references")


def edge(item: Record) -> Record:
    return {
        "from": item.get("from") or item.get("source"),
        "to": item.get("to") or item.get("destination"),
        "label": item.get("label"),
        "evidence": evidence(item.get("evidence") or {}),
    }


def file_edges(snapshot: Record):
    """Expand the browser's compact path indexes without opening source files."""
    paths = []
    for component in snapshot.get("components", []):
        files = component.get("files") or []
        paths.extend(files)
        for a, b, line in component.get("imports", []):
            yield files[a], files[b], line
    for a, b, line in snapshot.get("cross_imports", []):
        yield paths[a], paths[b], line


def change_impact(
    snapshot: Record,
    changed_paths: list[str],
    base_revision: str | None = None,
) -> Record:
    """Match exact Git paths without opening any input files or following paths."""
    if len(changed_paths) > 5000 or any(
        not path
        or len(path) > 4096
        or "\0" in path
        or any(part in {"", ".", ".."} for part in path.split("/"))
        for path in changed_paths
    ):
        raise ValueError("Provide up to 5,000 repository-relative Git paths.")
    if base_revision and not re.fullmatch(
        r"[a-fA-F0-9]{40}|[a-fA-F0-9]{64}", base_revision
    ):
        raise ValueError("Expected a full Git revision.")
    paths = set(changed_paths)
    unmatched = paths.copy()
    metadata = snapshot.get("metadata") or {}
    coverage = metadata.get("coverage") or {}
    revision = coverage.get("revision")
    status = "unknown"
    if base_revision and revision:
        status = "match" if base_revision.lower() == revision else "mismatch"

    relationships = snapshot.get("relationships", {})
    links = [edge(link) for link in relationships.get("components", [])]
    runtime = [edge(link) for link in relationships.get("containers", [])]
    upstream: dict[str, set[str]] = defaultdict(set)
    downstream: dict[str, set[str]] = defaultdict(set)
    for link in links:
        src, dst = link["from"], link["to"]
        if isinstance(src, str) and isinstance(dst, str):
            upstream[dst].add(src)
            downstream[src].add(dst)

    def parents(name: str) -> list[str]:
        return sorted(
            {link["from"] for link in runtime if link["to"] == name and link["from"]}
        )

    exact_imports = [
        {"from": src, "to": dst, "line": line}
        for src, dst, line in file_edges(snapshot)
        if src in paths or dst in paths
    ]
    affected = []
    owners = set()
    changed = set()
    for component in snapshot.get("components", []):
        matches = paths.intersection(files_for(component))
        if not matches:
            continue
        unmatched.difference_update(matches)
        name = component["name"]
        container = component.get("container")
        changed.add(name)
        if container:
            owners.add(container)
        affected.append(
            {
                "component": name,
                "container": container,
                "changed_files": sorted(matches),
                "dependents": sorted(upstream[name]),
                "dependent_count": len(upstream[name]),
                "dependencies": sorted(downstream[name]),
                "upstream_containers": parents(container),
                "local_calls": [
                    edge(c)
                    for c in component.get("calls", [])
                    if (c.get("evidence") or {}).get("source_file") in matches
                ],
            }
        )
    units = []
    relevant = []
    for unit in [*snapshot.get("containers", []), *snapshot.get("source_groups", [])]:
        ev = evidence(unit.get("evidence") or {})
        deployment = evidence(unit.get("deployment") or {})
        for source in sorted(
            paths.intersection({ev.get("source_file"), deployment.get("source_file")})
        ):
            unmatched.discard(source)
            owners.add(unit["name"])
            units.append(
                {
                    "container": unit["name"],
                    "changed_file": source,
                    "upstream_containers": parents(unit["name"]),
                }
            )
        if unit["name"] in owners:
            relevant.append(
                {
                    **fields(unit, "name", "role", "technology", "container_type"),
                    "evidence": ev,
                    "deployment": deployment,
                }
            )
    warnings = []
    if status != "match":
        warnings.append(
            "The snapshot does not match the requested revision."
            if status == "mismatch"
            else "The snapshot revision could not be verified against Git."
        )
    if metadata.get("partial"):
        warnings.append("The snapshot covers only part of the repository.")
    if coverage.get("syntax_warnings"):
        warnings.append("Some files had syntax warnings during extraction.")
    if "cross_imports" not in snapshot:
        warnings.append(
            "File references across modules are unavailable in this map. Rescan to include them."
        )
    if unmatched:
        warnings.append(
            "Check unmapped paths manually. They may be absent from this revision or excluded by the scanner."
        )
    system = snapshot["system_context"]
    return {
        "system": system["name"],
        "purpose": system.get("purpose"),
        "context": [edge(link) for link in relationships.get("context", [])],
        "snapshot_revision": revision,
        "base_revision": base_revision,
        "revision_status": status,
        "files_changed": len(paths),
        "coverage": fields(
            coverage,
            "eligible_sources",
            "test_files",
            "syntax_warnings",
            "skipped_manifests",
        ),
        "affected": affected,
        "changed_containers": units,
        "scopes": relevant,
        "file_imports": exact_imports,
        "container_links": [l for l in runtime if {l["from"], l["to"]} & owners],
        "component_links": [l for l in links if {l["from"], l["to"]} & changed],
        "client_references": [
            edge(l)
            for l in snapshot.get("client_references", [])
            if l.get("from") in changed
        ],
        "source_dependencies": [
            edge(l)
            for l in snapshot.get("source_dependencies", [])
            if {l.get("from"), l.get("to")} & owners
        ],
        "unmapped": sorted(unmatched),
        "warnings": warnings,
        "scope": "Direct recorded relationships only. Imports describe source dependencies. Missing links do not establish safety.",
    }
