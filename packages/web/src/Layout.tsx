import { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { getMe, logout } from './api';
import { BrandLockup } from './BrandMark';
import { CommandPalette } from './CommandPalette';
import { ThemeToggle } from './ThemeToggle';
import {
  BadgeCheck,
  Bell,
  BookOpen,
  BookOpenText,
  Boxes,
  Building2,
  CalendarClock,
  FileText,
  GitFork,
  House,
  KeyRound,
  ListTodo,
  LogOut,
  MessageCircleQuestion,
  MonitorSmartphone,
  MoreHorizontal,
  Package,
  Plug,
  Radar,
  ScrollText,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  UserRound,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react';

type NavLinkItem = { to: string; label: string; icon: LucideIcon };
type NavGroup = { label: string; links: NavLinkItem[] };

export const navGroups: NavGroup[] = [
  {
    label: 'Operate',
    links: [
      { to: '/fleet', label: 'Fleet', icon: Server },
      { to: '/tasks', label: 'Tasks', icon: ListTodo },
      { to: '/fanout', label: 'Fan-out', icon: GitFork },
      { to: '/schedules', label: 'Schedules', icon: CalendarClock },
      { to: '/templates', label: 'Templates', icon: FileText },
      { to: '/artifacts', label: 'Artifacts', icon: Package },
      { to: '/mcp', label: 'MCP', icon: Plug },
      { to: '/skills', label: 'Skills', icon: BookOpen },
      { to: '/questions', label: 'Questions', icon: MessageCircleQuestion },
      { to: '/approvals', label: 'Approvals', icon: ShieldCheck },
    ],
  },
  {
    label: 'Configure',
    links: [
      { to: '/keys', label: 'Keys', icon: KeyRound },
      { to: '/context', label: 'Context', icon: BookOpenText },
      { to: '/toolchains', label: 'Toolchains', icon: Wrench },
      { to: '/models', label: 'Models', icon: Boxes },
      { to: '/notifications', label: 'Notifications', icon: Bell },
      { to: '/device', label: 'Devices', icon: MonitorSmartphone },
    ],
  },
  {
    label: 'System',
    links: [
      { to: '/account', label: 'Account', icon: UserRound },
      { to: '/audit', label: 'Audit', icon: ScrollText },
      { to: '/license', label: 'License', icon: BadgeCheck },
      { to: '/coming-soon', label: 'Coming soon', icon: Sparkles },
    ],
  },
];

const PUBLIC_PATHS = new Set([
  '/',
  '/login',
  '/signup',
  '/verify',
  '/account/delete',
  '/roadmap',
]);

function sectionFor(pathname: string): string {
  if (pathname === '/console') return 'Control room';
  if (pathname === '/admin') return 'Admin';
  for (const group of navGroups) {
    const link = group.links.find(
      (item) => pathname === item.to || pathname.startsWith(`${item.to}/`),
    );
    if (link) return link.label;
  }
  if (pathname.startsWith('/hosts/')) return 'Host';
  return 'Control room';
}

function useIsMobile() {
  const [mobile, setMobile] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(max-width: 720px)');
    const update = () => setMobile(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return mobile;
}

export function Layout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const isPublic = PUBLIC_PATHS.has(location.pathname);
  const isMobile = useIsMobile();
  const [platformAdmin, setPlatformAdmin] = useState(false);
  const [tenantAdmin, setTenantAdmin] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const closePalette = useCallback(() => setPaletteOpen(false), []);

  useEffect(() => {
    setMoreOpen(false);
    setPaletteOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (isPublic) return;
    getMe()
      .then((res) => {
        setPlatformAdmin(!!res.user.platformAdmin);
        setTenantAdmin(!!res.user.tenantAdmin);
      })
      .catch(() => {
        const next = `${location.pathname}${location.search}`;
        navigate(`/login?next=${encodeURIComponent(next)}`, { replace: true });
      });
  }, [isPublic, navigate, location.pathname, location.search]);

  const canManageMcp = platformAdmin || tenantAdmin;
  const visibleGroups = useMemo(
    () =>
      navGroups.map((group) => ({
        ...group,
        links: group.links.filter(
          (link) =>
            (link.to !== '/mcp' && link.to !== '/skills' && link.to !== '/device') || canManageMcp,
        ),
      })),
    [canManageMcp],
  );

  const paletteGroups = useMemo(() => {
    const primary: NavGroup = {
      label: 'Workspace',
      links: [
        { to: '/console', label: 'Control room', icon: Radar },
        ...(platformAdmin ? [{ to: '/admin', label: 'Admin', icon: Building2 }] : []),
      ],
    };
    return [primary, ...visibleGroups];
  }, [platformAdmin, visibleGroups]);

  useEffect(() => {
    if (isPublic) return;
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPublic]);

  if (isPublic) return <>{children}</>;

  const section = sectionFor(location.pathname);
  const primaryLinks = visibleGroups[0].links.slice(0, 4);

  async function signOut() {
    try {
      await logout();
    } finally {
      navigate('/login', { replace: true });
    }
  }

  function go(to: string) {
    setMoreOpen(false);
    navigate(to);
  }

  return (
    <div className="loom-shell">
      <aside className="loom-rail" aria-label="Skein navigation">
        <BrandLockup to="/console" tagline="Fleet control plane" className="rail-brand" />
        <nav className="rail-nav" aria-label="Main">
          <NavLink
            to="/console"
            end
            className={({ isActive }) => (isActive ? 'rail-link active' : 'rail-link')}
          >
            <Radar size={17} aria-hidden="true" />
            <span>Control room</span>
          </NavLink>
          {platformAdmin ? (
            <NavLink
              to="/admin"
              className={({ isActive }) => (isActive ? 'rail-link active' : 'rail-link')}
            >
              <Building2 size={17} aria-hidden="true" />
              <span>Admin</span>
            </NavLink>
          ) : null}
          {visibleGroups.map((group) => (
            <div className="rail-group" key={group.label}>
              <span className="rail-group-label">{group.label}</span>
              {group.links.map((link) => (
                <NavLink
                  key={link.to}
                  to={link.to}
                  className={({ isActive }) => (isActive ? 'rail-link active' : 'rail-link')}
                >
                  <link.icon size={16} aria-hidden="true" />
                  <span>{link.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="rail-foot">
          <button
            type="button"
            className="rail-jump"
            aria-label="Jump to a page"
            aria-haspopup="dialog"
            onClick={() => setPaletteOpen(true)}
          >
            <Search size={15} aria-hidden="true" />
            <span>Jump</span>
            <kbd>⌘K</kbd>
          </button>
          <button type="button" className="rail-logout" onClick={() => void signOut()}>
            <LogOut size={14} aria-hidden="true" />
            <span>Log out</span>
          </button>
        </div>
      </aside>

      <div className="loom-content">
        <header className="loom-topbar">
          <div className="loom-crumb">
            <House size={13} aria-hidden="true" />
            <span className="mono">hub</span>
            <span className="loom-crumb-sep" aria-hidden="true">
              /
            </span>
            <strong>{section}</strong>
          </div>
          <div className="loom-top-actions">
            <ThemeToggle />
            <button
              type="button"
              className="loom-jump"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open command palette"
              aria-haspopup="dialog"
            >
              <Search size={14} aria-hidden="true" />
              <span>Jump to…</span>
              <kbd>⌘K</kbd>
            </button>
            <span className="loom-status">
              <span className="live-dot" aria-hidden="true" />
              <span className="mono">relay live</span>
            </span>
          </div>
        </header>
        {children}
      </div>

      {isMobile ? (
        <>
          <nav className="loom-mobile-nav" aria-label="Mobile navigation">
            <button type="button" onClick={() => go('/console')} className={location.pathname === '/console' ? 'active' : ''}>
              <Radar size={18} aria-hidden="true" />
              <span>Console</span>
            </button>
            {primaryLinks.slice(0, 3).map((link) => (
              <button
                key={link.to}
                type="button"
                onClick={() => go(link.to)}
                className={location.pathname.startsWith(link.to) ? 'active' : ''}
              >
                <link.icon size={18} aria-hidden="true" />
                <span>{link.label}</span>
              </button>
            ))}
            <button
              type="button"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((open) => !open)}
            >
              {moreOpen ? <X size={18} aria-hidden="true" /> : <MoreHorizontal size={18} aria-hidden="true" />}
              <span>More</span>
            </button>
          </nav>
          {moreOpen ? (
            <div className="mobile-more" role="dialog" aria-modal="true" aria-label="All pages">
              <div className="mobile-more-head">
                <strong>All pages</strong>
                <button type="button" onClick={() => setMoreOpen(false)} aria-label="Close menu">
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              {paletteGroups.map((group) => (
                <div className="mobile-more-group" key={group.label}>
                  <span className="rail-group-label">{group.label}</span>
                  {group.links.map((link) => (
                    <button key={link.to} type="button" onClick={() => go(link.to)}>
                      <link.icon size={15} aria-hidden="true" />
                      {link.label}
                    </button>
                  ))}
                </div>
              ))}
              <div className="mobile-more-foot">
                <ThemeToggle />
                <button type="button" className="rail-logout" onClick={() => void signOut()}>
                  <LogOut size={14} aria-hidden="true" />
                  Log out
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}

      <CommandPalette
        open={paletteOpen}
        onClose={closePalette}
        groups={paletteGroups}
      />
    </div>
  );
}
