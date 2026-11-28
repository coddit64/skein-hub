import {
  Activity,
  Archive,
  ArrowRight,
  Building2,
  Cpu,
  Database,
  Eye,
  GitCompare,
  GitPullRequest,
  KeyRound,
  LifeBuoy,
  ServerCog,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tags,
  Terminal,
  UsersRound,
  Wallet,
  Waypoints,
} from 'lucide-react';
import { PageHeader } from '../components';
import { BrandLockup } from '../BrandMark';
import { GithubIcon } from '../icons';
import { ThemeToggle } from '../ThemeToggle';

const AGENTS = [
  {
    name: 'Hermes Agent',
    vendor: 'Nous Research',
    logo: '/logos/hermes.svg',
    logoClass: 'dark-logo',
    status: 'Exploring',
    description:
      'Bring Nous Research’s open agent with persistent memory, reusable skills and cron-driven work into the same fleet controls.',
    tags: ['Agent adapter', 'Memory', 'Scheduled work'],
  },
  {
    name: 'Codex Agent',
    vendor: 'OpenAI',
    logo: '/logos/codex.svg',
    logoClass: '',
    status: 'Planned',
    description:
      'Run OpenAI Codex as another task executor, with the same policy, streaming, question and delegation flows.',
    tags: ['Agent adapter', 'Code tasks'],
  },
  {
    name: 'Antigravity Agent',
    vendor: 'Google',
    logo: '/logos/antigravity.svg',
    logoClass: '',
    status: 'Planned',
    description:
      'Add Google Antigravity’s agent-first workflow to the fleet and let it pick up tasks like any other coding agent.',
    tags: ['Agent adapter', 'Task relay'],
  },
  {
    name: 'DeepSeek Code',
    vendor: 'DeepSeek',
    logo: '/logos/deepseek.svg',
    logoClass: '',
    status: 'Provider',
    description:
      'First-class DeepSeek model and coding-agent support alongside the existing OpenRouter and OpenCode providers.',
    tags: ['Provider', 'Models', 'Coding'],
  },
  {
    name: 'GLM Code',
    vendor: 'Zhipu AI',
    logo: '/logos/glm.svg',
    logoClass: '',
    status: 'Provider',
    description:
      'Run GLM coding models through a native provider path with model selection, usage reporting and budgets.',
    tags: ['Provider', 'Models', 'Coding'],
  },
  {
    name: 'Aider',
    vendor: 'Aider AI',
    logo: '/logos/aider.png',
    logoClass: '',
    status: 'Exploring',
    description:
      'Pair-programming in the terminal with repo-aware edits, git-native commits and a mature headless workflow.',
    tags: ['Agent adapter', 'CLI'],
  },
  {
    name: 'Qwen Code',
    vendor: 'Alibaba',
    logo: '/logos/qwen.svg',
    logoClass: '',
    status: 'Planned',
    description:
      'Bring Qwen’s coding agent into the fleet, with a local-model path for teams that cannot send code off-host.',
    tags: ['Agent adapter', 'Local models'],
  },
  {
    name: 'Kimi CLI',
    vendor: 'Moonshot AI',
    logo: '/logos/kimi.svg',
    logoClass: '',
    status: 'Exploring',
    description:
      'Run Kimi’s coding CLI as a task executor with the same streaming, questions and host policy.',
    tags: ['Agent adapter', 'CLI'],
  },
  {
    name: 'Cline',
    vendor: 'Cline',
    logo: '/logos/cline.svg',
    logoClass: '',
    status: 'Planned',
    description:
      'Add Cline’s coding agent and its editor-centric workflow to the host fleet.',
    tags: ['Agent adapter', 'Coding'],
  },
  {
    name: 'Goose',
    vendor: 'Block',
    logo: '/logos/goose.svg',
    logoClass: '',
    status: 'Exploring',
    description:
      'Bring Goose’s extensible, local-first agent loop and extension ecosystem into Skein.',
    tags: ['Agent adapter', 'Extensions'],
  },
  {
    name: 'OpenHands',
    vendor: 'All Hands AI',
    logo: '/logos/openhands.svg',
    logoClass: '',
    status: 'Planned',
    description:
      'Run OpenHands as a full software-engineering agent behind the same task and delegation controls.',
    tags: ['Agent adapter', 'Open source'],
  },
];

