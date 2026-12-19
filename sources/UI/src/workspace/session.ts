import { publicSource, type BrowserMap } from './map';

interface Scan {
  id: string;
  repo: string;
  url: string;
  at: string;
  map: BrowserMap;
}
const storageKey = 'kf.maps.1';
function validScan(value: unknown): value is Scan {
  const entry = value as Partial<Scan> | null;
  const map = entry?.map;
  const system = map?.system_context;
  const links = map?.relationships;
  return (
    typeof entry?.id === 'string' &&
    typeof entry.repo === 'string' &&
    typeof system?.name === 'string' &&
    typeof map?.metadata?.scan_summary === 'string' &&
    [
      map?.containers,
      map?.components,
      system.languages,
      system.external_dependencies,
      system.actors ?? [],
    ].every(
      (list) =>
        Array.isArray(list) &&
        list.every((item) => item && typeof item === 'object'),
    ) &&
    [links?.context, links?.containers, links?.components].every(
      (list) =>
        Array.isArray(list) &&
        list.every(
          (l) => typeof l?.from === 'string' && typeof l?.to === 'string',
        ),
    )
  );
}
const readSession = (): Scan[] => {
  try {
    const saved: unknown = JSON.parse(
      sessionStorage.getItem(storageKey) || '[]',
    );
    return Array.isArray(saved) ? saved.filter(validScan) : [];
  } catch {
    return [];
  }
};
let scans: Scan[] | undefined;
const current = () => (scans ??= readSession());

function save(next: Scan[]) {
  scans = next;
  try {
    if (next.length) sessionStorage.setItem(storageKey, JSON.stringify(next));
    else sessionStorage.removeItem(storageKey);
    return true;
  } catch {
    // A failed write must leave previously saved maps available on reload.
    return false;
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
    repo_name: publicSource(url ?? '')?.revision
      ? repo + ' @ ' + map.metadata.coverage?.revision?.slice(0, 8)
      : repo,
    system_name: map.system_context.name,
    completed_at: at,
    container_names: map.containers.map((item) => item.name),
    external_system_names: map.system_context.external_dependencies.map(
      (item) => item.name,
    ),
    containers_count: map.containers.length,
    components_count: map.components.length,
    url: url ?? repo,
    summary:
      map.metadata.coverage?.indexed_symbols !== undefined
        ? map.metadata.scan_summary
        : 'Previous scan · Rescan for updated coverage',
  }));
}
export function saveMapFile(id: string) {
  const map = getMap(id);
  downloadFile(
    map.system_context.name + '-c4.json',
    JSON.stringify(map, null, 2),
    'application/json',
  );
}
export function downloadFile(name: string, data: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name.replace(/[^\w.-]/g, '-');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export async function scanInTab(
  url: string,
  archive: Blob | undefined,
  signal: AbortSignal,
  progress: (value: number, message?: string) => void,
) {
  const { repo, revision } = archive
    ? { repo: url.slice(0, -1), revision: undefined }
    : (publicSource(url) ?? {});
  if (!repo) throw Error('Enter a public GitHub repository URL.');
  if (!archive) {
    const query = new URLSearchParams({ repo });
    if (revision) query.set('revision', revision);
    const res = await fetch('/api/github?' + query, {
      signal,
      credentials: 'omit',
    });
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => ({}));
      throw Error(
        body.message || 'GitHub is unavailable. Try a local project folder.',
      );
    }
    const chunks: BlobPart[] = [];
    let bytes = 0;
    const reader = res.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        const old = bytes;
        bytes += value.length;
        if (old >> 20 !== bytes >> 20)
          progress(
            0.04 + Math.min(bytes / (150 * 1024 ** 2), 1) * 0.12,
            'Downloading archive · ' + (bytes >> 20) + ' MB',
          );
      }
    } catch {
      signal.throwIfAborted();
      throw Error(
        'Download interrupted or archive exceeds 150 MB. Retry or choose a local folder.',
      );
    }
    archive = new Blob(chunks);
  }
  signal.throwIfAborted();
  progress(0.16, 'Indexing the archive…');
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
        300000,
      );
      worker.onmessage = ({ data }) => {
        if (data.error) reject(Error(data.error));
        else if (data.map) resolve(data.map);
        else progress(0.16 + data.progress * 0.83, data.message);
      };
      worker.onerror = () =>
        reject(
          Error('The scanner could not start. Reload the page and retry.'),
        );
      worker.postMessage({ archive, repo });
    });
    signal.throwIfAborted();
    if (revision && map.metadata.coverage?.revision !== revision)
      throw Error(
        'The downloaded archive could not be verified against the requested commit. Retry the scan.',
      );
    const id = crypto.randomUUID();
    const saved = save([
      { id, repo, url, map, at: new Date().toISOString() },
      ...current().filter((scan) => scan.url !== url),
    ]);
    return { map, id, saved };
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
