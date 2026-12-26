import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Archive,
  ArrowClockwise,
  ArrowLeft,
  CloudArrowUp,
  Copy,
  GameController,
  Gauge,
  LinkSimple,
  Package,
  Play,
  SlidersHorizontal,
  Stop,
  TerminalWindow,
  UsersThree,
  WarningCircle,
} from '@phosphor-icons/react';
import { api, buildConsoleWsUrl } from '../lib/api';
import { cn } from '../lib/cn';
import { useStaggerReveal } from '../lib/motion';
import type {
  ClientLaunchState,
  CloudRealmSummary,
  LiveServerState,
  ServerOverview,
} from '../lib/types';
import { AppShell } from '../components/layout/AppShell';
import { LoaderIcon } from '../components/illustrations/LoaderIcon';
import { BackupsTab } from '../components/server/BackupsTab';
import { ConfigTab } from '../components/server/ConfigTab';
import { ConsoleTab } from '../components/server/ConsoleTab';
import { ModsTab } from '../components/server/ModsTab';
import { OverviewTab } from '../components/server/OverviewTab';
import { PlayersTab } from '../components/server/PlayersTab';
import { Badge, StatusBeacon } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { useToast } from '../components/ui/Toast';

type WorkspaceTab = 'overview' | 'mods' | 'console' | 'players' | 'backups' | 'config';

const TABS: Array<{ id: WorkspaceTab; label: string; icon: typeof Gauge }> = [
  { id: 'overview', label: 'Overview', icon: Gauge },
  { id: 'mods', label: 'Mods & Sync', icon: Package },
  { id: 'console', label: 'Live Console', icon: TerminalWindow },
  { id: 'players', label: 'Players', icon: UsersThree },
  { id: 'backups', label: 'Backups', icon: Archive },
  { id: 'config', label: 'World & Config', icon: SlidersHorizontal },
];

