import React from 'react';
import { checkout, levels, type View } from './checkout';

export function ViewSwitch({
  view,
  onChange,
}: {
  view: View;
  onChange: (level: View) => void;
}) {
  return (
    <div className="view-switch" role="group" aria-label="Map level">
      {(Object.keys(levels) as View[]).map((level) => {
        const Icon = levels[level];
        return (
          <button
            type="button"
            key={level}
            aria-pressed={level === view}
            onClick={() => onChange(level)}
          >
            <Icon size={16} aria-hidden />
            {level}
          </button>
        );
      })}
    </div>
  );
}

const places = [
  [360, 270],
  [144, 151],
  [360, 46],
  [576, 151],
  [144, 378],
  [360, 483],
  [576, 378],
];
// Route the connections along the grid, with an offset for vertical neighbours.
function route(from: number, to: number) {
  const [x, y] = places[from],
    [u, v] = places[to];
  if (x === u) {
    const sign = Math.sign(v - y);
    return `M${x} ${y}l98 ${sign * 54}v${v - y - sign * 108}L${u} ${v}`;
  }
  if (Math.abs(y - v) > 180 && x !== 360 && u !== 360)
    return `M${x} ${y}l${x < 360 ? -70 : 70} ${Math.sign(v - y) * 39}V${v - Math.sign(v - y) * 39}L${u} ${v}`;
  if (y === v)
    return `M${x} ${y}l${(u - x) * 0.24} 56h${(u - x) * 0.52}L${u} ${v}`;
  return `M${x} ${y}L${u} ${v}`;
}

const tile =
  'M-56 -6Q-67 0 -56 6L-11 30Q0 36 11 30L56 6Q67 0 56 -6L11 -30Q0 -36 -11 -30Z';
function Materials() {
  return (
    <defs>
      <pattern
        id="grid"
        width="72"
        height="40"
        patternUnits="userSpaceOnUse"
        y="10"
      >
        <path
          d="M0 0L72 40M0 40L72 0"
          fill="none"
          stroke="#b6c8e3"
          strokeWidth=".75"
        />
        <circle cx="36" cy="20" r="1.25" fill="#9ab3da" />
      </pattern>
      <radialGradient id="fade">
        <stop offset=".46" stopColor="white" />
        <stop offset="1" stopColor="white" stopOpacity="0" />
      </radialGradient>
      <mask id="grid-edges">
        <rect x="-100" y="-75" width="920" height="690" fill="url(#fade)" />
      </mask>
      <linearGradient id="porcelain" x2=".3" y2="1">
        <stop stopColor="white" />
        <stop offset=".55" stopColor="#fdfefe" />
        <stop offset="1" stopColor="#edf3ff" />
      </linearGradient>
      <linearGradient id="rim">
        <stop stopColor="#c1d0e7" />
        <stop offset=".04" stopColor="#f4f8ff" />
        <stop offset=".47" stopColor="#d8e3f6" />
        <stop offset=".53" stopColor="#b6c7e4" />
        <stop offset=".95" stopColor="#d4e0f6" />
        <stop offset="1" stopColor="#edf4ff" />
      </linearGradient>
      <linearGradient id="blue-top" x1="0" x2=".85" y2="1">
        <stop stopColor="#86b9ff" />
        <stop offset=".38" stopColor="#4281ff" />
        <stop offset="1" stopColor="#1044f2" />
      </linearGradient>
      <linearGradient id="blue-edge">
        <stop stopColor="#1f52ec" />
        <stop offset=".07" stopColor="#397cff" />
        <stop offset=".48" stopColor="#2359f9" />
        <stop offset=".52" stopColor="#0d34d0" />
        <stop offset=".94" stopColor="#1643df" />
        <stop offset="1" stopColor="#2b69ff" />
      </linearGradient>
      <filter id="soft-shadow" x="-80%" y="-120%" width="260%" height="380%">
        <feGaussianBlur stdDeviation="9" />
      </filter>
      <filter id="blue-haze" x="-80%" y="-120%" width="260%" height="380%">
        <feGaussianBlur stdDeviation="15" />
      </filter>
      <g id="block">
        <path
          d={tile}
          transform="translate(0 11)"
          stroke="#97add0"
          fill="url(#rim)"
        />
        <path
          d="M-61.5 0v11Q-61.5 14 -56 17L-11 41Q0 47 11 41L56 17Q61.5 14 61.5 11V0Z"
          fill="url(#rim)"
          stroke="#a3b8dc"
        />
        <path d={tile} fill="url(#porcelain)" stroke="#b2c4e0" />
        <path
          d={tile}
          transform="scale(.97 .95)"
          stroke="#fff"
          strokeWidth="2"
          fill="none"
        />
        <path
          d="M27 27l10 -5"
          stroke="#7f9ac2"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx="-45" cy="18" r="1.7" fill="#477ff4" />
      </g>
      <g id="core">
        <path
          d="M-61.5 0v10Q-61.5 13 -56 16L-11 40Q0 46 11 40L56 16Q61.5 13 61.5 10V0Z"
          fill="url(#blue-edge)"
          stroke="#133ce3"
          strokeWidth=".7"
        />
        <path d={tile} fill="url(#blue-top)" stroke="#386eff" />
        <path
          d={tile}
          transform="scale(.985 .97)"
          stroke="#93caff"
          strokeWidth="1.2"
          fill="none"
        />
        <path
          d="M28 25l12 -6"
          stroke="#91d2ff"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        {[-47, -42, -37].map((x, i) => (
          <circle key={x} cx={x} cy={16 + i * 2.7} r="1.05" fill="#c6eeff" />
        ))}
      </g>
    </defs>
  );
}

