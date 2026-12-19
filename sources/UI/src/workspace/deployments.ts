import {
  type Document,
  isAlias,
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  parseAllDocuments,
  visit,
} from 'yaml';
import type { Coverage, Evidence, Link, Unit } from './map';
import { compose, isTest, kubernetes, manifests } from './sourceFiles';

const engines = new Map([
  ['postgres', 'PostgreSQL'],
  ['redis', 'Redis'],
  ['mysql', 'MySQL'],
  ['mongo', 'MongoDB'],
  ['mariadb', 'MariaDB'],
  ['elasticsearch', 'Elasticsearch'],
]);
const dirname = (path: string) => path.split('/').slice(0, -1).join('/');
const leaf = (path: string) => path.split('/').pop()!;
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const imageName = (image: string) => leaf(image).split(/[:@]/)[0];
type Citation = (node: unknown) => Evidence;
function service(
  name: string,
  image: string,
  at: Evidence,
  platform: string,
): Unit {
  const store = engines.get(imageName(image).toLowerCase());
  return {
    name,
    technology: store ?? platform,
    description: 'Declared in ' + at.source_file + '.',
    container_type: store ? 'store' : 'service',
    role: store
      ? store === 'Redis'
        ? 'Key-value store'
        : 'Database'
      : platform === 'Kubernetes'
        ? 'Kubernetes workload'
        : 'Compose service',
    evidence: at,
  };
}

// Index anchors without materializing the full graph. Follow only the
// requested service fields. Local keys override even an earlier merge.
function composeFields(doc: Document) {
  const anchors = new Map<string, unknown>();
  const aliases = new WeakMap<object, unknown>();
  visit(doc, {
    Node(_, node) {
      if (isAlias(node)) aliases.set(node, anchors.get(node.source));
      else if (node.anchor) anchors.set(node.anchor, node);
    },
  });
  const resolve = (node: unknown) => {
    if (!isAlias(node)) return node;
    const value = aliases.get(node);
    if (!value) throw Error('Unresolved alias');
    return value;
  };
  // Bound recursive merges and repeated work through shared templates.
  let budget = 100000;
  function field(raw: unknown, key: string, depth = 0): unknown {
    if (--budget < 0 || depth > 32) throw Error('Too many Compose merges');
    const map = resolve(raw);
    if (!isMap(map)) throw Error('Unsupported service');
    if (map.has(key)) return resolve(map.get(key, true));
    const merged = resolve(map.get('<<'));
    if (!merged) return;
    for (const base of isSeq(merged) ? merged.items : [merged]) {
      const match = field(base, key, depth + 1);
      if (match !== undefined) return match;
    }
  }
  return field;
}

function composeUnits(doc: Document, path: string, cite: Citation) {
  const services = doc.get('services');
  const field = composeFields(doc);
  if (!isMap(services)) throw Error('Missing services');
  const links: Link[] = [];
  const candidates = new Map<Unit, string[]>();
  const contexts = new Map<string, Unit[]>();
  const known = new Set(
    services.items.map(({ key }) => (isScalar(key) ? text(key.value) : '')),
  );
  for (const { key, value } of services.items) {
    const name = isScalar(key) && text(key.value);
    if (!name || name === '<<') throw Error('Unsupported service definition');
    const imageNode = field(value, 'image');
    const image = isScalar(imageNode) ? text(imageNode.value) : '';
    const unit = service(name, image, cite(key), 'Docker Compose');
    const build = field(value, 'build');
    const context = text(
      isMap(build)
        ? build.get('context')
        : isScalar(build)
          ? build.value
          : undefined,
    );
    if (context && !context.includes('$') && !/^(?:\/|\w+:)/.test(context)) {
      const root = [dirname(path), context]
        .join('/')
        .split('/')
        .filter((p) => p && p !== '.')
        .join('/');
      if (!root.split('/').includes('..')) {
        const owners = contexts.get(root) ?? [];
        owners.push(unit);
        contexts.set(root, owners);
      }
    }
    candidates.set(unit, [imageName(image), name]);
    const needs = field(value, 'depends_on');
    if (needs == null) continue;
    if (!isSeq(needs) && !isMap(needs)) throw Error('Unsupported depends_on');
    const profiles = field(value, 'profiles');
    const names =
      profiles === undefined
        ? []
        : isSeq(profiles)
          ? profiles.items.map((p) => (isScalar(p) ? text(p.value) : ''))
          : undefined;
    const source_profiles = names?.every((name) =>
      /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name),
    )
      ? names
      : undefined;
    if (
      links.length + needs.items.length > 100000 ||
      (isMap(needs) && needs.has('<<'))
    )
      throw Error('Unsupported dependency list');
    for (const target of isSeq(needs)
      ? needs.items
      : needs.items.map((pair) => pair.key)) {
      if (!isScalar(target)) throw Error('Unsupported target');
      const to = text(target.value);
      if (!to || !known.has(to)) continue;
      links.push({
        from: name,
        to,
        label: 'depends_on',
        source_profiles,
        evidence: cite(target),
        description:
          name +
          ' declares a Compose startup dependency on ' +
          to +
          '. This does not establish a network call.' +
          (source_profiles?.length
            ? ' Source profiles include ' + source_profiles.join(', ') + '.'
            : ''),
      });
    }
  }
  return { links, candidates, contexts };
}

