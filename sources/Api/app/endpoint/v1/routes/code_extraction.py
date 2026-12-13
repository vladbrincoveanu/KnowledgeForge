"""Code extraction endpoints for repository scanning."""

import asyncio
import hashlib
import json
import logging
import os
import re
import shutil
import tempfile
import uuid
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Iterator, Optional

from app.domain.exceptions import GitCommandError
from app.domain.models import ExtractionRunModel
from app.endpoint.v1.dependencies import get_llm_manager
from app.services.code_extraction.c4_extractor import C4ArchitectureExtractor
from app.utils.github_downloader import GitHubDownloader
from app.utils.security import safe_extract_zip, validate_local_repo_path
from fastapi import (
    APIRouter,
    BackgroundTasks,
    File,
    HTTPException,
    Query,
    Request,
    UploadFile,
)
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import create_engine, desc
from sqlalchemy.orm import sessionmaker

logger = logging.getLogger(__name__)

router = APIRouter(tags=["code-extraction"])
ARCHITECTURE_CHAT_MAX_TOKENS = int(os.getenv("ARCHITECTURE_CHAT_MAX_TOKENS", "1024"))

# In-memory storage for scan tasks (use Redis in production)
scan_tasks: dict[str, dict[str, Any]] = {}

# In-memory storage for upload sessions (keyed by session_id)
# Structure per session:
# {
#     "session_id": str,
#     "created_at": datetime,
#     "expires_at": datetime,
#     "filename": str,
#     "total_chunks": int,
#     "expected_size_bytes": int,
#     "expected_sha256": str,
#     "received_chunks": dict[int, int],  # chunk_number -> size_bytes
#     "status": "uploading" | "completed" | "failed" | "expired",
#     "chunk_dir": Path,
# }
upload_sessions: dict[str, dict] = {}

# PostgreSQL session for extraction run persistence
_EXTRACTION_DB_URL = os.environ.get(
    "DATABASE_URL",
    f"postgresql://{os.environ.get('KF_DATABASE__USERNAME', 'knowledgeforge')}:"
    f"{os.environ.get('KF_DATABASE__PASSWORD', 'knowledgeforge123')}@"
    f"{os.environ.get('KF_DATABASE__HOST', 'postgres')}:"
    f"{os.environ.get('KF_DATABASE__PORT', '5432')}/"
    f"{os.environ.get('KF_DATABASE__NAME', 'knowledgeforge')}"
)
_extraction_engine = create_engine(_EXTRACTION_DB_URL, pool_pre_ping=True, pool_size=5, max_overflow=10)
_ExtractionSession = sessionmaker(bind=_extraction_engine)


def _derive_repo_name(task: dict) -> str:
    """Derive a human-readable repo name from a task dict."""
    if url := task.get("github_url"):
        return (
            url.split("://", 1)[-1].partition("/")[2].rstrip("/").removesuffix(".git")
        )
    if path := task.get("repo_path"):
        name = Path(path).name
        if name == "extracted":
            metadata = task.get("c4_architecture", {}).get("metadata", {})
            name = metadata.get("repo_name")
            if not name or name == "Uploaded project":
                name = task.get("archive_name") or "Uploaded project"
            name = name.removeprefix("upload/")
        return f"upload/{name[:200]}"
    return "unknown"


def _persist_extraction_run(task_id: str, task: dict) -> None:
    """Write a completed ExtractionRun record to PostgreSQL."""
    session = _ExtractionSession()
    try:
        run = ExtractionRunModel(
            id=task_id,
            repo_url=task.get("github_url") or None,
            repo_name=_derive_repo_name(task),
            status=task.get("status", "completed"),
            containers_count=task.get("containers_count", 0),
            components_count=task.get("components_count", 0),
            created_at=task.get("created_at"),
            completed_at=task.get("completed_at"),
        )
        session.merge(run)
        session.commit()
    except Exception as exc:
        session.rollback()
        logger.warning("Failed to persist extraction run %s: %s", task_id, exc)
    finally:
        session.close()

# Per-session asyncio locks to serialize concurrent chunk uploads
upload_session_locks: dict[str, asyncio.Lock] = {}


class UploadStartRequest(BaseModel):
    filename: str = Field(..., min_length=5, max_length=255, pattern=r"(?i)\.zip$")
    total_chunks: int = Field(..., ge=1, le=30)
    expected_size_bytes: int = Field(..., ge=1, le=6 * 1024 * 1024 * 1024)
    expected_sha256: str = Field(
        ...,
        pattern=r"^[a-f0-9]{64}$",
        description="Lowercase hex SHA-256 of the complete ZIP file (64 characters)",
    )


class UploadStartResponse(BaseModel):
    session_id: str
    chunk_urls: list[str]
    expires_at: datetime


class ChunkUploadResponse(BaseModel):
    received: bool
    chunk_number: int
    received_size_bytes: int


class UploadCompleteResponse(BaseModel):
    task_id: str
    status: str
    message: str


class UploadCancelResponse(BaseModel):
    cancelled: bool
    session_id: str


class UploadStatusResponse(BaseModel):
    session_id: str
    status: str
    received_chunks: list[int]
    missing_chunks: list[int]
    total_chunks: int
    expires_at: datetime


class UploadErrorResponse(BaseModel):
    error: str
    session_id: str


def _cleanup_upload_session(session_id: str) -> None:
    """Remove only the server-created directory belonging to this upload."""
    session = upload_sessions.pop(session_id, None)
    upload_session_locks.pop(session_id, None)
    if session:
        shutil.rmtree(session["session_dir"], ignore_errors=True)


@router.delete("/upload/session/{session_id}", response_model=UploadCancelResponse)
async def upload_cancel(session_id: str) -> UploadCancelResponse:
    """Stop a pending upload and discard its chunks."""
    lock = upload_session_locks.get(session_id)
    if lock is None:
        raise HTTPException(status_code=404, detail="Session not found")
    async with lock:
        if session_id not in upload_sessions:
            raise HTTPException(status_code=404, detail="Session not found")
        _cleanup_upload_session(session_id)
    return UploadCancelResponse(session_id=session_id, cancelled=True)


MAX_CHUNK_BYTES = 200 * 1024 * 1024  # 200 MB


async def _read_chunk_body(request: Request) -> bytes:
    """Stop reading as soon as the chunk exceeds the supported size."""
    data = bytearray()
    async for part in request.stream():
        if len(data) + len(part) > MAX_CHUNK_BYTES:
            raise HTTPException(status_code=413, detail="Chunk too large")
        data.extend(part)
    return bytes(data)


@router.post(
    "/upload/start",
    response_model=UploadStartResponse,
    status_code=201,
    summary="Initiate a chunked upload session",
    description="Starts an upload session for a large ZIP file split into chunks.",
    responses={
        201: {"description": "Upload session created"},
        400: {"description": "Invalid request (bad sha256 format, etc.)"},
    },
)
async def upload_start(request: UploadStartRequest):
    session_id = str(uuid.uuid4())
    # Keep archives outside the app checkout, where gitignore rules can hide
    # their contents from the source parser. mkdtemp creates a private directory.
    for sid, pending in list(upload_sessions.items()):
        if (
            pending["expires_at"] < datetime.now()
            and not upload_session_locks[sid].locked()
        ):
            _cleanup_upload_session(sid)
    session_dir = Path(tempfile.mkdtemp(prefix="kf_upload_"))
    chunk_dir = session_dir / "chunks"
    chunk_dir.mkdir(parents=True, exist_ok=True)
    expires_at = datetime.now() + timedelta(hours=1)

    session = {
        "session_id": session_id,
        "created_at": datetime.now(),
        "expires_at": expires_at,
        "filename": request.filename,
        "total_chunks": request.total_chunks,
        "expected_size_bytes": request.expected_size_bytes,
        "expected_sha256": request.expected_sha256,
        "received_chunks": {},
        "status": "uploading",
        "chunk_dir": chunk_dir,
        "session_dir": session_dir,
    }
    upload_sessions[session_id] = session
    upload_session_locks[session_id] = asyncio.Lock()

    chunk_urls = [
        f"/api/v1/code/upload/chunk/{session_id}/{i}"
        for i in range(request.total_chunks)
    ]

    return UploadStartResponse(
        session_id=session_id,
        chunk_urls=chunk_urls,
        expires_at=expires_at,
    )


