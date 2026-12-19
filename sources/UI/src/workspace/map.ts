export interface Coverage {
  revision?: string;
  indexed_symbols?: number;
  eligible_sources: number;
  test_files: number;
  archive_files: number;
  skipped_manifests: number;
  syntax_warnings: number;
}
export interface Evidence {
  source_file: string;
  line: number;
  target_file?: string;
  references?: number;
}
export interface External {
  name: string;
  description: string;
  source_file: string;
  line: number;
}
export interface Module {
  name: string;
  container: string;
  type: string;
  component_type: string;
  language: string;
  source_file: string;
  description: string;
  files?: string[];
  // Local indexes into files, followed by the import's source line.
  imports?: [number, number, number][];
  symbols?: Module[];
  calls?: Link[];
  line?: number;
}
// Serializable subset shared with the C4 viewer and the stdio MCP reader.
export interface SymbolInfo {
  name: string;
  source: string;
  line: number;
  language: string;
  goPackage?: string;
  receiver?: string;
  calls: (
    | string
    | { name: string; line: number; receiver?: string; folder?: string }
  )[];
  kind: string;
}
export interface Unit {
  deployment?: Evidence;
  role?: string;
  evidence?: Evidence;
  name: string;
  technology: string;
  description: string;
  container_type: string;
}
export type Link = {
  // Empty means no Compose profile restriction. Absent means unknown or inapplicable.
  source_profiles?: string[];
  from: string;
  to: string;
  label: string;
  description: string;
  evidence?: Evidence;
};
export const hosted = import.meta.env.MODE === 'workspace';

export function publicSource(url: string) {
  const match =
    /^https:\/\/github\.com\/([\w-]{1,39}\/[\w.-]{1,100})(?:\/tree\/([0-9a-f]{40}))?\/?$/i.exec(
      url.trim(),
    );
  const repo = match?.[1].replace(/\.git$/i, '');
  return repo && !/^\.+$/.test(repo.split('/')[1]) && !repo.endsWith('/')
    ? { repo, revision: match?.[2]?.toLowerCase() }
    : null;
}
export function publicRepo(url: string) {
  return publicSource(url)?.repo ?? null;
}

