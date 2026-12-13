import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowDownLeft,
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
import { getMap, listMaps, saveMapFile } from './session';
import { answerInTab } from './questions';
import type { BrowserMap, Link } from './map';
import {
  projectView,
  levels,
  number,
  plural,
  type View,
  type Item,
  type Level,
} from './view';
import './Architecture.scss';

function icon(item: Item) {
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

function Diagram({
  view,
  selected,
  select,
  level,
  drill,
  showAll,
}: {
  view: View;
  selected: Item;
  select: (id: string) => void;
  level: Level;
  drill?: () => void;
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
  const size = connected
    ? level === 'Context' && set.length === 5
      ? 5
      : 4
    : 6;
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
    <div className="arch-stage">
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
            {level === 'Context' && (
              <p>
                No external client imports identified.{' '}
                {drill && (
                  <button onClick={drill}>
                    Explore containers <ArrowRight size={15} />
                  </button>
                )}
              </p>
            )}
            {level === 'Container' && (
              <p>
                No connections recorded for this container.{' '}
                {drill && (
                  <button onClick={drill}>
                    Explore components <ArrowRight size={15} />
                  </button>
                )}
              </p>
            )}
            {level === 'Portfolio' && (
              <p>Choose a repository to explore its system context.</p>
            )}
            {level === 'Component' && (
              <p>
                No connections recorded for this component in the selected
                container.
              </p>
            )}
          </div>
        )}
      </div>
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
      incoming: view.incoming.get(item.id)?.map((e) => e.from),
      outgoing: view.outgoing.get(item.id)?.map((e) => e.to),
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
          {incoming ? 'Used by' : 'Depends on'}{' '}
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
                <span>{target}</span>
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
          <h2>{item.name}</h2>
        </div>
      </div>
      {chat ? (
        <Chat item={item} view={view} map={map} />
      ) : (
        <div className="arch-details">
          <p>{item.description}</p>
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
  const { state } = useLocation();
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
  const container =
    map.containers.find((c) => c.name === state?.container)?.name ??
    map.components[0]?.container ??
    map.containers[0]?.name ??
    '';
  const view = useMemo(
    () => projectView(level, map, projects, container),
    [level, map, projects, container],
  );
  const selected =
    view.byId.get(selectedId) ??
    (level === 'Portfolio' ? view.byId.get(active.task_id) : undefined) ??
    view.items[0];
  const { metadata } = map;
  const coverage = metadata.coverage;
  const go = (target: Level, project = active.task_id, scope = '') => {
    navigate('/code-architecture', {
      state: { project, level: target, container: scope },
    });
    setSearch('');
    setMode('Diagram');
    setSelectedId('');
    setChat(false);
    setCoverageOpen(false);
  };
  const select = (id: string) => {
    if (level === 'Portfolio') {
      go('Context', id);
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
            map.components.some((c) => c.container === selected?.name)
          ? 'Explore components'
          : undefined;
  const drill = next
    ? () =>
        go(
          levels[levels.indexOf(level) + 1],
          active.task_id,
          level === 'Container' ? selected.name : '',
        )
    : undefined;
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
    Component: 'component',
  };
  const titles = {
    Portfolio: 'Repository portfolio',
    Context: 'System context',
    Container: 'Containers',
    Component: 'Components',
  };
  const scopeKey = [level, container, active.task_id, selected?.id].join('|');
  return (
    <div className="arch">
      <div className="arch-bar">
        <label className="arch-project">
          <FolderGit2 size={19} />
          <select
            aria-label="Repository"
            value={active.task_id}
            onChange={(e) => go('Context', e.target.value)}
          >
            {projects.map((p) => (
              <option key={p.task_id} value={p.task_id}>
                {p.repo_name}
              </option>
            ))}
          </select>
          <ChevronDown size={16} />
        </label>
        <div className="arch-segment arch-levels">
          {levels.map((l) => (
            <button
              key={l}
              aria-pressed={level === l}
              onClick={() =>
                go(
                  l,
                  active.task_id,
                  l === 'Component' && level === 'Container' && selected
                    ? selected.id
                    : l === 'Component'
                      ? container
                      : '',
                )
              }
            >
              {l}
            </button>
          ))}
        </div>
        <button
          className="arch-download"
          title="Download C4 JSON for MCP"
          onClick={() => saveMapFile(active.task_id)}
        >
          <Download size={16} /> <span>Export</span> MCP
        </button>
      </div>
      <div className="arch-layout">
        <div className="arch-main">
          <div className="arch-heading">
            <div>
              <h1>{titles[level]}</h1>
              <p data-testid="map-summary">
                {level === 'Portfolio'
                  ? number(view.items.length) +
                    (view.items.length === 1 ? ' repository' : ' repositories')
                  : plural(view.items.length, nouns[level]) +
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
            {level === 'Component' && (
              <label>
                <Layers size={15} />
                <select
                  aria-label="Container scope"
                  value={container}
                  onChange={(e) =>
                    go('Component', active.task_id, e.target.value)
                  }
                >
                  {map.containers.map((c) => (
                    <option key={c.name}>{c.name}</option>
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
                {coverage?.archive_files
                  ? metadata.scan_summary
                  : 'Previous scan · Rescan in Workspace'}{' '}
                <Info size={14} />
              </button>
            )}
          </div>
          {coverageOpen && level !== 'Portfolio' && (
            <div className="arch-coverage">
              {coverage?.archive_files ? (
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
                    Containers are inferred unless declared in Compose. Links
                    show static evidence. Import links cover Python and
                    JavaScript or TypeScript. Dynamic calls and deployment
                    topology may be missing.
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
              No components found in this container. Choose another container
              above.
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
          ) : (
            <Diagram
              key={scopeKey}
              view={view}
              selected={selected}
              select={select}
              level={level}
              drill={drill}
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
            repoUrl={
              active.url.startsWith('https://github.com/')
                ? active.url
                : undefined
            }
          />
        )}
      </div>
    </div>
  );
}
