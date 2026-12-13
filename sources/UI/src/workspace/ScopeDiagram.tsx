import React, { useMemo, useState } from 'react';
import dagre from 'dagre';
import {
  ArrowRight,
  Box,
  Boxes,
  Braces,
  Database,
  FileCode2,
  Globe2,
  User,
  Server,
  ArrowDownLeft,
  ArrowUpRight,
} from 'lucide-react';
import { plural, type Item, type View } from './view';
import './ScopeDiagram.scss';

interface Props {
  view: View;
  selected: Item;
  select: (id: string) => void;
  scope: string;
}

const height = 92;
function layout(view: View, horizontal: boolean, width: number) {
  const graph = new dagre.graphlib.Graph({ multigraph: true })
    .setGraph({
      rankdir: horizontal ? 'LR' : 'TB',
      nodesep: 24,
      ranksep: 28,
      marginx: 8,
      marginy: 8,
    })
    .setDefaultEdgeLabel(() => ({}));
  const key = new Map(view.items.map((item, i) => [item.id, 'n' + i]));
  view.items.forEach((item, i) =>
    graph.setNode('n' + i, {
      width,
      height: item.kind === 'person' ? height + 8 : height,
    }),
  );
  view.links.forEach((link, i) =>
    graph.setEdge(
      key.get(link.from)!,
      key.get(link.to)!,
      {
        width: Math.max(108, link.label.length * 6.2 + 16),
        height: 22,
        labelpos: 'c',
      },
      'e' + i,
    ),
  );
  dagre.layout(graph);
  return {
    width: graph.graph().width!,
    height: graph.graph().height!,
    nodes: view.items.map((item, i) => ({ item, ...graph.node('n' + i) })),
    edges: view.links.map((link, i) => ({
      link,
      ...(graph.edge({
        v: key.get(link.from)!,
        w: key.get(link.to)!,
        name: 'e' + i,
      }) as {
        points: { x: number; y: number }[];
        x: number;
        y: number;
        width: number;
      }),
    })),
  };
}

