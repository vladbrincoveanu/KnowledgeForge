"""Loopback-only developer profile. Does not change the Docker/production config."""

import os
from pathlib import Path

import uvicorn
from app.domain.models import Base
from dotenv import load_dotenv
from sqlalchemy import create_engine


def main() -> None:
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env.local")
    os.environ.setdefault("LLM_PROVIDER", "auto")
    os.environ.setdefault("LLM_MODEL", "default_model")
    if not os.getenv("DATABASE_URL"):
        directory = root / ".cache" / "knowledgeforge"
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        url = f"sqlite:///{directory / 'history.db'}"
        engine = create_engine(url)
        Base.metadata.create_all(engine)
        engine.dispose()
        os.environ["DATABASE_URL"] = url
    uvicorn.run("main:app", host="127.0.0.1", port=8000)


if __name__ == "__main__":
    main()
