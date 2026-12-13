import { Link } from "react-router-dom";
import React, { useState } from "react";
import {
  Github,
  Folder,
  X,
  Play,
  Trash2,
  CheckCircle,
  AlertCircle,
  Clock,
  Loader,
  Package,
  Layers,
  Download,
  RotateCcw,
} from "lucide-react";
import { useRepos, RepoStatus } from "../RepoProvider/RepoProvider";
import { hosted } from "@/workspace/map";
import { saveMapFile } from "@/workspace/session";
import "./RepoExplorer.scss";

interface RepoExplorerProps {
  onExtractionStarted?: (
    taskId: string,
    file: { name: string; type: string; size: number },
  ) => void;
}

const statusConfig: Record<
  RepoStatus,
  { icon: JSX.Element; color: string; label: string }
> = {
  idle: { icon: <Clock size={14} />, color: "#6c757d", label: "Ready" },
  pending: { icon: <Clock size={14} />, color: "#8a5906", label: "Queued" },
  scanning: {
    icon: <Loader size={14} className="spin" />,
    color: "#2456d6",
    label: "Scanning",
  },
  completed: {
    icon: <CheckCircle size={14} />,
    color: "#137346",
    label: "Done",
  },
  failed: {
    icon: <AlertCircle size={14} />,
    color: "#dc3545",
    label: "Failed",
  },
  zipping: {
    icon: <Loader size={14} className="spin" />,
    color: "#2456d6",
    label: "Zipping",
  },
  uploading: {
    icon: <Loader size={14} className="spin" />,
    color: "#2456d6",
    label: "Uploading",
  },
};

