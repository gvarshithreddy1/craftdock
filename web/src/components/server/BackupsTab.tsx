import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Archive,
  ClockCounterClockwise,
  DownloadSimple,
  Plus,
  ShieldCheck,
  Trash,
} from '@phosphor-icons/react';
import { api } from '../../lib/api';
import type { BackupItem } from '../../lib/types';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Input, ToggleSwitch } from '../ui/Input';
import { useToast } from '../ui/Toast';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function BackupsTab({
  serverId,
  onMutated,
}: {
  serverId: string;
  onMutated: () => Promise<void>;
}) {
  const { notify } = useToast();
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [safetySnapshot, setSafetySnapshot] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadBackups = useCallback(async () => {
    try {
      const res = await api.listBackups(serverId);
      setBackups(res.backups);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load backups', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify, serverId]);

  useEffect(() => {
    loadBackups();
  }, [loadBackups]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await api.createBackup(serverId, label.trim() || undefined);
      notify('Snapshot archived', 'success', res.backup.label);
      setLabel('');
      await loadBackups();
      await onMutated();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Snapshot creation failed', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = async (b: BackupItem) => {
    if (!window.confirm(`Restore snapshot "${b.label}"? Current world and mod files will be replaced.`)) {
      return;
    }
    setBusyId(`restore-${b.id}`);
    try {
      await api.restoreBackup(serverId, b.id, safetySnapshot);
      notify(`Restored "${b.label}"`, 'success');
      await loadBackups();
      await onMutated();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Restore failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (b: BackupItem) => {
    setBusyId(`del-${b.id}`);
    try {
      await api.deleteBackup(serverId, b.id);
      notify('Snapshot deleted', 'info');
      await loadBackups();
      await onMutated();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDownload = async (b: BackupItem) => {
    setBusyId(`dl-${b.id}`);
    try {
      await api.downloadBackup(serverId, b.id, b.file_name);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Download failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-10">
      {/* Create Snapshot Card */}
      <Card className="space-y-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-3">
              <Archive className="h-6 w-6 text-accent" weight="duotone" aria-hidden="true" />
              <h3 className="font-heading text-2xl font-bold text-foreground">
                World &amp; Modpack Snapshots
              </h3>
            </div>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Every snapshot flushes chunks cleanly (`save-all`) and archives your world, mods,
              configs, and AutoModpack state into a downloadable `.tar.gz`. Up to 10 snapshots are
              retained automatically.
            </p>
          </div>
          <Badge tone="accent">
            <ShieldCheck className="h-3.5 w-3.5" weight="duotone" aria-hidden="true" />
            <span>{backups.length}/10 Retained</span>
          </Badge>
        </div>

        <form onSubmit={handleCreate} className="flex flex-col sm:flex-row gap-4">
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Optional label, e.g. Before Create Mod Update"
            aria-label="Snapshot label"
            className="flex-1"
          />
          <Button
            type="submit"
            loading={creating}
            leftIcon={<Plus className="h-4 w-4" weight="bold" />}
          >
            Create Snapshot Now
          </Button>
        </form>

        <ToggleSwitch
          checked={safetySnapshot}
          onChange={setSafetySnapshot}
          label="Automatic Safety Snapshot Before Restore"
          description="Saves your current world state right before rolling back to an older archive."
        />
      </Card>

      {/* Snapshot List */}
      {loading ? (
        <div className="h-48 rounded-3xl bg-card/70 animate-pulse" />
      ) : backups.length === 0 ? (
        <Card className="text-center py-16 space-y-3">
          <p className="font-heading text-xl font-bold text-foreground">No snapshots yet</p>
          <p className="text-sm text-muted-foreground">
            Create your first snapshot above to safeguard your world and modpack.
          </p>
        </Card>
      ) : (
        <div className="space-y-4">
          {backups.map((b) => (
            <Card
              key={b.id}
              spacious={false}
              className="flex flex-col lg:flex-row lg:items-center justify-between gap-6"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-3">
                  <h4 className="font-heading text-lg font-bold text-foreground">{b.label}</h4>
                  <Badge tone="info">{formatBytes(b.size_bytes)}</Badge>
                </div>
                <p className="font-mono text-xs text-muted-foreground">
                  {new Date(b.created_at).toLocaleString()} · created by {b.created_by} ·{' '}
                  {b.file_name}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busyId === `dl-${b.id}`}
                  onClick={() => handleDownload(b)}
                  leftIcon={<DownloadSimple className="h-4 w-4" weight="bold" />}
                >
                  Download
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  loading={busyId === `restore-${b.id}`}
                  onClick={() => handleRestore(b)}
                  leftIcon={<ClockCounterClockwise className="h-4 w-4" weight="bold" />}
                >
                  Restore
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  loading={busyId === `del-${b.id}`}
                  onClick={() => handleDelete(b)}
                  leftIcon={<Trash className="h-4 w-4" weight="duotone" />}
                >
                  Delete
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
