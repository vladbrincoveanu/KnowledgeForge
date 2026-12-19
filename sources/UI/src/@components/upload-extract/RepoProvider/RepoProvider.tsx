import { hosted, publicRepo } from "@/workspace/map";
import { scanInTab, listMaps, forgetMaps } from "@/workspace/session";
import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
} from "react";
import { codeArchitectureAPI, wsService } from "@/services/api";

export type RepoStatus =
  | "idle"
  | "pending"
  | "scanning"
  | "completed"
  | "failed"
  | "zipping"
  | "uploading";

export interface RepoEntry {
  url: string;
  token?: string;
  archive?: Blob;
  taskId?: string;
  status: RepoStatus;
  message: string;
  progress: number;
  containersCount: number;
  componentsCount: number;
  error?: string;
}

export interface RepoContextValue {
  repos: RepoEntry[];
  isExtracting: boolean;
  addRepo: (
    url: string,
    token?: string,
  ) => { ok: true } | { ok: false; error: string };
  addArchive: (
    name: string,
    archive: Blob,
  ) => { ok: true } | { ok: false; error: string };
  removeRepo: (url: string) => void;
  clearAll: () => void;
  cancelScan?: (url: string) => void;
  startExtraction: (url: string, append: boolean) => Promise<string | null>;
}

export const RepoContext = createContext<RepoContextValue | null>(null);

export const useRepos = (): RepoContextValue => {
  const ctx = useContext(RepoContext);
  if (!ctx) {
    throw new Error("useRepos must be used within <RepoProvider>");
  }
  return ctx;
};

const isValidGitUrl = (url: string): boolean => {
  try {
    const u = new URL(url);
    const segments = u.pathname.split("/").filter(Boolean).length;
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      u.hostname.includes(".") &&
      segments >= 2 &&
      (u.hostname !== "github.com" ||
        (publicRepo(url) !== null && (hosted || segments === 2)))
    );
  } catch {
    return false;
  }
};

const normalizeUrl = (raw: string): string =>
  raw
    .trim()
    .replace(/\.git\/?$/, "")
    .replace(/\/$/, "");

