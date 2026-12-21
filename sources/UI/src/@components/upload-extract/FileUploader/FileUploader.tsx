import React, { useState, useCallback } from "react";
import { Github, Plus, Lock, Eye, EyeOff } from "lucide-react";
import { useRepos } from "../RepoProvider/RepoProvider";
import { hosted } from "@/workspace/map";
import "./FileUploader.scss";
import FolderDropZone from "./FolderDropZone";

// Hand-picked from GitHub's weekly trending pages. Scan each one before adding it.
const TRENDING_WEEK = "December 21, 2026";
const TRENDING = [
  "NousResearch/hermes-agent",
  "heygen-com/hyperframes",
  "langbot-app/LangBot",
  "superplanehq/superplane",
  "abhinavxd/libredesk",
];

interface FileUploaderProps {
  showNotification: (
    message: string,
    type: "success" | "error" | "info",
  ) => void;
}

const FileUploader: React.FC<FileUploaderProps> = ({ showNotification }) => {
  const [zipProgress, setZipProgress] = useState<number | null>(null);
  const [inputUrl, setInputUrl] = useState("");
  const [inputToken, setInputToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [activeTab, setActiveTab] = useState<"github" | "local">("github");
  const { addRepo, addArchive } = useRepos();

  const handleAdd = () => {
    const result = addRepo(inputUrl, inputToken);
    if (!result.ok) {
      showNotification(result.error, "error");
      return;
    }
    setInputUrl("");
    setInputToken("");
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") handleAdd();
  };

  const handleFolderZipReady = useCallback(
    (blob: Blob, name: string) => {
      setZipProgress(null);
      const result = addArchive(name, blob);
      if (!result.ok) {
        showNotification(result.error, "error");
        return;
      }
      showNotification(
        `Added ${name} to the queue. ${blob.size > 150 * 1024 * 1024 ? "This archive is over 150 MB. " : ""}Choose Extract to scan.`,
        "info",
      );
    },
    [addArchive, showNotification],
  );

  return (
    <div className="repo-extractor">
      <div className="repo-tabs" role="tablist" aria-label="Source type">
        <button
          role="tab"
          aria-selected={activeTab === "github"}
          className={`repo-tab ${activeTab === "github" ? "repo-tab--active" : ""}`}
          onClick={() => setActiveTab("github")}
        >
          GitHub URL
        </button>
        <button
          role="tab"
          aria-selected={activeTab === "local"}
          className={`repo-tab ${activeTab === "local" ? "repo-tab--active" : ""}`}
          onClick={() => setActiveTab("local")}
        >
          Local Folder
        </button>
      </div>

      {activeTab === "local" ? (
        <>
          <FolderDropZone
            onZipReady={handleFolderZipReady}
            onProgress={(phase, value) => {
              if (phase === "zipping") setZipProgress(value);
            }}
            onError={(msg) => {
              setZipProgress(null);
              showNotification(msg, "error");
            }}
          />
          {zipProgress !== null && (
            <p role="status">Preparing archive… {zipProgress}%</p>
          )}
        </>
      ) : (
        <div className="url-input-section">
          <label htmlFor="source-url">Repository URL</label>
          <div className="url-input-row">
            <div className="url-input-wrapper">
              <Github size={18} className="url-input-icon" />
              <input
                id="source-url"
                type="url"
                className="url-input"
                placeholder="https://github.com/owner/repo"
                value={inputUrl}
                onChange={(e) => setInputUrl(e.target.value)}
                onKeyDown={handleKeyDown}
              />
            </div>
            <button className="btn-add" onClick={handleAdd}>
              <Plus size={18} />
              Add
            </button>
          </div>
          {hosted ? (
            <div className="local-hint">
              <button
                className="work-link"
                type="button"
                onClick={() =>
                  setInputUrl("https://github.com/pallets/itsdangerous")
                }
              >
                Use an example repository
              </button>
              <p id="trending">Trending on GitHub, week of {TRENDING_WEEK}</p>
              <ul className="trending" aria-labelledby="trending">
                {TRENDING.map((repo) => (
                  <li key={repo}>
                    <button
                      className="work-link"
                      type="button"
                      onClick={() => setInputUrl("https://github.com/" + repo)}
                    >
                      {repo}
                    </button>
                  </li>
                ))}
              </ul>
              <p>
                Scan all supported source files in archives up to 150 MB.
                For private code, use Local Folder. Files stay in this tab.
              </p>
            </div>
          ) : (
            <>
              <label htmlFor="source-token">
                Access token <span>· Optional for public repositories</span>
              </label>
              <div className="token-input-row">
                <div className="url-input-wrapper token-input-wrapper">
                  <Lock size={16} className="url-input-icon token-icon" />
                  <input
                    id="source-token"
                    type={showToken ? "text" : "password"}
                    className="url-input token-input"
                    placeholder="Private repository token"
                    value={inputToken}
                    onChange={(e) => setInputToken(e.target.value)}
                    onKeyDown={handleKeyDown}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="btn-toggle-token"
                    onClick={() => setShowToken((v) => !v)}
                    aria-label={showToken ? "Hide token" : "Show token"}
                  >
                    {showToken ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default FileUploader;
