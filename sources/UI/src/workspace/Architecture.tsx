import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowDownLeft,
  ArrowLeft,
  User,
  ArrowUpRight,
  ArrowRight,
  ArrowUp,
  Boxes,
  Box,
  Braces,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  CircleDashed,
  Database,
  Download,
  FileCode2,
  FolderGit2,
  Globe2,
  Info,
  Layers,
  List,
  MessagesSquare,
  Network,
  Search,
  Server,
  X,
} from 'lucide-react';
import { getMap, listMaps, saveMapFile, downloadFile } from './session';
import { dependencyReview } from './dependencyReview';
import { answerInTab } from './questions';
import { publicRepo, type BrowserMap, type Link } from './map';
import {
  projectView,
  selectionLinks,
  levels,
  number,
  plural,
  type View,
  type Item,
  type Level,
} from './view';
import './Architecture.scss';
import { ScopeDiagram, CodeDiagram } from './ScopeDiagram';

function icon(item: Item) {
  if (item.kind === 'person') return User;
  if (item.kind === 'store') return Database;
  if (item.kind === 'external')
    return /Redis|PostgreSQL|MySQL|MongoDB|ClickHouse/.test(item.name)
      ? Database
      : Globe2;
  if (item.kind === 'project')
    return item.type === 'Repository' ? FolderGit2 : Boxes;
  if (item.kind === 'container') return Server;
  return item.type === 'module' ? Box : Braces;
}
function Tile({
  item,
  selected,
  onClick,
}: {
  item: Item;
  selected: boolean;
  onClick: () => void;
}) {
  const Icon = icon(item);
  return (
    <button
      className="arch-tile"
      data-testid="map-node"
      aria-pressed={selected}
      onClick={onClick}
      title={item.name}
    >
      <Icon size={22} />
      <span>
        <strong>{item.name}</strong>
        <small>{item.subtitle}</small>
      </span>
    </button>
  );
}

