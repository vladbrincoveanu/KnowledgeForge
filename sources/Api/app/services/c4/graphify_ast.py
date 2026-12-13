"""Worker for the local AST pass. No document extraction or model selection."""

import sys
from pathlib import Path


def main(graphify_root: str, project: Path) -> None:
    sys.path.insert(0, graphify_root)
    from graphify.build import build
    from graphify.cluster import cluster
    from graphify.detect import detect
    from graphify.export import to_json
    from graphify.extract import extract

    detected = detect(project, follow_symlinks=False, google_workspace=False)
    files = [Path(p) for p in detected["files"].get("code", [])]
    if not files:
        raise SystemExit(1)
    ast = extract(files, cache_root=Path.cwd())
    graph = build([ast], dedup=True, dedup_llm_backend=None, root=project)
    if not graph.number_of_nodes():
        raise SystemExit(1)
    to_json(graph, cluster(graph), "graph.json", force=True)


if __name__ == "__main__":
    main(sys.argv[1], Path(sys.argv[2]))
