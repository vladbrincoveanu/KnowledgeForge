import { publicRepo, type BrowserMap } from './map';

interface Scan {
  id: string;
  repo: string;
  url: string;
  at: string;
  map: BrowserMap;
}
const storageKey = 'kf.maps.1';
const readSession = (): Scan[] => {
  try {
    return JSON.parse(sessionStorage.getItem(storageKey) || '[]');
  } catch {
    return [];
  }
};
let scans: Scan[] | undefined;
const current = () => (scans ??= readSession());

function save(next: Scan[]) {
  scans = next;
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    try {
      sessionStorage.removeItem(storageKey);
    } catch {
      /* Memory-only tab. */
    }
  }
}

export function forgetMaps() {
  save([]);
}
export function getMap(id?: string) {
  const match = id ? current().find((s) => s.id === id) : current()[0];
  if (!match) throw Error('Choose a project in Workspace to build a map.');
  return structuredClone(match.map);
}
export function listMaps() {
  return current().map(({ map, id, repo, at, url }) => ({
    task_id: id,
    repo_name: repo,
    system_name: map.system_context.name,
    completed_at: at,
    container_names: map.containers.map((item) => item.name),
    external_system_names: [],
    containers_count: map.containers.length,
    components_count: map.components.length,
    url: url ?? repo,
    summary: map.metadata.scan_summary,
  }));
}
export function saveMapFile(id: string) {
  const map = getMap(id);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(map, null, 2)], { type: 'application/json' }),
  );
  a.download = map.system_context.name.replace(/[^\w.-]/g, '-') + '-c4.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export async function scanInTab(
  url: string,
  archive: Blob | undefined,
  signal: AbortSignal,
  progress: (value: number, message?: string) => void,
) {
  const repo = archive ? url.slice(0, -1) : publicRepo(url);
  if (!repo) throw Error('Enter a public GitHub repository URL.');
  if (!archive) {
    const res = await fetch('/api/github?repo=' + encodeURIComponent(repo), {
      signal,
      credentials: 'omit',
    });
    if (res.ok) archive = await res.blob();
    else if (res.status !== 413 && res.status !== 502 && res.status !== 504) {
      const body = await res.json().catch(() => ({}));
      throw Error(
        body.message || 'GitHub is unavailable. Try a local project folder.',
      );
    }
  }
  signal.throwIfAborted();
  progress(
    0.12,
    archive ? 'Analyzing source files…' : 'Indexing the GitHub project…',
  );
  const worker = new Worker(new URL('./scan.worker.ts', import.meta.url), {
    type: 'module',
  });
  let timer: number | undefined;
  try {
    const map = await new Promise<BrowserMap>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      });
      timer = window.setTimeout(
        () => reject(Error('Scan took too long. Select a smaller folder.')),
        90000,
      );
      worker.onmessage = ({ data }) => {
        if (data.error) reject(Error(data.error));
        else if (data.map) resolve(data.map);
        else progress(0.12 + data.progress * 0.86, data.message);
      };
      worker.onerror = () =>
        reject(
          Error('The scanner could not start. Reload the page and retry.'),
        );
      worker.postMessage({ archive, repo });
    });
    signal.throwIfAborted();
    const id = crypto.randomUUID();
    save([
      { id, repo, url, map, at: new Date().toISOString() },
      ...current().filter((scan) => scan.repo !== repo),
    ]);
    return { map, id };
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