@router.put(
    "/upload/chunk/{session_id}/{chunk_number}",
    response_model=ChunkUploadResponse,
    summary="Upload a single chunk",
    responses={
        200: {"description": "Chunk received"},
        404: {"description": "Session not found"},
        409: {"description": "Chunk already received or concurrent upload"},
        410: {"description": "Session expired"},
        413: {"description": "Chunk too large"},
    },
)
async def upload_chunk(
    session_id: str,
    chunk_number: int,
    request: Request,
    background_tasks: BackgroundTasks,
):
    session = upload_sessions.get(session_id)

    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    if datetime.now() > session["expires_at"]:
        _cleanup_upload_session(session_id)
        raise HTTPException(status_code=410, detail="Session expired")

    lock = upload_session_locks.get(session_id)
    if lock is None:
        raise HTTPException(status_code=404, detail="Session not found")

    async with lock:
        if upload_sessions.get(session_id) is not session:
            raise HTTPException(status_code=404, detail="Session not found")
        if datetime.now() > session["expires_at"]:
            _cleanup_upload_session(session_id)
            raise HTTPException(status_code=410, detail="Session expired")

        if chunk_number in session["received_chunks"]:
            return ChunkUploadResponse(
                received=False,
                chunk_number=chunk_number,
                received_size_bytes=session["received_chunks"][chunk_number],
            )

        if chunk_number < 0 or chunk_number >= session["total_chunks"]:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid chunk number {chunk_number}; expected 0 to {session['total_chunks'] - 1}",
            )

        chunk_bytes = await _read_chunk_body(request)
        chunk_size = len(chunk_bytes)

        if (
            sum(session["received_chunks"].values()) + chunk_size
            > session["expected_size_bytes"]
        ):
            raise HTTPException(
                status_code=413,
                detail="Upload exceeds declared size",
            )

        if upload_sessions.get(session_id) is not session:
            raise HTTPException(status_code=404, detail="Session not found")
        chunk_path = session["chunk_dir"] / f"chunk_{chunk_number:06d}"
        with open(chunk_path, "wb") as f:
            f.write(chunk_bytes)
        os.chmod(chunk_path, 0o600)

        session["received_chunks"][chunk_number] = chunk_size
        session["expires_at"] = datetime.now() + timedelta(hours=1)

        return ChunkUploadResponse(
            received=True,
            chunk_number=chunk_number,
            received_size_bytes=chunk_size,
        )


@router.post(
    "/upload/complete/{session_id}",
    response_model=UploadCompleteResponse,
    status_code=202,
    summary="Finalize chunked upload and start extraction",
    responses={
        202: {"description": "Upload complete, extraction started"},
        400: {"description": "Missing chunks, size mismatch, or SHA256 mismatch"},
        404: {"description": "Session not found"},
        410: {"description": "Session expired"},
    },
)
async def upload_complete(
    session_id: str,
    background_tasks: BackgroundTasks,
):
    session = upload_sessions.get(session_id)

    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    if datetime.now() > session["expires_at"]:
        _cleanup_upload_session(session_id)
        raise HTTPException(status_code=410, detail="Session expired")

    if upload_session_locks[session_id].locked():
        raise HTTPException(status_code=409, detail="Upload in progress")

    received = set(session["received_chunks"].keys())
    expected = set(range(session["total_chunks"]))
    missing = expected - received

    if missing:
        raise HTTPException(
            status_code=400,
            detail={
                "error": "missing chunks",
                "missing_chunks": sorted(missing),
                "received_chunks": sorted(received),
                "total_chunks": session["total_chunks"],
            },
        )

    total_received = sum(session["received_chunks"].values())
    if total_received != session["expected_size_bytes"]:
        raise HTTPException(
            status_code=400,
            detail={
                "error": "size mismatch",
                "expected_size_bytes": session["expected_size_bytes"],
                "received_size_bytes": total_received,
            },
        )

    temp_dir = session["session_dir"]
    try:
        reassembled_path = session["session_dir"] / "archive.zip"
        with open(reassembled_path, "wb") as out_f:
            for i in range(session["total_chunks"]):
                chunk_path = session["chunk_dir"] / f"chunk_{i:06d}"
                with open(chunk_path, "rb") as in_f:
                    shutil.copyfileobj(in_f, out_f)

        sha256_hash = hashlib.sha256()
        with open(reassembled_path, "rb") as f:
            for chunk in iter(lambda: f.read(8192 * 1024), b""):
                sha256_hash.update(chunk)
        computed_hash = sha256_hash.hexdigest()

        if computed_hash != session["expected_sha256"]:
            raise HTTPException(
                status_code=400,
                detail={
                    "error": "sha256 mismatch",
                    "expected": session["expected_sha256"],
                    "computed": computed_hash,
                },
            )

        repo_path = _unpack_repository(reassembled_path, temp_dir)
    except HTTPException:
        _cleanup_upload_session(session_id)
        raise
    except OSError:
        _cleanup_upload_session(session_id)
        raise HTTPException(
            status_code=500, detail="Unable to prepare the archive. Please retry."
        ) from None

    task_id = str(uuid.uuid4())
    # Transfer ownership to the scan. A late cancellation must never delete its files.
    upload_sessions.pop(session_id, None)
    upload_session_locks.pop(session_id, None)

    scan_tasks[task_id] = {
        "task_id": task_id,
        "status": "pending",
        "progress": 0.0,
        "message": "Chunked upload complete, scan queued",
        "archive_name": _archive_name(session["filename"]),
        "created_at": datetime.now(),
        "repo_path": str(repo_path),
        "temp_dir": str(temp_dir),
        "errors": [],
    }

    background_tasks.add_task(
        run_c4_extraction,
        task_id,
        repo_path,
    )

    return UploadCompleteResponse(
        task_id=task_id,
        status="pending",
        message="Chunked upload complete, scan queued",
    )


@router.get(
    "/upload/session/{session_id}/status",
    response_model=UploadStatusResponse,
    summary="Get upload session status",
    responses={
        200: {"description": "Session status"},
        404: {"description": "Session not found"},
        410: {"description": "Session expired"},
    },
)
async def upload_status(session_id: str):
    session = upload_sessions.get(session_id)

    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    if datetime.now() > session["expires_at"]:
        _cleanup_upload_session(session_id)
        raise HTTPException(status_code=410, detail="Session expired")

    received = set(session["received_chunks"].keys())
    expected = set(range(session["total_chunks"]))
    missing = sorted(expected - received)

    return UploadStatusResponse(
        session_id=session_id,
        status=session["status"],
        received_chunks=sorted(received),
        missing_chunks=missing,
        total_chunks=session["total_chunks"],
        expires_at=session["expires_at"],
    )


