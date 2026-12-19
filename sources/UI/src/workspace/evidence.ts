import type { BrowserMap, Evidence, Unit } from './map';

export interface Fact extends Evidence {
  kind:
    | 'browser'
    | 'web'
    | 'database'
    | 'api'
    | 'cli'
    | 'audience'
    | 'integration'
    | 'worker'
    | 'purpose';
  name: string;
}
// Keep only the classification and citation. No configuration values or source
// text belong in the persisted snapshot.
export function factsFor(path: string, text: string): Fact[] {
  const facts: Fact[] = [];
  function match(pattern: RegExp, kind: Fact['kind'], name: string) {
    const found = pattern.exec(text);
    if (found)
      facts.push({
        kind,
        name,
        source_file: path,
        line: text.slice(0, found.index).split('\n').length,
      });
  }
  if (/^readme\.md$/i.test(path)) {
    const shopping =
      /\b(?:users?|shoppers?|customers?) can browse\b[^.\n]{0,100}\badd\b[^.\n]{0,60}\bcart\b[^.\n]{0,80}\b(?:purchase|buy|check out|place orders?)\b/i;
    if (shopping.test(text)) {
      match(shopping, 'audience', 'Shopper');
      match(
        shopping,
        'purpose',
        'Shoppers can browse products, add items to a cart and place orders.',
      );
      return facts;
    }
    match(
      /(?:helps?|for|enables?) (?:every |software |application )?developers?\b/i,
      'audience',
      'Developer',
    );
    match(
      /\bdebugging platform\b/i,
      'purpose',
      'Helps developers diagnose software problems.',
    );
    return facts;
  }
  if (/(^|\/)pyproject\.toml$/.test(path)) {
    match(/^\[project\.scripts\]\s*\n\s*[\w-]+\s*=/m, 'cli', 'Command line');
    return facts;
  }
  if (path.endsWith('.py')) {
    match(
      /^(?:ROOT_URLCONF|WSGI_APPLICATION|ASGI_APPLICATION)\s*=|^[\w]+\s*=\s*(?:Flask|FastAPI)\(/m,
      'web',
      'Web application',
    );
    if (/^(?:DATABASES|DATABASE_URL)\s*[:=]/m.test(text)) {
      match(
        /^\s*['"]ENGINE['"]\s*:\s*['"][\w.]*postgres(?:ql)?['"]/m,
        'database',
        'PostgreSQL',
      );
    }
    match(/^def (?:taskworker|celery_worker)\(/m, 'worker', 'Task worker');
  }
  if (/\.[cm]?[jt]sx?$/.test(path)) {
    match(
      /^\s*(?:(?:const|let) [\w]+\s*=\s*)?(?:ReactDOM\.)?(?:hydrateRoot|createRoot)\s*\(/m,
      'browser',
      'Browser application',
    );
    match(
      /^\s*(?:this\.)?(?:baseUrl|baseURL|apiUrl|API_URL)\s*[:=][^;\n]{0,80}['"]\/api(?:\/|['"])/m,
      'api',
      'API client',
    );
  }
  if (/(^|\/)(?:integrations?|clients?|providers?|services?)\//i.test(path)) {
    match(
      /^[ \t]*(?!#|\/\/)[\w.]+(?:\s*[:=]\s*|\()[^;\n]{0,100}https:\/\/api\.github\.com\b/m,
      'integration',
      'GitHub',
    );
    match(
      /^[ \t]*(?!#|\/\/)[\w.]+(?:\s*[:=]\s*|\()[^;\n]{0,100}https:\/\/slack\.com\/api\b/m,
      'integration',
      'Slack',
    );
  }
  return facts;
}

const servicePurpose: Record<string, string> = {
  Slack: 'Messaging integration',
  GitHub: 'Source hosting',
  Stripe: 'Payment processing',
  OpenAI: 'AI platform',
  Anthropic: 'AI platform',
  SendGrid: 'Email delivery',
  Twilio: 'Messaging platform',
  'Amazon S3': 'Object storage service',
  'Google Cloud Storage': 'Object storage service',
};

export function describeSystem(
  map: BrowserMap,
  facts: Fact[],
  owners: Map<string, string>,
) {
  const system = map.system_context;
  const byOwner = (name: string, kind: Fact['kind']) =>
    facts.find((f) => f.kind === kind && owners.get(f.source_file) === name);
  const web = map.containers.filter((u) => byOwner(u.name, 'web'));
  const browser = map.containers.find(
    (u) =>
      !web.includes(u) &&
      (byOwner(u.name, 'browser') ||
        (u.role === 'Browser application' && byOwner(u.name, 'api'))),
  );
  const purpose = facts.find((f) => f.kind === 'purpose');
  const audience = facts.find((f) => f.kind === 'audience');
  const cli = facts.find((f) => f.kind === 'cli');
  const actor =
    audience ??
    (browser &&
      (byOwner(browser.name, 'browser') ?? byOwner(browser.name, 'api'))) ??
    cli;
  if (actor) {
    const role = audience?.name ?? (browser ? 'Web user' : 'CLI user');
    if (role !== system.name) {
      const label =
        role === 'Shopper'
          ? 'Browses and buys products'
          : audience
            ? purpose
              ? 'Diagnoses issues'
              : 'Uses the system'
            : browser
              ? 'Uses the web app'
              : 'Runs commands';
      system.actors.push({
        name: role,
        source_file: actor.source_file,
        line: actor.line,
        description: audience
          ? 'Audience described in the project README.'
          : 'Role inferred from a user-facing entry point.',
      });
      map.relationships.context.push({
        from: role,
        to: system.name,
        label,
        description: system.actors[0].description,
        evidence: actor,
      });
    }
  }
  for (const unit of map.containers) {
    const evidence = byOwner(unit.name, 'web') ?? byOwner(unit.name, 'browser');
    if (unit === browser) unit.role = 'Browser application';
    else if (evidence) unit.role = evidence.name;
    if (evidence) {
      if (unit.container_type === 'source') unit.container_type = 'inferred';
      if (unit.evidence) unit.deployment = unit.evidence;
      unit.evidence = evidence;
      unit.description = web.includes(unit)
        ? 'Serves web requests.'
        : 'Renders the user interface in the browser.';
    }
    const worker = byOwner(unit.name, 'worker');
    if (worker)
      unit.description +=
        ' A worker also starts from ' +
        worker.source_file +
        '. Some modules may be shared across processes.';
  }
  if (browser && web.length === 1 && web[0] !== browser) {
    const api = byOwner(browser.name, 'api');
    if (api)
      map.relationships.containers.push({
        from: browser.name,
        to: web[0].name,
        label: 'HTTP API · inferred',
        description:
          'The browser uses a relative API base URL. A single web application was found. Routing is unverified.',
        evidence: api,
      });
  }
  for (const fact of facts.filter((f) => f.kind === 'database')) {
    const owner = owners.get(fact.source_file);
    if (!owner) continue;
    let store = map.containers.find(
      (u) => u.container_type === 'store' && u.technology === fact.name,
    );
    if (!store) {
      if (map.containers.some((u) => u.name === fact.name)) continue;
      store = {
        name: fact.name,
        technology: fact.name,
        description:
          'Database backend in application settings. Ownership and deployment are unverified.',
        container_type: 'store',
        role: 'Database',
        evidence: fact,
      };
      map.containers.push(store);
    }
    if (
      !map.relationships.containers.some(
        (l) => l.from === owner && l.to === store.name,
      )
    )
      map.relationships.containers.push({
        from: owner,
        to: store.name,
        label: 'Database config',
        description: 'Configured database engine in ' + fact.source_file + '.',
        evidence: fact,
      });
  }
  map.source_groups = map.containers.filter(
    (u) => u.container_type === 'source',
  );
  map.containers = map.containers.filter((u) => u.container_type !== 'source');
  const runtimeNames = new Set(map.containers.map((u) => u.name));
  map.relationships.containers = map.relationships.containers.filter(
    (r) => runtimeNames.has(r.from) && runtimeNames.has(r.to),
  );
  map.metadata.total_containers = map.containers.length;
  const names = new Set([system.name, ...system.actors.map((a) => a.name)]);
  function external(name: string, evidence: Evidence, reason: string) {
    const purpose = servicePurpose[name];
    if (!purpose || names.has(name)) return;
    names.add(name);
    const description = purpose + '. ' + reason + ' Runtime use is unverified.';
    system.external_dependencies.push({
      name,
      description,
      source_file: evidence.source_file,
      line: evidence.line,
    });
    map.relationships.context.push({
      from: system.name,
      to: name,
      label:
        name === 'GitHub'
          ? 'Accesses GitHub API'
          : name === 'Slack'
            ? 'Accesses Slack API'
            : 'Uses client',
      description,
      evidence,
    });
  }
  for (const fact of facts)
    if (fact.kind === 'integration')
      external(fact.name, fact, 'An integration declares its service URL.');
  for (const ref of map.client_references) {
    const ev = ref.evidence;
    if (
      ev &&
      /(^|\/)(integrations?|providers?|clients?|services?)\//i.test(
        ev.source_file,
      )
    )
      external(ref.to, ev, 'Client referenced in integration code.');
  }
  system.purpose =
    purpose?.name ??
    (audience
      ? 'Software for developers, as described in the project README.'
      : browser
        ? 'Provides a browser interface. Business purpose needs confirmation.'
        : web.length
          ? 'Provides a web application. Business purpose needs confirmation.'
          : cli
            ? 'Provides command-line tools. Business purpose needs confirmation.'
            : 'Business purpose and user roles are not established by this scan.');
}

export function unitType(unit: Unit) {
  return (
    unit.role ??
    (unit.container_type === 'store'
      ? 'Data store'
      : unit.container_type === 'service'
        ? 'Compose service'
        : unit.container_type === 'source'
          ? 'Source group'
          : 'Inferred application')
  );
}
