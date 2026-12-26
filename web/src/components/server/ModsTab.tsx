import { useCallback, useEffect, useMemo, useState, type DragEvent, type FormEvent } from 'react';
import {
  ArrowSquareOut,
  CheckCircle,
  CloudArrowUp,
  DownloadSimple,
  Globe,
  LinkSimple,
  MagnifyingGlass,
  Package,
  Sparkle,
  Trash,
} from '@phosphor-icons/react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import type { InstalledMod, ModSearchItem, ModSide, ServerItem } from '../../lib/types';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Field, Input, Select, type SelectOption } from '../ui/Input';
import { useToast } from '../ui/Toast';

type SourceFilter = 'all' | 'modrinth' | 'curseforge' | 'hangar' | 'spigot';

function formatDownloads(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function SideBadge({ side, isAmp }: { side: ModSide; isAmp?: number }) {
  if (isAmp) return <Badge tone="accent">AutoModpack Core</Badge>;
  if (side === 'client') return <Badge tone="info">Client-Only Sync</Badge>;
  if (side === 'server') return <Badge tone="warning">Server-Only</Badge>;
  return <Badge tone="violet">Server + Client</Badge>;
}

export function ModsTab({
  server,
  onMutated,
}: {
  server: ServerItem;
  onMutated: () => Promise<void>;
}) {
  const { notify } = useToast();
  const [section, setSection] = useState<'discover' | 'installed' | 'custom'>('discover');
  const [installed, setInstalled] = useState<InstalledMod[]>([]);
  const [loadingInstalled, setLoadingInstalled] = useState(true);
  const [installedFilter, setInstalledFilter] = useState<'all' | 'both' | 'client' | 'server'>('all');

  // Search state
  const [source, setSource] = useState<SourceFilter>('all');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ModSearchItem[]>([]);
  const [providerStatus, setProviderStatus] = useState<
    Record<string, { ok: boolean; error?: string; configured: boolean }>
  >({});
  const [searching, setSearching] = useState(false);
  const [installingKey, setInstallingKey] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  // Direct URL & Upload state
  const [directUrl, setDirectUrl] = useState('');
  const [directName, setDirectName] = useState('');
  const [directSide, setDirectSide] = useState<ModSide>(server.loader === 'paper' ? 'server' : 'both');
  const [installingUrl, setInstallingUrl] = useState(false);

  const [uploadSide, setUploadSide] = useState<ModSide>(server.loader === 'paper' ? 'server' : 'both');
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);

  const loadInstalled = useCallback(async () => {
    try {
      const res = await api.listInstalledMods(server.id);
      setInstalled(res.mods);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load installed mods', 'error');
    } finally {
      setLoadingInstalled(false);
    }
  }, [notify, server.id]);

  const runSearch = useCallback(
    async (qText: string, src: SourceFilter) => {
      setSearching(true);
      try {
        const res = await api.searchMods({
          source: src,
          q: qText,
          loader: server.loader,
          mcVersion: server.mc_version,
          limit: 24,
        });
        setResults(res.items);
        setProviderStatus(res.providerStatus);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Mod search failed', 'error');
      } finally {
        setSearching(false);
      }
    },
    [notify, server.loader, server.mc_version]
  );

  useEffect(() => {
    loadInstalled();
    runSearch('', 'all');
  }, [loadInstalled, runSearch]);

  const installedIds = useMemo(() => {
    const set = new Set<string>();
    for (const m of installed) {
      set.add(`${m.source}:${m.external_id}`);
      set.add(m.slug.toLowerCase());
    }
    return set;
  }, [installed]);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    runSearch(query, source);
  };

  const handleInstall = async (item: ModSearchItem) => {
    if (
      item.source !== 'modrinth' &&
      item.source !== 'curseforge' &&
      item.source !== 'hangar' &&
      item.source !== 'spigot'
    ) {
      return;
    }
    const key = `${item.source}:${item.externalId}`;
    setInstallingKey(key);
    try {
      const res = await api.installMod(server.id, {
        source: item.source,
        externalId: item.externalId,
        installDependencies: true,
      });
      const depCount = Math.max(0, res.installed.length - 1);
      notify(
        `Installed ${item.name}`,
        'success',
        depCount > 0
          ? `Plus ${depCount} required dependenc${depCount === 1 ? 'y' : 'ies'}.`
          : res.warnings[0]
      );
      await loadInstalled();
      await onMutated();
    } catch (err) {
      notify(err instanceof Error ? err.message : `Could not install ${item.name}`, 'error');
    } finally {
      setInstallingKey(null);
    }
  };

  const handleUninstall = async (mod: InstalledMod) => {
    setRemovingId(mod.id);
    try {
      await api.uninstallMod(server.id, mod.id);
      notify(`Removed ${mod.name}`, 'info');
      await loadInstalled();
      await onMutated();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not remove mod', 'error');
    } finally {
      setRemovingId(null);
    }
  };

  const handleDirectUrl = async (e: FormEvent) => {
    e.preventDefault();
    if (!directUrl.trim()) return;
    setInstallingUrl(true);
    try {
      const res = await api.installModUrl(server.id, {
        url: directUrl.trim(),
        side: directSide,
        customName: directName.trim() || undefined,
      });
      notify(`Installed ${res.installed[0]?.name || 'mod'} from URL`, 'success');
      setDirectUrl('');
      setDirectName('');
      await loadInstalled();
      await onMutated();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Direct URL install failed', 'error');
    } finally {
      setInstallingUrl(false);
    }
  };

  const uploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      let count = 0;
      for (const file of Array.from(files)) {
        await api.uploadModJar(server.id, file, uploadSide);
        count++;
      }
      notify(`Uploaded ${count} mod file${count === 1 ? '' : 's'}`, 'success');
      await loadInstalled();
      await onMutated();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Upload failed', 'error');
    } finally {
      setUploading(false);
      setDragging(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    uploadFiles(e.dataTransfer.files);
  };

  const filteredInstalled = useMemo(() => {
    return installed.filter((m) =>
      installedFilter === 'all' ? true : m.side === installedFilter
    );
  }, [installed, installedFilter]);

  const sideOptions: SelectOption[] = [
    {
      value: 'both',
      label: 'Server + Client',
      accentTag: 'Auto-Synced',
      description: 'Runs on host and downloads to every friend on join',
    },
    {
      value: 'client',
      label: 'Client-Only',
      badge: 'Safe Route',
      description: 'Sent to friends via AutoModpack without loading on server',
    },
    {
      value: 'server',
      label: 'Server-Only',
      description: 'Stays strictly on host, excluded from client downloads',
    },
  ];

  const sources: SourceFilter[] =
    server.loader === 'paper'
      ? ['all', 'modrinth', 'hangar', 'spigot']
      : ['all', 'modrinth', 'curseforge'];

  return (
    <div className="space-y-10">
      {/* Spacious Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div
          role="tablist"
          aria-label="Mods section"
          className="inline-flex flex-wrap gap-2 rounded-2xl bg-card border border-border/35 p-2"
        >
          {[
            { id: 'discover', label: '1-Click Browser', icon: MagnifyingGlass },
            { id: 'installed', label: `Installed (${installed.length})`, icon: Package },
            { id: 'custom', label: 'Direct URL & .jar Upload', icon: CloudArrowUp },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSection(tab.id as 'discover' | 'installed' | 'custom')}
                className={cn(
                  'inline-flex min-h-[44px] items-center gap-2.5 rounded-xl px-5 py-2.5 text-sm font-medium transition-colors',
                  active
                    ? 'bg-accent text-on-accent font-semibold'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                )}
              >
                <Icon className="h-4 w-4 shrink-0" weight="duotone" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <Badge tone="accent">
          <Sparkle className="h-3.5 w-3.5" weight="duotone" aria-hidden="true" />
          <span>
            Targeting {server.loader.toUpperCase()} · MC {server.mc_version}
          </span>
        </Badge>
      </div>

      {/* DISCOVER VIEW */}
      {section === 'discover' && (
        <div className="space-y-8">
          <Card className="space-y-6">
            <form onSubmit={handleSearchSubmit} className="flex flex-col md:flex-row gap-4">
              <div className="flex-1">
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search Create, Sodium, Waystones, Cobblemon, optimization..."
                  aria-label="Search mods across repositories"
                  leftIcon={<MagnifyingGlass className="h-5 w-5" weight="bold" />}
                />
              </div>
              <Button type="submit" loading={searching}>
                Search Repositories
              </Button>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2.5">
                {sources.map((src) => {
                  const active = source === src;
                  return (
                    <button
                      key={src}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setSource(src);
                        runSearch(query, src);
                      }}
                      className={cn(
                        'min-h-[40px] rounded-xl px-4 py-2 font-mono text-xs uppercase tracking-wider transition-colors',
                        active
                          ? 'bg-primary text-foreground border border-accent/60'
                          : 'bg-well text-muted-foreground border border-border/35 hover:text-foreground'
                      )}
                    >
                      {src === 'all' ? 'All Sources' : src}
                    </button>
                  );
                })}
              </div>

              {server.loader !== 'paper' && providerStatus.curseforge && !providerStatus.curseforge.configured && (
                <p className="text-xs font-mono text-muted-foreground">
                  Tip: Add a free CurseForge API key in Team &amp; Integrations to include CurseForge results.
                </p>
              )}
            </div>
          </Card>

          {searching ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-7">
              {[1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="h-[220px] rounded-3xl bg-card/70 border border-border/25 animate-pulse"
                />
              ))}
            </div>
          ) : results.length === 0 ? (
            <Card className="text-center py-16 space-y-3">
              <p className="font-heading text-xl font-bold text-foreground">No matching mods found</p>
              <p className="text-sm text-muted-foreground">
                Try another search term, switch sources, or drop a `.jar` directly in the Upload tab.
              </p>
            </Card>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-7">
              {results.map((item) => {
                const key = `${item.source}:${item.externalId}`;
                const isAlready =
                  installedIds.has(key) || installedIds.has(item.slug.toLowerCase());
                return (
                  <Card key={key} spacious={false} className="flex flex-col justify-between gap-6">
                    <div className="flex items-start gap-5">
                      {item.iconUrl ? (
                        <img
                          src={item.iconUrl}
                          alt=""
                          className="h-16 w-16 rounded-2xl object-cover bg-well border border-border/35 shrink-0"
                        />
                      ) : (
                        <div className="h-16 w-16 rounded-2xl bg-well border border-border/35 flex items-center justify-center shrink-0">
                          <Package className="h-7 w-7 text-muted-foreground" weight="duotone" aria-hidden="true" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-heading text-lg font-bold text-foreground truncate">
                            {item.name}
                          </h4>
                          <Badge tone="neutral">{item.source.toUpperCase()}</Badge>
                        </div>
                        <p className="text-sm text-muted-foreground leading-relaxed line-clamp-2">
                          {item.summary}
                        </p>
                        <div className="flex flex-wrap items-center gap-3 pt-1 text-xs font-mono text-muted-foreground">
                          <span>by {item.author}</span>
                          <span>·</span>
                          <span>{formatDownloads(item.downloads)} downloads</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 pt-5 border-t border-border/30">
                      <SideBadge side={item.side} />
                      <div className="flex items-center gap-2.5">
                        {item.pageUrl && (
                          <a
                            href={item.pageUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`View ${item.name} project page`}
                            className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-well border border-border/35 text-muted-foreground hover:text-foreground transition-colors"
                          >
                            <ArrowSquareOut className="h-4 w-4" weight="bold" aria-hidden="true" />
                          </a>
                        )}
                        {isAlready ? (
                          <Badge tone="accent">
                            <CheckCircle className="h-4 w-4" weight="fill" aria-hidden="true" />
                            <span>Installed</span>
                          </Badge>
                        ) : (
                          <Button
                            size="sm"
                            loading={installingKey === key}
                            onClick={() => handleInstall(item)}
                            leftIcon={<DownloadSimple className="h-4 w-4" weight="bold" />}
                          >
                            1-Click Install
                          </Button>
                        )}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* INSTALLED VIEW */}
      {section === 'installed' && (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap gap-2.5">
              {[
                { id: 'all', label: `All (${installed.length})` },
                { id: 'both', label: 'Server + Client' },
                { id: 'client', label: 'Client-Only' },
                { id: 'server', label: 'Server-Only' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={installedFilter === f.id}
                  onClick={() => setInstalledFilter(f.id as 'all' | 'both' | 'client' | 'server')}
                  className={cn(
                    'min-h-[40px] rounded-xl px-4 py-2 font-mono text-xs uppercase tracking-wider transition-colors',
                    installedFilter === f.id
                      ? 'bg-accent text-on-accent font-semibold'
                      : 'bg-card border border-border/35 text-muted-foreground hover:text-foreground'
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <p className="text-xs font-mono text-muted-foreground">
              Client-only mods route cleanly to AutoModpack without crashing the dedicated server.
            </p>
          </div>

          {loadingInstalled ? (
            <div className="h-48 rounded-3xl bg-card/70 animate-pulse" />
          ) : filteredInstalled.length === 0 ? (
            <Card className="text-center py-16 space-y-4">
              <p className="font-heading text-xl font-bold text-foreground">No mods in this filter</p>
              <Button variant="secondary" onClick={() => setSection('discover')}>
                Browse 1-Click Mods
              </Button>
            </Card>
          ) : (
            <div className="space-y-4">
              {filteredInstalled.map((mod) => (
                <Card
                  key={mod.id}
                  spacious={false}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-6"
                >
                  <div className="flex items-center gap-5 min-w-0">
                    {mod.icon_url ? (
                      <img
                        src={mod.icon_url}
                        alt=""
                        className="h-14 w-14 rounded-2xl object-cover bg-well border border-border/35 shrink-0"
                      />
                    ) : (
                      <div className="h-14 w-14 rounded-2xl bg-well border border-border/35 flex items-center justify-center shrink-0">
                        <Package className="h-6 w-6 text-muted-foreground" weight="duotone" aria-hidden="true" />
                      </div>
                    )}
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h4 className="font-heading text-lg font-bold text-foreground truncate">
                          {mod.name}
                        </h4>
                        <SideBadge side={mod.side} isAmp={mod.is_automodpack} />
                        {mod.is_dependency === 1 && <Badge tone="neutral">Dependency</Badge>}
                      </div>
                      <p className="font-mono text-xs text-muted-foreground truncate">
                        {mod.file_name} · v{mod.version_number} · {mod.source}
                      </p>
                    </div>
                  </div>

                  <Button
                    variant="danger"
                    size="sm"
                    loading={removingId === mod.id}
                    onClick={() => handleUninstall(mod)}
                    leftIcon={<Trash className="h-4 w-4" weight="duotone" />}
                    className="shrink-0"
                  >
                    Uninstall
                  </Button>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CUSTOM URL & DRAG-AND-DROP UPLOAD */}
      {section === 'custom' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-10">
          {/* Direct URL / GitHub */}
          <Card className="space-y-8">
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <Globe className="h-6 w-6 text-info" weight="duotone" aria-hidden="true" />
                <h3 className="font-heading text-2xl font-bold text-foreground">
                  Direct .jar or GitHub Releases
                </h3>
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Paste any direct `.jar` link or a GitHub repository URL. CraftDock automatically
                resolves the latest release asset matching your loader.
              </p>
            </div>

            <form onSubmit={handleDirectUrl} className="space-y-6">
              <Field label="Download or GitHub URL" htmlFor="direct-mod-url">
                <Input
                  id="direct-mod-url"
                  type="url"
                  value={directUrl}
                  onChange={(e) => setDirectUrl(e.target.value)}
                  placeholder="https://github.com/owner/repo or https://.../mod.jar"
                  required
                />
              </Field>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <Field label="Display Name (Optional)" htmlFor="direct-mod-name">
                  <Input
                    id="direct-mod-name"
                    value={directName}
                    onChange={(e) => setDirectName(e.target.value)}
                    placeholder="Auto-detected from filename"
                  />
                </Field>

                <Field label="Routing Side" htmlFor="direct-mod-side">
                  <Select
                    id="direct-mod-side"
                    value={directSide}
                    onChange={(val) => setDirectSide(val as ModSide)}
                    options={sideOptions}
                  />
                </Field>
              </div>

              <Button
                type="submit"
                loading={installingUrl}
                leftIcon={<LinkSimple className="h-4 w-4" weight="bold" />}
                className="w-full"
              >
                Fetch & Install Mod
              </Button>
            </form>
          </Card>

          {/* Local .jar Upload */}
          <Card className="space-y-8">
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <CloudArrowUp className="h-6 w-6 text-accent" weight="duotone" aria-hidden="true" />
                <h3 className="font-heading text-2xl font-bold text-foreground">
                  Upload Local .jar Files
                </h3>
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Perfect for CurseForge-exclusive downloads or custom-compiled jars — zero API keys
                required.
              </p>
            </div>

            <Field label="Routing Side for Uploaded Files" htmlFor="upload-mod-side">
              <Select
                id="upload-mod-side"
                value={uploadSide}
                onChange={(val) => setUploadSide(val as ModSide)}
                options={sideOptions}
              />
            </Field>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={cn(
                'rounded-3xl border-2 border-dashed p-10 text-center space-y-5 transition-colors duration-200',
                dragging
                  ? 'border-accent bg-accent/10'
                  : 'border-border/55 bg-well/70 hover:border-border'
              )}
            >
              <CloudArrowUp
                className="mx-auto h-12 w-12 text-accent"
                weight="duotone"
                aria-hidden="true"
              />
              <div className="space-y-1.5">
                <p className="font-heading text-base font-bold text-foreground">
                  Drop `.jar` files here
                </p>
                <p className="text-sm text-muted-foreground">Up to 100 MB per archive</p>
              </div>
              <label className="inline-block">
                <input
                  type="file"
                  accept=".jar"
                  multiple
                  disabled={uploading}
                  onChange={(e) => uploadFiles(e.target.files)}
                  className="sr-only"
                />
                <span className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl bg-primary border border-border/50 px-6 py-2.5 text-sm font-medium text-foreground hover:bg-secondary transition-colors">
                  {uploading ? 'Uploading...' : 'Select .jar Files'}
                </span>
              </label>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
