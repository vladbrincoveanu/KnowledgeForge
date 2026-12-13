"""Build C4 maps from local source or infrastructure, with optional OpenRouter inference."""

import logging
import os
from pathlib import Path
from typing import Any

from app.domain.exceptions import ExtractionError
from app.services.c4.git_signals import collect_git_signals
from app.services.c4.graphify_llm import (
    build_c4_prompt,
    build_iac_prompt,
    call_openrouter,
)
from app.services.c4.graphify_runner import run_graphify
from app.services.c4.graphify_summarizer import summarize_graph
from app.services.c4.iac_extractor import is_iac_repo, summarize_iac
from app.services.c4.static_map import from_graph, from_infrastructure

logger = logging.getLogger(__name__)

_VALID_STATUS = {"ACTIVE", "MAINTENANCE", "DEPRECATED", "ARCHIVED"}
_VALID_COMPLIANCE = {"LOW_RISK", "MEDIUM_RISK", "HIGH_RISK"}
_VALID_TIERS = {"Tier 1", "Tier 2", "Tier 3", "Unknown"}
_VALID_DATA_CLASS = {"PII", "Credit-Card", "Internal", "Public", "Unknown"}
_VALID_CONTAINER_TYPES = {"service", "database", "frontend", "cache", "queue", "gateway", "worker"}
_VALID_COMPONENT_TYPES = {
    "http_handler", "database_adapter", "task_processor",
    "event_listener", "service_layer", "utility", "model",
}

# Priority order for keeping components when capping per-container.
# Lower index = higher priority = kept first.
_COMPONENT_TYPE_PRIORITY = [
    "http_handler",      # public API entry points
    "database_adapter",  # infrastructure boundaries
    "task_processor",    # background job entry points
    "event_listener",    # event-driven entry points
    "service_layer",     # public service facades
    "model",             # domain models
    "utility",           # internal helpers — dropped first
]
_MAX_COMPONENTS_PER_CONTAINER = 6


class GraphifyC4Extractor:
    """Extract Context, Container and Component views from repository evidence.

    Args:
        repo_path: Absolute path to the cloned repository.
    """

    def __init__(self, repo_path: Path) -> None:
        self.repo_path = Path(repo_path).resolve()

    def extract(self) -> dict[str, Any]:
        """Run the full extraction pipeline, with IaC fallback for config-only repos.

        Use local symbols and manifests by default. When an OpenRouter key is
        present, send a summary to the configured model for C4 inference.

        Returns:
            Dict matching the GraphWriter.write() c4_data contract.

        Raises:
            ExtractionError: If all extraction paths fail.
        """
        logger.info("GraphifyC4Extractor: starting for %s", self.repo_path)

        # Fast-path: detect IaC-only repos before running Graphify
        if is_iac_repo(self.repo_path):
            logger.info("Detected IaC-only repo — using IaC extractor")
            return self._extract_iac()

        logger.info("Step 1/3: Running Graphify AST extraction…")
        try:
            graph = run_graphify(self.repo_path)
        except ExtractionError as exc:
            # Graphify produced no output — check if it's because the repo is IaC
            logger.warning("Graphify failed: %s — checking for IaC fallback", exc)
            if is_iac_repo(self.repo_path):
                logger.info("Falling back to IaC extractor")
                return self._extract_iac()
            raise

        logger.info(
            "Step 1/3 done: %d nodes, %d edges",
            len(graph.get("nodes", [])),
            len(graph.get("links", graph.get("edges", []))),
        )

        if not os.getenv("OPENROUTER_API_KEY", "").strip():
            structural = from_graph(
                self.repo_path, graph, _MAX_COMPONENTS_PER_CONTAINER
            )
            self._stamp_git_signals(structural)
            return structural

        logger.info("Step 2/3: Summarising graph for LLM…")
        summary = summarize_graph(graph, repo_path=self.repo_path)

        logger.info("Step 3/3: Calling OpenRouter for C4 inference…")
        prompt = build_c4_prompt(summary)
        raw = call_openrouter(prompt)

        logger.info("Validating and mapping LLM output…")
        c4_data = _validate_and_map(raw, extraction_approach="graphify_llm")

        self._stamp_git_signals(c4_data)

        logger.info(
            "GraphifyC4Extractor done: %d containers, %d components",
            len(c4_data["containers"]),
            len(c4_data["components"]),
        )
        return c4_data

    def _extract_iac(self) -> dict[str, Any]:
        """IaC extraction pipeline: scan repo → build summary → OpenRouter C4."""
        logger.info("Step 1/2: Scanning IaC repo…")
        iac_summary = summarize_iac(self.repo_path)
        if not os.getenv("OPENROUTER_API_KEY", "").strip():
            structural = from_infrastructure(self.repo_path, iac_summary)
            self._stamp_git_signals(structural)
            return structural
        logger.info("IaC summary: %d chars", len(iac_summary))

        logger.info("Step 2/2: Calling OpenRouter for C4 inference (IaC prompt)…")
        prompt = build_iac_prompt(iac_summary)
        raw = call_openrouter(prompt)

        logger.info("Validating and mapping LLM output…")
        c4_data = _validate_and_map(raw, extraction_approach="iac_llm")

        self._stamp_git_signals(c4_data)

        logger.info(
            "IaC extraction done: %d containers, %d components",
            len(c4_data["containers"]),
            len(c4_data["components"]),
        )
        return c4_data

    def _stamp_git_signals(self, c4_data: dict[str, Any]) -> None:
        """Add activity/ownership signals from the local git history.

        These fields don't change containers/components — they enrich
        system_context with recency, cadence, and contributor data the LLM
        cannot infer.  LLM-inferred owner is preserved; the actual top
        contributor goes into a separate field.
        """
        signals = collect_git_signals(self.repo_path)
        if not signals:
            return
        sc = c4_data.setdefault("system_context", {})
        for key, value in signals.items():
            sc[key] = value
        logger.info(
            "Stamped git signals: %d contributors, last commit %s",
            signals.get("contributor_count", 0),
            signals.get("last_commit_date", "?"),
        )