export function buildMap(
  repo: string,
  symbols: SymbolInfo[],
  units: Map<string, Unit>,
  links: Link[],
  declared: Map<string, Unit>,
  scanned: number,
  skipped: number,
  coverage?: Coverage,
  fileOwners?: ReadonlyMap<string, string>,
) {
  const name = repo.split('/').pop()!;
  const fallback: Unit = {
    name,
    technology: symbols[0]?.language || 'Source',
    description: 'Source files at the project root.',
    container_type: 'inferred',
  };
  const owner = (path: string) => {
    const assigned = fileOwners?.get(path);
    if (assigned) return assigned;
    const dir = path.split('/').slice(0, -1);
    while (dir.length) {
      const match = units.get(dir.join('/'));
      if (match) return match.name;
      dir.pop();
    }
    if (!units.has('')) units.set('', fallback);
    return units.get('')!.name;
  };
  if (!symbols.length && !declared.size && !units.size)
    throw new Error(
      'No supported source files or deployment manifests found. Choose a project folder with application code.',
    );
  const grouped = new Map<string, SymbolInfo[]>();
  const byName = new Map<string, SymbolInfo[]>();
  for (const sym of symbols) {
    const unit = owner(sym.source);
    if (!grouped.has(unit)) grouped.set(unit, []);
    grouped.get(unit)!.push(sym);
    if (!byName.has(sym.name)) byName.set(sym.name, []);
    byName.get(sym.name)!.push(sym);
  }
  // Match free functions and receiver methods inside a Go package.
  // For a qualified call require an explicit local go.mod import and
  // a unique exported function in the imported directory.
  const key = (
    symbol: SymbolInfo,
    name: string,
    receiver?: string,
    folder?: string,
  ) =>
    JSON.stringify([
      folder ?? symbol.source.slice(0, symbol.source.lastIndexOf('/') + 1),
      folder !== undefined ? null : symbol.goPackage,
      receiver,
      name,
    ]);
  const definitions = new Map<string, SymbolInfo | null>();
  const local = (path: string, name: string) => JSON.stringify([path, name]);
  const register = (id: string, sym: SymbolInfo) =>
    definitions.set(id, definitions.has(id) ? null : sym);
  for (const sym of symbols) {
    if (sym.language !== 'go') register(local(sym.source, sym.name), sym);
    if (!sym.goPackage || sym.kind !== 'function') continue;
    register(key(sym, sym.name, sym.receiver), sym);
    if (!sym.receiver && /^[A-Z]/.test(sym.name))
      register(
        key(
          sym,
          sym.name,
          undefined,
          sym.source.slice(0, sym.source.lastIndexOf('/') + 1),
        ),
        sym,
      );
  }
  const scores = new Map<SymbolInfo, number>();
  const calls = new Map<SymbolInfo, Map<SymbolInfo, number>>();
  for (const item of symbols) {
    const targets = new Map<SymbolInfo, number>();
    for (const call of item.calls) {
      const site =
        typeof call === 'string'
          ? {
              name: call,
              line: item.line,
              receiver: undefined,
              folder: undefined,
            }
          : call;
      const to = definitions.get(
        item.goPackage
          ? key(item, site.name, site.receiver, site.folder)
          : local(item.source, site.name),
      );
      if (!to || to === item || targets.has(to)) continue;
      targets.set(to, site.line);
      for (const sym of [item, to]) scores.set(sym, (scores.get(sym) ?? 0) + 1);
    }
    if (targets.size) calls.set(item, targets);
  }
  const chosen = new Map<SymbolInfo, string>();
  const components: Module[] = [];
  for (const [container, members] of grouped) {
    const ranked = members.sort(
      (a, b) => (scores.get(b) || 0) - (scores.get(a) || 0),
    );
    for (const sym of ranked) {
      const title =
        byName.get(sym.name)!.length > 1
          ? sym.name + ' · ' + sym.source + ' L' + sym.line
          : sym.name;
      chosen.set(sym, title);
      components.push({
        name: title,
        container,
        type: 'component',
        component_type: sym.kind,
        language: sym.language,
        source_file: sym.source,
        line: sym.line,
        description: 'Defined in ' + sym.source + ' L' + sym.line,
      });
    }
  }
  const relations: Link[] = [];
  for (const [item, targets] of calls)
    for (const [target, line] of targets) {
      const from = chosen.get(item),
        to = chosen.get(target);
      if (from && to && owner(item.source) === owner(target.source))
        relations.push({
          from,
          to,
          label: 'calls',
          evidence: {
            source_file: item.source,
            line,
            target_file: target.source,
          },
          description: from + ' calls ' + to + ' in ' + item.source + '.',
        });
    }
  for (const unit of units.values())
    if (!declared.has(unit.name)) declared.set(unit.name, unit);
  const containers = [...declared.values()];
  const partial = !!(skipped || coverage?.skipped_manifests);
  const scope =
    (partial ? 'Partial scan · ' : '') +
    scanned.toLocaleString('en-US') +
    ' of ' +
    (coverage?.eligible_sources ?? scanned + skipped).toLocaleString('en-US') +
    ' source files';
  const purpose =
    scope +
    '. ' +
    containers.length +
    ' container' +
    (containers.length === 1 ? '' : 's') +
    ' and ' +
    components.length +
    ' components.';
  return {
    c4_model_version: '1.1',
    // Cross-module source and target indexes in components.flatMap(c => c.files), then line.
    cross_imports: [] as [number, number, number][],
    source_groups: [] as Unit[],
    client_references: [] as Link[],
    source_dependencies: [] as Link[],
    system_context: {
      name,
      purpose,
      actors: [] as External[],
      external_dependencies: [] as External[],
      languages: [...new Set(symbols.map((s) => s.language))].map(
        (language) => ({ language }),
      ),
    },
    containers,
    components,
    relationships: {
      context: [] as Link[],
      containers: links.filter(
        (l) => declared.has(l.from) && declared.has(l.to),
      ),
      components: relations,
    },
    metadata: {
      repo_name: repo,
      extraction_approach: 'browser_ast',
      coverage,
      partial,
      scan_summary: scope,
      files_scanned: scanned,
      files_skipped: skipped,
      total_containers: containers.length,
      total_components: components.length,
    },
  };
}
export type BrowserMap = ReturnType<typeof buildMap>;
