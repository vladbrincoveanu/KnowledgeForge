import type { TreeCoverage } from './githubTree';
// Serializable subset shared with the C4 viewer and the stdio MCP reader.
export interface SymbolInfo {
  name: string;
  source: string;
  line: number;
  language: string;
  calls: string[];
  kind: string;
}
export interface Unit {
  name: string;
  technology: string;
  description: string;
  container_type: string;
}
type Link = { from: string; to: string; label: string; description: string };
export const hosted = import.meta.env.MODE === 'workspace';

export function publicRepo(url: string) {
  const match =
    /^https:\/\/github\.com\/([\w-]{1,39}\/[\w.-]{1,100})\/?$/i.exec(
      url.trim(),
    );
  const repo = match?.[1].replace(/\.git$/i, '');
  return repo && !/^\.+$/.test(repo.split('/')[1]) && !repo.endsWith('/')
    ? repo
    : null;
}

export function buildMap(
  repo: string,
  symbols: SymbolInfo[],
  units: Map<string, Unit>,
  links: Link[],
  declared: Map<string, Unit>,
  scanned: number,
  skipped: number,
  coverage?: TreeCoverage,
) {
  const name = repo.split('/').pop()!;
  const fallback: Unit = {
    name,
    technology: symbols[0]?.language || 'Source',
    description: 'Source files at the project root.',
    container_type: 'service',
  };
  const owner = (path: string) => {
    let dir = path.split('/').slice(0, -1);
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
  const scores = new Map<SymbolInfo, number>();
  const calls = new Map<SymbolInfo, Set<SymbolInfo>>();
  for (const item of symbols) {
    for (const call of new Set(item.calls)) {
      const possible = byName.get(call);
      if (!possible || possible.length !== 1 || possible[0] === item) continue;
      const to = possible[0];
      if (!calls.has(item)) calls.set(item, new Set());
      calls.get(item)!.add(to);
      for (const sym of [item, to]) scores.set(sym, (scores.get(sym) || 0) + 1);
    }
  }
  const chosen = new Map<SymbolInfo, string>();
  const components = [];
  for (const [container, members] of grouped) {
    const ranked = members.sort(
      (a, b) => (scores.get(b) || 0) - (scores.get(a) || 0),
    );
    for (const sym of ranked.slice(0, 12)) {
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
        description: 'Defined in ' + sym.source + ' L' + sym.line,
      });
    }
  }
  const relations: Link[] = [];
  for (const [item, targets] of calls)
    for (const target of targets) {
      const from = chosen.get(item),
        to = chosen.get(target);
      if (from && to && owner(item.source) === owner(target.source))
        relations.push({
          from,
          to,
          label: 'calls',
          description: from + ' calls ' + to + ' in ' + item.source + '.',
        });
    }
  for (const unit of units.values())
    if (!declared.has(unit.name)) declared.set(unit.name, unit);
  const containers = [...declared.values()];
  if (containers.length > 80)
    throw new Error(
      'More than 80 containers detected. Scan a smaller project folder.',
    );
  const partial = !!(
    skipped ||
    coverage?.tree_truncated ||
    coverage?.read_failures ||
    coverage?.omitted_manifests
  );
  const scope = coverage
    ? (partial ? 'Partial scan · ' : '') +
      scanned.toLocaleString('en-US') +
      ' of ' +
      coverage.eligible_sources.toLocaleString('en-US') +
      ' eligible source files' +
      (coverage.tree_truncated ? ' in a truncated GitHub listing' : '')
    : scanned +
      ' source files scanned' +
      (skipped ? ' · ' + skipped + ' skipped due to size or scan limits' : '');
  const purpose =
    scope +
    '. ' +
    containers.length +
    ' deployable units and ' +
    components.length +
    ' representative components.';
  return {
    c4_model_version: '1.0',
    system_context: {
      name,
      purpose,
      actors: [],
      external_dependencies: [],
      languages: [...new Set(symbols.map((s) => s.language))].map(
        (language) => ({ language }),
      ),
    },
    containers,
    components,
    relationships: {
      context: [],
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
