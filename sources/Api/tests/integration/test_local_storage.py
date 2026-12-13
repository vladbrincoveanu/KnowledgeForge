"""Local developer storage should support scan history and review notes."""

from pathlib import Path

from app.domain.models import Base, ExtractionRunModel, ReviewItemModel
from sqlalchemy import create_engine
from sqlalchemy.orm import Session


def test_local_history_survives_reload(tmp_path: Path) -> None:
    db = create_engine(f"sqlite:///{tmp_path / 'local.db'}")
    Base.metadata.create_all(db)
    with Session(db) as session:
        session.add(ExtractionRunModel(id="sample", repo_name="post-office"))
        session.add(
            ReviewItemModel(
                extraction_run_id="sample",
                field="owner",
                candidate_values=["Payments"],
                confidence=0.8,
                evidence=[{"file": "CODEOWNERS"}],
            )
        )
        session.commit()
    with Session(db) as session:
        assert session.get(ExtractionRunModel, "sample").repo_name == "post-office"
        review = session.query(ReviewItemModel).one()
        assert review.candidate_values == ["Payments"]
        assert review.evidence == [{"file": "CODEOWNERS"}]
    db.dispose()