def _validate_and_map(raw: dict[str, Any], extraction_approach: str = "graphify_llm") -> dict[str, Any]:
    """Enforce enum constraints and strip unexpected keys from LLM output."""
    ctx: dict = raw.get("system_context", {})

    if ctx.get("status") not in _VALID_STATUS:
        ctx["status"] = "ACTIVE"
    if ctx.get("compliance") not in _VALID_COMPLIANCE:
        ctx["compliance"] = "MEDIUM_RISK"
    if ctx.get("tier") not in _VALID_TIERS:
        ctx["tier"] = "Unknown"
    if ctx.get("data_class") not in _VALID_DATA_CLASS:
        ctx["data_class"] = "Unknown"

    ctx.setdefault("actors", [])
    ctx.setdefault("external_dependencies", [])
    ctx.setdefault("languages", [])
    ctx.setdefault("frameworks", [])

    containers: list[dict] = []
    for c in raw.get("containers", []):
        if not c.get("name"):
            continue
        if c.get("container_type") not in _VALID_CONTAINER_TYPES:
            c["container_type"] = "service"
        c.setdefault(
            "is_infrastructure_only",
            c["container_type"] in {"database", "cache", "queue"},
        )
        c.setdefault("protocol", "HTTP")
        c.setdefault("description", "")
        c.setdefault("technology", "")
        containers.append(c)

    container_names = {c["name"] for c in containers}

    # Collect and validate components, then cap per container by priority
    raw_components: list[dict] = []
    for comp in raw.get("components", []):
        if not comp.get("name"):
            continue
        if comp.get("container") not in container_names:
            logger.debug(
                "Dropping component '%s' — unknown container '%s'",
                comp.get("name"), comp.get("container"),
            )
            continue
        if comp.get("component_type") not in _VALID_COMPONENT_TYPES:
            comp["component_type"] = "service_layer"
        comp.setdefault("type", "component")
        comp.setdefault("endpoint_path", "")
        comp.setdefault("endpoint_method", "")
        comp.setdefault("language", "")
        comp.setdefault("description", "")
        raw_components.append(comp)

    # Cap to _MAX_COMPONENTS_PER_CONTAINER, keeping highest-priority types first
    priority = {t: i for i, t in enumerate(_COMPONENT_TYPE_PRIORITY)}
    raw_components.sort(key=lambda c: priority.get(c["component_type"], 99))

    per_container: dict[str, int] = {}
    components: list[dict] = []
    for comp in raw_components:
        container = comp["container"]
        count = per_container.get(container, 0)
        if count < _MAX_COMPONENTS_PER_CONTAINER:
            components.append(comp)
            per_container[container] = count + 1
        else:
            logger.debug(
                "Capping components for '%s': dropping '%s' (%s)",
                container, comp["name"], comp["component_type"],
            )

    rels: dict = raw.get("relationships", {})

    return {
        "c4_model_version": "1.0",
        "system_context": ctx,
        "containers": containers,
        "components": components,
        "relationships": {
            "context": rels.get("context", []),
            "containers": rels.get("containers", []),
            "components": rels.get("components", []),
        },
        "metadata": {
            "total_containers": len(containers),
            "total_components": len(components),
            "extraction_approach": extraction_approach,
            "runtime": {},
        },
    }
