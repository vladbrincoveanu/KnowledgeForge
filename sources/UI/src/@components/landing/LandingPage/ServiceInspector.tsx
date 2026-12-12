import React from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronRight,
  GitBranch,
} from 'lucide-react';
import { checkout, type View } from './checkout';
import { ViewSwitch } from './ArchitectureMap';

type InspectorProps = {
  view: View;
  selected: number;
  onChange: (level: View) => void;
  onSelect: (id: number) => void;
};

export function ServiceInspector({
  view,
  selected,
  onChange,
  onSelect,
}: InspectorProps) {
  const items = checkout[view];
  const current = items[selected];
  const calls = items
    .map((_, i) => i)
    .filter((i) => items[i].links.includes(selected));
  const groups = [
    { label: 'Depends on', icon: ArrowUpRight, ids: current.links },
    { label: 'Used by', icon: ArrowDownLeft, ids: calls },
  ];
  return (
    <div
      className="ui app inspector"
      aria-label="Checkout architecture"
      role="group"
    >
      <div className="inspector-bar">
        <span>
          <GitBranch size={18} /> storefront / checkout
        </span>
        <ViewSwitch view={view} onChange={onChange} />
      </div>
      <div className="app__pane app__pane--list">
        {items.map(({ label, icon: Icon }, i) => (
          <button
            type="button"
            key={label}
            aria-pressed={i === selected}
            onClick={() => onSelect(i)}
          >
            <Icon size={18} />
            {label}
            <ChevronRight size={16} />
          </button>
        ))}
      </div>
      <div className="app__pane app__pane--open">
        <select
          aria-label="Component to inspect"
          value={selected}
          onChange={(e) => onSelect(Number(e.target.value))}
        >
          {items.map(({ label }, i) => (
            <option value={i} key={label}>
              {label}
            </option>
          ))}
        </select>
        <div className="service-info" aria-live="polite">
          <div className="service-title">
            <current.icon size={28} />
            <strong>{current.label}</strong>
            <span>{current.type}</span>
          </div>
          <p>{current.description}</p>
        </div>
        {groups
          .filter((group) => group.ids.length)
          .map((group) => (
            <div className="related" key={group.label}>
              <span>
                <group.icon size={16} />
                {group.label}
              </span>
              <div>
                {group.ids.map((id) => {
                  const { icon: Icon, label } = items[id];
                  return (
                    <button type="button" onClick={() => onSelect(id)} key={id}>
                      <Icon size={16} />
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
      </div>
    </div>
  );
}
