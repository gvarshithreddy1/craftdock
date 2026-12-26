import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Crown,
  Prohibit,
  ShieldCheck,
  SignOut,
  UserPlus,
  UsersThree,
} from '@phosphor-icons/react';
import { api } from '../../lib/api';
import type { PlayerActionType, PlayersSnapshot } from '../../lib/types';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Input, ToggleSwitch } from '../ui/Input';
import { useToast } from '../ui/Toast';

export function PlayersTab({
  serverId,
  isRunning,
}: {
  serverId: string;
  isRunning: boolean;
}) {
  const { notify } = useToast();
  const [snapshot, setSnapshot] = useState<PlayersSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [whitelistInput, setWhitelistInput] = useState('');
  const [opInput, setOpInput] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const loadPlayers = useCallback(async () => {
    try {
      const data = await api.getPlayers(serverId);
      setSnapshot(data);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to fetch players', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify, serverId]);

  useEffect(() => {
    loadPlayers();
  }, [loadPlayers]);

  const act = async (
    action: PlayerActionType,
    params: { player?: string; value?: string; target?: string } = {},
    busyKey?: string
  ) => {
    setBusy(busyKey || action);
    try {
      await api.runPlayerAction(serverId, action, params);
      notify('Player action applied', 'success');
      await loadPlayers();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Action failed', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleWhitelistAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!whitelistInput.trim()) return;
    await act('whitelist_add', { player: whitelistInput.trim() }, 'wl-add');
    setWhitelistInput('');
  };

  const handleGrantOp = async (e: FormEvent) => {
    e.preventDefault();
    if (!opInput.trim()) return;
    await act('op', { player: opInput.trim() }, 'op-add');
    setOpInput('');
  };

  if (loading || !snapshot) {
    return <div className="h-64 rounded-3xl bg-card/70 animate-pulse" />;
  }

  return (
    <div className="space-y-10">
      {/* Online Players */}
      <Card className="space-y-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <UsersThree className="h-6 w-6 text-accent" weight="duotone" aria-hidden="true" />
            <h3 className="font-heading text-2xl font-bold text-foreground">Online Players</h3>
          </div>
          <Badge tone={snapshot.online.length > 0 ? 'accent' : 'neutral'}>
            {snapshot.online.length} Connected
          </Badge>
        </div>

        {snapshot.online.length === 0 ? (
          <div className="rounded-2xl bg-well/65 border border-border/30 p-8 text-center text-sm text-muted-foreground">
            {isRunning
              ? 'No players are currently online. Share your public join link to invite friends.'
              : 'Server is stopped. Start the server to see live connected players.'}
          </div>
        ) : (
          <div className="space-y-4">
            {snapshot.online.map((player) => (
              <div
                key={player}
                className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-2xl bg-well border border-border/35 px-6 py-5"
              >
                <div className="flex items-center gap-4">
                  <div className="h-11 w-11 rounded-xl bg-accent/15 border border-accent/35 flex items-center justify-center font-heading text-base font-bold text-accent">
                    {player.slice(0, 2).toUpperCase()}
                  </div>
                  <div>
                    <p className="font-heading text-lg font-bold text-foreground">{player}</p>
                    <p className="font-mono text-xs text-accent">Active in world</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!isRunning}
                    loading={busy === `gm-c-${player}`}
                    onClick={() => act('gamemode', { player, value: 'creative' }, `gm-c-${player}`)}
                  >
                    Creative
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!isRunning}
                    loading={busy === `gm-s-${player}`}
                    onClick={() => act('gamemode', { player, value: 'survival' }, `gm-s-${player}`)}
                  >
                    Survival
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!isRunning}
                    loading={busy === `op-${player}`}
                    onClick={() => act('op', { player }, `op-${player}`)}
                    leftIcon={<Crown className="h-4 w-4" weight="duotone" />}
                  >
                    Grant OP
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!isRunning}
                    loading={busy === `kick-${player}`}
                    onClick={() => act('kick', { player }, `kick-${player}`)}
                    leftIcon={<SignOut className="h-4 w-4" weight="bold" />}
                  >
                    Kick
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={!isRunning}
                    loading={busy === `ban-${player}`}
                    onClick={() => act('ban', { player }, `ban-${player}`)}
                    leftIcon={<Prohibit className="h-4 w-4" weight="bold" />}
                  >
                    Ban
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Whitelist & Operators */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-10">
        {/* Whitelist */}
        <Card className="space-y-6">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-6 w-6 text-info" weight="duotone" aria-hidden="true" />
            <h3 className="font-heading text-2xl font-bold text-foreground">Whitelist Access</h3>
          </div>

          <ToggleSwitch
            checked={snapshot.whitelistEnabled}
            onChange={(next) => act(next ? 'whitelist_on' : 'whitelist_off')}
            label="Require Whitelist to Join"
            description="When enabled, only usernames listed below can connect."
          />

          <form onSubmit={handleWhitelistAdd} className="flex gap-3">
            <Input
              value={whitelistInput}
              onChange={(e) => setWhitelistInput(e.target.value)}
              placeholder="Minecraft username"
              aria-label="Username to whitelist"
            />
            <Button
              type="submit"
              variant="secondary"
              loading={busy === 'wl-add'}
              leftIcon={<UserPlus className="h-4 w-4" weight="duotone" />}
            >
              Add
            </Button>
          </form>

          <div className="space-y-3">
            {snapshot.whitelist.length === 0 ? (
              <p className="text-sm text-muted-foreground">No whitelisted players yet.</p>
            ) : (
              snapshot.whitelist.map((entry) => (
                <div
                  key={entry.name}
                  className="flex items-center justify-between gap-4 rounded-2xl bg-well border border-border/30 px-5 py-3.5"
                >
                  <span className="font-mono text-sm text-foreground">{entry.name}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => act('whitelist_remove', { player: entry.name })}
                  >
                    Remove
                  </Button>
                </div>
              ))
            )}
          </div>
        </Card>

        {/* Operators & Bans */}
        <div className="space-y-8">
          <Card className="space-y-6">
            <div className="flex items-center gap-3">
              <Crown className="h-6 w-6 text-warning" weight="duotone" aria-hidden="true" />
              <h3 className="font-heading text-2xl font-bold text-foreground">Server Operators</h3>
            </div>

            <form onSubmit={handleGrantOp} className="flex gap-3">
              <Input
                value={opInput}
                onChange={(e) => setOpInput(e.target.value)}
                placeholder="Grant OP to username..."
                aria-label="Username to grant operator"
              />
              <Button type="submit" variant="secondary" loading={busy === 'op-add'}>
                Grant OP
              </Button>
            </form>

            <div className="space-y-3">
              {snapshot.ops.length === 0 ? (
                <p className="text-sm text-muted-foreground">No operators configured.</p>
              ) : (
                snapshot.ops.map((op) => (
                  <div
                    key={op.name}
                    className="flex items-center justify-between gap-4 rounded-2xl bg-well border border-border/30 px-5 py-3.5"
                  >
                    <span className="font-mono text-sm text-foreground">{op.name}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => act('deop', { player: op.name })}
                    >
                      Revoke OP
                    </Button>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="space-y-5">
            <div className="flex items-center gap-3">
              <Prohibit className="h-6 w-6 text-destructive" weight="duotone" aria-hidden="true" />
              <h3 className="font-heading text-xl font-bold text-foreground">Banned Players</h3>
            </div>

            {snapshot.banned.length === 0 ? (
              <p className="text-sm text-muted-foreground">No banned players.</p>
            ) : (
              <div className="space-y-3">
                {snapshot.banned.map((b) => (
                  <div
                    key={b.name}
                    className="flex items-center justify-between gap-4 rounded-2xl bg-well border border-border/30 px-5 py-3.5"
                  >
                    <div>
                      <p className="font-mono text-sm text-foreground">{b.name}</p>
                      {b.reason && <p className="text-xs text-muted-foreground">{b.reason}</p>}
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => act('pardon', { player: b.name })}
                    >
                      Pardon
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
