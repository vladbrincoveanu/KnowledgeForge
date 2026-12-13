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
  imports: { id: string; line: number }[];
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

function resolver(sources: Source[], aliases: Map<string, string>) {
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
) {
  const name = baseName(repo);
  const groups = new Map<string, Source[]>();
  const parent = new Map<string, string>();
  for (const file of sources) {
    let dir = directory(file.path);
    while (dir && !roots.has(dir)) dir = directory(dir);
    const unit = roots.get(dir);
    const owner = unit?.name ?? name;
    if (!declared.has(owner))
      declared.set(
        owner,
        unit ?? {
          name: owner,
          technology: technology(file.language),
          description: 'Source files at the project root.',
          container_type: 'inferred',
        },
      );
    const group = groups.get(owner) ?? [];
    group.push(file);
    groups.set(owner, group);
    parent.set(file.path, owner);
  }
  if (!sources.length && !declared.size)
    for (const unit of roots.values()) declared.set(unit.name, unit);
  const symbols = sources.flatMap((file) => file.symbols);
  const granular =
    sources.length <= 30 && symbols.length > 0 && symbols.length <= 180;
  const ownerRoots = new Map(
    [...roots].filter(([, unit]) => declared.has(unit.name)),
  );
  const map = buildMap(
    repo,
    granular ? symbols : [],
    ownerRoots,
    deps,
    declared,
    scanned,
    skipped,
    coverage,
  );
  const modules = new Map<string, string>();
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
    if (unit.container_type === 'inferred') {
      unit.technology = [...counts]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([lang]) => lang)
        .join(' · ');
    }
    if (granular) {
      for (const f of files)
        if (f.symbols.length === 1)
          modules.set(
            f.path,
            map.components.find((c) => c.source_file === f.path)?.name ?? '',
          );
      continue;
    }
    const key = moduleKey(files);
    const areas = new Map<string, Module>();
    for (const f of files) {
      const area = key(f);
      let component = areas.get(area);
      if (!component) {
        let title = area;
        if (usedNames.has(title)) title = container + '/' + area;
        while (usedNames.has(title)) title += '/';
        usedNames.add(title);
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
      component.files!.push(f.path);
      modules.set(f.path, component.name);
    }
    for (const area of areas.values()) {
      const n = area.files!.length;
      area.description =
        n === 1
          ? 'Defined in ' + area.source_file
          : n.toLocaleString('en-US') + ' source files in ' + container + '.';
    }
  }
  const resolve = resolver(sources, aliases);
  const context = new Map<string, Link>(),
    containers = new Map<string, Link>(),
    components = new Map<string, Link>();
  for (const file of sources)
    for (const { id, line } of file.imports) {
      const target = resolve(file, id);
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
        connect(context, {
          from: name,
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
      if (!from || !to || from === to) continue;
      connect(cross ? containers : components, {
        from,
        to,
        label: 'imports',
        description: file.path + ' L' + line + ' imports ' + target.path + '.',
        evidence,
      });
    }
  map.relationships.context = [...context.values()];
  map.system_context.external_dependencies = map.relationships.context.map(
    (e) => ({
      name: e.to,
      description: e.description,
      source_file: e.evidence!.source_file,
      line: e.evidence!.line,
    }),
  );
  map.relationships.containers.push(...containers.values());
  map.relationships.components.push(...components.values());
  map.system_context.languages = [...languages]
    .sort((a, b) => b[1] - a[1])
    .map(([language]) => ({ language }));
  map.metadata.total_components = map.components.length;
  const areas = map.components
    .slice()
    .sort((a, b) => (b.files?.length ?? 0) - (a.files?.length ?? 0))
    .slice(0, 3)
    .map((c) => c.name);
  map.system_context.purpose = granular
    ? 'The map shows classes, functions and modules found in ' + name + '.'
    : areas.length
      ? 'The largest source groups in ' +
        name +
        ' are ' +
        areas.join(', ') +
        '.'
      : 'Containers from the project manifests.';
  if (!map.relationships.context.length)
    map.system_context.purpose +=
      ' No supported external client imports were found.';
  return map;
}
