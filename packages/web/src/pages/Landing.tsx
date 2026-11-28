import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BadgeCheck,
  BookOpen,
  CalendarClock,
  Check,
  Fingerprint,
  GitFork,
  KeyRound,
  ListTodo,
  Package,
  Plug,
  Radio,
  Server,
  ShieldCheck,
  Sparkles,
  Waypoints,
} from 'lucide-react';
import { getAuthConfig, getMe } from '../api';
import { BrandLockup } from '../BrandMark';
import { GithubIcon } from '../icons';
import { ThemeToggle } from '../ThemeToggle';
import { ThreadScene } from '../ThreadScene';

const FEATURES = [
  {
    icon: Server,
    title: 'One fleet view',
    body: 'Every host, its OS, architecture and installed agents in one quiet pane — online, offline, and what needs attention.',
  },
  {
    icon: KeyRound,
    title: 'Central key custody',
    body: 'OpenRouter, OpenCode Go and Zen keys sealed in your browser to each host. The hub relays ciphertext only.',
  },
  {
    icon: ListTodo,
    title: 'Task inbox',
    body: 'Pick a host and agent, watch the transcript stream live, answer questions mid-flight, retry or cancel the process group.',
  },
  {
    icon: Waypoints,
    title: 'Agent-to-agent work',
    body: 'Agents hand work to each other across machines through the hub — never host-to-host. Depth, budget and cycle caps.',
  },
  {
    icon: GitFork,
    title: 'Fan-out',
    body: 'One prompt to many host and agent pairs. Per-target results, one screen, no second terminal.',
  },
  {
    icon: CalendarClock,
    title: 'Schedules & webhooks',
    body: 'Recurring tasks plus token-authenticated webhook triggers, with the same live transcript and audit trail.',
  },
  {
    icon: ShieldCheck,
    title: 'Approvals & audit',
    body: 'Cross-host requests wait for your decision. Approve or deny, then follow the child task and the full audit entry.',
  },
  {
    icon: BookOpen,
    title: 'Skills & MCP',
    body: 'Admin-managed Agent Skills and MCP profiles, sealed credentials, health checks and a curated catalog.',
  },
  {
    icon: Package,
    title: 'Artifacts & usage',
    body: 'Checksummed files delivered into task workspaces, plus tokens and cost per task, host and agent.',
  },
];

const SIDE_FEATURES = FEATURES.slice(0, 4);
const REST_FEATURES = FEATURES.slice(4);

function ConsolePreview() {
  const rows = [
    { name: 'build-01', os: 'linux x64', agents: ['claude', 'opencode'], state: 'online', detail: 'idle' },
    { name: 'gpu-box', os: 'linux x64', agents: ['pi'], state: 'running', detail: '1 task' },
    { name: 'web1', os: 'linux arm64', agents: ['claude'], state: 'online', detail: 'idle' },
    { name: 'ops-archive', os: 'macOS arm64', agents: [], state: 'offline', detail: 'last seen 2h' },
  ];

  return (
    <div className="preview-frame">
      <div className="preview-top">
        <span className="live-dot" aria-hidden="true" />
        <span className="mono">skein / console</span>
        <span className="preview-live mono">live</span>
      </div>
      <div className="preview-body">
        <div className="preview-head">
          <div>
            <span className="preview-kicker mono">control room</span>
            <strong>3 of 4 hosts online</strong>
          </div>
          <span className="preview-chip mono">new task</span>
        </div>
        <div className="preview-hosts">
          {rows.map((row) => (
            <div className={`preview-host ${row.state}`} key={row.name}>
              <span className={`dot ${row.state === 'running' ? 'running' : row.state}`} aria-hidden="true" />
              <span className="preview-host-name mono">{row.name}</span>
              <span className="preview-host-os">{row.os}</span>
              <span className="preview-host-agents">
                {row.agents.length === 0 ? (
                  <span className="muted">no agents</span>
                ) : (
                  row.agents.map((agent) => (
                    <span className="hero-chip" key={agent}>
                      {agent}
                    </span>
                  ))
                )}
              </span>
              <span className={`preview-state ${row.state}`}>{row.detail}</span>
            </div>
          ))}
        </div>
        <div className="preview-task">
          <span className="preview-task-state">
            <Radio size={12} aria-hidden="true" />
            running
          </span>
          <span className="preview-task-prompt">Add retry handling to the ingest worker</span>
          <span className="preview-task-meta mono">gpu-box · pi</span>
        </div>
        <div className="preview-lines" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      </div>
    </div>
  );
}

function DoctrineRow({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Check;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <li>
      <span className="doctrine-icon">
        <Icon size={16} aria-hidden="true" />
      </span>
      <span>
        <strong>{title}</strong>
        {children}
      </span>
    </li>
  );
}