const EXECUTION = [
  {
    title: 'Local inference & routing',
    icon: Cpu,
    status: 'Exploring',
    description:
      'Detect host GPU, CPU and RAM; manage Ollama, llama.cpp, vLLM, LM Studio and LocalAI models; route each task local or cloud with privacy, latency and cost policies. Local-only mode for sensitive repositories.',
    tags: ['Ollama', 'vLLM', 'Privacy routing', 'GPU scheduling'],
  },
  {
    title: 'Git & pull-request workflows',
    icon: GitPullRequest,
    status: 'Planned',
    description:
      'Issue-to-task, PR review agents, CI-failure triage, per-task branches and worktrees, and approval-gated PR creation with diff summaries.',
    tags: ['GitHub', 'GitLab', 'Webhooks', 'PR review'],
  },
  {
    title: 'Sandboxed tasks & guardrails',
    icon: ShieldCheck,
    status: 'In design',
    description:
      'Container or microVM isolation, CPU/memory/disk limits, egress allowlists, read-only repo mounts and approval gates for dangerous commands and MCP servers.',
    tags: ['Sandbox', 'Egress policy', 'Approvals', 'Limits'],
  },
];

const PLATFORM_GROUPS = [
  {
    label: 'Identity & access',
    items: [
      {
        title: 'OAuth / OIDC',
        icon: KeyRound,
        description: 'SSO, OIDC discovery and group-to-role mapping for the portal.',
      },
      {
        title: 'RBAC',
        icon: UsersRound,
        description: 'Platform, tenant, operator and viewer roles with project-level scope.',
      },
      {
        title: 'Teams & Enterprise',
        icon: Building2,
        badge: 'Paid',
        description: 'Shared workspaces, enforced SSO, audit exports and priority support.',
      },
      {
        title: 'SLA & support tiers',
        icon: LifeBuoy,
        description: 'Response targets, escalation paths and named support for production fleets.',
      },
    ],
  },
  {
    label: 'Fleet & reliability',
    items: [
      {
        title: 'Per-project/team budgets',
        icon: Wallet,
        description: 'Spend caps, alerts and showback for each project, team or tenant.',
      },
      {
        title: 'Host scheduling by labels',
        icon: Tags,
        description: 'Route tasks by labels, capabilities, GPU, region or maintenance state.',
      },
      {
        title: 'Dedicated HA hub + managed backups',
        icon: ServerCog,
        description: 'Replicated hub, health checks and managed backup/restore for enterprise deployments.',
      },
      {
        title: 'Object-storage backups',
        icon: Archive,
        description: 'S3-compatible backups for both SQLite and the artifact store.',
      },
      {
        title: 'PostgreSQL / HA option',
        icon: Database,
        description: 'A shared PostgreSQL backend for larger, multi-node installations.',
      },
    ],
  },
  {
    label: 'Observability & developer experience',
    items: [
      {
        title: 'OpenTelemetry',
        icon: Activity,
        description: 'Export task, host and delegation traces and metrics to your observability stack.',
      },
      {
        title: 'Prompt & tool-call tracing',
        icon: Eye,
        description: 'Inspect prompts and tool calls with secret redaction and searchable history.',
      },
      {
        title: 'Task replay & diff review',
        icon: GitCompare,
        description: 'Replay a run and review its patches and file diffs before accepting.',
      },
      {
        title: 'Mobile app & push',
        icon: Smartphone,
        description: 'Approve questions and approvals from a phone with push notifications.',
      },
      {
        title: 'TUI & API SDK',
        icon: Terminal,
        description: 'A terminal UI and typed SDK for scripting the fleet and integrating CI.',
      },
    ],
  },
];

