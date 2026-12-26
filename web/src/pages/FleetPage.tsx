import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CloudArrowDown,
  Copy,
  Cpu,
  GameController,
  HardDrives,
  LinkSimple,
  MagnifyingGlass,
  Package,
  Play,
  Plus,
  Sparkle,
  Stop,
  UsersThree,
  WarningCircle,
} from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useIllustrationFloat, useStaggerReveal } from '../lib/motion';
import type { CloudRealmSummary, ServerItem } from '../lib/types';
import { AppShell } from '../components/layout/AppShell';
import { LoaderIcon } from '../components/illustrations/LoaderIcon';
import { CreateServerModal } from '../components/server/CreateServerModal';
import { Badge, StatusBeacon } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { useToast } from '../components/ui/Toast';

export function FleetPage() {
  const { notify } = useToast();
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement>(null);
  const illusRef = useRef<HTMLDivElement>(null);

  const [servers, setServers] = useState<ServerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [loaderFilter, setLoaderFilter] = useState<string>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [cloudRealms, setCloudRealms] = useState<CloudRealmSummary[]>([]);
  const [importingRealmId, setImportingRealmId] = useState<string | null>(null);

  const loadServers = useCallback(async () => {
    try {
      const res = await api.listServers();
      setServers(res.servers);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load servers', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const loadCloudRealms = useCallback(async () => {
    try {
      const res = await api.getCloudVault();
      if (res.config.configured) {
        setCloudRealms(res.realms);
      } else {
        setCloudRealms([]);
      }
    } catch {
      // ignore if vault not configured
    }
  }, []);

  useEffect(() => {
    loadCloudRealms();
    const onSetupUpdated = () => {
      void loadServers();
      void loadCloudRealms();
    };
    window.addEventListener('craftdock:setup-updated', onSetupUpdated);
    return () => window.removeEventListener('craftdock:setup-updated', onSetupUpdated);
  }, [loadCloudRealms, loadServers]);

  const hasStartingServer = useMemo(
    () => servers.some((s) => s.stats.status === 'starting'),
    [servers]
  );

  useEffect(() => {
    loadServers();
    const timer = window.setInterval(loadServers, hasStartingServer ? 2000 : 8000);
    return () => window.clearInterval(timer);
  }, [loadServers, hasStartingServer]);

  useEffect(() => {
    const timer = window.setInterval(loadCloudRealms, 15000);
    return () => window.clearInterval(timer);
  }, [loadCloudRealms]);

  useStaggerReveal(rootRef, [loading, servers.length]);
  useIllustrationFloat(illusRef);

  const filtered = useMemo(() => {
    return servers.filter((srv) => {
      if (loaderFilter !== 'all' && srv.loader !== loaderFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        srv.name.toLowerCase().includes(q) ||
        srv.mc_version.toLowerCase().includes(q) ||
        srv.loader.toLowerCase().includes(q)
      );
    });
  }, [servers, search, loaderFilter]);

  const stats = useMemo(() => {
    const running = servers.filter((s) => s.stats.status === 'running').length;
    const players = servers.reduce((acc, s) => acc + s.onlinePlayerCount, 0);
    const mods = servers.reduce((acc, s) => acc + s.userModCount, 0);
    return { total: servers.length, running, players, mods };
  }, [servers]);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`${label} copied`, 'success', text);
    } catch {
      notify('Clipboard unavailable', 'error');
    }
  };

  const handleQuickPower = async (srv: ServerItem) => {
    setBusyId(srv.id);
    try {
      if (srv.stats.status === 'running' || srv.stats.status === 'starting') {
        await api.stopServer(srv.id);
        notify(`Stopping ${srv.name}`, 'info');
      } else {
        await api.startServer(srv.id);
        notify(`Starting ${srv.name}`, 'success');
      }
      await loadServers();
      navigate(`/servers/${srv.id}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Power action failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickPlay = async (srv: ServerItem) => {
    setPlayingId(srv.id);
    try {
      const res = await api.playServer(srv.id, { autoHost: true });
      notify(
        res.mode === 'joined_peer'
          ? `Joining ${res.peerHostName}'s live host`
          : `Launching ${srv.name}`,
        'success',
        `Connecting to ${res.connectAddress}`
      );
      await loadServers();
      navigate(`/servers/${srv.id}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not launch Minecraft', 'error');
    } finally {
      setPlayingId(null);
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

  const handleImportCloudRealm = async (realmId: string) => {
    setImportingRealmId(realmId);
    try {
      const res = await api.importCloudRealm(realmId);
      notify(`Imported ${res.server.name}`, 'success', 'Mods & latest world synced to your machine.');
      await Promise.all([loadServers(), loadCloudRealms()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to import server', 'error');
    } finally {
      setImportingRealmId(null);
    }
  };

  const handleImportAndPlay = async (realmId: string) => {
    setImportingRealmId(realmId);
    try {
      const imported = await api.importCloudRealm(realmId);
      const res = await api.playServer(imported.server.id, { autoHost: true });
      notify(
        res.mode === 'joined_peer'
          ? `Joining ${res.peerHostName}'s live host`
          : `Launching ${imported.server.name}`,
        'success',
        `Connecting to ${res.connectAddress}`
      );
      await Promise.all([loadServers(), loadCloudRealms()]);
      navigate(`/servers/${imported.server.id}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not join server', 'error');
    } finally {
      setImportingRealmId(null);
    }
  };

  const unimportedCloudRealms = useMemo(() => {
    const localIds = new Set(servers.map((s) => s.id));
    return cloudRealms.filter((r) => !localIds.has(r.realmId));
  }, [cloudRealms, servers]);

  const cloudById = useMemo(() => {
    const map = new Map<string, CloudRealmSummary>();
    for (const r of cloudRealms) map.set(r.realmId, r);
    return map;
  }, [cloudRealms]);

  const handleCloseCreate = useCallback(() => setCreateOpen(false), []);

  return (
    <AppShell>
      <div ref={rootRef} className="space-y-14 sm:space-y-16">
        {/* Editorial Hero Banner */}
        <section
          data-reveal
          className="relative overflow-hidden rounded-[32px] bg-card border border-border/35 shadow-[var(--modal-shadow)]"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 p-8 sm:p-12 lg:p-14 items-center">
            <div className="lg:col-span-7 space-y-8">
              <div className="space-y-4">
                <Badge tone="accent">
                  <Sparkle className="h-3.5 w-3.5" weight="duotone" aria-hidden="true" />
                  <span>My Servers</span>
                </Badge>
                <h1 className="font-heading text-3xl sm:text-5xl font-bold leading-[1.12] text-foreground">
                  Your modded Minecraft servers, all in one place.
                </h1>
                <p className="text-base sm:text-lg text-muted-foreground leading-relaxed max-w-2xl">
                  Create servers, install mods in one click, sync worlds with friends, and click
                  Play to launch Minecraft directly.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <Button
                  size="lg"
                  onClick={() => setCreateOpen(true)}
                  leftIcon={<Plus className="h-5 w-5" weight="bold" />}
                >
                  Create New Server
                </Button>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="rounded-2xl bg-well/80 border border-border/35 px-5 py-3 flex items-center gap-3">
                    <HardDrives className="h-5 w-5 text-accent" weight="duotone" aria-hidden="true" />
                    <div>
                      <p className="font-heading text-lg font-bold text-foreground leading-none">
                        {stats.running}/{stats.total}
                      </p>
                      <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground mt-1">
                        Online
                      </p>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-well/80 border border-border/35 px-5 py-3 flex items-center gap-3">
                    <UsersThree className="h-5 w-5 text-info" weight="duotone" aria-hidden="true" />
                    <div>
                      <p className="font-heading text-lg font-bold text-foreground leading-none">
                        {stats.players}
                      </p>
                      <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground mt-1">
                        Players
                      </p>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-well/80 border border-border/35 px-5 py-3 flex items-center gap-3">
                    <Package className="h-5 w-5 text-violet" weight="duotone" aria-hidden="true" />
                    <div>
                      <p className="font-heading text-lg font-bold text-foreground leading-none">
                        {stats.mods}
                      </p>
                      <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground mt-1">
                        Mods
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5" ref={illusRef}>
              <div className="relative overflow-hidden rounded-3xl border border-border/35 bg-well">
                <img
                  src="/illustrations/hero-realm.jpg"
                  alt="CraftDock isometric voxel realm cluster with glowing emerald links"
                  className="w-full aspect-[16/10] object-cover block"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Search & Filter Toolbar */}
        {servers.length > 0 && (
          <section
            data-reveal
            className="flex flex-col md:flex-row md:items-center justify-between gap-6"
          >
            <div className="w-full md:max-w-md">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search servers by name, loader, or version..."
                aria-label="Search servers"
                leftIcon={<MagnifyingGlass className="h-5 w-5" weight="bold" />}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5" role="group" aria-label="Filter by loader">
              {['all', 'fabric', 'neoforge', 'forge', 'paper'].map((l) => {
                const active = loaderFilter === l;
                return (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLoaderFilter(l)}
                    aria-pressed={active}
                    className={
                      active
                        ? 'inline-flex items-center gap-2 min-h-[42px] rounded-xl bg-accent text-on-accent px-4 py-2 font-mono text-xs font-semibold uppercase tracking-wider transition-colors'
                        : 'inline-flex items-center gap-2 min-h-[42px] rounded-xl bg-primary/75 border border-border/40 text-muted-foreground hover:text-foreground px-4 py-2 font-mono text-xs font-medium uppercase tracking-wider transition-colors'
                    }
                  >
                    {l !== 'all' && <LoaderIcon loader={l as 'fabric' | 'neoforge' | 'forge' | 'paper'} className="h-4 w-4" />}
                    <span>{l === 'all' ? 'All Loaders' : l}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Shared Cloud Sync Servers not yet imported locally (shown FIRST so friends see Play right away!) */}
        {unimportedCloudRealms.length > 0 && (
          <section data-reveal className="space-y-6">
            <div className="space-y-1">
              <p className="font-mono text-xs uppercase tracking-[0.16em] text-accent">
                Friends&apos; Shared Servers
              </p>
              <h2 className="font-heading text-2xl sm:text-3xl font-bold text-foreground">
                Ready to Play
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {unimportedCloudRealms.map((realm) => (
                <Card key={realm.realmId} className="flex flex-col justify-between gap-6">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Badge tone={realm.hostIsLive ? 'accent' : 'neutral'}>
                        {realm.hostIsLive && realm.activeHost
                          ? `Live · Hosted by ${realm.activeHost.username}`
                          : 'Offline · Click Play to Host'}
                      </Badge>
                      <Badge tone="info">{realm.loader.toUpperCase()}</Badge>
                      <Badge tone="neutral">MC {realm.mcVersion}</Badge>
                    </div>
                    <h3 className="font-heading text-2xl font-bold text-foreground">{realm.name}</h3>
                    <p className="font-mono text-xs text-muted-foreground">
                      {realm.mods.length} mods synced
                      {realm.latestWorldBy ? ` · Last world save by ${realm.latestWorldBy}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      loading={importingRealmId === realm.realmId}
                      onClick={() => handleImportAndPlay(realm.realmId)}
                      leftIcon={<GameController className="h-4 w-4" weight="duotone" />}
                    >
                      {realm.hostIsLive ? 'Join & Play' : 'Play'}
                    </Button>
                    <Button
                      variant="secondary"
                      loading={importingRealmId === realm.realmId}
                      onClick={() => handleImportCloudRealm(realm.realmId)}
                      leftIcon={<CloudArrowDown className="h-4 w-4" weight="duotone" />}
                    >
                      Import Only
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          </section>
        )}

        {/* Fleet Cards / Empty State */}
        {loading ? (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
            {[1, 2].map((n) => (
              <div
                key={n}
                className="h-[340px] rounded-3xl bg-card/70 border border-border/25 animate-pulse"
              />
            ))}
          </div>
        ) : servers.length === 0 && unimportedCloudRealms.length === 0 ? (
          <Card data-reveal className="p-10 sm:p-16 text-center">
            <div className="mx-auto max-w-xl space-y-8">
              <div className="mx-auto max-w-md overflow-hidden rounded-3xl border border-border/35 bg-well">
                <img
                  src="/illustrations/empty-dock.jpg"
                  alt="Empty obsidian dock platform with glowing emerald wireframe cube ready to launch"
                  className="w-full aspect-[4/3] object-cover block"
                />
              </div>
              <div className="space-y-3">
                <h2 className="font-heading text-3xl font-bold text-foreground">
                  Your dock is clear and ready.
                </h2>
                <p className="text-base text-muted-foreground leading-relaxed">
                  Deploy your first Fabric, NeoForge, Forge, or Paper server. CraftDock configures
                  AutoModpack client sync and generates a friend join page automatically.
                </p>
              </div>
              <Button
                size="lg"
                onClick={() => setCreateOpen(true)}
                leftIcon={<Plus className="h-5 w-5" weight="bold" />}
              >
                Create Your First Server
              </Button>
            </div>
          </Card>
        ) : servers.length === 0 ? null : filtered.length === 0 ? (
          <Card data-reveal className="text-center py-16 space-y-4">
            <p className="font-heading text-xl font-semibold text-foreground">
              No servers match &ldquo;{search}&rdquo;
            </p>
            <p className="text-sm text-muted-foreground">
              Try clearing your filter or create a new server.
            </p>
          </Card>
        ) : (
          <section className="grid grid-cols-1 xl:grid-cols-2 gap-8 lg:gap-10">
            {filtered.map((srv) => {
              const isRunning = srv.stats.status === 'running';
              const isStarting = srv.stats.status === 'starting';
              const ramUsed = srv.stats.memoryMb ?? 0;
              const ramPct = Math.min(100, Math.round((ramUsed / (srv.ram_mb || 4096)) * 100));
              const cloudInfo = cloudById.get(srv.id);
              const peerLive = Boolean(!isRunning && !isStarting && cloudInfo?.hostIsLive && cloudInfo.activeHost);
              const displayAddress =
                peerLive && cloudInfo?.activeHost?.address
                  ? cloudInfo.activeHost.address
                  : srv.connectAddress;
              const displayAddressLabel =
                peerLive && cloudInfo?.activeHost
                  ? `Live Host Address (${cloudInfo.activeHost.username})`
                  : srv.verifiedConnect
                    ? 'Verified AutoModpack Address'
                    : 'Server Address';

              return (
                <Card
                  key={srv.id}
                  interactive
                  data-reveal
                  className="flex flex-col justify-between gap-8"
                >
                  {/* Top Identity Row */}
                  <div className="space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="space-y-2.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-3">
                          {peerLive && cloudInfo?.activeHost ? (
                            <Badge tone="accent">Live · Hosted by {cloudInfo.activeHost.username}</Badge>
                          ) : (
                            <StatusBeacon status={srv.stats.status} />
                          )}
                          <Badge tone="info">
                            <LoaderIcon loader={srv.loader} className="h-3.5 w-3.5" />
                            <span>{srv.loader.toUpperCase()}</span>
                          </Badge>
                          <Badge tone="neutral">MC {srv.mc_version}</Badge>
                        </div>
                        <Link
                          to={`/servers/${srv.id}`}
                          className="block font-heading text-2xl sm:text-3xl font-bold text-foreground hover:text-accent transition-colors truncate"
                        >
                          {srv.name}
                        </Link>
                        {srv.motd && (
                          <p className="text-sm text-muted-foreground line-clamp-1">{srv.motd}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          loading={playingId === srv.id}
                          onClick={() => handleQuickPlay(srv)}
                          leftIcon={<GameController className="h-4 w-4" weight="duotone" />}
                        >
                          {peerLive ? 'Join & Play' : 'Play'}
                        </Button>
                        <Button
                          variant={isRunning || isStarting ? 'danger' : 'secondary'}
                          size="sm"
                          loading={busyId === srv.id}
                          onClick={() => handleQuickPower(srv)}
                          leftIcon={
                            isRunning || isStarting ? (
                              <Stop className="h-4 w-4" weight="fill" />
                            ) : (
                              <Play className="h-4 w-4" weight="fill" />
                            )
                          }
                        >
                          {isRunning || isStarting ? 'Stop' : 'Host'}
                        </Button>
                      </div>
                    </div>

                    {isStarting && (
                      <div className="rounded-2xl bg-warning/8 border border-warning/35 px-4 py-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-warning truncate">
                              {srv.bootStage || 'Starting server...'}
                            </p>
                            {srv.bootDetail && (
                              <p className="font-mono text-[11px] text-muted-foreground truncate mt-0.5">
                                {srv.bootDetail}
                              </p>
                            )}
                          </div>
                          <span className="font-mono text-xs font-bold text-warning tabular-nums shrink-0">
                            {srv.bootProgress ?? 5}%
                          </span>
                        </div>
                        <div className="relative h-2 w-full overflow-hidden rounded-full bg-well border border-border/30">
                          <div
                            className="relative h-full overflow-hidden rounded-full bg-warning transition-[width] duration-300 ease-out"
                            style={{ width: `${Math.max(4, srv.bootProgress ?? 5)}%` }}
                          >
                            <div
                              aria-hidden="true"
                              className="animate-cd-shimmer absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/35 to-transparent"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {srv.pendingChanges > 0 && (
                      <div className="flex items-center gap-3 rounded-2xl bg-warning/10 border border-warning/35 px-4 py-3 text-xs font-medium text-warning">
                        <WarningCircle className="h-4 w-4 shrink-0" weight="duotone" aria-hidden="true" />
                        <span>
                          {srv.pendingChanges} pending mod/config change
                          {srv.pendingChanges === 1 ? '' : 's'} — restart to apply
                        </span>
                      </div>
                    )}

                    {/* Address Bar */}
                    <div className="flex items-center justify-between gap-4 rounded-2xl bg-well border border-border/35 px-5 py-4">
                      <div className="min-w-0 space-y-1">
                        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                          {displayAddressLabel}
                        </p>
                        <p className="font-mono text-sm text-foreground truncate">
                          {displayAddress}
                        </p>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => copyText(displayAddress, 'Server address')}
                        leftIcon={<Copy className="h-4 w-4" weight="duotone" />}
                      >
                        Copy
                      </Button>
                    </div>
                  </div>

                  {/* Spacious Metrics Strip */}
                  <div className="grid grid-cols-3 gap-4">
                    <div className="rounded-2xl bg-well/65 border border-border/25 p-4 space-y-1">
                      <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                        Players
                      </p>
                      <p className="font-heading text-xl font-bold text-foreground">
                        {srv.onlinePlayerCount}
                        <span className="text-sm font-normal text-muted-foreground">
                          /{srv.max_players}
                        </span>
                      </p>
                    </div>

                    <div className="rounded-2xl bg-well/65 border border-border/25 p-4 space-y-1">
                      <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                        Mods
                      </p>
                      <p className="font-heading text-xl font-bold text-foreground">
                        {srv.userModCount}
                        {srv.automodpack_enabled ? (
                          <span className="ml-2 text-xs font-mono text-accent">SYNC</span>
                        ) : null}
                      </p>
                    </div>

                    <div className="rounded-2xl bg-well/65 border border-border/25 p-4 space-y-1">
                      <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <Cpu className="h-3.5 w-3.5 text-info" weight="duotone" aria-hidden="true" />
                        <span>RAM</span>
                      </p>
                      <p className="font-heading text-xl font-bold text-foreground">
                        {isRunning ? `${ramPct}%` : `${(srv.ram_mb / 1024).toFixed(0)}G`}
                      </p>
                    </div>
                  </div>

                  {/* Card Footer Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-4 pt-6 border-t border-border/30">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleCopyFriendInvite}
                      leftIcon={<LinkSimple className="h-4 w-4" weight="bold" />}
                    >
                      Copy Friend Invite
                    </Button>

                    <Link to={`/servers/${srv.id}`}>
                      <Button
                        variant="secondary"
                        size="sm"
                        rightIcon={<ArrowRight className="h-4 w-4" weight="bold" />}
                      >
                        Manage Server
                      </Button>
                    </Link>
                  </div>
                </Card>
              );
            })}
          </section>
        )}
      </div>

      <CreateServerModal
        open={createOpen}
        onClose={handleCloseCreate}
        onCreated={loadServers}
      />
    </AppShell>
  );
}
