import { useEffect, useState, type FormEvent } from 'react';
import {
  Archive,
  ArrowSquareOut,
  Broadcast,
  CheckCircle,
  ClockCounterClockwise,
  Copy,
  DownloadSimple,
  LinkSimple,
  Package,
  ShieldCheck,
  Sparkle,
  SunHorizon,
  TerminalWindow,
  WarningOctagon,
} from '@phosphor-icons/react';
import { api, buildClientPackUrl } from '../../lib/api';
import { cn } from '../../lib/cn';
import type { ServerOverview } from '../../lib/types';
import { TelemetryCharts } from '../illustrations/TelemetryCharts';
import { WorldDiorama } from '../illustrations/WorldDiorama';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Input } from '../ui/Input';
import { useToast } from '../ui/Toast';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const BOOT_PHASES = [
  { label: 'Image', min: 5, done: 30 },
  { label: 'Files & Loader', min: 30, done: 58 },
  { label: 'Mods & Engine', min: 58, done: 74 },
  { label: 'World & Sync', min: 74, done: 100 },
] as const;

function formatElapsed(startedAt: string | null | undefined, nowMs: number): string | null {
  if (!startedAt) return null;
  const startMs = new Date(startedAt).getTime();
  if (!Number.isFinite(startMs)) return null;
  const totalSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0 ? `${mins}m ${secs.toString().padStart(2, '0')}s` : `${secs}s`;
}