export default function ArchitectureMap({
  view,
  onChange,
  onSelect,
}: {
  view: View;
  onChange: (v: View) => void;
  onSelect: (i: number) => void;
}) {
  const nodes = checkout[view];
  const edges = nodes
    .flatMap(({ links }, from) => links.map((to) => [from, to]))
    .filter(([from, to]) => from < to || !nodes[to].links.includes(from));
  return (
    <div className="hero__media span-6 start-7 system-map">
      <div className="map-plane">
        <svg
          viewBox="45 0 630 580"
          className="blueprint"
          aria-label={view + ' view of checkout'}
          role="group"
        >
          <Materials />
          <g mask="url(#grid-edges)">
            <rect
              x="-96"
              y="-66"
              width="912"
              height="692"
              fill="url(#grid)"
              opacity=".54"
            />
            <path
              d="M-30 54L144 151 M576 151L794 30 M-48 485L144 378 M576 378L779 491 M360 46l164 -91 M360 483l-199 110 M144 151L-70 270 M576 151l214 119 M144 378L-56 268 M576 378l212 -118"
              stroke="#7a9cd8"
              strokeDasharray="4 6"
              strokeWidth="1.4"
            />
            {[
              [72, 90],
              [648, 90],
              [72, 450],
              [648, 450],
              [216, 50],
              [504, 490],
              [108, 270],
              [612, 270],
              [252, 310],
              [468, 310],
            ].map(([x, y]) => (
              <path
                key={x + '-' + y}
                d={`M${x - 4} ${y}h8m-4 -4v8`}
                stroke="#8ba1c4"
                strokeWidth="1.5"
              />
            ))}
          </g>
          <g
            key={view}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {edges.map(([from, to], i) => {
              const path = route(from, to);
              return (
                <g key={from + '-' + to}>
                  <path d={path} stroke="#fff" strokeWidth="6" />
                  <path
                    d={path}
                    stroke={from === 0 || to === 0 ? '#5086ff' : '#8fa9d9'}
                    strokeWidth="2"
                    strokeDasharray={from && to ? '5 5' : undefined}
                  />
                  <path
                    className="signal"
                    d={path}
                    pathLength="100"
                    stroke="#2355ee"
                    strokeWidth="5"
                    strokeDasharray="1 100"
                    style={{ animationDelay: i * 120 + 'ms' }}
                  />
                </g>
              );
            })}
          </g>
          {nodes.map(({ label, icon: Icon }, i) => {
            const [x, y] = places[i];
            const main = i === 0;
            return (
              <a
                key={i}
                href="#solution"
                aria-label={'Inspect ' + label}
                onClick={() => onSelect(i)}
                className="map-node"
              >
                <g transform={`translate(${x} ${y})`}>
                  <g className="map-lift">
                    {main ? (
                      <>
                        <path
                          d={tile}
                          transform="translate(0 16) scale(1.7)"
                          filter="url(#blue-haze)"
                          fill="#2558ff"
                          opacity=".38"
                        />
                        <g transform="scale(1.6)">
                          <use href="#core" y="-3" />
                          <use href="#core" y="-18" />
                          <use href="#core" y="-33" />
                          <g transform="translate(0 -33) scale(1 .8)">
                            <Icon
                              x="-20"
                              y="-20"
                              width="40"
                              height="40"
                              strokeWidth="1.55"
                              color="white"
                            />
                          </g>
                        </g>
                      </>
                    ) : (
                      <>
                        <path
                          d={tile}
                          transform="translate(0 16)"
                          fill="#5279b3"
                          opacity=".35"
                          filter="url(#soft-shadow)"
                        />
                        <use href="#block" y="-8" />
                        <g transform="translate(0 -9) scale(1 .84)">
                          <Icon
                            x="-17"
                            y="-17"
                            width="34"
                            height="34"
                            color="#21385d"
                            strokeWidth="1.85"
                          />
                        </g>
                      </>
                    )}
                  </g>
                  <text textAnchor="middle" y={main ? 95 : 67}>
                    {label}
                  </text>
                </g>
              </a>
            );
          })}
        </svg>
      </div>
      <ViewSwitch view={view} onChange={onChange} />
    </div>
  );
}
