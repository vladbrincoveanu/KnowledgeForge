"""Run Graphify AST extraction as a subprocess and return the parsed graph.json."""

import importlib.util
import json
import logging
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from app.domain.exceptions import ExtractionError

logger = logging.getLogger(__name__)


def _locate_graphify_root() -> Path:
    """Return the path to the graphify package root.

    Honor an explicit development checkout, otherwise use the installed CLI.
    """
    env_val = os.environ.get("GRAPHIFY_ROOT")
    if env_val and (Path(env_val) / "graphify" / "__main__.py").is_file():
        return Path(env_val)
    spec = importlib.util.find_spec("graphify")
    if spec and spec.origin:
        return Path(spec.origin).parent.parent
    # Walk up from this file until we find a sibling graphify/ directory
    for ancestor in Path(__file__).resolve().parents:
        candidate = ancestor / "graphify"
        if (candidate / "graphify" / "__main__.py").exists():
            return candidate
    raise ExtractionError(
        "Graphify is missing. Install the API requirements before scanning."
    )


def run_graphify(repo_path: Path) -> dict:
    """Run only Graphify's AST pass in an isolated, credential-free subprocess."""
    with tempfile.TemporaryDirectory(prefix="kf_graphify_") as tmp_dir:
        graph_file = Path(tmp_dir) / "graph.json"
        # The CLI can select a semantic provider for documentation or images.
        # Invoke only the pinned code extractor, independent of repo ignore rules.
        cmd = [
            sys.executable,
            "-I",
            str(Path(__file__).with_name("graphify_ast.py").resolve()),
            str(_locate_graphify_root().resolve()),
            str(repo_path.resolve()),
        ]
        try:
            subprocess.run(
                cmd,
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=1800,
                env={"PATH": os.defpath, "HOME": tmp_dir, "TMPDIR": tmp_dir},
                cwd=tmp_dir,
            )
            return json.loads(graph_file.read_text(encoding="utf-8"))
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            logger.warning("Graphify extraction failed (%s)", type(exc).__name__)
            raise ExtractionError(
                "Could not build a graph from the supplied source files."
            ) from None
