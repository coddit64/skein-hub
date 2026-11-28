import { useId } from 'react';

type Node = {
  id: string;
  name: string;
  state: 'online' | 'running' | 'offline';
  x: number;
  y: number;
  delay: string;
  align?: 'start' | 'end';
};

const NODES: Node[] = [
  { id: 'build-01', name: 'build-01', state: 'online', x: 92, y: 132, delay: '0.25s' },
  { id: 'gpu-box', name: 'gpu-box', state: 'running', x: 620, y: 104, delay: '0.35s', align: 'end' },
  { id: 'edge-2', name: 'edge-2', state: 'online', x: 646, y: 286, delay: '0.45s', align: 'end' },
  { id: 'web1', name: 'web1', state: 'online', x: 596, y: 474, delay: '0.55s', align: 'end' },
  { id: 'ops-archive', name: 'ops-archive', state: 'offline', x: 232, y: 548, delay: '0.65s' },
  { id: 'mac-mini', name: 'mac-mini', state: 'online', x: 74, y: 388, delay: '0.75s' },
];

const PATHS = [
  'M360 300 C 250 230, 200 150, 92 132',
  'M360 300 C 470 210, 530 110, 620 104',
  'M360 300 C 500 300, 560 286, 646 286',
  'M360 300 C 480 360, 540 450, 596 474',
  'M360 300 C 310 410, 280 520, 232 548',
  'M360 300 C 240 330, 160 380, 74 388',
];

export function ThreadScene({ className = '' }: { className?: string }) {
  const rawId = useId();
  const id = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const glowId = `thread-glow-${id}`;
  const fadeId = `thread-fade-${id}`;

  return (
    <svg
      viewBox="0 0 720 640"
      className={`thread-scene ${className}`.trim()}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={glowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
          <stop offset="55%" stopColor="var(--accent)" stopOpacity="0.07" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={fadeId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--accent-bright)" />
          <stop offset="100%" stopColor="var(--accent-deep)" />
        </linearGradient>
      </defs>

      <circle cx="360" cy="300" r="214" className="thread-orbit" />
      <circle cx="360" cy="300" r="154" className="thread-orbit faint" />
      <circle cx="360" cy="300" r="248" fill={`url(#${glowId})`} className="thread-glow" />

      <g className="thread-paths">
        {PATHS.map((path, index) => (
          <path
            key={path}
            d={path}
            pathLength={1}
            className={index === 1 ? 'thread-path live' : 'thread-path'}
            style={{ animationDelay: `${0.15 + index * 0.09}s` }}
          />
        ))}
      </g>

      <g className="thread-live">
        <path
          d="M620 104 C 592 118, 574 140, 556 166"
          pathLength={1}
          className="thread-path live dashed"
        />
        <g transform="translate(470 154)">
          <g className="thread-task-card">
            <rect x="0" y="0" width="174" height="44" rx="10" />
            <circle cx="16" cy="22" r="3.5" />
            <text x="28" y="18" className="thread-task-kicker">
              LIVE TASK
            </text>
            <text x="28" y="33" className="thread-task-name">
              add retry handling
            </text>
          </g>
        </g>
      </g>

      <g className="thread-hub" transform="translate(360 300)">
        <circle r="58" className="thread-hub-halo" />
        <circle r="42" className="thread-hub-disc" />
        <g transform="translate(-16 -16) scale(1)" className="thread-mark">
          <path d="M6 9c7 0 7 14 14 14M26 9c-7 0-7 14-14 14M10 6c0 7 12 7 12 14M22 26c0-7-12-7-12-14" />
          <circle cx="6" cy="9" r="1.6" />
          <circle cx="26" cy="9" r="1.6" />
          <circle cx="6" cy="23" r="1.6" />
          <circle cx="26" cy="23" r="1.6" />
        </g>
        <text x="0" y="66" textAnchor="middle" className="thread-hub-label">
          skein hub
        </text>
        <text x="0" y="80" textAnchor="middle" className="thread-hub-sub">
          6 hosts · 1 live
        </text>
      </g>

      <g className="thread-nodes">
        {NODES.map((node) => (
          <g key={node.id} transform={`translate(${node.x} ${node.y})`}>
            <g
              className={`thread-node ${node.state}`}
              style={{ animationDelay: node.delay }}
            >
              <circle r="15" className="thread-node-ring" />
              <circle r="5" className="thread-node-core" />
              <text
                x={node.align === 'end' ? -26 : 26}
                y="-2"
                textAnchor={node.align === 'end' ? 'end' : 'start'}
                className="thread-node-name"
              >
                {node.name}
              </text>
              <text
                x={node.align === 'end' ? -26 : 26}
                y="13"
                textAnchor={node.align === 'end' ? 'end' : 'start'}
                className="thread-node-state"
              >
                {node.state === 'running' ? 'running · 1 task' : node.state}
              </text>
            </g>
          </g>
        ))}
      </g>

      <g className="thread-caption right" transform="translate(656 590)">
        <text x="0" y="4" textAnchor="end">
          no ssh · no vpn
        </text>
        <line x1="46" y1="0" x2="84" y2="0" />
      </g>
    </svg>
  );
}