export const RepoProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const jobs = React.useRef(new Map<string, AbortController>());
  const [repos, setRepos] = useState<RepoEntry[]>(() =>
    hosted
      ? listMaps().map((item) => ({
          url: item.url,
          taskId: item.task_id,
          status: "completed",
          message: item.summary ?? "Saved in this tab",
          containersCount: item.containers_count,
          componentsCount: item.components_count,
          progress: 1,
        }))
      : [],
  );
  const cancelScan = (url: string) => jobs.current.get(url)?.abort();
  const isExtracting = repos.some((r) =>
    ["pending", "scanning", "uploading"].includes(r.status),
  );

  const addArchive: RepoContextValue["addArchive"] = (name, archive) => {
    const url = name + "/";
    if (repos.some((r) => r.url === url))
      return { ok: false, error: "This folder is already in the queue." };
    setRepos((prev) => [
      ...prev,
      {
        url,
        archive,
        status: "idle",
        message: "Ready to extract",
        progress: 0,
        containersCount: 0,
        componentsCount: 0,
      },
    ]);
    return { ok: true };
  };

  const addRepo: RepoContextValue["addRepo"] = (url, token) => {
    const trimmed = normalizeUrl(url);
    if (!trimmed) return { ok: false, error: "Please enter a repository URL." };
    if (hosted && !publicRepo(trimmed))
      return {
        ok: false,
        error:
          "Enter a public GitHub repository URL, optionally ending in /tree/ and a full commit SHA.",
      };
    if (!isValidGitUrl(trimmed)) {
      return {
        ok: false,
        error:
          "Enter a valid repository URL (e.g. https://github.com/owner/repo or https://gitlab.example.com/group/repo).",
      };
    }
    if (repos.some((r) => r.url === trimmed)) {
      return { ok: false, error: "This repository has already been added." };
    }
    const cleanToken = token?.trim();
    setRepos((prev) => [
      ...prev,
      {
        url: trimmed,
        token: cleanToken || undefined,
        status: "idle",
        message: "Ready to extract",
        progress: 0,
        containersCount: 0,
        componentsCount: 0,
      },
    ]);
    return { ok: true };
  };

  const removeRepo: RepoContextValue["removeRepo"] = (url) => {
    setRepos((prev) => prev.filter((r) => r.url !== url));
  };

  const clearAll: RepoContextValue["clearAll"] = () => {
    if (hosted) forgetMaps();
    setRepos([]);
  };

  const startExtraction: RepoContextValue["startExtraction"] = async (
    url,
    append,
  ) => {
    const repo = repos.find((r) => r.url === url);
    if (!repo) return null;
    if (hosted) {
      if (jobs.current.has(url)) return null;
      const controller = new AbortController();
      jobs.current.set(url, controller);
      const update = (patch: Partial<RepoEntry>) =>
        setRepos((prev) =>
          prev.map((r) => (r.url === url ? { ...r, ...patch } : r)),
        );
      update({
        status: "scanning",
        progress: 0.04,
        message: repo.archive
          ? "Reading local files…"
          : "Fetching public archive…",
      });
      try {
        const { id, map, saved } = await scanInTab(
          url,
          repo.archive,
          controller.signal,
          (progress, message = "Analyzing source files…") =>
            update({ message, progress }),
        );
        update({
          status: "completed",
          taskId: id,
          progress: 1,
          containersCount: map.containers.length,
          componentsCount: map.components.length,
          message: saved ? map.metadata.scan_summary : map.metadata.scan_summary + " · Storage full or unavailable. Download before reloading.",
        });
        return id;
      } catch (err) {
        if (controller.signal.aborted)
          update({ status: "idle", progress: 0, message: "Scan cancelled" });
        else
          update({
            status: "failed",
            message:
              err instanceof Error
                ? err.message
                : "Could not scan this project.",
          });
        return null;
      } finally {
        jobs.current.delete(url);
      }
    }

    setRepos((prev) =>
      prev.map((r) =>
        r.url === url
          ? {
              ...r,
              status: repo.archive ? "uploading" : "pending",
              taskId: undefined,
              message: repo.archive
                ? "Uploading archive…"
                : "Queuing extraction...",
              progress: 0,
            }
          : r,
      ),
    );

    try {
      const result = repo.archive
        ? await codeArchitectureAPI.uploadRepository(
            repo.url.slice(0, -1),
            repo.archive,
          )
        : await codeArchitectureAPI.extractFromGitHub(
            url,
            true,
            append,
            repo.token,
          );
      const taskId = result?.task_id;
      if (!taskId)
        throw new Error(
          "The extraction service is unavailable. Check your API connection.",
        );
      setRepos((prev) =>
        prev.map((r) =>
          r.url === url
            ? {
                ...r,
                taskId,
                status: "pending",
                message: "Extraction queued",
                progress: 0,
              }
            : r,
        ),
      );
      return taskId;
    } catch (err: any) {
      const detail = err?.response?.data?.detail;
      const msg =
        typeof detail === "string"
          ? detail
          : "Extraction failed. Check your API connection and try again.";
      setRepos((prev) =>
        prev.map((r) =>
          r.url === url ? { ...r, status: "failed", message: msg } : r,
        ),
      );
      return null;
    }
  };

  const updateTask = useCallback((data?: unknown) => {
    const event = data as Partial<
      Awaited<ReturnType<typeof codeArchitectureAPI.getExtractionStatus>>
    >;
    if (!event?.task_id || !event.status) return;
    const status = event.status === "running" ? "scanning" : event.status;
    if (!["pending", "scanning", "completed", "failed"].includes(status))
      return;
    setRepos((prev) =>
      prev.map((repo) => {
        if (
          repo.taskId !== event.task_id ||
          ["completed", "failed"].includes(repo.status)
        )
          return repo;
        return {
          ...repo,
          status,
          message: event.message ?? repo.message,
          progress: event.progress ?? repo.progress,
          containersCount: event.containers_count ?? repo.containersCount,
          componentsCount: event.components_count ?? repo.componentsCount,
        };
      }),
    );
  }, []);

  useEffect(() => {
    if (hosted) return;
    wsService.connect();
    wsService.on("message", updateTask);
    return () => {
      wsService.off("message", updateTask);
      wsService.disconnect();
    };
  }, [updateTask]);

  // A scan can finish between socket connections. Poll only while its task is active.
  const activeIds = repos
    .filter((r) => r.taskId && ["pending", "scanning"].includes(r.status))
    .map((r) => r.taskId)
    .join(",");
  useEffect(() => {
    if (hosted || !activeIds) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      await Promise.all(
        activeIds.split(",").map(async (id) => {
          try {
            const task = await codeArchitectureAPI.getExtractionStatus(id);
            if (!cancelled) updateTask(task);
          } catch {
            // A transient read failure does not determine the outcome of the scan.
          }
        }),
      );
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeIds, updateTask]);

  const value: RepoContextValue = {
    repos,
    isExtracting,
    addRepo,
    addArchive,
    removeRepo,
    clearAll,
    cancelScan,
    startExtraction,
  };

  return <RepoContext.Provider value={value}>{children}</RepoContext.Provider>;
};
