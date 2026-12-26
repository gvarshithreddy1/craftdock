import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Cube,
  GearSix,
  GlobeHemisphereWest,
  HardDrives,
  MagicWand,
  Play,
  SignOut,
  UserCircle,
  WarningCircle,
} from '@phosphor-icons/react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { cn } from '../../lib/cn';
import type { TunnelState } from '../../lib/types';
import { CraftDockLogo } from '../illustrations/CraftDockLogo';
import {
  SETUP_WIZARD_DONE_KEY,
  SetupWizardModal,
} from '../onboarding/SetupWizardModal';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';

export function AppShell({ children }: { children: ReactNode }) {
  const { user, health, logout } = useAuth();
  const { notify } = useToast();
  const location = useLocation();
  const [wizardOpen, setWizardOpen] = useState(false);
  const [tunnel, setTunnel] = useState<TunnelState | null>(null);
  const [startingTunnel, setStartingTunnel] = useState(false);

  const refreshTunnel = useCallback(() => {
    if (!user) return;
    api
      .getTunnelStatus()
      .then((res) => setTunnel(res.tunnel))
      .catch(() => {});
  }, [user]);

  useEffect(() => {
    refreshTunnel();
    const timer = window.setInterval(refreshTunnel, 12_000);
    window.addEventListener('craftdock:setup-updated', refreshTunnel);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('craftdock:setup-updated', refreshTunnel);
    };
  }, [refreshTunnel]);

  const handleStartTunnel = async () => {
    setStartingTunnel(true);
    try {
      const res = await api.startTunnel();
      setTunnel(res.tunnel);
      if (res.tunnel.status === 'connected' || res.tunnel.status === 'system_running') {
        notify('Public tunnel is live!', 'success', res.tunnel.publicAddress || undefined);
      } else if (res.tunnel.status === 'error') {
        notify('Could not start tunnel', 'error', res.tunnel.error || undefined);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to start tunnel', 'error');
    } finally {
      setStartingTunnel(false);
    }
  };

  const tunnelLive = tunnel?.status === 'connected' || tunnel?.status === 'system_running';
  const tunnelOffline =
    Boolean(tunnel?.publicAddress) &&
    (tunnel?.status === 'stopped' || tunnel?.status === 'error');

  // Auto-open guided setup wizard on very first launch when player profile hasn't been configured yet
  useEffect(() => {
    if (!user) return;
    try {
      if (localStorage.getItem(SETUP_WIZARD_DONE_KEY) === '1') return;
    } catch {
      // ignore storage errors
    }
    api
      .getLauncherProfile()
      .then((res) => {
        if (res.profile.username === 'Player') {
          setWizardOpen(true);
        }
      })
      .catch(() => {});
  }, [user]);

  const navItems = [
    { to: '/', label: 'Servers', icon: HardDrives, active: location.pathname === '/' || location.pathname.startsWith('/servers/') },
    ...(user?.role === 'admin'
      ? [{ to: '/settings', label: 'Settings', icon: GearSix, active: location.pathname === '/settings' }]
      : []),
  ];

  return (
    <div className="min-h-screen bg-canvas cd-grid-backdrop text-foreground flex flex-col">
      <header className="sticky top-0 z-40 border-b border-border/30 bg-canvas/85 backdrop-blur-xl">
        <div className="mx-auto flex h-20 max-w-[1360px] items-center justify-between gap-6 px-6 sm:px-10 lg:px-14">
          <div className="flex items-center gap-8 sm:gap-10">
            <Link
              to="/"
              aria-label="CraftDock Home"
              className="rounded-xl transition-opacity hover:opacity-90"
            >
              <CraftDockLogo size={38} subtitle="Minecraft Launcher" />
            </Link>

            <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-2">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={cn(
                      'inline-flex items-center gap-2.5 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors duration-200',
                      item.active
                        ? 'bg-primary text-foreground border border-border/50'
                        : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" weight="duotone" aria-hidden="true" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3 sm:gap-4">
            {tunnel?.publicAddress && (
              <Badge
                tone={tunnelLive ? 'accent' : 'warning'}
                className="hidden md:inline-flex"
              >
                <GlobeHemisphereWest className="h-3.5 w-3.5" weight="duotone" aria-hidden="true" />
                <span>{tunnelLive ? 'Tunnel Live' : 'Tunnel Offline'}</span>
              </Badge>
            )}

            <Button
              variant="secondary"
              size="sm"
              onClick={() => setWizardOpen(true)}
              leftIcon={<MagicWand className="h-4 w-4 text-accent" weight="duotone" />}
            >
              <span className="hidden sm:inline">Setup Wizard</span>
            </Button>

            {health && (
              <Badge
                tone={
                  health.runtimeMode === 'docker' || health.runtimeMode === 'native'
                    ? 'accent'
                    : 'info'
                }
                className="hidden sm:inline-flex"
              >
                <Cube className="h-3.5 w-3.5" weight="duotone" aria-hidden="true" />
                <span>
                  {health.runtimeMode === 'docker'
                    ? 'Docker Runtime'
                    : health.runtimeMode === 'native'
                      ? 'Native Java Runtime'
                      : 'Preview Runtime'}
                </span>
              </Badge>
            )}

            {user && (
              <div className="hidden lg:flex items-center gap-2.5 rounded-xl bg-primary/75 border border-border/35 px-4 py-2 text-sm">
                <UserCircle className="h-5 w-5 text-accent" weight="duotone" aria-hidden="true" />
                <span className="font-medium text-foreground">{user.username}</span>
                <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                  {user.role}
                </span>
              </div>
            )}

            {user?.role === 'admin' && (
              <Link
                to="/settings"
                aria-label="Team and Integrations"
                className="md:hidden inline-flex h-11 w-11 items-center justify-center rounded-xl bg-primary border border-border/40 text-muted-foreground hover:text-foreground"
              >
                <GearSix className="h-5 w-5" weight="duotone" aria-hidden="true" />
              </Link>
            )}

            <Button
              variant="ghost"
              size="sm"
              onClick={logout}
              leftIcon={<SignOut className="h-4 w-4" weight="bold" />}
              aria-label="Sign out"
            >
              <span className="hidden sm:inline">Sign Out</span>
            </Button>
          </div>
        </div>
      </header>

      {tunnelOffline && tunnel && (
        <div className="border-b border-warning/35 bg-warning/10">
          <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-4 px-6 sm:px-10 lg:px-14 py-3.5">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <WarningCircle className="h-5 w-5 text-warning shrink-0 mt-0.5 sm:mt-0" weight="duotone" aria-hidden="true" />
              <div className="text-sm leading-snug">
                <span className="font-semibold text-warning">
                  Public tunnel ({tunnel.publicAddress}) is offline.
                </span>{' '}
                <span className="text-foreground/85">
                  {tunnel.error ||
                    'Your playit.gg agent is not running, so friends outside your network cannot join until you start it.'}
                </span>
              </div>
            </div>
            <Button
              size="sm"
              loading={startingTunnel}
              onClick={handleStartTunnel}
              leftIcon={<Play className="h-4 w-4" weight="fill" />}
            >
              Start Tunnel
            </Button>
          </div>
        </div>
      )}

      <main className="mx-auto w-full max-w-[1360px] flex-1 px-6 sm:px-10 lg:px-14 py-12 sm:py-16 lg:py-20">
        {children}
      </main>

      <footer className="border-t border-border/25 py-10 mt-16">
        <div className="mx-auto flex max-w-[1360px] flex-col sm:flex-row items-center justify-between gap-4 px-6 sm:px-10 lg:px-14 text-sm text-muted-foreground">
          <p className="font-mono text-xs tracking-wide">
            CraftDock · Modded Minecraft launcher &amp; server sync
          </p>
          {health?.publicHost && (
            <p className="font-mono text-xs text-muted-foreground">
              Public Host: <span className="text-foreground">{health.publicHost}</span>
            </p>
          )}
        </div>
      </footer>

      <SetupWizardModal
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCompleted={() => window.dispatchEvent(new CustomEvent('craftdock:setup-updated'))}
      />
    </div>
  );
}
