"""Build a structural map using only local symbols and deployment manifests."""

from __future__ import annotations

import json
import re
import tomllib
from collections import Counter
from pathlib import Path
from typing import Any

from app.domain.exceptions import ExtractionError
from app.services.c4.graphify_summarizer import detect_deployment_units

Map = dict[str, Any]


def _is_test_file(path: Path) -> bool:
    folders = {"test", "tests", "__tests__", "spec", "specs", "e2e"}
    return any(part.lower() in folders for part in path.parts[:-1]) or bool(
        re.search(r"(^test_|[._](?:test|spec)\.)", path.name, re.IGNORECASE)
    )


def _project_name(repo: Path) -> str:
    """Flat ZIP uploads have a temporary root named 'extracted'."""
    if repo.name != "extracted":
        return repo.name
    for filename in ("go.mod", "package.json", "pyproject.toml", "Cargo.toml"):
        manifest = repo / filename
        if not manifest.is_file() or manifest.is_symlink():
            continue
        try:
            with manifest.open(encoding="utf-8") as file:
                body = file.read(65536)
            if filename == "go.mod":
                match = re.search(r"^module\s+([^\s]+)", body, re.MULTILINE)
                name = match[1].split("/")[-1] if match else None
            elif filename == "package.json":
                data = json.loads(body)
                name = data.get("name") if isinstance(data, dict) else None
            else:
                section = "project" if filename == "pyproject.toml" else "package"
                data = tomllib.loads(body).get(section)
                name = data.get("name") if isinstance(data, dict) else None
        except (OSError, ValueError):
            continue
        if isinstance(name, str) and name.strip():
            return name.strip()[:160]
    return "Uploaded project"


def _model(name: str, approach: str, containers: list[Map]) -> Map:
    if not containers:
        raise ExtractionError(
            "No deployable units or supported source files were found."
        )
    return {
        "c4_model_version": "1.0",
        "system_context": {
            "name": name,
            "domain": "Unknown",
            "owner": "Unknown",
            "status": "unknown",
            "tier": "Unknown",
            "data_class": "Unknown",
            "compliance": "Unknown",
            "active_experts": None,
            "purpose": "Structural map based on source files and deployment manifests.",
            "actors": [],
            "languages": [],
            "frameworks": [],
            "external_dependencies": [],
        },
        "containers": containers,
        "components": [],
        "relationships": {"context": [], "containers": [], "components": []},
        "metadata": {
            "extraction_approach": approach,
            "total_containers": len(containers),
            "total_components": 0,
            "runtime": {},
        },
    }


def _container(name: str, runtime: str, evidence: str) -> Map:
    return {
        "name": name,
        "technology": runtime,
        "container_type": "service",
        "description": evidence,
        "protocol": "",
        "is_infrastructure_only": False,
    }


def from_graph(repo: Path, graph: Map, limit: int = 6) -> Map:
    """Group source symbols by their nearest runtime manifest."""
    nodes = {
        n["id"]: n
        for n in graph.get("nodes", [])
        if n.get("source_file") and n.get("file_type") == "code" and n.get("label")
    }
    if not nodes:
        raise ExtractionError("No supported source files were found.")
    units = {
        Path(u["path"]): u
        for u in detect_deployment_units(repo)
        if u.get("likely_role") == "service"
    }
    if not units:
        units[Path(".")] = {"runtime": "", "manifest": "Source files"}
    project = _project_name(repo)
    owners: dict[str, str] = {}
    containers = []
    for root, unit in units.items():
        name = project if root == Path(".") else root.as_posix()
        containers.append(_container(name, unit["runtime"], unit["manifest"]))
    model = _model(project, "graphify_static", containers)
    if repo.name == "extracted":
        model["metadata"]["repo_name"] = project
    edges = graph.get("links", graph.get("edges", []))
    degree = Counter(endpoint for e in edges for endpoint in (e["source"], e["target"]))
    groups: dict[str, list[str]] = {}
    for key, node in nodes.items():
        source = Path(node["source_file"])
        for parent in source.parents:
            if parent in units:
                owner = project if parent == Path(".") else parent.as_posix()
                groups.setdefault(owner, []).append(key)
                break

    selected: dict[str, str] = {}
    for owner, members in groups.items():
        # Test calls do not represent runtime dependencies. Keep test-only
        # projects inspectable when no application code exists in the unit.
        runtime = [
            key for key in members if not _is_test_file(Path(nodes[key]["source_file"]))
        ] or members
        owners.update(dict.fromkeys(runtime, owner))
        symbols = [
            k
            for k in runtime
            if nodes[k]["label"] != Path(nodes[k]["source_file"]).name
        ]
        for key in sorted(symbols or runtime, key=lambda k: (-degree[k], k))[:limit]:
            item = nodes[key]
            name = item["label"].lstrip(".")
            if name in selected.values():
                name = f"{item['source_file']} · {name}"
            selected[key] = name
            model["components"].append(
                {
                    "name": name,
                    "container": owner,
                    "type": "component",
                    "component_type": "service_layer",
                    "source_file": item["source_file"],
                    "description": f"Defined in {item['source_file']} {item.get('source_location', '')}".strip(),
                    "language": Path(item["source_file"]).suffix.lstrip("."),
                }
            )

    seen = set()
    for edge in edges:
        relation = edge.get("relation")
        if relation not in {"imports", "calls", "uses", "inherits"}:
            continue
        for level, lookup in (("containers", owners), ("components", selected)):
            a, b = lookup.get(edge["source"]), lookup.get(edge["target"])
            pair = (level, a, b, relation)
            if a and b and a != b and pair not in seen:
                model["relationships"][level].append(
                    {"from": a, "to": b, "label": relation, "description": relation}
                )
                seen.add(pair)
    model["metadata"]["total_components"] = len(selected)
    model["system_context"]["languages"] = [
        {"language": language}
        for language in sorted(
            {c["language"] for c in model["components"] if c["language"]}
        )
    ]
    return model


def from_infrastructure(repo: Path, summary: str) -> Map:
    signals = json.loads(summary)
    units: dict[str, Map] = {}
    for field in (
        "compose_services",
        "helm_charts",
        "argocd_apps",
        "kustomize_components",
    ):
        for item in signals[field]:
            name = item.get("name") or item.get("project")
            if name:
                units[name] = _container(
                    name, item.get("image", ""), field.replace("_", " ")
                )
    model = _model(repo.name, "iac_static", list(units.values()))
    for service in signals["compose_services"]:
        for target in service.get("depends_on") or []:
            if target in units:
                model["relationships"]["containers"].append(
                    {"from": service["name"], "to": target, "description": "depends_on"}
                )
    return model