export function ServerWorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { notify } = useToast();
  const rootRef = useRef<HTMLDivElement>(null);

  const [overview, setOverview] = useState<ServerOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [powerBusy, setPowerBusy] = useState<'start' | 'stop' | 'restart' | null>(null);
  const [launchState, setLaunchState] = useState<ClientLaunchState | null>(null);
  const [launchingClient, setLaunchingClient] = useState(false);
  const [syncingVault, setSyncingVault] = useState(false);
  const [vaultConfigured, setVaultConfigured] = useState(false);
  const [cloudRealm, setCloudRealm] = useState<CloudRealmSummary | null>(null);

  const loadOverview = useCallback(async () => {
    if (!id) return;
    try {
      const data = await api.getServerOverview(id);
      setOverview(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Server could not be loaded');
    } finally {
      setLoading(false);
    }
  }, [id]);

  const isStartingServer = overview?.server.stats.status === 'starting';

  useEffect(() => {
    loadOverview();
    const intervalMs = isStartingServer || powerBusy !== null ? 2000 : 5000;
    const timer = window.setInterval(loadOverview, intervalMs);
    return () => window.clearInterval(timer);
  }, [loadOverview, isStartingServer, powerBusy]);

  // Real-time WebSocket stream for instant boot/download progress and activity updates
  useEffect(() => {
    if (!id) return;
    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (!active) return;
      ws = new WebSocket(buildConsoleWsUrl(id));
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            live?: LiveServerState;
          };
          if (msg.type === 'state' && msg.live) {
            const incomingLive = msg.live;
            let shouldRefresh = false;
            setOverview((prev) => {
              if (!prev) return prev;
              const wasStarting = prev.server.stats.status === 'starting';
              if (wasStarting && (incomingLive.bootProgress >= 100 || incomingLive.bootError)) {
                shouldRefresh = true;
              }
              return {
                ...prev,
                live: incomingLive,
                server: {
                  ...prev.server,
                  bootStage: incomingLive.bootStage,
                  bootDetail: incomingLive.bootDetail,
                  bootProgress: incomingLive.bootProgress,
                },
              };
            });
            if (shouldRefresh) {
              void loadOverview();
            }
          }
        } catch {
          // ignore malformed messages
        }
      };
      ws.onclose = () => {
        if (!active) return;
        reconnectTimer = window.setTimeout(connect, 2500);
      };
      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      active = false;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [id, loadOverview]);

  useEffect(() => {
    if (!id) return;
    let active = true;
    const loadVault = () => {
      api
        .getCloudVault()
        .then((res) => {
          if (!active) return;
          setVaultConfigured(res.config.configured);
          setCloudRealm(res.realms.find((r) => r.realmId === id) || null);
        })
        .catch(() => {});
    };
    loadVault();
    const timer = window.setInterval(loadVault, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [id]);

  useEffect(() => {
    if (!id) return;
    let active = true;
    const poll = () => {
      api
        .getLaunchStatus(id)
        .then((res) => {
          if (active) setLaunchState(res.launch);
        })
        .catch(() => {});
    };
    poll();
    const intervalMs = launchState?.status === 'preparing' ? 1000 : 4000;
    const timer = window.setInterval(poll, intervalMs);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [id, launchState?.status]);

  const handlePlayClient = async () => {
    if (!id) return;
    setLaunchingClient(true);
    try {
      const res = await api.playServer(id, { autoHost: true });
      setLaunchState(res.launch);
      notify(
        res.mode === 'joined_peer'
          ? `Joining ${res.peerHostName}'s live server`
          : 'Launching Minecraft client',
        'success',
        `Connecting to ${res.connectAddress}`
      );
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not launch Minecraft', 'error');
    } finally {
      setLaunchingClient(false);
    }
  };

  const handleStopClient = async () => {
    if (!id) return;
    try {
      const res = await api.stopClient(id);
      setLaunchState(res.launch);
      notify('Minecraft client closed', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not close client', 'error');
    }
  };

  const handleSyncVault = async (handoff = false) => {
    if (!id) return;
    setSyncingVault(true);
    try {
      if (handoff) {
        await api.handoffVaultRealm(id);
        notify('World saved, synced to Cloud Vault & host lock released', 'success');
      } else {
        await api.pushVaultRealm(id);
        notify('Server & world synced to GitHub Cloud Sync', 'success');
      }
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Cloud Vault sync failed', 'error');
    } finally {
      setSyncingVault(false);
    }
  };

  const handleCopyFriendInvite = async () => {
    try {
      const { code } = await api.createVaultInvite();
      await navigator.clipboard.writeText(code);
      notify(
        'Friend Invite Code copied',
        'success',
        'Send this craftdock-vault:... code to your friends to paste in their CraftDock Setup Wizard.'
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Set up Cloud Sync in the Setup Wizard first',
        'error'
      );
    }
  };

  useStaggerReveal(rootRef, [loading, activeTab]);

  const handlePower = async (action: 'start' | 'stop' | 'restart') => {
    if (!id) return;
    setPowerBusy(action);
    try {
      if (action === 'start') {
        await api.startServer(id);
        notify('Server starting up', 'success');
      } else if (action === 'stop') {
        await api.stopServer(id);
        notify('Server stopped cleanly', 'info');
      } else {
        await api.restartServer(id, false);
        notify('Server restarting', 'success');
      }
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Power action failed', 'error');
    } finally {
      setPowerBusy(null);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`${label} copied`, 'success', text);
    } catch {
      notify('Could not copy to clipboard', 'error');
    }
  };

  if (loading) {
    return (
      <AppShell>
        <div className="space-y-8">
          <div className="h-44 rounded-3xl bg-card/70 animate-pulse" />
          <div className="h-96 rounded-3xl bg-card/70 animate-pulse" />
        </div>
      </AppShell>
    );
  }

  if (error || !overview) {
    return (
      <AppShell>
        <Card className="max-w-xl mx-auto text-center py-16 space-y-6">
          <h1 className="font-heading text-3xl font-bold text-foreground">Server Not Found</h1>
          <p className="text-muted-foreground">{error || 'This server does not exist.'}</p>
          <Link to="/">
            <Button leftIcon={<ArrowLeft className="h-4 w-4" weight="bold" />}>
              Back to Servers
            </Button>
          </Link>
        </Card>
      </AppShell>
    );
  }

  const { server: rawServer, live } = overview;
  const isRunning = rawServer.stats.status === 'running';
  const isStarting = rawServer.stats.status === 'starting';
  const peerLive = Boolean(!isRunning && !isStarting && cloudRealm?.hostIsLive && cloudRealm.activeHost);
  const server =
    peerLive && cloudRealm?.activeHost?.address
      ? {
          ...rawServer,
          publicAddress: cloudRealm.activeHost.address,
          connectAddress: cloudRealm.activeHost.address,
        }
      : rawServer;

  return (
    <AppShell>
      <div ref={rootRef} className="space-y-10 sm:space-y-12">
        {/* Back Breadcrumb */}
        <div data-reveal>
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 font-mono text-xs uppercase tracking-[0.16em] text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" weight="bold" aria-hidden="true" />
            <span>Back to Servers</span>
          </Link>
        </div>

        {/* Workspace Header Card */}
        <Card data-reveal className="space-y-8">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-8">
            <div className="space-y-3 min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                {peerLive && cloudRealm?.activeHost ? (
                  <Badge tone="accent">Live · Hosted by {cloudRealm.activeHost.username}</Badge>
                ) : (
                  <StatusBeacon status={server.stats.status} />
                )}
                <Badge tone="info">
                  <LoaderIcon loader={server.loader} className="h-3.5 w-3.5" />
                  <span>{server.loader.toUpperCase()}</span>
                </Badge>
                <Badge tone="neutral">MC {server.mc_version}</Badge>
                <Badge tone="neutral">{(server.ram_mb / 1024).toFixed(1)} GB RAM</Badge>
              </div>
              <h1 className="font-heading text-3xl sm:text-4xl font-bold text-foreground truncate">
                {server.name}
              </h1>
              <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
                <button
                  type="button"
                  onClick={() => copyText(server.connectAddress, 'Server address')}
                  className="inline-flex items-center gap-2 font-mono text-xs sm:text-sm text-foreground/90 hover:text-accent transition-colors"
                >
                  <span>{server.publicAddress}</span>
                  <Copy className="h-4 w-4 text-muted-foreground" weight="duotone" aria-hidden="true" />
                </button>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-xs">
                  {server.onlinePlayerCount}/{server.max_players} players online
                </span>
              </div>
            </div>

            {/* Power, Play & Share Controls */}
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              {launchState?.status === 'running' ? (
                <Button
                  variant="secondary"
                  size="md"
                  onClick={handleStopClient}
                  leftIcon={<Stop className="h-4 w-4" weight="fill" />}
                >
                  Close Game
                </Button>
              ) : (
                <Button
                  size="md"
                  loading={launchingClient || launchState?.status === 'preparing'}
                  onClick={handlePlayClient}
                  leftIcon={<GameController className="h-5 w-5" weight="duotone" />}
                >
                  {launchState?.status === 'preparing'
                    ? `Launching (${launchState.progress}%)`
                    : 'Play Minecraft'}
                </Button>
              )}

              {!isRunning && !isStarting ? (
                <Button
                  variant="secondary"
                  size="md"
                  loading={powerBusy === 'start'}
                  onClick={() => handlePower('start')}
                  leftIcon={<Play className="h-5 w-5" weight="fill" />}
                >
                  Start Server
                </Button>
              ) : (
                <>
                  <Button
                    variant="secondary"
                    size="md"
                    loading={powerBusy === 'restart'}
                    onClick={() => handlePower('restart')}
                    leftIcon={<ArrowClockwise className="h-4 w-4" weight="bold" />}
                  >
                    Restart
                  </Button>
                  <Button
                    variant="danger"
                    size="md"
                    loading={powerBusy === 'stop'}
                    onClick={() => handlePower('stop')}
                    leftIcon={<Stop className="h-4 w-4" weight="fill" />}
                  >
                    Stop
                  </Button>
                </>
              )}

              {vaultConfigured && (
                <Button
                  variant="outline"
                  size="md"
                  loading={syncingVault}
                  onClick={() => handleSyncVault(isRunning)}
                  leftIcon={<CloudArrowUp className="h-4 w-4" weight="duotone" />}
                >
                  {isRunning ? 'Sync & Hand Off' : 'Sync to Cloud'}
                </Button>
              )}

              <Button
                variant="outline"
                size="md"
                onClick={handleCopyFriendInvite}
                leftIcon={<LinkSimple className="h-4 w-4" weight="bold" />}
              >
                Copy Friend Invite
              </Button>
            </div>
          </div>

          {/* Live Minecraft Client Launch Progress */}
          {launchState && (launchState.status === 'preparing' || launchState.status === 'running' || launchState.status === 'error') && (
            <div
              className={cn(
                'rounded-2xl border px-6 py-4 space-y-3',
                launchState.status === 'error'
                  ? 'border-destructive/45 bg-destructive/10'
                  : launchState.status === 'running'
                    ? 'border-accent/45 bg-accent/10'
                    : 'border-info/45 bg-info/10'
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-semibold text-foreground">{launchState.stage}</p>
                  {launchState.detail && (
                    <p className="font-mono text-xs text-muted-foreground truncate">
                      {launchState.detail}
                    </p>
                  )}
                </div>
                <span className="font-mono text-xs font-bold text-foreground tabular-nums">
                  {launchState.status === 'preparing'
                    ? `${launchState.progress}%`
                    : launchState.status === 'running'
                      ? 'PLAYING'
                      : 'ERROR'}
                </span>
              </div>
              {launchState.status === 'preparing' && (
                <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-well border border-border/35">
                  <div
                    className="relative h-full overflow-hidden rounded-full bg-info transition-[width] duration-300 ease-out"
                    style={{ width: `${Math.max(4, launchState.progress)}%` }}
                  >
                    <div
                      aria-hidden="true"
                      className="animate-cd-shimmer absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/35 to-transparent"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Pending Changes Banner */}
          {live.pendingChanges > 0 && isRunning && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl bg-warning/12 border border-warning/40 px-6 py-4">
              <div className="flex items-center gap-3 text-sm text-warning">
                <WarningCircle className="h-5 w-5 shrink-0" weight="duotone" aria-hidden="true" />
                <span>
                  {live.pendingChanges} pending mod or config change
                  {live.pendingChanges === 1 ? '' : 's'} queued — restart to activate.
                </span>
              </div>
              <Button
                variant="secondary"
                size="sm"
                loading={powerBusy === 'restart'}
                onClick={() => handlePower('restart')}
                leftIcon={<ArrowClockwise className="h-4 w-4" weight="bold" />}
              >
                Restart Now
              </Button>
            </div>
          )}

          {/* Spacious Workspace Tab Bar */}
          <nav
            role="tablist"
            aria-label="Server workspace tabs"
            className="flex flex-wrap gap-2.5 pt-6 border-t border-border/30"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'inline-flex min-h-[46px] items-center gap-2.5 rounded-xl px-5 py-2.5 text-sm font-medium transition-colors duration-200',
                    selected
                      ? 'bg-accent text-on-accent font-semibold shadow-[var(--primitive-shadow-sm)]'
                      : 'bg-well/70 text-muted-foreground border border-border/30 hover:text-foreground hover:border-border'
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" weight="duotone" aria-hidden="true" />
                  <span>{tab.label}</span>
                  {tab.id === 'mods' && (
                    <span
                      className={cn(
                        'ml-1 rounded-full px-2 py-0.5 font-mono text-[11px]',
                        selected ? 'bg-on-accent/15 text-on-accent' : 'bg-muted text-muted-foreground'
                      )}
                    >
                      {server.userModCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </Card>

        {/* Active Tab Content */}
        <div data-reveal>
          {activeTab === 'overview' && (
            <OverviewTab
              overview={overview}
              onRefresh={loadOverview}
              onSwitchTab={(t) => setActiveTab(t)}
            />
          )}
          {activeTab === 'mods' && <ModsTab server={server} onMutated={loadOverview} />}
          {activeTab === 'console' && (
            <ConsoleTab serverId={server.id} isRunning={isRunning || isStarting} />
          )}
          {activeTab === 'players' && (
            <PlayersTab serverId={server.id} isRunning={isRunning} />
          )}
          {activeTab === 'backups' && (
            <BackupsTab serverId={server.id} onMutated={loadOverview} />
          )}
          {activeTab === 'config' && (
            <ConfigTab
              server={server}
              onMutated={loadOverview}
              onDeleted={() => navigate('/')}
            />
          )}
        </div>
      </div>
    </AppShell>
  );
}
