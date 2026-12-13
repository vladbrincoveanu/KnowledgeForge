import React, { useRef, useState, useCallback } from "react";
import { Upload } from "lucide-react";
import { zip } from "fflate";

const EXCLUDED_DIRS = new Set([
  "node_modules",
  ".git",
  ".cache",
  "__pycache__",
  "dist",
  "build",
  ".next",
  "target",
  "vendor",
  ".venv",
  "coverage",
]);

const LARGE_ZIP_BYTES = 150 * 1024 * 1024;

function isExcluded(relativePath: string): boolean {
  const parts = relativePath.split("/");
  return parts.some(
    (part) => EXCLUDED_DIRS.has(part) || /^\.env(?:\.|$)/.test(part),
  );
}

// A dropped directory is an entry, whereas the folder picker already supplies a flat FileList.
async function readDirectory(
  directory: FileSystemDirectoryEntry,
): Promise<File[]> {
  const reader = directory.createReader();
  const files: File[] = [];
  while (true) {
    const entries = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (!entries.length) return files;
    for (const entry of entries) {
      if (isExcluded(entry.fullPath)) continue;
      if (entry.isDirectory)
        files.push(...(await readDirectory(entry as FileSystemDirectoryEntry)));
      else {
        const file = await new Promise<File>((resolve, reject) =>
          (entry as FileSystemFileEntry).file(resolve, reject),
        );
        Object.defineProperty(file, "webkitRelativePath", {
          value: entry.fullPath.slice(1),
        });
        files.push(file);
      }
    }
  }
}

export interface FolderDropZoneProps {
  onZipReady: (blob: Blob, name: string, sizeBytes: number) => void;
  onProgress: (
    phase: "zipping" | "uploading" | "warning",
    value: number,
  ) => void;
  onError: (msg: string) => void;
}

const FolderDropZone: React.FC<FolderDropZoneProps> = ({
  onZipReady,
  onProgress,
  onError,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const processFiles = useCallback(
    async (fileList: File[]) => {
      if (fileList.length === 0) {
        onError("No files found in the selected folder.");
        return;
      }

      if (
        fileList.length === 1 &&
        (fileList[0].name.endsWith(".zip") ||
          fileList[0].type === "application/zip")
      ) {
        const zipFile = fileList[0];
        const name = zipFile.name.replace(/\.zip$/i, "");
        onZipReady(zipFile, name, zipFile.size);
        return;
      }

      const kept = fileList.filter(
        (f) => !isExcluded(f.webkitRelativePath || f.name),
      );

      if (kept.length === 0) {
        onError("No files found after excluding build artifacts.");
        return;
      }

      const firstPath = kept[0].webkitRelativePath || kept[0].name;
      const folderName = firstPath.split("/")[0] || "project";

      const entries: Record<string, Uint8Array> = {};
      let loaded = 0;

      const readFileAsUint8Array = (file: File): Promise<Uint8Array> =>
        new Promise((resolve, reject) => {
          // Prefer arrayBuffer when available (modern browsers); fall back to
          // FileReader for environments (e.g. jsdom) that don't implement it.
          if (typeof file.arrayBuffer === "function") {
            file
              .arrayBuffer()
              .then((buf) => resolve(new Uint8Array(buf)))
              .catch(reject);
          } else {
            const reader = new FileReader();
            reader.onload = () =>
              resolve(new Uint8Array(reader.result as ArrayBuffer));
            reader.onerror = () => reject(reader.error);
            reader.readAsArrayBuffer(file);
          }
        });

      for (const file of kept) {
        // The API uses a single enclosing folder as the repository identity.
        const relativePath = file.webkitRelativePath || file.name;
        if (!relativePath) continue;

        const data = await readFileAsUint8Array(file);
        entries[relativePath] = data;
        loaded += 1;
        onProgress("zipping", Math.round((loaded / kept.length) * 100));
      }

      zip(entries, { level: 1 }, (err, data) => {
        if (err) {
          onError(`Zip failed: ${err.message}`);
          return;
        }
        const blob = new Blob([data], { type: "application/zip" });
        if (data.byteLength > LARGE_ZIP_BYTES) {
          onProgress("warning", data.byteLength);
        }
        onZipReady(blob, folderName, data.byteLength);
      });
    },
    [onZipReady, onProgress, onError],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setIsDragging(false);
      const entries = Array.from(e.dataTransfer.items ?? []).map((item) =>
        item.webkitGetAsEntry?.(),
      );
      if (entries.length === 1 && entries[0]?.isDirectory) {
        readDirectory(entries[0] as FileSystemDirectoryEntry)
          .then(processFiles)
          .catch(() =>
            onError(
              "Could not read the folder. Select it with the file picker.",
            ),
          );
        return;
      }
      processFiles(Array.from(e.dataTransfer.files)).catch(() =>
        onError("Could not read the selected files."),
      );
    },
    [processFiles, onError],
  );

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      processFiles(files).catch(() =>
        onError("Could not read the selected files."),
      );
      // Reset so same folder can be re-selected
      e.target.value = "";
    },
    [processFiles, onError],
  );

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  return (
    <div
      role="region"
      aria-label="Drop project folder here"
      className={`folder-drop-zone ${isDragging ? "folder-drop-zone--active" : ""}`}
      onDragOver={handleDragOver}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      onClick={(event) => {
        if (event.target !== zipInputRef.current) inputRef.current?.click();
      }}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
    >
      <input
        ref={inputRef}
        type="file"
        // @ts-expect-error webkitdirectory is non-standard
        webkitdirectory=""
        multiple
        style={{ display: "none" }}
        onChange={handleChange}
      />
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        style={{ display: "none" }}
        onChange={handleChange}
      />
      <Upload size={40} className="folder-drop-zone__icon" />
      <p className="folder-drop-zone__title">Drop your project folder here</p>
      <p className="folder-drop-zone__hint">
        or click to select folder &nbsp;·&nbsp;{" "}
        <button
          className="folder-drop-zone__zip-link"
          onClick={(e) => {
            e.stopPropagation();
            zipInputRef.current?.click();
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
          }}
        >
          browse for .zip
        </button>
      </p>
    </div>
  );
};

export default FolderDropZone;