type Workload = {
  scope: string;
  unit: Unit;
  labels: Map<string, string>;
  targets: Map<string, Evidence>;
  image: string;
};
type Endpoint = { scope: string; name: string; selector: Map<string, string> };
function labels(node: unknown) {
  const pairs = new Map<string, string>();
  if (isMap(node))
    for (const { key, value } of node.items) {
      if (!isScalar(key) || !isScalar(value) || typeof value.value !== 'string')
        return new Map<string, string>();
      pairs.set(text(key.value), value.value);
    }
  return pairs;
}
function kubernetesUnit(
  root: unknown,
  path: string,
  cite: Citation,
  workloads: Workload[],
  endpoints: Endpoint[],
) {
  if (!isMap(root)) return;
  const kind = root.get('kind');
  const nameNode = root.getIn(['metadata', 'name'], true);
  if (!isScalar(nameNode) || !text(nameNode.value)) return;
  const name = text(nameNode.value);
  const scope = JSON.stringify([
    dirname(path),
    root.getIn(['metadata', 'namespace']) ?? 'default',
  ]);
  if (kind === 'Service' && root.get('apiVersion') === 'v1') {
    endpoints.push({
      scope,
      name,
      selector: labels(root.getIn(['spec', 'selector'])),
    });
    return;
  }
  if (
    root.get('apiVersion') !== 'apps/v1' ||
    !['Deployment', 'StatefulSet', 'DaemonSet'].includes(text(kind))
  )
    return;
  const template = root.getIn(['spec', 'template']);
  if (!isMap(template)) return;
  const containers = template.getIn(['spec', 'containers']);
  if (!isSeq(containers)) return;
  const targets = new Map<string, Evidence>();
  for (const c of containers.items) {
    if (!isMap(c)) continue;
    const env = c.get('env');
    if (!isSeq(env)) continue;
    for (const entry of env.items) {
      if (
        !isMap(entry) ||
        !/_(ADDR|HOST|URL|ENDPOINT)$/.test(text(entry.get('name')))
      )
        continue;
      const literal = entry.get('value', true);
      if (!isScalar(literal)) continue;
      // Only a literal same-namespace service name. Never export env values.
      const host = text(literal.value).match(
        /^(?:https?:\/\/)?([a-z0-9][a-z0-9-]*)(?::\d{1,5})?(?:\/[^\s]*)?$/,
      )?.[1];
      if (host && !targets.has(host)) targets.set(host, cite(literal));
    }
  }
  const first = containers.items[0];
  const image =
    containers.items.length === 1 && isMap(first)
      ? text(first.get('image'))
      : '';
  workloads.push({
    scope,
    unit: service(name, image, cite(nameNode), 'Kubernetes'),
    image,
    targets,
    labels: labels(template.getIn(['metadata', 'labels'])),
  });
}