export function ScopeDiagram({
  view,
  selected,
  select,
  scope,
  context,
}: Props & { context: boolean }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current!;
    const update = () => setAvailable(el.clientWidth);
    const watcher = new ResizeObserver(update);
    watcher.observe(el);
    update();
    return () => watcher.disconnect();
  }, []);
  const horizontal = context && available > 1050;
  const width = context
    ? Math.max(130, Math.min(216, Math.floor((available - 60) / 2)))
    : 216;
  const graph = useMemo(
    () => layout(view, horizontal, width),
    [view, horizontal, width],
  );
  return (
    <div className="arch-stage">
      <div className="scope-scroll" ref={ref}>
        <div
          className={context ? 'scope-context' : 'scope-boundary'}
          data-testid={context ? 'system-context' : 'system-boundary'}
        >
          {!context && (
            <div className="scope-label">
              <Boxes size={16} /> {scope} <span>Software system</span>
            </div>
          )}
          <div
            style={{ width: graph.width, height: graph.height }}
            className="scope-graph"
          >
            <svg width={graph.width} height={graph.height} aria-hidden="true">
              <defs>
                <marker
                  id="scope-arrow"
                  viewBox="0 0 10 10"
                  refX="10"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M0 0L10 5L0 10Z" fill="#5378bb" />
                </marker>
              </defs>
              {graph.edges.map(({ link, points, x, y, width }, i) => (
                <g key={i}>
                  <polyline
                    stroke="#5378bb"
                    strokeWidth="1.7"
                    fill="none"
                    points={points.map((p) => p.x + ',' + p.y).join(' ')}
                    markerEnd="url(#scope-arrow)"
                  />
                  <rect
                    x={x - width / 2}
                    y={y - 10}
                    width={width}
                    height={20}
                    rx={4}
                    fill="#f7faff"
                  />
                  <text
                    x={x}
                    y={y + 4}
                    fill="#294f87"
                    textAnchor="middle"
                    fontSize="12"
                  >
                    {link.label.replaceAll('_', ' ')}
                  </text>
                </g>
              ))}
            </svg>
            {graph.nodes.map(({ item, x, y, width, height }) => {
              const Icon =
                item.kind === 'person'
                  ? User
                  : item.kind === 'store'
                    ? Database
                    : item.kind === 'project'
                      ? Boxes
                      : item.kind === 'external'
                        ? Globe2
                        : Server;
              return (
                <button
                  key={item.id}
                  data-testid="map-node"
                  className={'scope-node ' + item.kind}
                  aria-pressed={selected.id === item.id}
                  title={item.description}
                  style={{
                    left: x - width / 2,
                    top: y - height / 2,
                    width,
                    height,
                  }}
                  onClick={() => select(item.id)}
                >
                  <Icon size={18} />
                  <strong>{item.name}</strong>
                  <small>{item.type}</small>
                  {item.kind !== 'person' && (
                    <span>
                      {item.kind === 'project'
                        ? 'System in scope'
                        : item.subtitle}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="arch-foot">
        {context ? (
          <span>
            {view.items.some((i) => i.kind === 'person')
              ? 'People and connected systems'
              : 'No user role identified from the repository.'}
          </span>
        ) : (
          <span>Dashed boundary · {scope}</span>
        )}
        <span>
          {context
            ? 'Inferred from project evidence'
            : 'Applications and data stores'}
        </span>
      </div>
    </div>
  );
}

export function CodeDiagram({ view, selected, select, scope }: Props) {
  const [page, setPage] = useState(() =>
    Math.floor(view.items.indexOf(selected) / 20),
  );
  React.useEffect(
    () => setPage(Math.floor(view.items.indexOf(selected) / 20)),
    [selected, view],
  );
  const [expanded, setExpanded] = useState(false);
  const list = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    setExpanded(false);
    const el = list.current;
    if (!el) return;
    const node = el.querySelector('button[aria-pressed=true]');
    if (!node) el.scrollTop = 0;
    else {
      const offset =
        node.getBoundingClientRect().top - el.getBoundingClientRect().top;
      if (offset < 0 || offset + node.clientHeight > el.clientHeight)
        el.scrollTop += offset - 6;
    }
  }, [page, selected]);
  const start = page * 20;
  return (
    <div className="arch-stage">
      <div ref={list} className="scope-code">
        <h3>
          <Braces size={17} />
          {scope}
        </h3>
        {view.items.slice(start, start + 20).map((item) => {
          const incoming = view.incoming.get(item.id)!;
          const outgoing = view.outgoing.get(item.id)!;
          const open = selected.id === item.id;
          const Icon = item.type === 'Source file' ? FileCode2 : Box;
          return (
            <article key={item.id}>
              <button
                data-testid="map-node"
                aria-pressed={open}
                onClick={() => select(item.id)}
              >
                <Icon size={17} />
                <span>
                  <strong>{item.name}</strong>
                  <small>
                    {item.file}
                    {item.line ? ' · L' + item.line : ''}
                  </small>
                </span>
                <small>{item.type}</small>
              </button>
              {open && (
                <div className="scope-trace">
                  {!incoming.length && !outgoing.length && (
                    <p>No direct links recorded inside this component.</p>
                  )}
                  {[...outgoing, ...incoming]
                    .slice(0, expanded ? undefined : 4)
                    .map((link, index) => {
                      const out = link.from === item.id;
                      const target = out ? link.to : link.from;
                      return (
                        <button
                          key={index}
                          onClick={() => {
                            select(target);
                            setPage(
                              Math.floor(
                                view.items.findIndex((n) => n.id === target) /
                                  20,
                              ),
                            );
                          }}
                        >
                          {out ? (
                            <ArrowUpRight size={15} />
                          ) : (
                            <ArrowDownLeft size={15} />
                          )}
                          {out
                            ? link.label
                            : link.label === 'calls'
                              ? 'called by'
                              : 'imported by'}{' '}
                          {view.byId.get(target)?.name}
                        </button>
                      );
                    })}
                  {outgoing.length + incoming.length > 4 && (
                    <button
                      aria-expanded={expanded}
                      onClick={() => setExpanded(!expanded)}
                    >
                      {expanded
                        ? 'Show fewer'
                        : 'Show all ' +
                          (outgoing.length + incoming.length) +
                          ' links'}
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
      <div className="arch-foot">
        <button onClick={() => setPage(page - 1)} disabled={!page}>
          Previous
        </button>
        <span>
          {start + 1}–{Math.min(start + 20, view.items.length)} of{' '}
          {plural(view.items.length, 'item')}
        </span>
        <button
          onClick={() => setPage(page + 1)}
          disabled={start + 20 >= view.items.length}
        >
          Next <ArrowRight size={14} />
        </button>
      </div>
    </div>
  );
}
