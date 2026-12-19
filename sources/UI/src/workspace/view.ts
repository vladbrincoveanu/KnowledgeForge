import type { BrowserMap, Link } from './map';
import { unitType } from './evidence';
import type { listMaps } from './session';
export const levels = [
  'Portfolio',
  'Context',
  'Container',
  'Component',
  'Code',
] as const;
export type Level = (typeof levels)[number];
export type Project = ReturnType<typeof listMaps>[number];
export interface Item {
  id: string;
  name: string;
  type: string;
  subtitle: string;
  description: string;
  file?: string;
  line?: number;
  files?: string[];
  module?: string;
  symbols?: number;
  kind:
    | 'project'
    | 'external'
    | 'container'
    | 'component'
    | 'person'
    | 'code'
    | 'store';
}
export const number = (n: number) => n.toLocaleString('en-US');
export const plural = (n: number, what: string) =>
  number(n) + ' ' + what + (n === 1 ? '' : 's');

export function projectView(
  level: Level,
  map: BrowserMap,
  projects: Project[],
  container: string,
  component?: string,
) {
  const {
    system_context: system,
    relationships: edges,
    containers,
    components,
  } = map;
  const peers: Item[] = [];
  let items: Item[] = [],
    links: Link[] = [];
  if (level === 'Portfolio') {
    items = projects.map((p) => ({
      id: p.task_id,
      name: p.repo_name,
      type: 'Repository',
      kind: 'project',
      subtitle:
        plural(p.containers_count, 'container') +
        ' · ' +
        plural(p.components_count, 'component'),
      description: p.summary || 'Saved in this tab.',
    }));
  } else if (level === 'Context') {
    items = [
      {
        id: system.name,
        name: system.name,
        type: 'Software system',
        kind: 'project',
        subtitle: system.purpose,
        description: system.purpose,
      },
      ...(system.actors ?? []).map(
        (person): Item => ({
          id: person.name,
          name: person.name,
          type: 'Person',
          kind: 'person',
          subtitle: person.description,
          description: person.description,
          file: person.source_file,
          line: person.line,
        }),
      ),
      ...system.external_dependencies.map(
        (ext): Item => ({
          id: ext.name,
          name: ext.name,
          kind: 'external',
          type: 'External system',
          subtitle: ext.description.split('.')[0],
          description: ext.description,
          file: ext.source_file,
          line: ext.line,
        }),
      ),
    ];
    links = edges.context;
  } else if (level === 'Container') {
    items = containers.map((c) => ({
      id: c.name,
      name: c.name,
      type: unitType(c),
      kind: c.container_type === 'store' ? 'store' : 'container',
      file: c.evidence?.source_file,
      line: c.evidence?.line,
      subtitle: c.technology,
      description:
        c.description +
        ' ' +
        plural(
          components.filter((m) => m.container === c.name).length,
          'component',
        ) +
        '.',
    }));
    links = edges.containers;
  } else if (level === 'Component') {
    items = components
      .filter((c) => c.container === container)
      .map((c) => ({
        id: c.name,
        name: c.files?.length === 1 ? c.source_file.split('/').pop()! : c.name,
        type: c.component_type,
        symbols: c.symbols?.length,
        kind: 'component',
        description: c.description,
        file: c.source_file,
        files: c.files,
        line: c.line,
        subtitle: c.symbols?.length
          ? c.language + ' · ' + plural(c.symbols.length, 'symbol')
          : c.files
            ? plural(c.files.length, 'file') + ' · ' + c.language
            : c.language,
      }));
    const names = new Set<string>();
    const repeated = new Set<string>();
    for (const item of items) {
      if (names.has(item.name)) repeated.add(item.name);
      names.add(item.name);
    }
    for (const item of items)
      if (repeated.has(item.name) && item.file) item.name = item.file;
    links = edges.components;
  } else {
    const owner = components.find(
      (c) => c.container === container && c.name === component,
    );
    if (owner?.symbols?.length) {
      // Keep the list scoped to this file but allow following a call
      // in either direction across files in the same service.
      const names = new Set(owner.symbols.map((s) => s.name));
      const siblings = components.filter((c) => c.container === container);
      links = siblings
        .flatMap((c) => c.calls ?? [])
        .filter((l) => names.has(l.from) || names.has(l.to));
      const linked = new Set(links.flatMap((l) => [l.from, l.to]));
      for (const module of siblings) {
        for (const sym of module.symbols ?? []) {
          if (module !== owner && !linked.has(sym.name)) continue;
          (module === owner ? items : peers).push({
            id: sym.name,
            name: sym.name.split(' · ')[0],
            type: sym.component_type,
            kind: 'code',
            subtitle: sym.language + ' · ' + sym.source_file.split('/').pop(),
            description: sym.description,
            file: sym.source_file,
            line: sym.line,
            module: module.name,
          });
        }
      }
    } else if (owner) {
      const files = owner.files ?? [owner.source_file];
      items = files.map((file) => ({
        id: file,
        name: file.split('/').pop()!,
        type: 'Source file',
        kind: 'code',
        subtitle: file,
        description: 'File in ' + owner.name + '.',
        file,
      }));
      links = (owner.imports ?? []).map(([from, to, line]) => ({
        from: files[from],
        to: files[to],
        label: 'imports',
        description: files[from] + ' L' + line + ' imports ' + files[to] + '.',
        evidence: { source_file: files[from], line, target_file: files[to] },
      }));
    }
  }
  const all = [...items, ...peers];
  const byId = new Map(all.map((item) => [item.id, item]));
  const incoming = new Map(all.map((item) => [item.id, [] as Link[]]));
  const outgoing = new Map(all.map((item) => [item.id, [] as Link[]]));
  links = links.filter((link) => byId.has(link.from) && byId.has(link.to));
  for (const link of links) {
    incoming.get(link.to)!.push(link);
    outgoing.get(link.from)!.push(link);
  }
  const degree = (key: string) =>
    incoming.get(key)!.length + outgoing.get(key)!.length;
  const weight = (link: Link) => link.evidence?.references ?? 1;
  for (const list of [...incoming.values(), ...outgoing.values()])
    list.sort((a, b) => weight(b) - weight(a));
  if (level === 'Component' || level === 'Container' || level === 'Code')
    items.sort(
      (a, b) =>
        Number(!!b.symbols) - Number(!!a.symbols) ||
        degree(b.id) - degree(a.id) ||
        outgoing.get(b.id)!.length - outgoing.get(a.id)!.length ||
        (b.symbols ?? 0) - (a.symbols ?? 0),
    );
  return { items, links, incoming, outgoing, byId };
}
export type View = ReturnType<typeof projectView>;

// Call edges include direct peers. File questions also
// include the cross-module imports recorded by the merge reviewer.
export function selectionLinks(view: View, item: Item, map: BrowserMap) {
  const incoming = new Set(view.incoming.get(item.id)?.map((e) => e.from));
  const outgoing = new Set(view.outgoing.get(item.id)?.map((e) => e.to));
  if (
    item.kind === 'code' &&
    item.type === 'Source file' &&
    map.cross_imports?.length
  ) {
    const paths = map.components.flatMap((c) => c.files ?? []);
    const id = paths.indexOf(item.id);
    for (const [from, to] of map.cross_imports) {
      if (from === id) outgoing.add(paths[to]);
      if (to === id) incoming.add(paths[from]);
    }
  }
  return { incoming: [...incoming], outgoing: [...outgoing] };
}