function ComponentDiagram({
  view,
  selected,
  select,
  scope,
  showAll,
}: {
  view: View;
  selected: Item;
  select: (id: string) => void;
  scope: string;
  showAll: () => void;
}) {
  const [page, setPage] = useState(0);
  const incoming = view.incoming.get(selected.id)!;
  const outgoing = view.outgoing.get(selected.id)!;
  const neighbors = new Map<string, { incoming?: Link; outgoing?: Link }>();
  for (const link of outgoing) neighbors.set(link.to, { outgoing: link });
  for (const link of incoming)
    neighbors.set(link.from, { ...neighbors.get(link.from), incoming: link });
  const related = [...neighbors.keys()].map((id) => view.byId.get(id)!);
  const connected = related.length > 0;
  const set = connected ? related : view.items;
  const others = connected
    ? view.items.filter((item) => item !== selected && !neighbors.has(item.id))
    : [];
  const size = connected ? 4 : 12;
  const visible = set.slice(page * size, (page + 1) * size);
  const tile = (item: Item) => (
    <Tile
      key={item.id}
      item={item}
      selected={item.id === selected.id}
      onClick={() => select(item.id)}
    />
  );
  return (
    <div className="arch-stage component-scope">
      <div className="scope-component-label">
        <Server size={16} /> {scope}
      </div>
      <div className="arch-canvas">
        {connected ? (
          <div
            className="arch-branches"
            style={{ '--rows': visible.length } as React.CSSProperties}
          >
            <div className="arch-hub">{tile(selected)}</div>
            <div className="arch-peers">
              {visible.map((item, i) => {
                const pair = neighbors.get(item.id)!;
                const link = pair.outgoing ?? pair.incoming!;
                const incomingOnly = !pair.outgoing;
                const label =
                  pair.outgoing && pair.incoming
                    ? 'both ways'
                    : link.label.replaceAll('_', ' ');
                const y = (visible.length / 2 - i) * 100;
                const direction = y > 50 ? -1 : 1;
                const path =
                  y === 50
                    ? 'M0 50 H100'
                    : 'M0 ' +
                      y +
                      ' H15 Q22 ' +
                      y +
                      ' 22 ' +
                      (y + direction * 8) +
                      ' V' +
                      (50 - direction * 8) +
                      ' Q22 50 30 50 H100';
                return (
                  <div key={item.id} className="arch-branch">
                    <div
                      className={
                        'arch-wire' +
                        (incomingOnly
                          ? ' reverse'
                          : pair.incoming
                            ? ' both'
                            : '')
                      }
                      title={link.description}
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                      >
                        <path d={path} vectorEffect="non-scaling-stroke" />
                      </svg>
                      <span>
                        {pair.incoming && '← '}
                        {label}
                        {pair.outgoing && pair.incoming && ' →'}
                      </span>
                    </div>
                    {tile(item)}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="arch-unlinked">
            <div className="arch-grid">{visible.map(tile)}</div>
            <p>No direct links recorded for {selected.name} in this scope.</p>
          </div>
        )}
      </div>
      {others.length > 0 && (
        <div className="arch-siblings">
          <span>Other modules</span>
          {others.slice(0, 12).map((item) => (
            <button
              key={item.id}
              title={item.file ?? item.name}
              onClick={() => select(item.id)}
            >
              {item.name}
            </button>
          ))}
          {others.length > 12 && (
            <button onClick={showAll}>+{others.length - 12} more</button>
          )}
        </div>
      )}
      <div className="arch-foot">
        <span>
          {connected
            ? plural(set.length, 'neighbor')
            : plural(set.length, 'item')}
          {set.length > size
            ? ' · ' + (page * size + 1) + '–' + (page * size + visible.length)
            : ''}
        </span>
        {set.length > size && (
          <span className="arch-pager">
            <button
              aria-label="Previous group"
              disabled={!page}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <button
              aria-label="Next group"
              disabled={(page + 1) * size >= set.length}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight size={17} />
            </button>
          </span>
        )}
        <button onClick={showAll}>
          Browse all {number(view.items.length)} <ArrowRight size={15} />
        </button>
      </div>
    </div>
  );
}

function Chat({
  item,
  view,
  map,
}: {
  item: Item;
  view: View;
  map: BrowserMap;
}) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<
    { q: string; text: string; source: string }[]
  >([]);
  const end = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController>();
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages, busy]);
  async function ask(input: string) {
    const q = input.trim();
    if (!q || busy) return;
    setBusy(true);
    setQuestion('');
    const job = new AbortController();
    controller.current = job;
    const node = {
      name: item.name,
      file: item.file && item.file + (item.line ? ' L' + item.line : ''),
      description: item.description,
      ...selectionLinks(view, item, map),
    };
    try {
      const answer = await answerInTab(
        {
          message: q,
          selection: { node },
          architecture: {
            system: map.system_context,
            components: (item.kind === 'container'
              ? map.components.filter((c) => c.container === item.name)
              : item.kind === 'project'
                ? map.components
                : []
            ).map(({ name, description, container }) => ({
              name,
              description,
              container,
            })),
          },
        },
        job.signal,
      );
      if (!job.signal.aborted)
        setMessages((prev) => [...prev, { q, ...answer }]);
    } catch {
      if (!job.signal.aborted)
        setMessages((prev) => [
          ...prev,
          {
            q,
            text: 'Unable to answer. Try a question about a recorded connection.',
            source: 'graph',
          },
        ]);
    } finally {
      if (!job.signal.aborted) setBusy(false);
    }
  }
  return (
    <div className="arch-chat">
      <div className="arch-chat-log" aria-live="polite">
        {!messages.length && (
          <p>Ask about {item.name} and its recorded connections.</p>
        )}
        {messages.map((m, i) => (
          <div key={i}>
            <p className="arch-question">{m.q}</p>
            <small>
              {m.source === 'device' ? 'On-device model' : 'Map evidence'}
            </small>
            <p>{m.text}</p>
          </div>
        ))}
        {busy && <p>Checking the map…</p>}
        <div ref={end} />
      </div>
      <div className="arch-prompts">
        {['What calls this?', 'What does it depend on?'].map((q) => (
          <button key={q} disabled={busy} onClick={() => ask(q)}>
            {q}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
      >
        <input
          aria-label="Ask about selection"
          placeholder="Ask about this selection…"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <button aria-label="Send question" disabled={!question.trim() || busy}>
          <ArrowUp size={18} />
        </button>
      </form>
    </div>
  );
}

function Inspector({
  view,
  item,
  map,
  select,
  drill,
  next,
  chat,
  setChat,
  repoUrl,
}: {
  view: View;
  item: Item;
  map: BrowserMap;
  select: (id: string) => void;
  drill?: () => void;
  next?: string;
  chat: boolean;
  setChat: (chat: boolean) => void;
  repoUrl?: string;
}) {
  const Icon = icon(item);
  const source = (file: string, line?: number) => {
    const revision = map.metadata.coverage?.revision;
    const text = file + (line ? ' L' + line : '');
    return (
      <span className="arch-path">
        <FileCode2 size={15} />
        {repoUrl && revision ? (
          <a
            href={
              repoUrl +
              '/blob/' +
              revision +
              '/' +
              file.split('/').map(encodeURIComponent).join('/') +
              (line ? '#L' + line : '')
            }
            target="_blank"
            rel="noreferrer"
          >
            {text} ↗
          </a>
        ) : (
          text
        )}
      </span>
    );
  };
  const section = (links: Link[], incoming: boolean) => {
    if (!links.length) return null;
    return (
      <section>
        <h3>
          {incoming ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
          {incoming ? 'Incoming links' : 'Outgoing links'}{' '}
          <small>{number(links.length)}</small>
        </h3>
        {links.map((link, i) => {
          const target = incoming ? link.from : link.to;
          const ev = link.evidence;
          const TargetIcon = icon(view.byId.get(target)!);
          return (
            <div className="arch-evidence" key={i}>
              <button onClick={() => select(target)}>
                <TargetIcon size={16} />
                <span>{view.byId.get(target)?.name}</span>
                <small>{link.label.replaceAll('_', ' ')}</small>
                <ChevronRight size={15} />
              </button>
              <details>
                <summary>
                  {ev?.references
                    ? plural(ev.references, 'reference')
                    : 'Evidence'}
                </summary>
                <p>{link.description}</p>
                {ev && source(ev.source_file, ev.line)}
                {ev?.target_file && source(ev.target_file)}
              </details>
            </div>
          );
        })}
      </section>
    );
  };
  const coverage = map.metadata.coverage;
  const [limit, setLimit] = useState(20);
  return (
    <aside className="arch-inspector" aria-label="Selection">
      <div className="arch-segment">
        <button aria-pressed={!chat} onClick={() => setChat(false)}>
          <Info size={16} /> Details
        </button>
        <button aria-pressed={chat} onClick={() => setChat(true)}>
          <MessagesSquare size={16} /> Chat
        </button>
      </div>
      <div className="arch-inspector-title">
        <Icon size={24} />
        <div>
          <small>{item.type}</small>
          <h2>
            {item.type === 'Repository'
              ? item.name.split('/').pop()
              : item.name}
          </h2>
        </div>
      </div>
      {chat ? (
        <Chat item={item} view={view} map={map} />
      ) : (
        <div className="arch-details">
          <p>{item.description}</p>
          {(item.kind === 'container' || item.kind === 'store') && (
            <>
              {!view.incoming.get(item.id)?.length && (
                <p>
                  No incoming links recorded. Check shared settings and
                  deployment overrides.
                </p>
              )}
              <button
                className="arch-review"
                onClick={() =>
                  downloadFile(
                    item.name + '-review.txt',
                    dependencyReview(map, item.id),
                    'text/plain;charset=utf-8',
                  )
                }
              >
                <Download size={16} /> Download dependency review
              </button>
            </>
          )}
          {drill && (
            <button className="arch-primary" onClick={drill}>
              {next}
              <ArrowRight size={17} />
            </button>
          )}
          {item.kind === 'project' && (
            <>
              <div className="arch-facts">
                <div>
                  <span>Languages</span>
                  <strong>
                    {map.system_context.languages
                      .map((l) => l.language)
                      .join(', ') || 'Unknown'}
                  </strong>
                </div>
                {coverage?.revision && (
                  <div>
                    <span>Revision</span>
                    <code>{coverage.revision.slice(0, 8)}</code>
                  </div>
                )}
              </div>
            </>
          )}
          {item.file && !item.files && source(item.file, item.line)}
          {item.kind === 'component' &&
            map.client_references
              ?.filter((r) => r.from === item.id)
              .map((r) => (
                <div key={r.to} className="arch-ref">
                  Client import · {r.to}{' '}
                  {r.evidence &&
                    source(r.evidence.source_file, r.evidence.line)}
                </div>
              ))}
          {item.kind === 'container' &&
            map.source_dependencies
              ?.filter((r) => r.from === item.id)
              .map((r) => (
                <div key={r.to} className="arch-ref">
                  Source import from {r.to} · runtime unverified{' '}
                  {r.evidence &&
                    source(r.evidence.source_file, r.evidence.line)}
                </div>
              ))}
          {section(view.outgoing.get(item.id)!, false)}
          {section(view.incoming.get(item.id)!, true)}
          {item.files && (
            <section>
              <h3>
                <FileCode2 size={16} />
                Source files <small>{number(item.files.length)}</small>
              </h3>
              {item.files.slice(0, limit).map((f) => (
                <div key={f}>{source(f)}</div>
              ))}
              {limit < item.files.length && (
                <button
                  className="arch-more"
                  onClick={() => setLimit(limit + 30)}
                >
                  Show more files
                </button>
              )}
            </section>
          )}
        </div>
      )}
    </aside>
  );
}

export default function Architecture() {
  // Keep repository identifiers and private container names out of request URLs.
  const navigate = useNavigate();
  const { state, key } = useLocation();
  const previous = useRef(
    new Map<
      string,
      { id: string; mode: 'Diagram' | 'Data'; chat: boolean; search: string }
    >(),
  );
  const mcp = useRef<HTMLDialogElement>(null);
  const projects = useMemo(() => listMaps(), []);
  const active =
    projects.find((p) => p.task_id === state?.project) ?? projects[0];
  const map = useMemo(() => getMap(active.task_id), [active.task_id]);
  const level = levels.find((l) => l === state?.level) ?? 'Context';
  const [mode, setMode] = useState<'Diagram' | 'Data'>('Diagram');
  const [search, setSearch] = useState('');
  const [chat, setChat] = useState(false);
  const [coverageOpen, setCoverageOpen] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const scopes = [...map.containers, ...(map.source_groups ?? [])];
  const preferred = useMemo(() => {
    const implemented = new Set(map.components.map((c) => c.container));
    const services = projectView('Container', map, projects, '').items;
    return (
      services.find((s) => implemented.has(s.id))?.id ??
      map.components[0]?.container ??
      services[0]?.id ??
      ''
    );
  }, [map, projects]);
  const container =
    scopes.find((c) => c.name === state?.container)?.name ?? preferred;
  const modules = useMemo(
    () => projectView('Component', map, projects, container),
    [map, projects, container],
  );
  const component =
    modules.byId.get(state?.component)?.id ?? modules.items[0]?.id ?? '';
  const view = useMemo(
    () =>
      level === 'Component'
        ? modules
        : projectView(level, map, projects, container, component),
    [level, map, projects, container, component, modules],
  );
  const focus =
    level === 'Container'
      ? container
      : level === 'Component'
        ? component
        : level === 'Code'
          ? state?.symbol
          : undefined;
  const selected =
    view.items.find((i) => i.id === selectedId) ??
    view.items.find((i) => i.id === focus) ??
    (level === 'Portfolio' ? view.byId.get(active.task_id) : undefined) ??
    view.items[0];
  const { metadata } = map;
  const coverage = metadata.coverage;
  React.useLayoutEffect(() => {
    const saved = previous.current.get(key);
    setSelectedId(saved?.id ?? '');
    setMode(saved?.mode ?? 'Diagram');
    setSearch(saved?.search ?? '');
    setChat(saved?.chat ?? false);
    setCoverageOpen(false);
  }, [key]);
  const go = (
    target: Level,
    project = active.task_id,
    scope = '',
    module = '',
    symbol = '',
  ) => {
    previous.current.set(key, { id: selected?.id ?? '', mode, chat, search });
    navigate('/code-architecture', {
      state: {
        project,
        level: target,
        container: scope,
        component: module,
        symbol,
        parent: level,
      },
    });
  };
  const select = (id: string) => {
    if (level === 'Portfolio') {
      go('Context', id);
      return;
    }
    const peer = view.byId.get(id);
    if (level === 'Code' && peer?.module && peer.module !== component) {
      go('Code', active.task_id, container, peer.module, id);
      return;
    }
    setSelectedId(id);
    setSearch('');
    setChat(false);
  };
  const next =
    level === 'Portfolio'
      ? 'Open system context'
      : level === 'Context' && selected?.kind === 'project'
        ? 'Explore containers'
        : level === 'Container' &&
            map.components.some((c) => c.container === selected?.id)
          ? 'Explore components'
          : level === 'Component' && selected
            ? 'Explore code'
            : undefined;
  const goLevel = (target: Level) => {
    if (target === level) return;
    const dest = level === 'Container' && selected ? selected.id : container;
    const chosen =
      level === 'Component' && selected
        ? selected.id
        : dest === container
          ? component
          : '';
    go(
      target,
      active.task_id,
      dest,
      chosen,
      level === 'Code' ? selected?.id : state?.symbol,
    );
  };
  const drill = next
    ? () => goLevel(levels[levels.indexOf(level) + 1])
    : undefined;
  const module = modules.byId.get(component);
  const repo = publicRepo(active.url);
  const query = search.toLowerCase().trim();
  const results = useMemo(() => {
    if (!query) return view.items;
    const matches: Item[][] = [[], [], []];
    for (const item of view.items) {
      const name = item.name.toLowerCase();
      if (name === query || name.endsWith('/' + query)) matches[0].push(item);
      else if (name.includes(query)) matches[1].push(item);
      else if (
        [item.subtitle, item.file, ...(item.files ?? [])].some((text) =>
          text?.toLowerCase().includes(query),
        )
      )
        matches[2].push(item);
    }
    return matches.flat();
  }, [view, query]);
  const [limit, setLimit] = useState(60);
  const nouns = {
    Portfolio: 'repository',
    Context: 'system',
    Container: 'container',
    Component: map.source_groups?.some((u) => u.name === container)
      ? 'module'
      : 'component',
    Code: view.items[0]?.type === 'Source file' ? 'file' : 'symbol',
  };
  const titles = {
    Portfolio: 'Repository portfolio',
    Context: 'System context',
    Container: 'Containers',
    Component: 'Components',
    Code: 'Code',
  };
  const scopeKey = [
    level,
    container,
    component,
    active.task_id,
    selected?.id,
  ].join('|');
  return (
    <div className="arch">
      <div className="arch-bar">
        <div className="arch-project-wrap">
          <button
            className="arch-back"
            title={'Back to ' + (state?.parent ?? 'Workspace')}
            onClick={() =>
              state?.parent ? navigate(-1) : navigate('/workspace')
            }
          >
            <ArrowLeft size={17} /> Back
          </button>
          <label className="arch-project">
            <FolderGit2 size={19} />
            <select
              aria-label="Repository"
              title={active.repo_name}
              value={active.task_id}
              onChange={(e) => go('Context', e.target.value)}
            >
              {projects.map((p) => (
                <option key={p.task_id} value={p.task_id}>
                  {projects.length === 1
                    ? p.repo_name.split('/').pop()
                    : p.repo_name}
                </option>
              ))}
            </select>
            <ChevronDown size={16} />
          </label>
        </div>
        <div className="arch-segment arch-levels">
          {levels.map((l) => (
            <button
              key={l}
              aria-pressed={level === l}
              title={
                l === 'Portfolio'
                  ? 'Saved repositories'
                  : 'C4 level ' + levels.indexOf(l)
              }
              onClick={() => goLevel(l)}
            >
              {l}
            </button>
          ))}
        </div>
        <button
          className="arch-download"
          onClick={() => mcp.current?.showModal()}
        >
          <Download size={16} /> MCP
        </button>
        <dialog ref={mcp} className="arch-mcp">
          <form method="dialog">
            <h2>Use this map with MCP</h2>
            <button aria-label="Close MCP setup">
              <X size={20} />
            </button>
          </form>
          <p>
            Download a snapshot of {active.repo_name}. It contains paths, names
            and relationships. Only share it with a trusted reviewer.
          </p>
          <button
            className="arch-primary"
            onClick={() => saveMapFile(active.task_id)}
          >
            <Download size={16} />
            Download C4 JSON
          </button>
          <h3>Local MCP client</h3>
          <p>
            From the KnowledgeForge checkout, use this stdio command with the
            absolute paths to the script and your saved map.
          </p>
          <code>uv run --script scripts/map_mcp.py /path/to/map.json</code>
          <h3>Review a diff</h3>
          <p>
            Ask your client to call <b>review_diff</b> with changed paths. Or
            run this in the repository under review with a map of the merge
            base.
          </p>
          <code>
            uv run /path/to/KnowledgeForge/scripts/review_mr.py
            /path/to/map.json --base origin/main
          </code>
        </dialog>
      </div>
      <div className="arch-layout">
        <div className="arch-main">
          <div className="arch-heading">
            <div>
              <h1>
                {level === 'Component' &&
                map.source_groups?.some((u) => u.name === container)
                  ? 'Source modules'
                  : titles[level]}
              </h1>
              <p data-testid="map-summary">
                {level === 'Portfolio'
                  ? number(view.items.length) +
                    (view.items.length === 1 ? ' repository' : ' repositories')
                  : (level === 'Context'
                      ? plural(
                          view.items.filter((i) => i.kind !== 'person').length,
                          'system',
                        ) +
                        ' · ' +
                        plural(
                          view.items.filter((i) => i.kind === 'person').length,
                          'role',
                        )
                      : plural(view.items.length, nouns[level])) +
                    ' · ' +
                    plural(view.links.length, 'connection')}
              </p>
            </div>
            <div className="arch-tools">
              <label className="arch-search">
                <Search size={16} />
                <input
                  aria-label="Search current level"
                  placeholder="Find in this view"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setLimit(60);
                  }}
                />
                {search && (
                  <button
                    aria-label="Clear search"
                    onClick={() => setSearch('')}
                  >
                    <X size={15} />
                  </button>
                )}
              </label>
              <div className="arch-segment">
                {(['Diagram', 'Data'] as const).map((m) => (
                  <button
                    key={m}
                    aria-pressed={!query && mode === m}
                    onClick={() => {
                      setSearch('');
                      setMode(m);
                    }}
                  >
                    {m === 'Diagram' ? (
                      <Network size={16} />
                    ) : (
                      <List size={16} />
                    )}
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="arch-sub">
            {(level === 'Component' || level === 'Code') && (
              <label>
                <Layers size={15} />
                <select
                  aria-label={
                    map.source_groups?.some((u) => u.name === container)
                      ? 'Source group'
                      : 'Container scope'
                  }
                  value={container}
                  onChange={(e) => go(level, active.task_id, e.target.value)}
                >
                  {scopes
                    .filter(
                      (c) =>
                        c.name === container ||
                        map.components.some((m) => m.container === c.name),
                    )
                    .map((c) => (
                      <option key={c.name}>{c.name}</option>
                    ))}
                </select>
                <ChevronDown size={14} />
              </label>
            )}
            {level === 'Code' && component && (
              <label>
                <Box size={15} />
                <select
                  aria-label="Component scope"
                  value={component}
                  onChange={(e) =>
                    go('Code', active.task_id, container, e.target.value)
                  }
                >
                  {modules.items.map((c) => (
                    <option key={c.id} title={c.file} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <ChevronDown size={14} />
              </label>
            )}
            {level !== 'Portfolio' && (
              <button
                onClick={() => setCoverageOpen(!coverageOpen)}
                aria-expanded={coverageOpen}
                className={metadata.partial ? 'partial' : ''}
              >
                {metadata.partial ? (
                  <CircleDashed size={15} />
                ) : (
                  <CheckCircle2 size={15} />
                )}{' '}
                {coverage?.indexed_symbols !== undefined
                  ? metadata.scan_summary
                  : 'Previous scan · Rescan in Workspace'}{' '}
                <Info size={14} />
              </button>
            )}
          </div>
          {coverageOpen && level !== 'Portfolio' && (
            <div className="arch-coverage">
              {coverage?.indexed_symbols !== undefined ? (
                <>
                  <p>
                    Archive contains {plural(coverage.archive_files, 'file')}.{' '}
                    {plural(metadata.files_scanned, 'supported source file')}{' '}
                    parsed, including {number(coverage.test_files)} test or
                    fixture files excluded from the runtime map.
                  </p>
                  <p>
                    {number(metadata.files_skipped)} source files skipped ·{' '}
                    {number(coverage.skipped_manifests)} manifests skipped ·{' '}
                    {plural(coverage.syntax_warnings, 'file')} with syntax
                    warnings.
                  </p>
                  <p>
                    {plural(coverage.indexed_symbols, 'symbol')} indexed. Code
                    shows static calls, including Go calls within a service.
                    Generated stubs and large scopes use the file view.
                  </p>
                  <p>
                    Compose links show startup dependencies. Plain Kubernetes
                    manifests can show configured endpoints. The scanner prefers
                    root deployments, then Compose within the same level.
                    Neither proves runtime traffic. Imports cover Python,
                    JavaScript and TypeScript. Missing links may need manual
                    review.
                  </p>
                </>
              ) : (
                <p>
                  This map uses the previous scanner. Use Rescan in Workspace
                  for complete source coverage.
                </p>
              )}
            </div>
          )}
          {!selected ? (
            <div className="arch-empty">
              {level === 'Container' ? (
                <div>
                  <p>
                    No application or data store could be identified from this
                    scan.
                  </p>
                  {map.components.length > 0 && (
                    <button
                      className="arch-primary"
                      onClick={() => goLevel('Component')}
                    >
                      Browse source modules <ArrowRight size={16} />
                    </button>
                  )}
                </div>
              ) : (
                <p>
                  No source files found for {container}. Choose another scope
                  above to explore its implementation.
                </p>
              )}
            </div>
          ) : query || mode === 'Data' ? (
            <div className="arch-data" key={level + container + query}>
              <div className="arch-data-head">
                <span>
                  {query ? number(results.length) + ' matches' : 'Name'}
                </span>
                <span>Incoming</span>
                <span>Outgoing</span>
              </div>
              {results.slice(0, limit).map((i) => {
                const Icon = icon(i);
                return (
                  <button
                    key={i.id}
                    data-testid="data-row"
                    aria-pressed={selected === i}
                    onClick={() => {
                      select(i.id);
                      if (query) setMode('Diagram');
                    }}
                  >
                    <span>
                      <Icon size={19} />
                      <span>
                        <strong>{i.name}</strong>
                        <small>
                          {query
                            ? (i.files?.find((f) =>
                                f.toLowerCase().includes(query),
                              ) ??
                              i.file ??
                              i.subtitle)
                            : i.subtitle}
                        </small>
                      </span>
                    </span>
                    <span>{number(view.incoming.get(i.id)!.length)}</span>
                    <span>{number(view.outgoing.get(i.id)!.length)}</span>
                  </button>
                );
              })}
              {results.length > limit && (
                <button
                  className="arch-more"
                  onClick={() => setLimit(limit + 60)}
                >
                  Show more
                </button>
              )}
              {!results.length && (
                <div className="arch-empty">
                  No matches in this view. Try another name or file path.
                </div>
              )}
            </div>
          ) : level === 'Portfolio' ? (
            <div className="arch-stage arch-portfolio">
              {projects.map((p) => (
                <article key={p.task_id}>
                  <button
                    data-testid="map-node"
                    onClick={() => select(p.task_id)}
                  >
                    <FolderGit2 size={26} />
                    <span>
                      <strong>{p.repo_name}</strong>
                      <small>
                        {view.byId.get(p.task_id)?.subtitle} · {p.summary}
                      </small>
                    </span>
                    <ArrowRight size={19} />
                  </button>
                  {p.container_names.length > 0 && (
                    <div className="arch-siblings">
                      <span>Containers</span>
                      {p.container_names.slice(0, 16).map((name) => (
                        <button
                          key={name}
                          onClick={() => go('Container', p.task_id, name)}
                        >
                          {name}
                        </button>
                      ))}
                      {p.container_names.length > 16 && (
                        <button onClick={() => go('Container', p.task_id)}>
                          +{p.container_names.length - 16} more
                        </button>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>
          ) : level === 'Container' || level === 'Context' ? (
            <ScopeDiagram
              view={view}
              selected={selected}
              select={select}
              scope={map.system_context.name}
              context={level === 'Context'}
            />
          ) : level === 'Code' ? (
            <CodeDiagram
              key={component}
              view={view}
              selected={selected}
              select={select}
              scope={
                module?.file && module.files?.length === 1
                  ? module.file
                  : component
              }
            />
          ) : (
            <ComponentDiagram
              key={scopeKey}
              view={view}
              selected={selected}
              select={select}
              scope={
                container +
                (map.source_groups?.some((u) => u.name === container)
                  ? ' · Source group, deployment unknown'
                  : ' · Container boundary')
              }
              showAll={() => setMode('Data')}
            />
          )}
        </div>
        {selected && (
          <Inspector
            key={scopeKey}
            view={view}
            item={selected}
            map={map}
            select={select}
            drill={drill}
            next={next}
            chat={chat}
            setChat={setChat}
            repoUrl={repo ? 'https://github.com/' + repo : undefined}
          />
        )}
      </div>
    </div>
  );
}