// Keep one unambiguous directory for each source hint. The relationship
// between an image name and a directory is a heuristic, not deployment proof.
export function deployments(
  files: Map<string, Uint8Array>,
  coverage: Coverage,
) {
  const units = new Map<string, Unit>(),
    roots = new Map<string, Unit>();
  const links: Link[] = [];
  const hints = new Map<Unit, string[]>();
  const folders = new Map<string, Set<string>>();
  const workloads: Workload[] = [],
    endpoints: Endpoint[] = [];
  const decoder = new TextDecoder();
  // A root stack wins over nested examples or alternative deployments.
  const paths = [...files.keys()].filter((path) => !isTest(path));
  const stacks = paths.filter((path) => compose.test(leaf(path)));
  const rootCompose = stacks.some((path) => !dirname(path));
  const rootKube = paths.some(
    (path) => kubernetes.test(path) && !dirname(path).includes('/'),
  );
  const hasCompose = rootCompose || (!rootKube && stacks.length > 0);
  for (const [path, data] of files) {
    if (isTest(path)) continue;
    const dir = dirname(path),
      base = leaf(path);
    if (manifests.has(base) && dir) {
      const hint =
        base === 'Dockerfile' && leaf(dir) === 'src' && dirname(dir)
          ? leaf(dirname(dir))
          : leaf(dir);
      const dirs = folders.get(hint) ?? new Set<string>();
      dirs.add(dir);
      folders.set(hint, dirs);
    }
    const isCompose = compose.test(base);
    if (
      hasCompose
        ? !isCompose || (rootCompose && dir)
        : !kubernetes.test(path) || (rootKube && dir.includes('/'))
    )
      continue;
    const lineCounter = new LineCounter();
    const cite: Citation = (node) => ({
      source_file: path,
      line:
        isScalar(node) && node.range
          ? lineCounter.linePos(node.range[0]).line
          : 1,
    });
    try {
      const docs = parseAllDocuments(decoder.decode(data), {
        lineCounter,
        logLevel: 'silent',
      });
      if (docs.some((doc) => doc.errors.length))
        throw Error('Invalid manifest');
      if (isCompose) {
        if (docs.length !== 1) throw Error('Multiple Compose documents');
        const result = composeUnits(docs[0], path, cite);
        // The saved format uses the service name as its ID. Do not mix
        // edges from separate Compose stacks that reuse that name.
        for (const unit of result.candidates.keys())
          if (units.has(unit.name)) throw Error('Overlapping Compose stacks');
        for (const [unit, names] of result.candidates) {
          units.set(unit.name, unit);
          hints.set(unit, names);
        }
        for (const [root, owners] of result.contexts)
          if (owners.length === 1) roots.set(root, owners[0]);
        links.push(...result.links);
      } else {
        for (const doc of docs)
          kubernetesUnit(doc.contents, path, cite, workloads, endpoints);
      }
    } catch {
      coverage.skipped_manifests++;
    }
  }
  const counts = new Map<string, number>();
  for (const { unit } of workloads)
    counts.set(unit.name, (counts.get(unit.name) ?? 0) + 1);
  // Container names are unique in the saved map. Never combine namespaces.
  for (const { unit, image } of workloads) {
    if (counts.get(unit.name) !== 1) continue;
    units.set(unit.name, unit);
    hints.set(unit, [imageName(image), unit.name]);
  }
  const routes = new Map<string, Workload | null>();
  for (const { scope, name, selector } of endpoints) {
    const key = JSON.stringify([scope, name]);
    const matches = selector.size
      ? workloads.filter(
          (w) =>
            w.scope === scope &&
            [...selector].every(([k, v]) => w.labels.get(k) === v),
        )
      : [];
    routes.set(
      key,
      !routes.has(key) && matches.length === 1 ? matches[0] : null,
    );
  }
  for (const { unit, scope, targets } of workloads) {
    if (!units.has(unit.name)) continue;
    const seen = new Set<string>();
    for (const [host, evidence] of targets) {
      const target = routes.get(JSON.stringify([scope, host]))?.unit;
      if (
        !target ||
        !units.has(target.name) ||
        target === unit ||
        seen.has(target.name)
      )
        continue;
      seen.add(target.name);
      links.push({
        from: unit.name,
        to: target.name,
        label: 'Configured endpoint',
        evidence,
        description:
          unit.name +
          ' names the Kubernetes Service ' +
          host +
          ' in its environment. Its selector matches ' +
          target.name +
          '. Traffic is unverified.',
      });
    }
  }
  const bound = new Set(roots.values()),
    byDir = new Map<string, Unit | null>();
  for (const [unit, names] of hints) {
    if (bound.has(unit) || units.get(unit.name) !== unit) continue;
    const dirs = new Set(
      names.flatMap((name) => [...(folders.get(name) ?? [])]),
    );
    if (dirs.size !== 1) continue;
    const [dir] = dirs;
    if (!roots.has(dir)) byDir.set(dir, byDir.has(dir) ? null : unit);
  }
  for (const [dir, unit] of byDir)
    if (unit) {
      roots.set(dir, unit);
      unit.description += ' Source directory inferred from the name.';
    }
  return { units, roots, links };
}
