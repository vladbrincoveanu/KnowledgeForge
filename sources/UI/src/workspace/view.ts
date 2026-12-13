import type { BrowserMap, Link } from './map';
import type { listMaps } from './session';
export const levels = [
  'Portfolio',
  'Context',
  'Container',
  'Component',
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
  kind: 'project' | 'external' | 'container' | 'component';
}
export const number = (n: number) => n.toLocaleString('en-US');
export const plural = (n: number, what: string) =>
  number(n) + ' ' + what + (n === 1 ? '' : 's');

export function projectView(
  level: Level,
  map: BrowserMap,
  projects: Project[],
  container: string,
) {
  const {
    system_context: system,
    relationships: edges,
    containers,
    components,
  } = map;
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
        subtitle:
          plural(containers.length, 'container') +
          ' · ' +
          plural(components.length, 'component'),
        description: system.purpose,
      },
      ...system.external_dependencies.map(
        (ext): Item => ({
          id: ext.name,
          name: ext.name,
          kind: 'external',
          type: 'External system',
          subtitle: 'Client import',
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
      type:
        c.container_type === 'inferred'
          ? 'Inferred container'
          : 'Compose service',
      kind: 'container',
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
  } else {
    items = components
      .filter((c) => c.container === container)
      .map((c) => ({
        id: c.name,
        name: c.name,
        type: c.component_type,
        kind: 'component',
        description: c.description,
        file: c.source_file,
        files: c.files,
        line: c.line,
        subtitle: c.files
          ? plural(c.files.length, 'file') + ' · ' + c.language
          : c.language,
      }));
    links = edges.components;
  }
  const byId = new Map(items.map((item) => [item.id, item]));
  const incoming = new Map(items.map((item) => [item.id, [] as Link[]]));
  const outgoing = new Map(items.map((item) => [item.id, [] as Link[]]));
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
  if (level === 'Component' || level === 'Container')
    items.sort((a, b) => degree(b.id) - degree(a.id));
  return { items, links, incoming, outgoing, byId };
}
export type View = ReturnType<typeof projectView>;