export function Landing() {
  const [signupEnabled, setSignupEnabled] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [installUrl] = useState(() =>
    typeof window === 'undefined' ? '/install.sh' : `${window.location.origin}/install.sh`,
  );

  useEffect(() => {
    getAuthConfig()
      .then((res) => setSignupEnabled(res.signupEnabled))
      .catch(() => setSignupEnabled(false));
    getMe()
      .then(() => setSignedIn(true))
      .catch(() => setSignedIn(false));
  }, []);

  const primaryHref = signedIn ? '/console' : signupEnabled ? '/signup' : '/login';
  const primaryLabel = signedIn ? 'Open dashboard' : signupEnabled ? 'Create your hub' : 'Sign in';

  return (
    <div className="landing loom-landing">
      <header className="mkt-nav">
        <BrandLockup to="/" tagline="Fleet control plane" />
        <nav className="mkt-links" aria-label="Product">
          <a href="#product">Product</a>
          <a href="#how">How it works</a>
          <a href="#security">Security</a>
          <a href="#self-host">Self-host</a>
          <a href="/roadmap">Roadmap</a>
        </nav>
        <div className="mkt-actions">
          <a
            className="mkt-github-link"
            href="https://github.com/coddit64/skein-hub"
            target="_blank"
            rel="noreferrer"
            aria-label="Skein on GitHub"
            title="Skein on GitHub"
          >
            <GithubIcon size={16} />
          </a>
          <ThemeToggle />
          {!signedIn && primaryLabel !== 'Sign in' ? (
            <Link to="/login" className="btn ghost mkt-signin">
              Sign in
            </Link>
          ) : null}
          <Link to={primaryHref} className="btn primary">
            {primaryLabel}
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      </header>

      <main className="mkt-main">
        <section className="mkt-hero loom-hero">
          <div className="hero-copy">
            <h1>
              Every agent.
              <br />
              <span className="hero-accent">One skein.</span>
            </h1>
            <p className="hero-lede">
              Run Claude Code, opencode and pi across every machine you own — from one quiet control
              plane. No SSH. No VPN. No inbound ports.
            </p>
            <div className="hero-actions">
              <Link to={primaryHref} className="btn primary btn-lg">
                {primaryLabel}
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <a href="#how" className="btn btn-lg">
                See how it works
              </a>
            </div>
            <ul className="hero-facts">
              <li>
                <Check size={13} aria-hidden="true" /> Claude Code
              </li>
              <li>
                <Check size={13} aria-hidden="true" /> opencode
              </li>
              <li>
                <Check size={13} aria-hidden="true" /> pi
              </li>
            </ul>
          </div>
          <div className="hero-visual">
            <div className="thread-frame">
              <div className="thread-frame-top">
                <span className="live-dot" aria-hidden="true" />
                <span className="mono">the skein</span>
                <span className="thread-frame-meta">6 hosts · 3 regions</span>
              </div>
              <ThreadScene />
              <div className="thread-frame-foot">
                <span>one hub · one relay</span>
                <span className="mono">no inbound ports</span>
              </div>
            </div>
          </div>
        </section>

        <section className="mkt-section mkt-problem" id="product">
          <div className="section-head">
            <p className="eyebrow">The problem</p>
            <h2>Your agents are scattered. Your control plane shouldn&apos;t be.</h2>
            <p>
              You run Claude Code on one server, opencode on another, pi somewhere else. Each has its
              own copy of an API key. None of them knows the others exist. When a task on{' '}
              <span className="mono">server1</span> needs data from <span className="mono">server2</span>,
              you open a second terminal and copy-paste like it&apos;s 2009.
            </p>
          </div>
          <div className="problem-grid">
            <article className="problem-card bad">
              <span className="problem-tag">Before</span>
              <h3>Keys everywhere</h3>
              <p>Provider secrets copied to every host, rotated by hand, trusted on faith.</p>
            </article>
            <article className="problem-card bad">
              <span className="problem-tag">Before</span>
              <h3>No shared state</h3>
              <p>Each agent is an island. Delegation means SSH, scripts, or copy-paste.</p>
            </article>
            <article className="problem-card good">
              <span className="problem-tag">With Skein</span>
              <h3>One control plane</h3>
              <p>
                Every host dials out to one hub. Tasks, keys, questions and delegation share one
                audited surface.
              </p>
            </article>
          </div>
        </section>

        <section className="mkt-section loom-practice" id="features">
          <div className="section-head">
            <p className="eyebrow">The portal</p>
            <h2>One quiet pane for the whole fleet.</h2>
            <p>
              The portal opens on the control room: who is online, what is running, what is blocked,
              and what needs a decision. Every widget links to the thing it counts.
            </p>
          </div>
          <div className="loom-practice-grid">
            <ConsolePreview />
            <div className="feature-index">
              {SIDE_FEATURES.map((feature) => (
                <article className="feature-row" key={feature.title}>
                  <span className="feature-icon">
                    <feature.icon size={16} aria-hidden="true" />
                  </span>
                  <div>
                    <h3>{feature.title}</h3>
                    <p>{feature.body}</p>
                  </div>
                </article>
              ))}
            </div>
            <div className="feature-rest">
              {REST_FEATURES.map((feature) => (
                <article className="feature-tile" key={feature.title}>
                  <span className="feature-icon">
                    <feature.icon size={16} aria-hidden="true" />
                  </span>
                  <div>
                    <h3>{feature.title}</h3>
                    <p>{feature.body}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="mkt-section mkt-how" id="how">
          <div className="section-head">
            <p className="eyebrow">How it works</p>
            <h2>Run it. Join it. Watch it.</h2>
            <p>
              Hosts dial out over 443 and reconnect automatically. No inbound ports, no SSH between
              machines, no VPN.
            </p>
          </div>
          <div className="how-grid">
            <article className="how-step">
              <span className="how-number mono">01</span>
              <h3>Run the hub</h3>
              <p>Any Linux box with a domain. SQLite, a systemd unit, nginx or a Cloudflare Tunnel.</p>
              <pre tabIndex={0}>
                <code>curl -fsSL {installUrl} | bash -s --</code>
              </pre>
            </article>
            <article className="how-step">
              <span className="how-number mono">02</span>
              <h3>Join a machine</h3>
              <p>One command installs the daemon. It prints a code and fingerprint; approve it in the portal.</p>
              <pre tabIndex={0}>
                <code>skein login</code>
              </pre>
            </article>
            <article className="how-step">
              <span className="how-number mono">03</span>
              <h3>Run and answer</h3>
              <p>Start a task, watch the live transcript, answer questions, fan out, or let agents delegate.</p>
              <pre tabIndex={0}>
                <code>skein ask &quot;summarize the deploy surface&quot;</code>
              </pre>
            </article>
          </div>
          <div
            className="arch-strip"
            role="group"
            aria-label="Architecture: browser to hub to hosts, outbound only"
          >
            <div className="arch-node">
              <span className="arch-label mono">you</span>
              <strong>Browser</strong>
            </div>
            <span className="arch-link">HTTPS</span>
            <div className="arch-node hub">
              <span className="arch-label mono">skein hub</span>
              <strong>Portal · API · relay</strong>
            </div>
            <span className="arch-link">WSS / long-poll</span>
            <div className="arch-node">
              <span className="arch-label mono">fleet</span>
              <strong>claude · opencode · pi</strong>
            </div>
          </div>
        </section>

        <section className="mkt-section mkt-security" id="security">
          <div className="security-copy">
            <p className="eyebrow">Security, on purpose</p>
            <h2>Keys never land on the hub in plaintext.</h2>
            <p>
              The browser seals each provider key to a host&apos;s X25519 key. The hub relays
              ciphertext and a fingerprint; the plaintext never leaves the machine it belongs to.
            </p>
            <ul className="security-list">
              <DoctrineRow icon={Fingerprint} title="TOFU fingerprint confirmation.">
                First grant requires a fingerprint you can verify with <span className="mono">skein status</span>.
              </DoctrineRow>
              <DoctrineRow icon={ShieldCheck} title="Code execution stays scoped.">
                Host policy, registered project paths, signed sessions, CSRF, origin checks and optional TOTP.
              </DoctrineRow>
              <DoctrineRow icon={BadgeCheck} title="Revocable and audited.">
                Revoking a host closes its socket and cancels its tasks. Joins, grants, tasks and policy
                changes are recorded.
              </DoctrineRow>
            </ul>
          </div>
          <div className="security-panel">
            <div className="security-panel-head">
              <span className="live-dot" aria-hidden="true" />
              <span className="mono">key custody</span>
            </div>
            <ol className="custody-thread">
              <li>
                <span className="custody-node">01</span>
                <div>
                  <strong>Provider key</strong>
                  <small>entered once, in your browser</small>
                </div>
              </li>
              <li>
                <span className="custody-node">02</span>
                <div>
                  <strong>Sealed to the host</strong>
                  <small>X25519 ciphertext + fingerprint</small>
                </div>
              </li>
              <li>
                <span className="custody-node">03</span>
                <div>
                  <strong>Unsealed locally</strong>
                  <small>plaintext never leaves the machine</small>
                </div>
              </li>
            </ol>
            <p className="custody-note">Host-to-host transfer never exists. Everything crosses the hub.</p>
          </div>
        </section>

        <section className="mkt-section mkt-self-host" id="self-host">
          <div className="self-host-card">
            <p className="eyebrow">Public signup</p>
            <h2>Start now</h2>
            <p>Create an account on this hub (when public signup is enabled), then join your first
              machine with one command.</p>
            <div className="self-host-actions">
              <Link to={primaryHref} className="btn primary">
                {signedIn ? 'Open dashboard' : signupEnabled ? 'Create an account' : 'Sign in'}
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
              {signedIn || signupEnabled ? (
                <Link to="/login" className="btn">
                  Sign in
                </Link>
              ) : null}
            </div>
          </div>
          <div className="self-host-card">
            <p className="eyebrow">Self-hosted</p>
            <h2>Run your own hub</h2>
            <p>
              One Linux box with a domain. SQLite, systemd and nginx or Cloudflare Tunnel. Your data
              stays on your metal.
            </p>
            <pre tabIndex={0}>
              <code>curl -fsSL {installUrl} | bash -s --</code>
            </pre>
            <a className="text-link" href="#how">
              Read the deployment path <ArrowRight size={13} aria-hidden="true" />
            </a>
          </div>
        </section>

        <section className="mkt-section mkt-roadmap" id="roadmap">
          <div className="roadmap-card">
            <div className="roadmap-copy">
              <p className="eyebrow">
                <Sparkles size={12} aria-hidden="true" /> Coming soon
              </p>
              <h2>More agents. Same control plane.</h2>
              <p>
                Hermes, Codex, Aider and more are on the bench — alongside local inference,
                Git workflows and enterprise controls. The whole roadmap is public.
              </p>
              <div className="roadmap-actions">
                <Link to="/roadmap" className="btn">
                  See the roadmap
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
                <a
                  className="text-link"
                  href="https://github.com/coddit64/skein-hub"
                  target="_blank"
                  rel="noreferrer"
                >
                  Follow on GitHub <ArrowRight size={13} aria-hidden="true" />
                </a>
              </div>
            </div>
            <ul className="roadmap-sneak">
              <li>
                <span className="soon-logo dark-logo">
                  <img src="/logos/hermes.svg" alt="" />
                </span>
                <span className="roadmap-sneak-label">
                  <strong>Hermes Agent</strong>
                  <small>Nous Research</small>
                </span>
                <span className="soon-status">Exploring</span>
              </li>
              <li>
                <span className="soon-logo">
                  <img src="/logos/codex.svg" alt="" />
                </span>
                <span className="roadmap-sneak-label">
                  <strong>Codex Agent</strong>
                  <small>OpenAI</small>
                </span>
                <span className="soon-status">Planned</span>
              </li>
              <li>
                <span className="soon-logo">
                  <img src="/logos/aider.png" alt="" />
                </span>
                <span className="roadmap-sneak-label">
                  <strong>Aider</strong>
                  <small>Aider AI</small>
                </span>
                <span className="soon-status">Exploring</span>
              </li>
              <li>
                <span className="soon-logo">
                  <img src="/logos/deepseek.svg" alt="" />
                </span>
                <span className="roadmap-sneak-label">
                  <strong>DeepSeek Code</strong>
                  <small>DeepSeek</small>
                </span>
                <span className="soon-status">Provider</span>
              </li>
            </ul>
          </div>
        </section>

        <section className="mkt-cta">
          <div>
            <p className="eyebrow">
              <Sparkles size={12} aria-hidden="true" /> One command to join
            </p>
            <h2>Every agent. One skein.</h2>
            <p>Run it, watch it, answer it — from one quiet pane.</p>
          </div>
          <div className="mkt-cta-actions">
            <Link to={primaryHref} className="btn primary btn-lg">
              {primaryLabel}
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
            <Link to="/login" className="btn btn-lg">
              Sign in
            </Link>
          </div>
        </section>
      </main>

      <footer className="mkt-footer">
        <div className="mkt-footer-brand">
          <BrandLockup to="/" tagline="Every agent. One skein." />
          <p>One control plane for every AI coding agent you run.</p>
        </div>
        <nav className="mkt-footer-links" aria-label="Footer">
          <a href="#product">Product</a>
          <a href="#how">How it works</a>
          <a href="#security">Security</a>
          <a href="#self-host">Self-host</a>
          <a href="/roadmap">Roadmap</a>
          <Link to="/login">Sign in</Link>
          <a
            className="mkt-github-link"
            href="https://github.com/coddit64/skein-hub"
            target="_blank"
            rel="noreferrer"
            aria-label="Skein on GitHub"
            title="Skein on GitHub"
          >
            <GithubIcon size={16} />
          </a>
        </nav>
        <p className="mkt-footer-credit">
          Free and open source · Apache-2.0
        </p>
      </footer>
    </div>
  );
}
