"""Regression tests for keyless analysis of real source and infrastructure."""

import subprocess
from pathlib import Path
from unittest.mock import patch

import pytest
from app.domain.exceptions import GitCommandError, GraphDatabaseError
from app.services.c4.static_map import from_graph
from app.services.code_extraction.c4_extractor import C4ArchitectureExtractor
from app.utils.github_downloader import GitHubDownloader


@pytest.fixture(autouse=True)
def offline(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.delenv("GRAPHIFY_ROOT", raising=False)
    monkeypatch.delenv("NEO4J_PASSWORD", raising=False)
    monkeypatch.delenv("KF_NEO4J__PASSWORD", raising=False)


def test_installed_graphify_without_keys(tmp_path: Path) -> None:
    project = tmp_path / "post-office"
    project.mkdir()
    (project / "pyproject.toml").write_text('[project]\nname = "post-office"\n')
    (project / "delivery.py").write_text(
        "def send_receipt(order):\n    return deliver(order)\n\n"
        "def deliver(order):\n    return order\n"
    )
    with patch("app.services.c4.graphify_c4_extractor.call_openrouter") as infer:
        model = C4ArchitectureExtractor(project).extract()
        infer.assert_not_called()
    assert model["metadata"]["extraction_approach"] == "graphify_static"
    assert model["metadata"]["graph_storage"] == "disabled"
    assert model["system_context"]["name"] == project.name
    assert model["system_context"]["active_experts"] is None
    assert model["system_context"]["owner"] == "Unknown"
    assert {node["name"] for node in model["containers"]} == {project.name}
    assert any("send_receipt" in c["name"] for c in model["components"])
    assert all(c["container"] == project.name for c in model["components"])
    assert not (project / ".graphifyignore").exists()


def test_ast_pass_is_offline_with_existing_ignore(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.services.c4 import graphify_runner

    (tmp_path / "main.py").write_text("def run(): return 42\n")
    (tmp_path / "README.md").write_text("Non-code input")
    ignore = tmp_path / ".graphifyignore"
    ignore.write_text("# existing project exclusions\n")
    # Inspect the child environment before allowing it to start.
    monkeypatch.setenv("MOONSHOT_API_KEY", "test-only")
    monkeypatch.setenv("AZURE_OPENAI_API_KEY", "test-only")
    monkeypatch.setenv("AWS_PROFILE", "test-only")
    run = graphify_runner.subprocess.run

    def isolated(*args, **kwargs):
        assert (
            not {"MOONSHOT_API_KEY", "AZURE_OPENAI_API_KEY", "AWS_PROFILE"}
            & kwargs["env"].keys()
        )
        return run(*args, **kwargs)

    with patch.object(graphify_runner.subprocess, "run", side_effect=isolated):
        graph = graphify_runner.run_graphify(tmp_path)
    assert any(n["label"].startswith("run") for n in graph["nodes"])
    assert "Non-code input" not in str(graph)
    assert ignore.read_text() == "# existing project exclusions\n"
    assert not (tmp_path / "graphify-out").exists()


def test_failed_clone_exposes_no_credentials(tmp_path: Path) -> None:
    with (
        patch(
            "app.utils.github_downloader.subprocess.run",
            side_effect=subprocess.CalledProcessError(128, ["git", "test-token"]),
        ),
        pytest.raises(GitCommandError, match="^Repository download failed$") as exc,
    ):
        GitHubDownloader.download_repository(
            "https://github.com/example/private", tmp_path, token="test-token"
        )
    assert exc.value.__suppress_context__


def test_explicit_graph_store_failure_is_reported(tmp_path: Path) -> None:
    model = {"system_context": {}, "containers": [], "components": [], "metadata": {}}
    with (
        patch(
            "app.services.code_extraction.c4_extractor.GraphifyC4Extractor.extract",
            return_value=model,
        ),
        patch("app.services.code_extraction.c4_extractor.get_config") as config,
        patch(
            "app.services.code_extraction.c4_extractor.Neo4jClient.from_config",
            side_effect=GraphDatabaseError("offline"),
        ),
    ):
        config.return_value.neo4j.password = "configured"
        with pytest.raises(GraphDatabaseError):
            C4ArchitectureExtractor(tmp_path).extract()


def test_compose_uses_declared_dependencies(tmp_path: Path) -> None:
    (tmp_path / "compose.yaml").write_text(
        "services:\n  app:\n    image: app\n    depends_on: [cache]\n"
        "  cache:\n    image: redis\n"
    )
    model = C4ArchitectureExtractor(tmp_path).extract()
    assert model["metadata"]["extraction_approach"] == "iac_static"
    assert {node["name"] for node in model["containers"]} == {"app", "cache"}
    assert [(r["from"], r["to"]) for r in model["relationships"]["containers"]] == [
        ("app", "cache")
    ]


def test_flat_archive_uses_module_name(tmp_path: Path) -> None:
    root = tmp_path / "extracted"
    root.mkdir()
    (root / "go.mod").write_text("module github.com/example/notifier\n\ngo 1.23.0\n")
    (root / "main.go").write_text("package main\nfunc main() {}\n")
    model = C4ArchitectureExtractor(root).extract()
    assert model["system_context"]["name"] == "notifier"
    assert model["containers"][0]["name"] == "notifier"
    assert model["components"][0]["container"] == "notifier"
    assert model["metadata"]["repo_name"] == "notifier"


def test_service_map_prefers_runtime_symbols_to_test_callers(tmp_path: Path) -> None:
    for service in ("api", "mailer"):
        folder = tmp_path / "services" / service
        folder.mkdir(parents=True)
        (folder / "package.json").write_text("{}")
    files = {
        "checkout": "services/api/checkout.ts",
        "testCheckout": "services/api/checkout.test.ts",
        "send": "services/mailer/send.ts",
        "testSend": "services/mailer/__tests__/send.ts",
    }
    graph = {
        "nodes": [
            {"id": key, "file_type": "code", "label": key, "source_file": path}
            for key, path in files.items()
        ],
        "links": [
            {"source": "checkout", "target": "send", "relation": "calls"},
            {"source": "testCheckout", "target": "send", "relation": "uses"},
            {"source": "testSend", "target": "send", "relation": "calls"},
        ],
    }
    model = from_graph(tmp_path, graph)
    assert {node["name"] for node in model["components"]} == {"checkout", "send"}
    relations = model["relationships"]["containers"]
    assert [(r["from"], r["to"], r["label"]) for r in relations] == [
        ("services/api", "services/mailer", "calls")
    ]
