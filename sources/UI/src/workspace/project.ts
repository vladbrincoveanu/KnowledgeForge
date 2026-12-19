import { describeSystem, type Fact } from './evidence';
import {
  buildMap,
  type Coverage,
  type Unit,
  type Link,
  type SymbolInfo,
  type Module,
} from './map';

export interface Source {
  path: string;
  language: string;
  imports: { id: string; line: number; fallback?: string }[];
  symbols: SymbolInfo[];
}
export const technology = (language: string) =>
  (
    ({
      javascript: 'JavaScript',
      typescript: 'TypeScript',
      tsx: 'TypeScript',
      python: 'Python',
      go: 'Go',
      java: 'Java',
      php: 'PHP',
      rust: 'Rust',
      ruby: 'Ruby',
      cpp: 'C++',
      'c-sharp': 'C#',
    }) as Record<string, string>
  )[language] || language;
const baseName = (path: string) => path.split('/').pop()!;
const noExt = (path: string) => path.replace(/\.[^/.]+$/, '');
const directory = (path: string) => path.split('/').slice(0, -1).join('/');
const clients = new Map(
  Object.entries({
    redis: 'Redis',
    ioredis: 'Redis',
    'redis-py': 'Redis',
    psycopg: 'PostgreSQL',
    psycopg2: 'PostgreSQL',
    pg: 'PostgreSQL',
    asyncpg: 'PostgreSQL',
    confluent_kafka: 'Kafka',
    kafka: 'Kafka',
    kafkajs: 'Kafka',
    aiokafka: 'Kafka',
    clickhouse_driver: 'ClickHouse',
    clickhouse_connect: 'ClickHouse',
    elasticsearch: 'Elasticsearch',
    pymongo: 'MongoDB',
    mongodb: 'MongoDB',
    mysql2: 'MySQL',
    pymysql: 'MySQL',
    stripe: 'Stripe',
    slack_sdk: 'Slack',
    '@slack/web-api': 'Slack',
    openai: 'OpenAI',
    '@anthropic-ai/sdk': 'Anthropic',
    anthropic: 'Anthropic',
    '@aws-sdk/client-s3': 'Amazon S3',
    google_cloud_storage: 'Google Cloud Storage',
    'google.cloud.storage': 'Google Cloud Storage',
    '@octokit/rest': 'GitHub',
    boto3: 'AWS',
    botocore: 'AWS',
    '@sendgrid/mail': 'SendGrid',
    twilio: 'Twilio',
  }),
);
function join(base: string, suffix: string) {
  const parts = base.split('/').filter(Boolean);
  for (const p of suffix.split('/')) {
    if (p === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else if (p && p !== '.') parts.push(p);
  }
  return parts.join('/');
}

function resolver(
  sources: Source[],
  aliases: Map<string, string>,
  roots: Map<string, Unit>,
) {
  const paths = new Map<string, Source | null>();
  const register = (key: string, file: Source) => {
    if (!paths.has(key)) paths.set(key, file);
    else if (paths.get(key) !== file) paths.set(key, null);
  };
  for (const s of sources) {
    register(s.path, s);
    register(noExt(s.path), s);
    if (/\/(index\.[cm]?[jt]sx?|__init__\.py)$/.test(s.path))
      register(directory(s.path), s);
  }
  return (s: Source, id: string) => {
    const py = s.language === 'python';
    const leaf = py ? id.replace(/^\.+/, '').replaceAll('.', '/') : id;
    const targets: string[] = [];
    if (id.startsWith('.')) {
      const rel = py
        ? '../'.repeat(id.match(/^\.+/)![0].length - 1) + leaf
        : id;
      const key = join(directory(s.path), rel);
      if (key) targets.push(key);
    } else if (py) {
      // Python may be launched from a service root inside a monorepo,
      // or as a script whose directory is itself on the module search path.
      let root = directory(s.path);
      if (!paths.has(root + '/__init__.py')) targets.push(join(root, leaf)!);
      while (root && !roots.has(root) && paths.has(root + '/__init__.py'))
        root = directory(root);
      if (root) targets.push(join(root, leaf)!);
      while (root && !roots.has(root)) root = directory(root);
      if (root) targets.push(join(root, leaf)!, join(root, 'src/' + leaf)!);
      targets.push(leaf, 'src/' + leaf);
    } else {
      const pkg = id
        .split('/')
        .slice(0, id.startsWith('@') ? 2 : 1)
        .join('/');
      const root = aliases.get(pkg);
      if (root !== undefined)
        targets.push(join(root, id.slice(pkg.length)) ?? '');
    }
    for (const key of targets) {
      // TypeScript ESM often spells a local .ts source as its emitted .js.
      // Keep exact matches first and never guess between ambiguous stems.
      if (
        (s.language === 'typescript' || s.language === 'tsx') &&
        id.startsWith('.') &&
        key.endsWith('.js') &&
        !paths.has(key)
      ) {
        const stem = key.slice(0, -3);
        const file = paths.get(stem);
        if (file && (file.path === stem + '.ts' || file.path === stem + '.tsx'))
          return file;
      }
      const result = paths.get(key);
      if (
        result &&
        (py
          ? result.language === 'python'
          : /^(javascript|typescript|tsx)$/.test(result.language))
      )
        return result;
    }
  };
}

// Fold repeated imports into one directed edge, retaining a source location.
function connect(edges: Map<string, Link>, link: Link) {
  const key = JSON.stringify([link.from, link.to, link.label]);
  const existing = edges.get(key);
  if (existing?.evidence)
    existing.evidence.references = (existing.evidence.references ?? 1) + 1;
  else if (!existing) edges.set(key, link);
}

function moduleKey(files: Source[]) {
  if (files.length <= 32) return (file: Source) => noExt(file.path);
  const packages = new Set(
    files
      .filter((f) => f.path.endsWith('/__init__.py'))
      .map((f) => directory(f.path)),
  );
  const prefix = files[0].path.split('/').slice(0, -1);
  for (const file of files) {
    const parts = file.path.split('/');
    while (prefix.length && prefix.some((p, i) => parts[i] !== p)) prefix.pop();
  }
  return (file: Source) => {
    const parts = file.path.split('/').slice(prefix.length);
    // Ignore conventional source roots and a shared Python package wrapper.
    if (parts[0] === 'src' && parts.length > 1) {
      parts.shift();
      if (
        parts.length > 2 &&
        file.language === 'python' &&
        !prefix.length &&
        packages.has('src/' + parts[0])
      )
        parts.shift();
    }
    return parts.length === 1 ? prefix.at(-1) || 'Root files' : parts[0];
  };
}

export function projectMap(
  repo: string,
  sources: Source[],
  roots: Map<string, Unit>,
  declared: Map<string, Unit>,
  deps: Link[],
  aliases: Map<string, string>,
  scanned: number,
  skipped: number,
  coverage: Coverage,
  facts: Fact[] = [],
) {
  const name = baseName(repo);
  const groups = new Map<string, Source[]>();
  const parent = new Map<string, string>();
  // A Python server at the repo root does not imply ownership of all
  // frontend sources. Keep unmatched assets browsable outside that runtime.
  const hasServer = facts.some((f) => f.kind === 'web');
  // A package with its own UI bootstrap can run independently. A
  // rendering helper in a shared library does not establish a boundary.
  const packages = new Set(aliases.values());
  if (hasServer)
    for (const fact of facts) {
      if (
        fact.kind !== 'browser' ||
        !/(^|\/)(init|main|bootstrap|index)\.[jt]sx?$/.test(fact.source_file)
      )
        continue;
      let dir = directory(fact.source_file);
      while (dir && !roots.has(dir) && !packages.has(dir)) dir = directory(dir);
      if (!dir || roots.has(dir)) continue;
      roots.set(dir, {
        name: dir,
        technology: 'JavaScript',
        description: 'UI entry point',
        role: 'Browser application',
        container_type: 'inferred',
        evidence: { source_file: dir + '/package.json', line: 1 },
      });
    }
  const unassigned = 'Unassigned frontend sources';
  for (const file of sources) {
    let dir = directory(file.path);
    while (dir && !roots.has(dir)) dir = directory(dir);
    const root = roots.get(dir);
    const unmatched =
      hasServer &&
      !dir &&
      root?.container_type !== 'service' &&
      /^(static|assets|frontend|web|client)\//i.test(file.path) &&
      ['javascript', 'typescript', 'tsx'].includes(file.language);
    const unit = unmatched ? undefined : root;
    const owner = unmatched ? unassigned : (unit?.name ?? name);
    if (!declared.has(owner))
      declared.set(
        owner,
        unit ?? {
          name: owner,
          technology: technology(file.language),
          description: 'Source files at the project root.',
          container_type: 'source',
        },
      );
    const group = groups.get(owner) ?? [];
    group.push(file);
    groups.set(owner, group);
    parent.set(file.path, owner);
  }
  if (!sources.length && !declared.size)
    for (const unit of roots.values()) declared.set(unit.name, unit);
  // Larger scopes use the file/import view. A single-file component
  // can display its declarations without obscuring neighbouring files.
  const symbols = [...groups.values()].flatMap((files) =>
    files.length <= 32 ? files.flatMap((file) => file.symbols) : [],
  );
  const ownerRoots = new Map(
    [...roots].filter(([, unit]) => declared.has(unit.name)),
  );
  const map = buildMap(
    repo,
    symbols,
    ownerRoots,
    deps,
    declared,
    scanned,
    skipped,
    coverage,
  );
  // A symbol belongs to the code view. C4 components always represent
  // groups of functionality, even when the project is small.
  const symbolsByFile = new Map<string, Module[]>();
  for (const symbol of map.components) {
    const group = symbolsByFile.get(symbol.source_file) ?? [];
    group.push(symbol);
    symbolsByFile.set(symbol.source_file, group);
  }
  const calls = map.relationships.components;
  map.components = [];
  map.relationships.components = [];
  const modules = new Map<string, string>();
  const fileIndex = new Map<string, number>();
  const areasByFile = new Map<string, Module>();
  const languages = new Map<string, number>();
  const usedNames = new Set<string>();
  for (const [container, files] of groups) {
    const counts = new Map<string, number>();
    for (const f of files) {
      const lang = technology(f.language);
      counts.set(lang, (counts.get(lang) ?? 0) + 1);
      languages.set(lang, (languages.get(lang) ?? 0) + 1);
    }
    const unit = declared.get(container)!;
    if (unit.container_type !== 'service' && unit.container_type !== 'store') {
      unit.technology = [...counts]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([lang]) => lang)
        .join(' · ');
    }
    const key = moduleKey(files);
    const areas = new Map<string, Module>();
    for (const f of files) {
      const area = key(f);
      let component = areas.get(area);
      if (!component) {
        let title = area;
        if (usedNames.has(title.toLowerCase())) title = container + '/' + area;
        while (usedNames.has(title.toLowerCase())) title += '/';
        usedNames.add(title.toLowerCase());
        component = {
          name: title,
          container,
          type: 'component',
          component_type: 'module',
          language: technology(f.language),
          source_file: f.path,
          description: '',
          files: [],
        };
        areas.set(area, component);
        map.components.push(component);
      }
      fileIndex.set(f.path, component.files!.length);
      areasByFile.set(f.path, component);
      component.files!.push(f.path);
      modules.set(f.path, component.name);
    }
    for (const area of areas.values()) {
      const n = area.files!.length;
      if (n === 1 && symbolsByFile.has(area.source_file))
        area.symbols = symbolsByFile.get(area.source_file);
      area.description =
        n === 1
          ? 'Defined in ' + area.source_file
          : n.toLocaleString('en-US') + ' source files in ' + container + '.';
    }
  }
  const globalIndex = new Map(
    map.components
      .flatMap((c) => c.files ?? [])
      .map((file, index) => [file, index]),
  );
  const resolve = resolver(sources, aliases, roots);
  const clientsByOwner = new Map<string, Link>(),
    containers = new Map<string, Link>(),
    components = new Map<string, Link>();
  for (const call of calls) {
    if (!call.evidence?.target_file) continue;
    const source = areasByFile.get(call.evidence.source_file);
    const target = areasByFile.get(call.evidence.target_file);
    if (
      !source?.symbols ||
      !target?.symbols ||
      source.container !== target.container
    )
      continue;
    (source.calls ??= []).push(call);
    if (source !== target)
      connect(components, {
        ...call,
        from: source.name,
        to: target.name,
        evidence: { ...call.evidence, references: 1 },
      });
  }
  for (const file of sources)
    for (const { id, line, fallback } of file.imports) {
      const target =
        resolve(file, id) ?? (fallback ? resolve(file, fallback) : undefined);
      const evidence = {
        source_file: file.path,
        line,
        target_file: target?.path,
        references: 1,
      };
      if (!target) {
        const client =
          clients.get(id) ??
          (file.language === 'python'
            ? clients.get(id.split('.')[0])
            : undefined);
        if (!client || aliases.has(id) || client === name) continue;
        const description =
          'Client import in ' +
          file.path +
          ' L' +
          line +
          '. This indicates a code dependency. Runtime use is unverified.';
        connect(clientsByOwner, {
          from: modules.get(file.path)!,
          to: client,
          label: 'imports client',
          description,
          evidence,
        });
        continue;
      }
      const cross = parent.get(file.path) !== parent.get(target.path);
      const names = cross ? parent : modules;
      const from = names.get(file.path),
        to = names.get(target.path);
      if (!cross && from === to && file.path !== target.path) {
        const area = areasByFile.get(file.path)!;
        (area.imports ??= []).push([
          fileIndex.get(file.path)!,
          fileIndex.get(target.path)!,
          line,
        ]);
      }
      if (!from || !to || from === to) continue;
      map.cross_imports.push([
        globalIndex.get(file.path)!,
        globalIndex.get(target.path)!,
        line,
      ]);
      connect(cross ? containers : components, {
        from,
        to,
        label: 'imports',
        description: file.path + ' L' + line + ' imports ' + target.path + '.',
        evidence,
      });
    }
  map.client_references = [...clientsByOwner.values()];
  // An import across build targets is not proof of network traffic.
  map.source_dependencies = [...containers.values()];
  describeSystem(
    map,
    facts.filter(
      (f) => f.kind !== 'browser' || parent.get(f.source_file) !== unassigned,
    ),
    parent,
  );
  map.relationships.components.push(...components.values());
  map.system_context.languages = [...languages]
    .sort((a, b) => b[1] - a[1])
    .map(([language]) => ({ language }));
  map.metadata.total_components = map.components.length;
  coverage.indexed_symbols = map.components.reduce(
    (n, c) => n + (c.symbols?.length ?? 0),
    0,
  );
  return map;
}