def _save_c4_to_json(task_id: str, c4_architecture: dict) -> None:
    """Save C4 architecture to JSON file for easy debugging."""
    try:
        api_root = Path(__file__).resolve().parents[4]
        output_dir = api_root / "sources" / "data" / "c4_extractions"
        output_dir.mkdir(parents=True, exist_ok=True)
        output_file = output_dir / f"{task_id}.json"

        with open(output_file, 'w', encoding='utf-8') as f:
            json.dump(c4_architecture, f, indent=2, default=str, ensure_ascii=False)

        logger.info(f"Saved C4 architecture to {output_file}")
    except (OSError, json.JSONDecodeError, ValueError) as e:
        logger.error(f"Failed to save C4 architecture to JSON: {e}", exc_info=True)


def _load_latest_c4_from_json() -> dict:
    """Load the most recent C4 architecture from JSON file.
    
    For batch extractions, loads the aggregated result.
    Falls back to merging multiple batch files if needed (legacy behavior).
    """
    try:
        api_root = Path(__file__).resolve().parents[4]
        output_dir = api_root / "sources" / "data" / "c4_extractions"

        if not output_dir.exists():
            logger.warning(f"C4 extractions directory does not exist: {output_dir}")
            return {}

        json_files = sorted(output_dir.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)

        if not json_files:
            logger.warning("No C4 extraction JSON files found")
            return {}

        latest_file = json_files[0]
        logger.info(f"Loading C4 architecture from {latest_file}")

        with open(latest_file, 'r', encoding='utf-8') as f:
            data = json.load(f)
            
        # Log statistics for debugging
        context_level = data.get('context_level', {})
        systems = context_level.get('systems', [])
        logger.info(f"Loaded {len(systems)} systems from {latest_file.name}")
        
        return data
    except (OSError, json.JSONDecodeError, ValueError) as e:
        logger.error(f"Failed to load C4 architecture from JSON: {e}", exc_info=True)
        return {}


def _load_default_c4_from_json() -> dict:
    """Load the bundled demo architecture used for cold starts."""
    try:
        api_root = Path(__file__).resolve().parents[4]
        demo_file = api_root / "c4_architecture.json"
        if not demo_file.exists():
            logger.warning(f"Default demo file does not exist: {demo_file}")
            return {}

        with open(demo_file, 'r', encoding='utf-8') as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError, ValueError) as e:
        logger.error(f"Failed to load bundled demo C4 JSON: {e}", exc_info=True)
        return {}


def _load_latest_runtime_c4() -> dict:
    """Return the latest completed runtime extraction kept in memory."""
    completed_tasks = [
        task for task in scan_tasks.values()
        if task.get('status') == 'completed' and task.get('c4_architecture')
    ]
    if not completed_tasks:
        return {}

    latest_task = max(
        completed_tasks,
        key=lambda task: task.get('completed_at') or task.get('created_at') or datetime.min,
    )
    return latest_task.get('c4_architecture') or {}


class ScanRequest(BaseModel):
    """Request model for local repository C4 scan."""

    repo_path: Optional[str] = Field(
        None,
        description="Absolute local path to the repository. Allowed prefixes: /tmp, /repos, /data.",
        examples=["/repos/my-platform"],
    )
    use_c4_model: bool = Field(
        default=True,
        description="Use the C4 Model extractor (recommended). Set False for a legacy flat extraction.",
    )
    max_components_per_domain: int = Field(
        default=10,
        description="Component threshold above which components are grouped by domain.",
        ge=1,
        le=100,
    )


class GitHubScanRequest(BaseModel):
    """Request model for Git repository C4 scan (GitHub, GitLab, Bitbucket, self-hosted)."""

    github_url: str = Field(
        ...,
        description="HTTPS URL of the repository to scan.",
        examples=["https://github.com/microservices-demo/microservices-demo"],
    )
    use_git: bool = Field(
        default=True,
        description="Clone via `git clone`. Set False to use archive download.",
    )
    max_components_per_domain: int = Field(
        default=10,
        description="Component threshold above which components are grouped by domain.",
        ge=1,
        le=100,
    )
    append_mode: bool = Field(
        default=True,
        description=(
            "Append results to existing C4 data (True) or clear all stored data first (False)."
        ),
    )
    token: Optional[str] = Field(
        default=None,
        description=(
            "Personal access token for private repositories. "
            "Supports GitHub PAT, GitLab PAT, and Bitbucket app-password (user:password). "
            "Falls back to GITHUB_TOKEN / GITLAB_TOKEN / BITBUCKET_TOKEN env vars for the matching host."
        ),
    )
    full_history: bool = Field(
        default=True,
        description=(
            "Clone with full Git history (default). Set False to use --depth 1 for "
            "faster clones when git metadata (contributors, activity, status) is not needed."
        ),
    )

    model_config = {
        "json_schema_extra": {
            "examples": [
                {
                    "github_url": "https://github.com/microservices-demo/microservices-demo",
                    "use_git": True,
                    "append_mode": False,
                    "full_history": True,
                }
            ]
        }
    }


class ScanResponse(BaseModel):
    """Response model for C4 scan operations."""

    task_id: str = Field(..., description="Unique task identifier (UUID).", examples=["d4e5f6a7-..."])
    status: str = Field(..., description="Initial task status. Always 'pending'.", examples=["pending"])
    message: str = Field(..., description="Human-readable status message.")
    created_at: datetime = Field(..., description="UTC timestamp when the task was created.")


class ScanStatusResponse(BaseModel):
    """Response model for C4 scan status."""

    task_id: str = Field(..., description="Task identifier.")
    status: str = Field(
        ...,
        description="Task lifecycle state: pending | scanning | completed | failed.",
        examples=["completed"],
    )
    progress: float = Field(..., description="Fractional progress 0.0–1.0.", examples=[1.0])
    message: str = Field(..., description="Latest status message.")
    created_at: datetime = Field(..., description="UTC creation timestamp.")
    completed_at: Optional[datetime] = Field(None, description="UTC completion timestamp.")
    containers_count: int = Field(0, description="Number of C4 containers extracted.")
    components_count: int = Field(0, description="Number of C4 components extracted.")
    external_deps_count: int = Field(0, description="Number of external dependencies detected.")
    errors: list[str] = Field(default_factory=list, description="Non-fatal errors encountered.")
    extraction_mode: str = Field("c4_model", description="Extraction mode used (c4_model or legacy).")


class NodeDescribeRequest(BaseModel):
    """Request model for node description."""
    id: Optional[str] = None
    name: Optional[str] = None
    type: Optional[str] = None
    level: Optional[str] = None
    attributes: Optional[dict[str, Any]] = None
    container_meta: Optional[dict[str, Any]] = Field(default=None, alias="containerMeta")
    file: Optional[str] = None

    model_config = ConfigDict(validate_by_name=True)


class EdgeDescribeRequest(BaseModel):
    """Request model for edge description."""
    id: Optional[str] = None
    source: Optional[str] = None
    target: Optional[str] = None
    label: Optional[str] = None
    relationship_type: Optional[str] = Field(default=None, alias="relationshipType")
    protocol: Optional[str] = None

    model_config = ConfigDict(validate_by_name=True)


class ArchitectureChatMessage(BaseModel):
    """Conversation turn for architecture chat."""

    role: str = Field(..., description="Chat role, usually user or assistant.")
    content: str = Field(..., description="Message text.")