const RepoExplorer: React.FC<RepoExplorerProps> = ({ onExtractionStarted }) => {
  const {
    repos,
    isExtracting,
    removeRepo,
    clearAll,
    cancelScan,
    startExtraction,
    addRepo,
  } = useRepos();
  const [appendMode, setAppendMode] = useState(false);
  const [isUrlDragging, setIsUrlDragging] = useState(false);

  const idleCount = repos.filter(
    (r) => r.status === "idle" || r.status === "failed",
  ).length;

  const extractAll = async () => {
    const idleRepos = repos.filter(
      (r) => r.status === "idle" || r.status === "failed",
    );
    let append = appendMode;
    for (const repo of idleRepos) {
      const taskId = await startExtraction(repo.url, append);
      if (taskId) append = true;
      if (taskId && onExtractionStarted) {
        onExtractionStarted(taskId, {
          name: repo.url,
          type: repo.archive ? "zip" : "github",
          size: repo.archive?.size ?? 0,
        });
      }
    }
  };

  const handleUrlDragOver = (e: React.DragEvent) => {
    // Only react if a URL/text payload is being dragged, not files
    if (e.dataTransfer.types.includes("text/plain")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setIsUrlDragging(true);
    }
  };

  const handleUrlDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) setIsUrlDragging(false);
  };

  const tryParseHttpUrl = (token: string): URL | null => {
    try {
      const url = new URL(token);
      return url.protocol === "https:" || url.protocol === "http:" ? url : null;
    } catch {
      return null;
    }
  };

  const handleUrlDrop = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes("text/plain")) return;
    e.preventDefault();
    setIsUrlDragging(false);
    const text = e.dataTransfer.getData("text/plain").trim();
    if (!text) return;
    let added = 0;
    let lastError = "";
    for (const token of text.split(/\s+/)) {
      const url = tryParseHttpUrl(token);
      if (!url) continue;
      const result = addRepo(url.toString());
      if (result.ok) added += 1;
      else lastError = result.error;
    }
    if (added === 0 && lastError) {
      // Surface only the last validation error; the drop event has no
      // native channel for it.
      // eslint-disable-next-line no-console
      console.warn("Drop ignored:", lastError);
    }
  };

  return (
    <div
      className={`repo-explorer${isUrlDragging ? " repo-explorer--url-drop" : ""}`}
      onDragOver={handleUrlDragOver}
      onDragLeave={handleUrlDragLeave}
      onDrop={handleUrlDrop}
    >
      {repos.length > 0 && (
        <div className="repo-list">
          {repos.map((repo) => {
            const cfg = statusConfig[repo.status];
            return (
              <div
                key={repo.url}
                className={`repo-item repo-item--${repo.status}`}
                data-testid="repo-row"
              >
                <div className="repo-item__left">
                  {repo.url.endsWith("/") ? (
                    <Folder size={16} className="repo-item__icon" />
                  ) : (
                    <Github size={16} className="repo-item__icon" />
                  )}
                  <div className="repo-item__info">
                    {hosted && repo.status === "completed" && repo.taskId ? (
                      <Link
                        className="repo-item__map"
                        to="/code-architecture"
                        state={{ project: repo.taskId }}
                      >
                        {repo.url
                          .replace(/^https:\/\/github\.com\//, "")
                          .replace(/\/$/, "")}
                      </Link>
                    ) : (
                      <span className="repo-item__url">
                        {repo.url.replace(/\/$/, "")}
                      </span>
                    )}
                    <span className="repo-item__message">{repo.message}</span>
                    {(repo.status === "pending" ||
                      repo.status === "scanning" ||
                      repo.status === "zipping" ||
                      repo.status === "uploading") && (
                      <div className="repo-item__progress">
                        {repo.status === "pending" ? (
                          <div className="repo-item__progress-fill repo-item__progress-fill--indeterminate" />
                        ) : (
                          <div
                            className="repo-item__progress-fill"
                            style={{
                              width: `${Math.round(repo.progress * 100)}%`,
                            }}
                          />
                        )}
                      </div>
                    )}
                    {repo.status === "completed" && (
                      <div className="repo-item__stats">
                        <span>
                          <Package size={12} /> {repo.containersCount} container
                          {repo.containersCount === 1 ? "" : "s"}
                        </span>
                        <span>
                          <Layers size={12} /> {repo.componentsCount} component
                          {repo.componentsCount === 1 ? "" : "s"}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
                <div className="repo-item__right">
                  <span
                    className="repo-item__status"
                    style={{ color: cfg.color }}
                  >
                    {cfg.icon}
                    {cfg.label}
                  </span>
                  {hosted && repo.status === "scanning" && (
                    <button
                      className="btn-remove"
                      onClick={() => cancelScan?.(repo.url)}
                      title="Cancel scan"
                      aria-label="Cancel scan"
                    >
                      <X size={15} />
                    </button>
                  )}
                  {hosted && repo.status === "completed" && repo.taskId && (
                    <button
                      className="btn-rerun"
                      title="Download C4 JSON for MCP"
                      aria-label="Download C4 JSON for MCP"
                      onClick={() => saveMapFile(repo.taskId!)}
                    >
                      <Download size={15} />
                    </button>
                  )}
                  {repo.status === "completed" &&
                    (!hosted ||
                      repo.archive ||
                      repo.url.startsWith("https://")) && (
                      <button
                        className={hosted ? "btn-rescan" : "btn-rerun"}
                        onClick={() => startExtraction(repo.url, appendMode)}
                        title="Re-extract"
                        disabled={isExtracting}
                      >
                        <RotateCcw size={14} />
                        {hosted && "Rescan"}
                      </button>
                    )}
                  {(repo.status === "idle" || repo.status === "failed") && (
                    <button
                      className="btn-remove"
                      onClick={() => removeRepo(repo.url)}
                      title="Remove"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {repos.length === 0 && (
        <div className="empty-state">
          <Github size={48} className="empty-state__icon" />
          <p>No repositories queued</p>
          <p className="empty-state__hint">
            Add a repository or drop its URL here to prepare it for extraction.
          </p>
        </div>
      )}

      {repos.length > 0 && (
        <div className="repo-actions">
          {!hosted && repos.some((repo) => !repo.archive) && (
            <label className="append-toggle">
              <input
                type="checkbox"
                checked={appendMode}
                onChange={(e) => setAppendMode(e.target.checked)}
              />
              Add to existing graph data
            </label>
          )}
          {!hosted && repos.some((repo) => repo.archive) && (
            <small>Local archives are added to the existing graph.</small>
          )}
          {(!hosted || idleCount > 0 || isExtracting) && (
            <button
              className="btn-extract"
              onClick={extractAll}
              disabled={idleCount === 0 || (hosted && isExtracting)}
            >
              {isExtracting && idleCount === 0 ? (
                <>
                  <Loader size={16} className="spin" /> Extracting...
                </>
              ) : (
                <>
                  <Play size={16} /> Extract{" "}
                  {idleCount > 0
                    ? `${idleCount} Repo${idleCount > 1 ? "s" : ""}`
                    : "All"}
                </>
              )}
            </button>
          )}
          <button
            className="btn-clear-repos"
            onClick={clearAll}
            disabled={isExtracting}
          >
            <Trash2 size={16} />
            Clear All
          </button>
        </div>
      )}
    </div>
  );
};

export default RepoExplorer;
