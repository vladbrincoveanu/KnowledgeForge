"""Model setup checks without network access or credentials."""

from types import SimpleNamespace
from unittest.mock import patch

import pytest
from app.infrastructure.llm.llm_manager import LLMManager
from app.services.c4.graphify_llm import call_openrouter


def test_openrouter_chat_uses_only_its_own_host_and_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("OPENROUTER_API_KEY", "example-key")
    monkeypatch.setenv("OPENROUTER_MODEL", "example/model")
    with patch.object(LLMManager, "_test_connection", return_value=True):
        chat = LLMManager(provider="openrouter", base_url="http://localhost:1234/v1")
    assert (
        chat._build_url("/chat/completions")
        == "https://openrouter.ai/api/v1/chat/completions"
    )
    assert chat._get_auth_headers() == {"Authorization": "Bearer example-key"}
    assert chat.default_model == "example/model"
    assert chat.embedding_model is None


def test_fenced_model_output(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OPENROUTER_API_KEY", "example-key")
    message = SimpleNamespace(
        content='```json\n{"system_context":{"name":"Checkout"}}\n```'
    )
    with patch("openai.OpenAI") as client, patch(
        "app.services.c4.graphify_llm.time.sleep"
    ):
        complete = client.return_value.chat.completions.create
        complete.return_value = SimpleNamespace(
            choices=[SimpleNamespace(message=message, finish_reason="stop")]
        )
        assert call_openrouter("map this")["system_context"]["name"] == "Checkout"
        assert complete.call_count == 1