class ArchitectureChatRequest(BaseModel):
    """Request model for architecture-aware chat."""

    message: str = Field(min_length=1, max_length=4000)

    @field_validator("message")
    @classmethod
    def validate_message(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Enter a question about the map.")
        return value.strip()

    history: list[ArchitectureChatMessage] = Field(
        default_factory=list,
        description="Recent chat history, oldest to newest.",
    )
    selection: Optional[dict[str, Any]] = Field(
        default=None,
        description="Currently selected node or edge context from the viewer.",
    )
    architecture: Optional[dict[str, Any]] = Field(
        default=None,
        description="High-level architecture summary from the viewer state.",
    )
    prefer_heuristic: bool = Field(
        default=False,
        alias="preferHeuristic",
        description="Skip the LLM and return the deterministic fallback immediately.",
    )
    stream: bool = Field(
        default=False,
        description="Return newline-delimited JSON deltas instead of a single message.",
    )

    model_config = ConfigDict(validate_by_name=True)


def _build_node_prompt(payload: NodeDescribeRequest) -> str:
    context = {
        "name": payload.name,
        "type": payload.type,
        "level": payload.level,
        "file": payload.file,
        "attributes": payload.attributes or {},
        "container_meta": payload.container_meta or {},
    }

    return (
        "You are a software architecture assistant. "
        "Given the following node details from a C4 diagram, "
        "write 1-2 concise sentences describing what this node is used for. "
        "If details are limited, infer from name, type, technology, deployment, and path. "
        "Avoid speculation beyond the data.\n\n"
        f"Node details: {json.dumps(context, ensure_ascii=False)}"
    )


def _build_edge_prompt(payload: EdgeDescribeRequest) -> str:
    context = {
        "source": payload.source,
        "target": payload.target,
        "relationship_type": payload.relationship_type,
        "protocol": payload.protocol or payload.label,
    }

    return (
        "You are a software architecture assistant. "
        "Given the following relationship between two C4 nodes, "
        "write 1 concise sentence describing what the interaction represents. "
        "If protocol is provided, mention it.\n\n"
        f"Edge details: {json.dumps(context, ensure_ascii=False)}"
    )


def _compact_json(value: Any, max_chars: int = 2500) -> str:
    """Serialize context payloads without letting prompts grow unbounded."""
    try:
        text = json.dumps(value, ensure_ascii=False, default=str)
    except (TypeError, ValueError):
        text = str(value)

    if len(text) <= max_chars:
        return text
    return f"{text[: max_chars - 3]}..."


def _format_alternatives_for_fallback(alternatives: list[dict[str, Any]]) -> str:
    """Render provider alternatives for heuristic chat answers."""
    formatted: list[str] = []
    for alternative in alternatives[:3]:
        provider = alternative.get("provider") or "Unknown provider"
        tiers = " / ".join(
            str(value)
            for value in [
                alternative.get("price_tier"),
                alternative.get("performance_tier"),
            ]
            if value
        )
        profile = alternative.get("profile") or alternative.get("notes")
        parts = [provider]
        if tiers:
            parts.append(f"({tiers})")
        if profile:
            parts.append(f"- {profile}")
        formatted.append(" ".join(parts))
    return "; ".join(formatted)


def _build_architecture_chat_prompt(payload: ArchitectureChatRequest) -> str:
    """Create a compact prompt for architecture-aware chat."""
    recent_history = [
        {"role": item.role, "content": item.content}
        for item in payload.history[-6:]
        if item.content
    ]

    return (
        "You are a concise software architecture assistant embedded in a C4 viewer. "
        "Answer the user's question using only the provided architecture context. "
        "Prefer business-facing language at context level. "
        "If the answer is not supported by the supplied data, say that directly. "
        "Keep answers short and practical.\n\n"
        f"Architecture summary: {_compact_json(payload.architecture or {})}\n"
        f"Current selection: {_compact_json(payload.selection or {})}\n"
        f"Recent conversation: {_compact_json(recent_history)}\n"
        f"User question: {payload.message.strip()}"
    )


def _build_architecture_chat_fallback(payload: ArchitectureChatRequest) -> str:
    """Return a deterministic fallback when no LLM is available."""
    architecture = payload.architecture or {}
    selection = payload.selection or {}
    system = architecture.get("system") or {}
    system_name = system.get("name") or "the system"
    selected_level = architecture.get("selectedLevel") or "current"
    message_lower = payload.message.strip().lower()

    if selection.get("kind") == "node":
        node = selection.get("node") or {}
        attrs = node.get("attributes") or {}
        node_name = node.get("name") or node.get("label") or "This node"
        description = (
            node.get("description")
            or attrs.get("description")
            or attrs.get("purpose")
        )
        for pattern, key, label in (
            (
                r"who calls|what calls|called by|depends on (it|this)|used by|upstream",
                "incoming",
                "is used by",
            ),
            (r"calls?\b|depend|downstream|uses?\b", "outgoing", "depends on"),
        ):
            if isinstance(node.get(key), list) and re.search(pattern, message_lower):
                names = node[key]
                if not names:
                    return f"The map records no {key} connections for {node_name}."
                return f"{node_name} {label} {', '.join(map(str, names))}."

        alternatives = attrs.get("provider_alternatives") or []

        if alternatives and any(
            keyword in message_lower
            for keyword in ["alternative", "alternatives", "compare", "cheaper", "price", "performance"]
        ):
            return (
                f"Known alternatives for {node_name}: "
                f"{_format_alternatives_for_fallback(alternatives)}. "
                "I do not have a model-backed recommendation right now, but these are the seeded review options."
            )

        if description:
            return f"{node_name} belongs to {system_name}. {description}"

        node_type = node.get("type") or "node"
        return (
            f"{node_name} is a {node_type} in {system_name}. "
            "Ask about its responsibilities, ownership, or relationships for more detail."
        )

    if selection.get("kind") == "edge":
        edge = selection.get("edge") or {}
        description = edge.get("description")
        if description:
            return str(description)

        source = edge.get("source") or "Source"
        target = edge.get("target") or "Target"
        label = edge.get("label") or "interacts with"
        return f"{source} {label} {target}."

    counts = architecture.get("counts") or {}
    node_count = counts.get("nodes")
    edge_count = counts.get("edges")
    count_summary = []
    if node_count is not None:
        count_summary.append(f"{node_count} nodes")
    if edge_count is not None:
        count_summary.append(f"{edge_count} relationships")
    suffix = f" It currently shows {', '.join(count_summary)}." if count_summary else ""

    return (
        f"You are looking at {system_name} on the {selected_level} level."
        f"{suffix} Select a node or edge to get more specific answers."
    )


def _iter_text_deltas(text: str) -> Iterator[str]:
    """Yield small word-like chunks for typing-style streaming."""
    for match in re.finditer(r"\S+\s*", text):
        yield match.group(0)


def _stream_architecture_chat_response(
    payload: ArchitectureChatRequest,
) -> Iterator[str]:
    """Stream architecture chat as newline-delimited JSON chunks."""
    prompt = _build_architecture_chat_prompt(payload)
    llm_manager = None if payload.prefer_heuristic else get_llm_manager()

    if llm_manager:
        try:
            received_llm_delta = False
            for delta in llm_manager.stream_text(
                prompt,
                max_tokens=ARCHITECTURE_CHAT_MAX_TOKENS,
                temperature=0.2,
            ):
                if not delta:
                    continue
                received_llm_delta = True
                yield json.dumps(
                    {"type": "delta", "delta": delta, "source": "llm"},
                    ensure_ascii=False,
                ) + "\n"
            if received_llm_delta:
                yield json.dumps(
                    {"type": "done", "source": "llm"},
                    ensure_ascii=False,
                ) + "\n"
                return
        except Exception as exc:  # pragma: no cover - defensive fallback
            logger.warning("Architecture chat streaming failed: %s", type(exc).__name__)
            if received_llm_delta:
                yield json.dumps(
                    {"type": "error", "message": "Answer interrupted. Please retry."}
                ) + "\n"
                return

    fallback_message = _build_architecture_chat_fallback(payload)
    for delta in _iter_text_deltas(fallback_message):
        yield json.dumps(
            {"type": "delta", "delta": delta, "source": "heuristic"},
            ensure_ascii=False,
        ) + "\n"
    yield json.dumps(
        {"type": "done", "source": "heuristic"},
        ensure_ascii=False,
    ) + "\n"


def _archive_name(filename: str) -> str:
    name = Path(filename.replace("\\", "/")).stem
    return re.sub(r"[^A-Za-z0-9._ -]", "", name).strip(" .")[:150] or "Uploaded project"


def _unpack_repository(archive: Path, temp_dir: Path) -> Path:
    root = temp_dir / "extracted"
    root.mkdir()
    try:
        safe_extract_zip(archive, root)
    except (ValueError, zipfile.BadZipFile, RuntimeError) as exc:
        raise HTTPException(
            status_code=400, detail="Invalid or unsafe ZIP archive"
        ) from exc
    entries = list(root.iterdir())
    if not entries:
        raise HTTPException(status_code=400, detail="Archive is empty")
    return entries[0] if len(entries) == 1 and entries[0].is_dir() else root


@router.post(
    "/upload-repo",
    response_model=ScanResponse,
    status_code=202,
    summary="Upload a repository ZIP for C4 extraction",
    description=(
        "Upload a ZIP archive and start an asynchronous C4 architecture extraction.\n\n"
        "**Security:** rejects path-traversal entries, symlinks, and compressed ZIPs over 500 MB.\n\n"
        "Poll `GET /api/v1/code/scan/{task_id}` for progress, "
        "then `GET /api/v1/code/architecture` for results."
    ),
    responses={
        202: {"description": "ZIP accepted and C4 scan queued"},
        400: {"description": "Not a ZIP file, or ZIP failed security validation"},
        500: {"description": "Internal error during upload or scan startup"},
    },
)
async def upload_repository(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(..., description="ZIP archive of the repository to scan"),
) -> ScanResponse:
    """Queue a validated archive. Only the scan owns the temporary directory."""
    if not file.filename or not file.filename.lower().endswith(".zip"):
        raise HTTPException(status_code=400, detail="Only ZIP files are supported")

    task_id = str(uuid.uuid4())
    temp_dir = Path(tempfile.mkdtemp(prefix=f"repo_{task_id}_"))
    try:
        zip_path = temp_dir / "archive.zip"
        with zip_path.open("wb") as target:
            while chunk := await file.read(1024 * 1024):
                if target.tell() + len(chunk) > 500 * 1024 * 1024:
                    raise HTTPException(status_code=413, detail="ZIP exceeds 500 MB")
                target.write(chunk)
        repo_path = await asyncio.to_thread(_unpack_repository, zip_path, temp_dir)
        scan_tasks[task_id] = {
            "task_id": task_id,
            "status": "pending",
            "progress": 0.0,
            "message": "Repository uploaded, scan queued",
            "created_at": datetime.now(),
            "repo_path": str(repo_path),
            "archive_name": _archive_name(file.filename),
            "temp_dir": str(temp_dir),
            "errors": [],
        }
        background_tasks.add_task(run_c4_extraction, task_id, repo_path)
        return ScanResponse(**scan_tasks[task_id])
    except OSError as exc:
        raise HTTPException(
            status_code=500, detail="Could not process this archive"
        ) from exc
    finally:
        if task_id not in scan_tasks:
            shutil.rmtree(temp_dir, ignore_errors=True)


@router.post(
    "/extract-from-github",
    response_model=ScanResponse,
    status_code=202,
    summary="Extract C4 architecture from a GitHub repository",
    description=(
        "Downloads a GitHub repository and runs C4 extraction **synchronously** during "
        "the request (download phase), then hands the scan off to a background task.\n\n"
        "**C4 levels extracted:** Context → Container → Component → Code\n\n"
        "Results are merged into `GET /api/v1/code/architecture` (append_mode=True by default).\n\n"
        "Set `GITHUB_TOKEN` env var for higher GitHub API rate limits (5000 req/h vs 60 req/h)."
    ),
    responses={
        202: {"description": "Repository downloaded and C4 scan queued"},
        400: {"description": "Invalid GitHub URL"},
        500: {"description": "Repository download failed"},
    },
)
async def extract_from_github(
    request: GitHubScanRequest,
    background_tasks: BackgroundTasks,
):
    """Start C4 extraction from a GitHub repository — returns task_id immediately.

    Both the git clone and the C4 scan run in a background task so the HTTP
    response is never blocked by a slow or large repository download.
    """
    request.github_url = request.github_url.strip().rstrip("/")
    if not request.github_url:
        raise HTTPException(status_code=400, detail="github_url is required")

    if not GitHubDownloader.is_github_url(request.github_url):
        raise HTTPException(status_code=400, detail="Invalid GitHub URL")

    task_id = str(uuid.uuid4())
    scan_tasks[task_id] = {
        'task_id': task_id,
        'status': 'pending',
        'progress': 0.0,
        'message': 'Repository download queued',
        'created_at': datetime.now(),
        'github_url': request.github_url,
        'errors': [],
    }

    background_tasks.add_task(
        _clone_and_extract,
        task_id,
        request.github_url,
        use_git=request.use_git,
        full_history=request.full_history,
        token=request.token or None,
        max_components=request.max_components_per_domain,
        append_mode=request.append_mode,
    )

    return ScanResponse(
        task_id=task_id,
        status='pending',
        message='Repository download queued',
        created_at=datetime.now(),
    )


class GitHubOrgScanRequest(BaseModel):
    """Request to scan all repositories from a GitHub user/organization."""
    github_username: str = Field(..., description="GitHub username or organization name")
    include_forks: bool = Field(default=False, description="Include forked repositories")
    max_repos: int = Field(default=10, description="Maximum repositories to scan")
    append_mode: bool = Field(default=True, description="Append to existing data")


@router.post("/extract-from-github-org", response_model=ScanResponse)
async def extract_from_github_org(
    request: GitHubOrgScanRequest,
    background_tasks: BackgroundTasks,
):
    """
    Fetch all public repositories from a GitHub user/org and extract them.

    Note: Supports GitHub token via GITHUB_TOKEN env var for higher rate limits.
    Unauthenticated: 60 requests/hour | Authenticated: 5000 requests/hour
    """
    import os
    import re

    import requests

    # Clean username - extract from URL if provided
    username = request.github_username.strip()
    
    # Remove GitHub URL prefix if present
    # Handles: https://github.com/username, github.com/username, @username
    github_url_pattern = r'(?:https?://)?(?:www\.)?github\.com/([^/\s?#]+)'
    match = re.search(github_url_pattern, username, re.IGNORECASE)
    if match:
        username = match.group(1)
    
    # Remove @ symbol if present
    username = username.lstrip('@')
    
    if not username:
        raise HTTPException(
            status_code=400,
            detail="Invalid GitHub username or organization"
        )

    # Check for GitHub token
    github_token = os.getenv('GITHUB_TOKEN')
    headers = {}
    if github_token:
        headers['Authorization'] = f'token {github_token}'

    # Fetch repos from GitHub API
    repos_url = f'https://api.github.com/users/{username}/repos'
    params = {
        'type': 'all',
        'sort': 'updated',
        'per_page': min(request.max_repos, 100),
    }

    try:
        # Increased timeout from 10s to 30s
        logger.info(f"Fetching repos from GitHub for user: {username}")
        response = requests.get(repos_url, params=params, headers=headers, timeout=30)
        logger.info(f"GitHub API responded with status: {response.status_code}")
        response.raise_for_status()
        repos = response.json()
        logger.info(f"Retrieved {len(repos)} repositories from GitHub")

        # Filter out forks if requested
        if not request.include_forks:
            repos = [r for r in repos if not r.get('fork', False)]
            logger.info(f"After filtering forks: {len(repos)} repositories")

        # Limit to max_repos
        repos = repos[:request.max_repos]

        if not repos:
            raise HTTPException(
                status_code=404,
                detail=f"No repositories found for '{username}'"
            )

        # Create batch task
        task_id = str(uuid.uuid4())
        repo_urls = [r['html_url'] for r in repos]
        
        logger.info(f"Creating batch extraction task {task_id} for {len(repo_urls)} repositories")

        scan_tasks[task_id] = {
            'task_id': task_id,
            'status': 'pending',
            'progress': 0.0,
            'message': f'Found {len(repo_urls)} repositories',
            'created_at': datetime.now(),
            'total_repos': len(repo_urls),
            'completed_repos': 0,
            'repo_urls': repo_urls,
            'errors': [],
        }

        # Queue batch extraction
        logger.info(f"Queuing background task for batch extraction of {len(repo_urls)} repos")
        background_tasks.add_task(
            run_batch_extraction,
            task_id,
            repo_urls,
            request.append_mode,
        )

        logger.info(f"Returning response for task {task_id}")
        return ScanResponse(
            task_id=task_id,
            status='pending',
            message=f'Queued {len(repo_urls)} repositories for extraction',
            created_at=datetime.now(),
        )

    except requests.HTTPError as e:
        if e.response.status_code == 404:
            raise HTTPException(
                status_code=404,
                detail=f"GitHub user/org '{username}' not found"
            )
        elif e.response.status_code == 403:
            # Check if it's rate limit or access denied
            remaining = e.response.headers.get('X-RateLimit-Remaining', 'unknown')
            if remaining == '0':
                reset_time = e.response.headers.get('X-RateLimit-Reset', '')
                msg = "GitHub API rate limit exceeded."
                if github_token:
                    msg += " (authenticated: 5000/hour)"
                else:
                    msg += " (unauthenticated: 60/hour). Set GITHUB_TOKEN env var for higher limits."
                raise HTTPException(status_code=429, detail=msg)
            else:
                raise HTTPException(
                    status_code=403,
                    detail=f"Access denied to '{username}'. Repository may be private."
                )
        raise HTTPException(status_code=500, detail=f"GitHub API error: {str(e)}")
    except requests.Timeout:
        raise HTTPException(
            status_code=504,
            detail=f"GitHub API request timed out after 30 seconds. Try again or reduce max_repos."
        )
    except requests.RequestException as e:
        raise HTTPException(status_code=500, detail=f"Failed to fetch repositories: {str(e)}")


async def run_batch_extraction(task_id: str, repo_urls: list[str], append_mode: bool):
    """Background task to extract multiple repositories sequentially."""
    total = len(repo_urls)

    # For batch operations, we want to append all repos together
    # First extraction clears DB if append_mode=False, subsequent ones always append
    should_clear_db = not append_mode
    
    for idx, repo_url in enumerate(repo_urls):
        try:
            scan_tasks[task_id]['message'] = f'Extracting {idx + 1}/{total}: {repo_url}'
            scan_tasks[task_id]['progress'] = idx / total
            scan_tasks[task_id]['completed_repos'] = idx

            # Download repository
            temp_dir = Path(tempfile.mkdtemp(prefix=f"batch_{task_id}_{idx}_"))
            repo_path = GitHubDownloader.download_repository(
                repo_url,
                output_dir=temp_dir,
                use_git=True,
                full_history=True,
            )

            # Run extraction with same task_id (will aggregate all repos)
            # Only clear DB on first repo if append_mode=False
            await run_c4_extraction(
                task_id=task_id,  # Use same task_id for all repos
                repo_path=repo_path,
                append_mode=(idx > 0) or append_mode,  # Append after first repo
            )

            scan_tasks[task_id]['completed_repos'] = idx + 1

            # Cleanup
            shutil.rmtree(temp_dir, ignore_errors=True)

        except Exception as e:
            logger.error(f"Failed to extract {repo_url}: {e}")
            scan_tasks[task_id].setdefault('errors', []).append({
                'repo_url': repo_url,
                'error': str(e),
            })

    scan_tasks[task_id]['status'] = 'completed'
    scan_tasks[task_id]['progress'] = 1.0
    scan_tasks[task_id]['message'] = f'Completed {total} repositories'


@router.post("/scan", response_model=ScanResponse)
async def scan_repository(
    request: ScanRequest,
    background_tasks: BackgroundTasks,
):
    """
    Scan a repository (local path or previously uploaded).
    
    This endpoint starts an asynchronous repository scan.
    Use the returned task_id to track progress.
    """
    if not request.repo_path:
        raise HTTPException(status_code=400, detail="repo_path is required")

    try:
        repo_path = validate_local_repo_path(
            request.repo_path,
            allowed_prefixes=["/tmp", "/repos", "/data", "/cms", "/app/data", "/app/sources/demo", "/host/repos"],
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=400, detail="Invalid or inaccessible repository path"
        ) from exc

    # Create task
    task_id = str(uuid.uuid4())

    scan_tasks[task_id] = {
        'task_id': task_id,
        'status': 'pending',
        'progress': 0.0,
        'message': 'Scan queued',
        'created_at': datetime.now(),
        'repo_path': str(repo_path),
        'errors': [],
    }

    # Start background scan with C4 Model
    background_tasks.add_task(
        run_c4_extraction,
        task_id,
        repo_path,
        max_components=request.max_components_per_domain,
    )

    return ScanResponse(
        task_id=task_id,
        status='pending',
        message='Repository scan queued',
        created_at=datetime.now(),
    )


async def _clone_and_extract(
    task_id: str,
    github_url: str,
    use_git: bool = True,
    full_history: bool = True,
    token: str | None = None,
    max_components: int = 10,
    append_mode: bool = True,
) -> None:
    """Clone a repository then hand off to run_c4_extraction.

    Runs entirely in the background so the HTTP response is never blocked by
    a slow or large git clone.
    """
    task = scan_tasks.get(task_id)
    if not task:
        return

    task['status'] = 'cloning'
    task['progress'] = 0.05
    task['message'] = 'Cloning repository…'
    logger.info(f"Cloning {github_url} for task {task_id}")

    temp_dir = None
    try:
        temp_dir = Path(tempfile.mkdtemp(prefix=f"code_arch_{task_id}_"))
        repo_path = await asyncio.get_event_loop().run_in_executor(
            None,
            lambda: GitHubDownloader.download_repository(
                github_url,
                output_dir=temp_dir,
                use_git=use_git,
                full_history=full_history,
                token=token,
            ),
        )
    except (GitCommandError, OSError, RuntimeError, ValueError) as exc:
        if temp_dir:
            shutil.rmtree(temp_dir, ignore_errors=True)
        logger.warning("Clone failed for task %s (%s)", task_id, type(exc).__name__)
        task["status"] = "failed"
        task["progress"] = 0.0
        task["message"] = "Could not clone this repository. Check the URL and access."
        task.setdefault("errors", []).append(task["message"])
        return

    if scan_tasks.get(task_id) is not task:
        shutil.rmtree(temp_dir, ignore_errors=True)
        return
    task['repo_path'] = str(repo_path)
    task['temp_dir'] = str(temp_dir)
    task['message'] = 'Repository cloned, starting scan'
    task['progress'] = 0.1

    await run_c4_extraction(task_id, repo_path, max_components=max_components, append_mode=append_mode)


async def run_c4_extraction(
    task_id: str,
    repo_path: Path,
    max_components: int = 10,
    append_mode: bool = True,
):
    """Run C4 Model architecture extraction in background."""
    import asyncio
    task = scan_tasks.get(task_id)
    if not task:
        logger.error(f"Task {task_id} not found in scan_tasks")
        return

    try:
        task['status'] = 'scanning'
        task['progress'] = 0.1
        task['message'] = 'Cloning repository'

        extractor = C4ArchitectureExtractor(repo_path=repo_path)

        task['progress'] = 0.2
        task['message'] = 'Analysing architecture'
        logger.info(f"{task['message']} (progress: {int(task['progress'] * 100)}%)")

        # Run the synchronous extraction in a thread so the event loop stays
        # free to serve poll requests while the extraction is running.
        c4_architecture = await asyncio.to_thread(
            extractor.extract,
            max_components_per_domain=max_components,
            task_id=task_id,
            repo_url=task.get('github_url', ''),
        )

        if scan_tasks.get(task_id) is not task:
            return
        task['progress'] = 0.9
        task['message'] = f'Extracted {len(c4_architecture["containers"])} containers, {len(c4_architecture["components"])} components'
        task['containers_count'] = len(c4_architecture['containers'])
        task['components_count'] = len(c4_architecture['components'])
        task['external_deps_count'] = len(c4_architecture['system_context'].get('external_dependencies', []))
        task['c4_architecture'] = c4_architecture

        # Stamp the repo name so the UI can use it for navigation labels.
        c4_architecture.setdefault("metadata", {})["repo_name"] = _derive_repo_name(task)

        # Save to JSON file
        _save_c4_to_json(task_id, c4_architecture)

        logger.info(f"{task['message']} (progress: {int(task['progress'] * 100)}%)")

        task['progress'] = 1.0
        task['status'] = 'completed'
        task['message'] = 'C4 extraction completed successfully'
        task['completed_at'] = datetime.now()

        _persist_extraction_run(task_id, task)

        logger.info(f"C4 extraction completed for task {task_id}")

    except Exception as e:
        logger.error(f"C4 extraction failed for task {task_id}: {e}", exc_info=True)
        if task_id in scan_tasks:
            task['status'] = 'failed'
            task["message"] = (
                "Extraction failed. Check that the repository contains supported source files."
            )
            task.setdefault("errors", []).append(task["message"])
            logger.error(f"Task {task_id} failed: {task['message']}")
        else:
            logger.error(f"Task {task_id} disappeared during error handling")

    finally:
        if task and (owned_path := task.pop("temp_dir", None)):
            try:
                shutil.rmtree(owned_path)
            except (ConnectionError, RuntimeError, OSError) as cleanup_err:
                logger.warning(f"Failed to cleanup temp directory: {cleanup_err}")


@router.get(
    "/scan/{task_id}",
    response_model=ScanStatusResponse,
    summary="Poll C4 scan task status",
    description="Returns the current status and progress of a C4 extraction task.",
    responses={
        200: {"description": "Task status"},
        404: {"description": "Task not found"},
    },
)
async def get_scan_status(task_id: str):
    """Get the status of a repository scan task."""
    task = scan_tasks.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    
    return ScanStatusResponse(
        task_id=task_id,
        status=task['status'],
        progress=task['progress'],
        message=task['message'],
        created_at=task['created_at'],
        completed_at=task.get('completed_at'),
        containers_count=task.get('containers_count', 0),
        components_count=task.get('components_count', 0),
        external_deps_count=task.get('external_deps_count', 0),
        errors=task.get('errors', []),
    )


@router.get("/scan/{task_id}/results", response_model=dict[str, Any])
async def get_scan_results(task_id: str):
    """Get C4 architecture results of a completed scan."""
    task = scan_tasks.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    
    if task['status'] != 'completed':
        raise HTTPException(status_code=400, detail="Task not yet completed")
    
    c4_architecture: Optional[dict[str, Any]] = task.get('c4_architecture')
    if not c4_architecture:
        raise HTTPException(status_code=404, detail="Results not found")
    
    return {
        'task_id': task_id,
        'extraction_mode': 'c4_model',
        'system_context': c4_architecture['system_context'],
        'containers': c4_architecture['containers'],
        'components': c4_architecture['components'],
        'relationships': c4_architecture.get('relationships', {}),
        'statistics': {
            'total_containers': len(c4_architecture['containers']),
            'total_components': len(c4_architecture['components']),
            'total_external_deps': len(c4_architecture['system_context'].get('external_dependencies', [])),
        },
        'metadata': c4_architecture.get('metadata', {}),
        'errors': task.get('errors', []),
    }


@router.delete("/scan/{task_id}")
async def delete_scan_task(task_id: str):
    """Delete a scan task and cleanup resources."""
    task = scan_tasks.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    # The extraction worker owns cleanup, including during an in-flight scan.
    if task["status"] == "pending" and (path := task.pop("temp_dir", None)):
        shutil.rmtree(path, ignore_errors=True)
    del scan_tasks[task_id]

    return {"message": "Task deleted successfully"}


@router.get(
    "/extractions",
    summary="List all completed C4 extraction runs",
    responses={200: {"description": "List of completed extractions ordered by most recent"}},
)
async def list_extractions():
    """Return all completed extraction runs from PostgreSQL, newest first."""
    session = _ExtractionSession()
    try:
        rows = (
            session.query(ExtractionRunModel)
            .filter(ExtractionRunModel.status == "completed")
            .order_by(desc(ExtractionRunModel.completed_at))
            .all()
        )
        api_root = Path(__file__).resolve().parents[4]
        # Fields lifted directly from system_context for manager dashboards.
        _MANAGER_FIELDS = (
            "owner", "tier", "status", "data_class", "compliance",
            "last_commit_date", "days_since_last_commit",
            "commit_count_30d", "commit_count_90d",
            "contributor_count", "top_contributor",
            "top_contributor_share", "bus_factor",
        )
        results = []
        for r in rows:
            system_name = r.repo_name
            external_system_names: list[str] = []
            container_names: list[str] = []
            manager_fields: dict[str, Any] = {}
            json_path = api_root / "sources" / "data" / "c4_extractions" / f"{r.id}.json"
            if json_path.exists():
                try:
                    with open(json_path, "r", encoding="utf-8") as f:
                        c4 = json.load(f)
                    sc = c4.get("system_context") or {}
                    system_name = sc.get("name") or r.repo_name
                    external_system_names = [
                        dep.get("name") or dep.get("context_name") or ""
                        for dep in (sc.get("external_dependencies") or [])
                        if dep.get("name") or dep.get("context_name")
                    ]
                    container_names = [
                        c.get("name") or ""
                        for c in (c4.get("containers") or [])
                        if c.get("name")
                    ]
                    manager_fields = {k: sc.get(k) for k in _MANAGER_FIELDS if sc.get(k) is not None}
                except Exception:
                    pass
            results.append({
                "task_id": r.id,
                "repo_name": r.repo_name,
                "repo_url": r.repo_url,
                "completed_at": r.completed_at.isoformat() if r.completed_at else None,
                "containers_count": r.containers_count,
                "components_count": r.components_count,
                "system_name": system_name,
                "external_system_names": external_system_names,
                "container_names": container_names,
                **manager_fields,
            })

        # Keep only the most recent run per repo (rows are already newest-first)
        seen_repos: set[str] = set()
        deduped = []
        for entry in results:
            key = entry["repo_name"] or entry["task_id"]
            if key not in seen_repos:
                seen_repos.add(key)
                deduped.append(entry)
        return deduped
    except Exception as exc:
        logger.warning("Failed to list extraction runs: %s", exc)
        return []
    finally:
        session.close()


@router.get(
    "/architecture",
    summary="Retrieve the latest C4 architecture model",
    description=(
        "Returns the current C4 architecture model.\n\n"
        "On a cold start, the bundled OmniPay demo is returned by default. "
        "Once a user runs a scan in the current backend session, the latest "
        "completed extraction is returned instead.\n\n"
        "**Response shape:**\n"
        "```\n"
        "{\n"
        "  c4_model_version: string,\n"
        "  system_context: { name, purpose, languages, frameworks, external_dependencies, … },\n"
        "  containers: [ { id, name, type, technology, endpoint, … } ],\n"
        "  components: [ { id, name, type, file_path, … } ],\n"
        "  context_level: { entities, relationships },\n"
        "  relationships: { … }\n"
        "}\n"
        "```\n\n"
        "Returns an empty skeleton only if both the bundled demo and runtime data are unavailable."
    ),
    responses={
        200: {"description": "C4 architecture model (may be empty skeleton)"},
        500: {"description": "Failed to load architecture data"},
    },
)
async def get_code_architecture(task_id: Optional[str] = Query(default=None)):
    """
    Get the active C4 architecture payload.

    When task_id is provided, returns that specific extraction.
    Otherwise: in-memory runtime extraction → latest JSON on disk → bundled demo.
    """
    try:
        if task_id:
            if not re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", task_id):
                raise HTTPException(status_code=404, detail="Extraction not found")
            api_root = Path(__file__).resolve().parents[4]
            json_path = api_root / "sources" / "data" / "c4_extractions" / f"{task_id}.json"
            if not json_path.exists():
                raise HTTPException(status_code=404, detail=f"Extraction {task_id} not found")
            with open(json_path, "r", encoding="utf-8") as f:
                return json.load(f)

        c4_data = _load_latest_runtime_c4()
        if not c4_data:
            c4_data = _load_latest_c4_from_json()
        if not c4_data:
            c4_data = _load_default_c4_from_json()

        if not c4_data:
            # Return empty structure if no data
            return {
                "c4_model_version": "1.0",
                "system_context": {
                    "name": "No Architecture Data",
                    "purpose": "No repository has been extracted yet",
                    "c4_level": "L1:Context",
                    "business_domain": "Unknown",
                    "owner_team": "Unassigned",
                    "criticality": "Unknown",
                    "languages": [],
                    "frameworks": [],
                    "external_dependencies": [],
                },
                "containers": [],
                "components": [],
                "relationships": {},
                "metadata": {
                    "extraction_mode": "json_file",
                    "total_systems": 0,
                },
            }

        # Return the loaded data directly
        return c4_data

    except (OSError, ValueError) as exc:
        raise HTTPException(
            status_code=500, detail="Could not read architecture map"
        ) from exc


@router.post(
    "/describe/node",
    summary="Generate an LLM description for a C4 node",
    description=(
        "Calls the configured LLM to produce a 1-2 sentence description of a C4 node. "
        "Falls back to a heuristic description when no LLM is available."
    ),
    responses={
        200: {"description": "Description generated (field `source`: llm | heuristic)"},
    },
)
async def describe_node(request: NodeDescribeRequest):
    """Generate a short description for a C4 node."""
    llm_manager = get_llm_manager()
    prompt = _build_node_prompt(request)

    if llm_manager:
        response = llm_manager.generate_text(prompt, max_tokens=120, temperature=0.3)
        if response:
            return {"description": response.strip(), "source": "llm"}

    name = request.name or "This node"
    node_type = request.type or "component"
    file_hint = f" in {request.file}" if request.file else ""
    container_type = None
    if request.container_meta and isinstance(request.container_meta, dict):
        container_type = request.container_meta.get("container_type")

    description = f"{name} is a {container_type or node_type} within the system{file_hint}."
    return {"description": description, "source": "heuristic"}


@router.post(
    "/describe/edge",
    summary="Generate an LLM description for a C4 edge",
    description=(
        "Calls the configured LLM to produce a 1-sentence description of a C4 relationship. "
        "Falls back to a heuristic description when no LLM is available."
    ),
    responses={
        200: {"description": "Description generated (field `source`: llm | heuristic)"},
    },
)
async def describe_edge(request: EdgeDescribeRequest):
    """Generate a short description for a C4 edge."""
    llm_manager = get_llm_manager()
    prompt = _build_edge_prompt(request)

    if llm_manager:
        response = llm_manager.generate_text(prompt, max_tokens=80, temperature=0.3)
        if response:
            return {"description": response.strip(), "source": "llm"}

    source = request.source or "Source"
    target = request.target or "Target"
    rel = request.relationship_type or "interaction"
    protocol = request.protocol or request.label
    protocol_text = f" over {protocol}" if protocol else ""
    description = f"{source} {rel} {target}{protocol_text}."
    return {"description": description, "source": "heuristic"}


@router.post(
    "/chat/context",
    summary="Chat with the current architecture context",
    description=(
        "Uses the current architecture summary, current viewer selection, and recent "
        "chat turns to answer a question about the diagram. Falls back to a deterministic "
        "response when no LLM is configured."
    ),
    responses={
        200: {"description": "Architecture chat response (`source`: llm | heuristic)"},
    },
)
async def chat_with_architecture_context(request: ArchitectureChatRequest):
    """Answer a chat question using the current viewer context."""
    if request.stream:
        return StreamingResponse(
            _stream_architecture_chat_response(request),
            media_type="application/x-ndjson",
        )

    prompt = _build_architecture_chat_prompt(request)
    llm_manager = None if request.prefer_heuristic else get_llm_manager()

    if llm_manager:
        try:
            response = llm_manager.generate_text(
                prompt,
                max_tokens=ARCHITECTURE_CHAT_MAX_TOKENS,
                temperature=0.2,
                use_cache=False,
            )
            if response:
                return {"message": response.strip(), "source": "llm"}
        except Exception as exc:  # pragma: no cover - defensive fallback
            logger.warning("Architecture chat LLM call failed: %s", exc)

    return {
        "message": _build_architecture_chat_fallback(request),
        "source": "heuristic",
    }


@router.post(
    "/debug/neo4j/query",
    summary="Debug endpoint: query Neo4j directly",
    description="Only for testing. Allows direct Neo4j Cypher queries.",
    responses={
        200: {"description": "Neo4j query results"},
        500: {"description": "Neo4j query failed"},
    },
)
def debug_neo4j_query(body: dict):
    """Debug endpoint: query Neo4j directly. Only for testing."""
    from app.infrastructure.graph.neo4j_client import Neo4jClient
    client = Neo4jClient.from_config()
    result = client.query(body["cypher"], body.get("params", {}))
    client.close()
    return result