export function OverviewTab({
  overview,
  onRefresh,
  onSwitchTab,
}: {
  overview: ServerOverview;
  onRefresh: () => Promise<void>;
  onSwitchTab: (tab: 'mods' | 'backups' | 'players' | 'console') => void;
}) {
  const { notify } = useToast();
  const {
    server,
    live,
    lastBackup,
    syncedModCount,
    metricsHistory,
    worldInfo,
    autoModpackDownload,
    fabricClientPack,
  } = overview;

  const [broadcastMsg, setBroadcastMsg] = useState('');
  const [runningAction, setRunningAction] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isRunning = server.stats.status === 'running';
  const isStarting = server.stats.status === 'starting';
  const joinUrl = `${window.location.origin}/join/${server.id}`;

  useEffect(() => {
    if (!isStarting) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isStarting]);

  const elapsed = isStarting ? formatElapsed(live.bootStartedAt, nowMs) : null;

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`${label} copied`, 'success', text);
    } catch {
      notify('Could not access clipboard', 'error');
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

  const quickAction = async (
    action: 'set_day_clear' | 'keep_inventory_on' | 'keep_inventory_off' | 'broadcast',
    value?: string
  ) => {
    setRunningAction(action);
    try {
      await api.runPlayerAction(server.id, action, value ? { value } : {});
      notify('World action executed', 'success');
      if (action === 'broadcast') setBroadcastMsg('');
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Action failed', 'error');
    } finally {
      setRunningAction(null);
    }
  };

  const handleBroadcast = (e: FormEvent) => {
    e.preventDefault();
    if (!broadcastMsg.trim()) return;
    quickAction('broadcast', broadcastMsg.trim());
  };

  return (
    <div className="space-y-12">
      {/* Live Boot Stage Progress */}
      {isStarting && (
        <Card className="border-warning/45 bg-card space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-3">
                <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
                  <span className="animate-cd-pulse-ring absolute inline-flex h-full w-full rounded-full bg-warning opacity-75" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-warning" />
                </span>
                <p className="font-mono text-xs uppercase tracking-[0.16em] text-warning">
                  Container Boot Sequence
                </p>
                {elapsed && (
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    · {elapsed}
                  </span>
                )}
              </div>
              <h3 className="font-heading text-xl font-bold text-foreground">
                {live.bootStage || 'Initializing server runtime...'}
              </h3>
              {live.bootDetail && (
                <p className="font-mono text-xs text-muted-foreground truncate">
                  {live.bootDetail}
                </p>
              )}
            </div>

            <div className="flex items-center gap-4 shrink-0">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onSwitchTab('console')}
                leftIcon={<TerminalWindow className="h-4 w-4" weight="duotone" />}
              >
                Live Logs
              </Button>
              <span className="font-heading text-2xl sm:text-3xl font-bold text-warning tabular-nums">
                {live.bootProgress}%
              </span>
            </div>
          </div>

          <div
            role="progressbar"
            aria-valuenow={live.bootProgress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={live.bootStage || 'Server startup progress'}
            className="relative h-3.5 w-full overflow-hidden rounded-full bg-well border border-border/35"
          >
            <div
              className="relative h-full overflow-hidden rounded-full bg-warning transition-[width] duration-300 ease-out"
              style={{ width: `${Math.max(4, live.bootProgress)}%` }}
            >
              <div
                aria-hidden="true"
                className="animate-cd-shimmer absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/35 to-transparent"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
            {BOOT_PHASES.map((phase) => {
              const completed = live.bootProgress >= phase.done;
              const active = !completed && live.bootProgress >= phase.min;
              return (
                <div
                  key={phase.label}
                  className={cn(
                    'flex items-center gap-2 rounded-xl border px-3 py-2 font-mono text-[11px] uppercase tracking-wider transition-colors',
                    completed
                      ? 'border-accent/40 bg-accent/10 text-accent'
                      : active
                        ? 'border-warning/45 bg-warning/10 text-warning'
                        : 'border-border/25 bg-well/50 text-muted-foreground'
                  )}
                >
                  {completed ? (
                    <CheckCircle className="h-3.5 w-3.5 shrink-0" weight="fill" aria-hidden="true" />
                  ) : (
                    <span
                      className={cn(
                        'h-2 w-2 rounded-full shrink-0',
                        active ? 'bg-warning animate-pulse' : 'bg-muted-foreground/40'
                      )}
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{phase.label}</span>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Startup Failure Alert */}
      {!isStarting && !isRunning && live.bootError && (
        <Card className="border-destructive/50 bg-destructive/10 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <WarningOctagon className="h-6 w-6 text-destructive shrink-0 mt-0.5" weight="duotone" aria-hidden="true" />
            <div className="space-y-1.5">
              <p className="font-heading text-base font-bold text-foreground">
                Server failed to start
              </p>
              <p className="font-mono text-xs sm:text-sm text-muted-foreground break-words">
                {live.bootError}
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => onSwitchTab('console')}>
            Inspect Console
          </Button>
        </Card>
      )}

      {/* Connection Rejection Diagnostic Alert */}
      {live.lastRejection && (
        <Card className="border-destructive/50 bg-destructive/10 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <WarningOctagon className="h-6 w-6 text-destructive shrink-0 mt-0.5" weight="duotone" aria-hidden="true" />
            <div className="space-y-1.5">
              <p className="font-heading text-base font-bold text-foreground">
                {live.lastRejection.player} was blocked from joining
              </p>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {live.lastRejection.reason}
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => onSwitchTab('players')}>
            Review Players & Whitelist
          </Button>
        </Card>
      )}

      {/* Hero Connection & AutoModpack Sync Card */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-8 lg:gap-10">
        <Card className="xl:col-span-7 flex flex-col justify-between gap-8">
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1.5">
                <p className="font-mono text-xs uppercase tracking-[0.16em] text-accent">
                  Direct Connect & Client Sync
                </p>
                <h3 className="font-heading text-2xl font-bold text-foreground">
                  Share this server with friends
                </h3>
              </div>
              {server.automodpack_enabled ? (
                <Badge tone="accent">
                  <Sparkle className="h-3.5 w-3.5" weight="duotone" aria-hidden="true" />
                  <span>{syncedModCount} Mods Auto-Synced</span>
                </Badge>
              ) : (
                <Badge tone="neutral">Vanilla / Server-Side Join</Badge>
              )}
            </div>

            <div className="rounded-2xl bg-well border border-border/40 p-5 sm:p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                  {server.verifiedConnect
                    ? 'Verified AutoModpack v5 Address (Skips Prompt)'
                    : 'Minecraft Server Address'}
                </span>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs text-muted-foreground">
                    Local port :{server.port}
                  </span>
                  {server.verifiedConnect && (
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs text-accent">
                      <ShieldCheck className="h-4 w-4" weight="duotone" aria-hidden="true" />
                      <span>Fingerprint Embedded</span>
                    </span>
                  )}
                </div>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <code className="font-mono text-base sm:text-lg text-foreground break-all">
                  {server.connectAddress}
                </code>
                <Button
                  size="sm"
                  onClick={() => copyText(server.connectAddress, 'Server address')}
                  leftIcon={<Copy className="h-4 w-4" weight="duotone" />}
                  className="shrink-0"
                >
                  Copy Address
                </Button>
              </div>
            </div>

            {!server.verifiedConnect && server.certificateFingerprint && (
              <div className="rounded-2xl bg-well/80 border border-info/35 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-info">
                    <ShieldCheck className="h-4 w-4" weight="duotone" aria-hidden="true" />
                    <span>One-Time Certificate Fingerprint (AutoModpack v4)</span>
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <code className="font-mono text-xs sm:text-sm text-foreground/90 break-all">
                    {server.certificateFingerprint}
                  </code>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => copyText(server.certificateFingerprint!, 'Certificate fingerprint')}
                    leftIcon={<Copy className="h-4 w-4" weight="duotone" />}
                    className="shrink-0"
                  >
                    Copy Fingerprint
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  AutoModpack v4 prompts players once on first join — share this fingerprint to verify the connection cleanly.
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-6 border-t border-border/30">
            <Button
              variant="secondary"
              onClick={handleCopyFriendInvite}
              leftIcon={<LinkSimple className="h-4 w-4" weight="bold" />}
            >
              Copy Friend Invite
            </Button>

            <a href={joinUrl} target="_blank" rel="noreferrer">
              <Button
                variant="outline"
                rightIcon={<ArrowSquareOut className="h-4 w-4" weight="bold" />}
              >
                Preview Friend Page
              </Button>
            </a>

            {fabricClientPack && (
              <a
                href={buildClientPackUrl(server.id)}
                download={fabricClientPack.fileName}
              >
                <Button
                  variant="ghost"
                  leftIcon={<DownloadSimple className="h-4 w-4" weight="bold" />}
                >
                  TLauncher Pack (Fabric {fabricClientPack.loaderVersion})
                </Button>
              </a>
            )}

            {autoModpackDownload && (
              <a href={autoModpackDownload.downloadUrl} target="_blank" rel="noreferrer">
                <Button
                  variant="ghost"
                  leftIcon={<DownloadSimple className="h-4 w-4" weight="bold" />}
                >
                  AutoModpack v{autoModpackDownload.versionNumber}
                </Button>
              </a>
            )}
          </div>
        </Card>

        {/* World Diorama & Quick Controls */}
        <Card className="xl:col-span-5 space-y-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.16em] text-info">
                Live World State
              </p>
              <h3 className="font-heading text-2xl font-bold text-foreground mt-1">
                {worldInfo.levelName}
              </h3>
            </div>
            <Badge tone="neutral">{server.difficulty.toUpperCase()}</Badge>
          </div>

          <WorldDiorama world={worldInfo} />

          <div className="flex flex-wrap gap-3 pt-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={!isRunning}
              loading={runningAction === 'set_day_clear'}
              onClick={() => quickAction('set_day_clear')}
              leftIcon={<SunHorizon className="h-4 w-4" weight="duotone" />}
            >
              Day & Clear Sky
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!isRunning}
              loading={runningAction === 'keep_inventory_on'}
              onClick={() => quickAction('keep_inventory_on')}
            >
              Keep Inventory On
            </Button>
          </div>
        </Card>
      </section>

      {/* Telemetry Charts */}
      <section className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <p className="font-mono text-xs uppercase tracking-[0.16em] text-accent">
              Live Telemetry
            </p>
            <h3 className="font-heading text-2xl sm:text-3xl font-bold text-foreground">
              Container Performance
            </h3>
          </div>
          {server.stats.uptimeSeconds != null && isRunning && (
            <Badge tone="neutral">
              Uptime {Math.floor(server.stats.uptimeSeconds / 60)}m{' '}
              {server.stats.uptimeSeconds % 60}s
            </Badge>
          )}
        </div>
        <TelemetryCharts stats={server.stats} history={metricsHistory} />
      </section>

      {/* Activity Feed, Broadcast & Snapshot Summary */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10">
        <Card className="lg:col-span-7 space-y-6">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <ClockCounterClockwise className="h-6 w-6 text-accent" weight="duotone" aria-hidden="true" />
              <h3 className="font-heading text-2xl font-bold text-foreground">Recent Activity</h3>
            </div>
            <span className="font-mono text-xs text-muted-foreground">
              {live.recentActivity.length} events
            </span>
          </div>

          {live.recentActivity.length === 0 ? (
            <div className="rounded-2xl bg-well/65 border border-border/30 p-8 text-center text-sm text-muted-foreground">
              Start your server or install mods to see live events stream here.
            </div>
          ) : (
            <ul className="space-y-3">
              {live.recentActivity.slice(0, 8).map((ev) => (
                <li
                  key={ev.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-well/70 border border-border/25 px-5 py-4"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Badge
                      tone={
                        ev.type === 'join' || ev.type === 'sync'
                          ? 'accent'
                          : ev.type === 'mod'
                            ? 'violet'
                            : ev.type === 'backup'
                              ? 'info'
                              : 'neutral'
                      }
                    >
                      {ev.type.toUpperCase()}
                    </Badge>
                    <span className="text-sm text-foreground">{ev.text}</span>
                  </div>
                  <span className="font-mono text-xs text-muted-foreground">
                    {new Date(ev.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="lg:col-span-5 space-y-8">
          {/* Quick In-Game Broadcast */}
          <Card className="space-y-5">
            <div className="flex items-center gap-3">
              <Broadcast className="h-6 w-6 text-info" weight="duotone" aria-hidden="true" />
              <h3 className="font-heading text-xl font-bold text-foreground">
                Broadcast to Players
              </h3>
            </div>
            <form onSubmit={handleBroadcast} className="space-y-4">
              <Input
                value={broadcastMsg}
                onChange={(e) => setBroadcastMsg(e.target.value)}
                placeholder={isRunning ? 'Server restarting in 5 minutes...' : 'Start server to broadcast'}
                disabled={!isRunning}
                aria-label="In-game broadcast message"
              />
              <Button
                type="submit"
                variant="secondary"
                disabled={!isRunning || !broadcastMsg.trim()}
                loading={runningAction === 'broadcast'}
                className="w-full"
              >
                Send Chat Announcement
              </Button>
            </form>
          </Card>

          {/* Latest Backup & Mod Count Summary */}
          <Card className="space-y-6">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Archive className="h-6 w-6 text-accent" weight="duotone" aria-hidden="true" />
                <h3 className="font-heading text-xl font-bold text-foreground">
                  Latest Snapshot
                </h3>
              </div>
              <Button variant="ghost" size="sm" onClick={() => onSwitchTab('backups')}>
                Manage
              </Button>
            </div>

            {lastBackup ? (
              <div className="rounded-2xl bg-well border border-border/35 p-5 space-y-2">
                <p className="font-medium text-foreground">{lastBackup.label}</p>
                <p className="font-mono text-xs text-muted-foreground">
                  {formatBytes(lastBackup.size_bytes)} · {new Date(lastBackup.created_at).toLocaleString()}
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground leading-relaxed">
                No snapshots created yet. Create a 1-click backup before adding major content mods.
              </p>
            )}

            <div className="flex items-center justify-between gap-4 pt-4 border-t border-border/30">
              <div className="flex items-center gap-3 text-sm text-muted-foreground">
                <Package className="h-5 w-5 text-violet" weight="duotone" aria-hidden="true" />
                <span>{server.userModCount} mods installed</span>
              </div>
              <Button variant="outline" size="sm" onClick={() => onSwitchTab('mods')}>
                Browse Mods
              </Button>
            </div>
          </Card>
        </div>
      </section>
    </div>
  );
}