const ROADMAP = [
  {
    label: 'Now',
    title: 'Fleet control plane',
    text: 'Hosts, sealed keys, tasks, delegation, MCP, artifacts and audit are live.',
    state: 'live',
  },
  {
    label: 'Next',
    title: 'More agent runtimes',
    text: 'Hermes, Codex, Antigravity, Aider, Qwen, Kimi, Cline, Goose and OpenHands move through research and design.',
    state: 'next',
  },
  {
    label: 'Then',
    title: 'Execution & workflows',
    text: 'Local inference, Git/PR automation and sandboxed execution land on the same task model.',
    state: 'planned',
  },
  {
    label: 'Later',
    title: 'Enterprise & reliability',
    text: 'OAuth/OIDC, RBAC, budgets, HA, observability and the paid Teams plan.',
    state: 'planned',
  },
];

export function ComingSoon({ publicView = false }: { publicView?: boolean }) {
  const content = (
    <>
      {publicView ? null : (
        <PageHeader
          title="Coming soon"
          subtitle="What we are building next for Skein. This is a roadmap, not a release announcement."
        />
      )}

      <section className="soon-hero" aria-labelledby="soon-hero-title">
        <div className="soon-hero-copy">
          <span className="soon-eyebrow">
            <Sparkles size={13} aria-hidden="true" />
            Product roadmap
          </span>
          <h2 id="soon-hero-title">
            Every agent.
            <br />
            <em>One control plane.</em>
          </h2>
          <p>
            The same fleet, keys, tasks and policy — extended to the agents and identity systems
            your team already uses. Here is what is on the bench.
          </p>
          <div className="soon-actions">
            {publicView ? (
              <>
                <a className="btn primary" href="/signup">
                  Create your hub
                  <ArrowRight size={14} aria-hidden="true" />
                </a>
                <a className="soon-text-link" href="/login">
                  Sign in
                </a>
              </>
            ) : (
              <a className="btn primary" href="/fleet">
                Back to the fleet
                <ArrowRight size={14} aria-hidden="true" />
              </a>
            )}
            <a
              className="soon-text-link"
              href="https://github.com/coddit64/skein-hub"
              target="_blank"
              rel="noreferrer"
            >
              Follow progress on GitHub
            </a>
          </div>
        </div>

        <div className="soon-orbit" aria-hidden="true">
          <div className="soon-ring soon-ring-a" />
          <div className="soon-ring soon-ring-b" />
          <div className="soon-core">
            <Waypoints size={22} />
            <span>SKEIN</span>
          </div>
          <span className="soon-orbit-logo logo-zero">
            <img src="/logos/hermes.svg" alt="" />
          </span>
          <span className="soon-orbit-logo logo-one">
            <img src="/logos/codex.svg" alt="" />
          </span>
          <span className="soon-orbit-logo logo-two">
            <img src="/logos/antigravity.svg" alt="" />
          </span>
          <span className="soon-orbit-logo logo-three">
            <img src="/logos/deepseek.svg" alt="" />
          </span>
          <span className="soon-orbit-logo logo-four">
            <img src="/logos/glm.svg" alt="" />
          </span>
        </div>
      </section>

      <section className="soon-section" aria-labelledby="soon-agents-title">
        <div className="soon-section-head">
          <span className="soon-kicker">Agent runtimes</span>
          <h2 id="soon-agents-title">New agents joining the fleet</h2>
          <p>Same host daemon, same policy engine, same task inbox — new runtimes.</p>
        </div>
        <div className="soon-agent-grid">
          {AGENTS.map((agent) => (
            <article className="soon-agent-card" key={agent.name}>
              <div className="soon-agent-top">
                <span className={`soon-logo ${agent.logoClass}`}>
                  <img src={agent.logo} alt={`${agent.vendor} logo`} />
                </span>
                <span className="soon-status">{agent.status}</span>
              </div>
              <h3>{agent.name}</h3>
              <p className="soon-vendor">{agent.vendor}</p>
              <p>{agent.description}</p>
              <div className="soon-tags">
                {agent.tags.map((tag) => (
                  <span key={tag}>{tag}</span>
                ))}
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="soon-section" aria-labelledby="soon-execution-title">
        <div className="soon-section-head">
          <span className="soon-kicker">Execution & workflows</span>
          <h2 id="soon-execution-title">What agents can do next</h2>
          <p>More control over where work runs, how it enters and how safely it executes.</p>
        </div>
        <div className="soon-feature-grid">
          {EXECUTION.map((feature) => {
            const Icon = feature.icon;
            return (
              <article className="soon-feature-card" key={feature.title}>
                <div className="soon-feature-top">
                  <span className="soon-platform-icon">
                    <Icon size={19} aria-hidden="true" />
                  </span>
                  <span className="soon-status">{feature.status}</span>
                </div>
                <h3>{feature.title}</h3>
                <p>{feature.description}</p>
                <div className="soon-tags">
                  {feature.tags.map((tag) => (
                    <span key={tag}>{tag}</span>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="soon-section" aria-labelledby="soon-platform-title">
        <div className="soon-section-head">
          <span className="soon-kicker">Platform & enterprise</span>
          <h2 id="soon-platform-title">Control for the whole organization</h2>
          <p>Identity, budget, reliability and observability for teams running real fleets.</p>
        </div>
        <div className="soon-platform-groups">
          {PLATFORM_GROUPS.map((group) => (
            <section className="soon-platform-group" key={group.label}>
              <h3>{group.label}</h3>
              <div className="soon-platform-list">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <article className="soon-platform-item" key={item.title}>
                      <span className="soon-platform-icon">
                        <Icon size={17} aria-hidden="true" />
                      </span>
                      <div>
                        <div className="soon-platform-head">
                          <h4>{item.title}</h4>
                          {'badge' in item && item.badge ? (
                            <span className="soon-badge">{item.badge}</span>
                          ) : null}
                        </div>
                        <p>{item.description}</p>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </section>

      <section className="soon-section" aria-labelledby="soon-roadmap-title">
        <div className="soon-section-head">
          <span className="soon-kicker">Direction</span>
          <h2 id="soon-roadmap-title">The road from here</h2>
        </div>
        <ol className="soon-roadmap">
          {ROADMAP.map((step) => (
            <li className={`soon-step ${step.state}`} key={step.label}>
              <span className="soon-step-label">{step.label}</span>
              <strong>{step.title}</strong>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
        <p className="soon-fineprint">
          <ShieldCheck size={13} aria-hidden="true" />
          Roadmap items are exploratory and may change. Skein&apos;s key custody and outbound-only
          host model remain the foundation.
        </p>
      </section>
    </>
  );

  if (publicView) {
    return (
      <div className="landing loom-landing roadmap-public">
        <header className="mkt-nav">
          <BrandLockup to="/" tagline="Fleet control plane" />
          <nav className="mkt-links" aria-label="Product">
            <a href="/#product">Product</a>
            <a href="/#how">How it works</a>
            <a href="/#security">Security</a>
            <a href="/#self-host">Self-host</a>
            <a href="/roadmap" aria-current="page">
              Roadmap
            </a>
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
            <a className="btn primary" href="/login">
              Sign in
              <ArrowRight size={14} aria-hidden="true" />
            </a>
          </div>
        </header>

        <main className="mkt-main roadmap-main">
          <div className="soon-page">{content}</div>
        </main>

        <footer className="mkt-footer">
          <div className="mkt-footer-brand">
            <BrandLockup to="/" tagline="Every agent. One skein." />
            <p>One control plane for every AI coding agent you run.</p>
          </div>
          <nav className="mkt-footer-links" aria-label="Footer">
            <a href="/#product">Product</a>
            <a href="/#how">How it works</a>
            <a href="/#security">Security</a>
            <a href="/#self-host">Self-host</a>
            <a href="/roadmap">Roadmap</a>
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

  return <main className="soon-page">{content}</main>;
}
