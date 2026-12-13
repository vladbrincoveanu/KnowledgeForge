import {
  compose,
  fileLimit,
  includePath,
  manifests,
  scanLimit,
} from './sourceFiles';
import { publicRepo } from './map';

interface Entry {
  path: string;
  type: string;
  mode: string;
  size: number;
}
export interface TreeCoverage {
  revision: string;
  tree_truncated: boolean;
  eligible_sources: number;
  read_failures: number;
  omitted_manifests: number;
}

const limit = 128;
const parallelism = 6;
const byPath = (a: Entry, b: Entry) =>
  a.path.length - b.path.length || a.path.localeCompare(b.path);
function priority({ path }: Entry) {
  const filename = path.split('/').pop()!;
  if (
    /^(main|index|app|server|routes?|urls|router|worker|wsgi|asgi|startup|program|bootstrap|service)\./i.test(
      filename,
    )
  )
    return 0;
  if (
    /(?:migrations|generated|snapshots|examples|scripts|types|locales|__mocks__)\//i.test(
      path,
    ) ||
    /^(__init__|setup|config|constants|types)\./i.test(filename)
  )
    return 3;
  return /(?:src|app|api|services|cmd|controllers|handlers|tasks)\//i.test(path)
    ? 1
    : 2;
}

// Distribute slots among packages, then favor larger packages. A flat lexical
// prefix of a monorepo would miss entire applications near the end of the tree.
export function selectSources(tree: Entry[]) {
  const code: Entry[] = [],
    configs: Entry[] = [],
    markers: Entry[] = [];
  for (const entry of tree) {
    if (
      entry.type !== 'blob' ||
      !['100644', '100755'].includes(entry.mode) ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < 0 ||
      /(^\/|\\|(^|\/)(?:\.{1,2}|__proto__)(\/|$))/.test(entry.path) ||
      !includePath(entry.path)
    )
      continue;
    const base = entry.path.split('/').pop()!;
    if (manifests.has(base)) markers.push(entry);
    else if (compose.test(base)) configs.push(entry);
    else if (entry.size) code.push(entry);
  }
  const roots = new Set(
    markers.map((m) => m.path.slice(0, m.path.lastIndexOf('/') + 1)),
  );
  const groups = new Map<string, Entry[]>();
  for (const file of code) {
    if (file.size > fileLimit) continue;
    const parts = file.path.split('/');
    parts.pop();
    while (parts.length && !roots.has(parts.join('/') + '/')) parts.pop();
    const key = parts.join('/') || file.path.split('/').slice(0, -1)[0] || '';
    const group = groups.get(key) ?? [];
    group.push(file);
    groups.set(key, group);
  }
  const buckets = [...groups.values()].map((files) => ({
    files: files.sort((a, b) => priority(a) - priority(b) || byPath(a, b)),
    index: 0,
  }));
  const download: Entry[] = [];
  let bytes = 0;
  for (const config of configs.sort(byPath).slice(0, 8)) {
    if (config.size <= fileLimit) {
      download.push(config);
      bytes += config.size;
    }
  }
  const configCount = download.length;
  while (download.length - configCount < limit) {
    let next;
    for (const group of buckets) {
      if (group.index >= group.files.length) continue;
      if (
        !next ||
        group.index / Math.sqrt(group.files.length) <
          next.index / Math.sqrt(next.files.length)
      )
        next = group;
    }
    if (!next) break;
    const file = next.files[next.index++];
    if (bytes + file.size > scanLimit) continue;
    bytes += file.size;
    download.push(file);
  }
  // The parser uses only manifest paths for runtime detection.
  const selected = markers
    .sort(byPath)
    .slice(0, 48)
    .map((m) => m.path);
  return {
    download,
    manifests: selected,
    eligible: code.length,
    omitted: markers.length - selected.length + configs.length - configCount,
  };
}

const options = {
  credentials: 'omit',
  referrerPolicy: 'no-referrer',
  redirect: 'error',
} as const;

export async function loadGitHubTree(
  repo: string,
  progress: (value: number, message: string) => void,
) {
  if (publicRepo('https://github.com/' + repo) !== repo)
    throw Error('Choose a public GitHub repository.');
  progress(0, 'Indexing the GitHub project…');
  const response = await fetch(
    'https://api.github.com/repos/' + repo + '/git/trees/HEAD?recursive=1',
    {
      ...options,
      signal: AbortSignal.timeout(20000),
    },
  ).catch(() => null);
  if (response?.status === 403 || response?.status === 429)
    throw Error(
      'GitHub rate limit reached. Retry later or scan a local project folder.',
    );
  if (!response?.ok)
    throw Error(
      'Could not read the public GitHub file list. Retry or select a local folder.',
    );
  const { tree, sha, truncated } = await response.json();
  if (!Array.isArray(tree) || !/^[a-f0-9]{40}$/.test(sha))
    throw Error('Could not read the GitHub revision.');
  const plan = selectSources(tree);
  const files: Record<string, Uint8Array> = Object.create(null);
  for (const path of plan.manifests) files[path] = new Uint8Array();
  const results: (Uint8Array | undefined)[] = [];
  const budget = AbortSignal.timeout(45000);
  let cursor = 0,
    complete = 0,
    rateLimited = false;
  async function readFiles() {
    while (cursor < plan.download.length && !budget.aborted && !rateLimited) {
      const index = cursor++;
      const { path, size } = plan.download[index];
      const url =
        'https://raw.githubusercontent.com/' +
        repo +
        '/' +
        sha +
        '/' +
        path.split('/').map(encodeURIComponent).join('/');
      try {
        const res = await fetch(url, {
          ...options,
          signal: AbortSignal.any([budget, AbortSignal.timeout(9000)]),
        });
        if (res.status === 429 || res.status === 403) rateLimited = true;
        if (!res.ok) continue;
        const data = new Uint8Array(await res.arrayBuffer());
        if (data.length === size) results[index] = data;
      } catch {
        // Count missing files separately and keep the rest of the map usable.
      } finally {
        complete++;
        progress(
          0.1 + (0.9 * complete) / plan.download.length,
          'Reading project files · ' + complete + ' of ' + plan.download.length,
        );
      }
    }
  }
  await Promise.all(Array.from({ length: parallelism }, readFiles));
  let loaded = 0,
    failures = 0;
  plan.download.forEach(({ path }, index) => {
    const bytes = results[index];
    if (!bytes) {
      failures++;
      return;
    }
    files[path] = bytes;
    if (!compose.test(path.split('/').pop()!)) loaded++;
  });
  if (!loaded && plan.eligible) {
    if (rateLimited)
      throw Error(
        'GitHub rate limit reached. Retry later or scan a local project folder.',
      );
    throw Error(
      'Could not read source files for this revision. Try a smaller local project folder.',
    );
  }
  const coverage: TreeCoverage = {
    revision: sha,
    tree_truncated: Boolean(truncated),
    eligible_sources: plan.eligible,
    read_failures: failures,
    omitted_manifests: plan.omitted,
  };
  return { files, trim: 0, skipped: plan.eligible - loaded, coverage };
}
