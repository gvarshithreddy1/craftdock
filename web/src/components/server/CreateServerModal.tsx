import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle,
  CircleNotch,
  Cube,
  MagnifyingGlass,
  Package,
  RocketLaunch,
  ShieldCheck,
  Sparkle,
  Sword,
  X,
} from '@phosphor-icons/react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import type { ModSearchItem, ServerItem, ServerLoader, VersionCatalog } from '../../lib/types';
import { LoaderIcon } from '../illustrations/LoaderIcon';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Field, Input, NumberStepper, Select, ToggleSwitch, type SelectOption } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { RamAllocator } from '../ui/RamAllocator';
import { useToast } from '../ui/Toast';

const MAX_STARTER_MODS = 8;

const LOADERS: Array<{
  id: ServerLoader;
  name: string;
  tagline: string;
  syncNote: string;
}> = [
  {
    id: 'fabric',
    name: 'Fabric',
    tagline: 'Ultra-fast modern mods, Sodium & performance stacks',
    syncNote: 'AutoModpack Ready',
  },
  {
    id: 'neoforge',
    name: 'NeoForge',
    tagline: 'Next-gen content packs, tech & adventure mods',
    syncNote: 'AutoModpack Ready',
  },
  {
    id: 'forge',
    name: 'Forge',
    tagline: 'Classic modded ecosystems & legacy modpacks',
    syncNote: 'AutoModpack Ready',
  },
  {
    id: 'paper',
    name: 'Paper',
    tagline: 'High-TPS vanilla-client plugin servers (Hangar & Spigot)',
    syncNote: 'No Client Mods Needed',
  },
];

interface SynergyRule {
  match: RegExp;
  label: string;
  query: string;
  boostSlugs: string[];
}

const SYNERGY_RULES: SynergyRule[] = [
  {
    match: /sodium|embeddium|rubidium/i,
    label: 'Shaders & FPS Stack',
    query: 'iris sodium optimization',
    boostSlugs: ['iris', 'lithium', 'ferrite-core', 'entityculling', 'sodium-extra', 'reeses-sodium-options'],
  },
  {
    match: /iris|oculus/i,
    label: 'Visuals & Atmosphere',
    query: 'distant horizons sound physics lighting',
    boostSlugs: ['sodium', 'distanthorizons', 'sound-physics-remastered', 'lambdynamiclights', 'continuity'],
  },
  {
    match: /create/i,
    label: 'Automation & Tech Companion',
    query: 'create jei jade backpack storage',
    boostSlugs: ['jei', 'emi', 'jade', 'waystones', 'carry-on', 'sophisticated-backpacks', 'appleskin'],
  },
  {
    match: /cobblemon|pixelmon/i,
    label: 'Exploration & Multiplayer',
    query: 'waystones minimap compass voice chat',
    boostSlugs: ['waystones', 'xaeros-minimap', 'natures-compass', 'simple-voice-chat', 'jade', 'appleskin'],
  },
  {
    match: /waystones|terralith|tectonic|biomes|yungs/i,
    label: 'Worldgen & Exploration',
    query: 'dungeons compass minimap biomes backpack',
    boostSlugs: ['natures-compass', 'explorers-compass', 'xaeros-minimap', 'travelersbackpack', 'carry-on', 'terralith'],
  },
  {
    match: /farmers|delight|cooking|croptopia/i,
    label: 'Cozy Survival & Farming',
    query: 'appleskin cooking farming decoration',
    boostSlugs: ['appleskin', 'jade', 'jei', 'carry-on', 'waystones', 'comforts'],
  },
  {
    match: /lithium|ferrite|modernfix|c2me|spark|chunky/i,
    label: 'Server Optimization Stack',
    query: 'optimization performance memory chunk',
    boostSlugs: ['ferrite-core', 'modernfix', 'spark', 'chunky', 'entityculling', 'clumps', 'noisium'],
  },
  {
    match: /voice|plasmo|emote/i,
    label: 'Social & Immersion',
    query: 'sound physics emote minimap waystones',
    boostSlugs: ['sound-physics-remastered', 'waystones', 'xaeros-minimap', 'jade', 'carry-on'],
  },
];

function computeRecommendationContext(
  selected: ModSearchItem[],
  loader: ServerLoader
): { query: string; reason: string; boostSlugs: string[] } {
  if (selected.length === 0) {
    if (loader === 'paper') {
      return {
        query: '',
        reason: 'Popular Paper plugins for performance & multiplayer',
        boostSlugs: ['chunky', 'luckperms', 'spark', 'simple-voice-chat', 'worldedit', 'geyser'],
      };
    }
    return {
      query: '',
      reason: `Top ${loader.charAt(0).toUpperCase() + loader.slice(1)} starter mods`,
      boostSlugs: ['lithium', 'sodium', 'ferrite-core', 'waystones', 'jade', 'appleskin'],
    };
  }

  // Use the most recently selected mod so recommendations shift dynamically with every pick
  const latest = selected[selected.length - 1];
  const combinedKey = `${latest.slug} ${latest.name}`;
  const matched = SYNERGY_RULES.find((r) => r.match.test(combinedKey));

  if (matched) {
    return {
      query: matched.query,
      reason: `Pairs with ${latest.name} — ${matched.label}`,
      boostSlugs: matched.boostSlugs,
    };
  }

  // Dynamic fallback for ANY custom searched mod using its Modrinth categories
  const primaryCategory = latest.categories.find(
    (c) => !['fabric', 'neoforge', 'forge', 'paper', 'quilt', 'bukkit', 'spigot'].includes(c.toLowerCase())
  );
  if (primaryCategory) {
    return {
      query: primaryCategory,
      reason: `More ${primaryCategory} mods to pair with ${latest.name}`,
      boostSlugs: ['jade', 'appleskin', 'waystones', 'ferrite-core', 'lithium'],
    };
  }

  return {
    query: latest.name.split(/\s+/)[0] || '',
    reason: `Recommended alongside ${latest.name}`,
    boostSlugs: ['jade', 'appleskin', 'waystones', 'ferrite-core'],
  };
}

function formatDownloads(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(n);
}

export function CreateServerModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (server: ServerItem) => void;
}) {
  const { notify } = useToast();
  const [name, setName] = useState('');
  const [loader, setLoader] = useState<ServerLoader>('fabric');
  const [catalog, setCatalog] = useState<VersionCatalog | null>(null);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [mcVersion, setMcVersion] = useState('1.21.1');
  const [ramMb, setRamMb] = useState(4096);
  const [difficulty, setDifficulty] = useState<'peaceful' | 'easy' | 'normal' | 'hard'>('normal');
  const [maxPlayers, setMaxPlayers] = useState(10);
  const [motd, setMotd] = useState('');
  const [onlineMode, setOnlineMode] = useState(false);
  const [autoModpackEnabled, setAutoModpackEnabled] = useState(false);
  const [geminiEnabled, setGeminiEnabled] = useState(true);

  // Starter mods: full ModSearchItem objects + live search + adaptive recs
  const [selectedMods, setSelectedMods] = useState<ModSearchItem[]>([]);
  const [modQuery, setModQuery] = useState('');
  const [modResults, setModResults] = useState<ModSearchItem[]>([]);
  const [loadingMods, setLoadingMods] = useState(false);
  const [recReason, setRecReason] = useState('');
  const searchSeqRef = useRef(0);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fetch version catalog when loader or modal open changes
  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoadingVersions(true);
    api
      .versions(loader)
      .then((cat) => {
        if (!active) return;
        setCatalog(cat);
        const preferred =
          cat.versions.find((v) => v.version === '1.21.1') ||
          cat.versions.find((v) => v.autoModpack) ||
          cat.versions[0];
        if (preferred) setMcVersion(preferred.version);
      })
      .catch(() => {
        if (active) setCatalog(null);
      })
      .finally(() => {
        if (active) setLoadingVersions(false);
      });

    setSelectedMods([]);
    setModQuery('');
    if (loader === 'paper') setAutoModpackEnabled(false);

    return () => {
      active = false;
    };
  }, [loader, open]);

  // Live search OR adaptive dynamic recommendations based on previous selections
  const selectedKey = useMemo(
    () => selectedMods.map((m) => m.slug).join(','),
    [selectedMods]
  );

  useEffect(() => {
    if (!open || !mcVersion) return;

    const seq = ++searchSeqRef.current;
    const isManualSearch = modQuery.trim().length > 0;
    const recCtx = computeRecommendationContext(selectedMods, loader);

    if (!isManualSearch) {
      setRecReason(recCtx.reason);
    }

    const timer = window.setTimeout(async () => {
      setLoadingMods(true);
      try {
        const res = await api.searchMods({
          source: 'modrinth',
          q: isManualSearch ? modQuery.trim() : recCtx.query,
          loader,
          mcVersion,
          limit: 18,
        });

        if (seq !== searchSeqRef.current) return;

        const chosenSlugs = new Set(selectedMods.map((m) => m.slug.toLowerCase()));
        let items = res.items;

        if (!isManualSearch) {
          // Prioritize boostSlugs and hide already-selected mods so every pick shifts next recs
          const boostMap = new Map(recCtx.boostSlugs.map((s, idx) => [s.toLowerCase(), idx]));
          items = items
            .filter((item) => !chosenSlugs.has(item.slug.toLowerCase()))
            .sort((a, b) => {
              const ba = boostMap.get(a.slug.toLowerCase()) ?? 999;
              const bb = boostMap.get(b.slug.toLowerCase()) ?? 999;
              if (ba !== bb) return ba - bb;
              return b.downloads - a.downloads;
            })
            .slice(0, 6);
        } else {
          items = items.slice(0, 8);
        }

        setModResults(items);
      } catch {
        if (seq === searchSeqRef.current) setModResults([]);
      } finally {
        if (seq === searchSeqRef.current) setLoadingMods(false);
      }
    }, isManualSearch ? 260 : 80);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loader, mcVersion, modQuery, selectedKey]);

  const toggleMod = (mod: ModSearchItem) => {
    setSelectedMods((prev) => {
      const exists = prev.some((m) => m.slug === mod.slug);
      if (exists) return prev.filter((m) => m.slug !== mod.slug);
      if (prev.length >= MAX_STARTER_MODS) {
        notify(`You can pre-install up to ${MAX_STARTER_MODS} starter mods`, 'info');
        return prev;
      }
      return [...prev, mod];
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) {
      setError('Give your server a name with at least 2 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.createServer({
        name: name.trim(),
        loader,
        mcVersion,
        ramMb,
        onlineMode,
        difficulty,
        maxPlayers,
        motd: motd.trim(),
        autoModpackEnabled: loader !== 'paper' && autoModpackEnabled,
        geminiEnabled,
        starterModSlugs: selectedMods.map((m) => m.slug),
      });
      notify(
        `${res.server.name} deployed`,
        'success',
        res.autoModpackInstalled
          ? 'AutoModpack client sync is pre-configured and ready.'
          : res.autoModpackNote || 'Ready to start from your command center.'
      );
      setName('');
      setMotd('');
      setSelectedMods([]);
      onCreated(res.server);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create server');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedVersionMeta = catalog?.versions.find((v) => v.version === mcVersion);

  const versionOptions: SelectOption[] = (
    catalog?.versions || [{ version: mcVersion, autoModpack: true }]
  )
    .slice(0, 50)
    .map((v) => ({
      value: v.version,
      label: v.version,
      badge: v.tag,
      accentTag: v.autoModpack ? 'AutoModpack' : undefined,
    }));

  const difficultyOptions: SelectOption[] = [
    { value: 'peaceful', label: 'Peaceful', description: 'No hostile mobs, rapid health regen' },
    { value: 'easy', label: 'Easy', description: 'Relaxed survival with light mob damage' },
    { value: 'normal', label: 'Normal', description: 'Classic balanced Minecraft survival' },
    { value: 'hard', label: 'Hard', description: 'Higher mob damage, starvation & tough raids' },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create a New Server"
      description="Pick your loader, Minecraft version, and starter mods. CraftDock allocates ports and configures AutoModpack automatically."
      maxWidth="max-w-4xl"
    >
      <form onSubmit={handleSubmit} className="space-y-9">
        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-destructive/50 bg-destructive/10 px-6 py-4 text-sm text-destructive"
          >
            {error}
          </div>
        )}

        {/* Section 1: Identity & Loader */}
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Field label="Server Name" htmlFor="srv-name" hint="2–50 characters">
              <Input
                id="srv-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Emerald Horizon SMP"
                required
                minLength={2}
                maxLength={50}
              />
            </Field>

            <Field label="MOTD (Optional)" htmlFor="srv-motd" hint="Shown in Minecraft multiplayer list">
              <Input
                id="srv-motd"
                value={motd}
                onChange={(e) => setMotd(e.target.value)}
                placeholder="Modded survival with friends"
                maxLength={120}
              />
            </Field>
          </div>

          <div className="space-y-3">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Mod Loader &amp; Runtime
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {LOADERS.map((item) => {
                const selected = loader === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setLoader(item.id)}
                    aria-pressed={selected}
                    className={cn(
                      'text-left rounded-2xl border p-5 transition-all duration-200 flex items-start gap-4',
                      selected
                        ? 'bg-primary border-accent shadow-[var(--primitive-shadow-glow)]'
                        : 'bg-well/75 border-border/40 hover:border-border'
                    )}
                  >
                    <div
                      className={cn(
                        'h-12 w-12 rounded-2xl border flex items-center justify-center shrink-0 transition-colors',
                        selected
                          ? 'bg-accent/15 border-accent/50 text-accent'
                          : 'bg-canvas/80 border-border/40 text-foreground/85'
                      )}
                    >
                      <LoaderIcon loader={item.id} className="h-6 w-6" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-heading text-base font-bold text-foreground">
                          {item.name}
                        </span>
                        <Badge tone={selected ? 'accent' : 'neutral'} className="px-2.5 py-0.5 text-[11px]">
                          {item.syncNote}
                        </Badge>
                      </div>
                      <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                        {item.tagline}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Section 2: Version, Difficulty & Slots */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <Field
            label="Minecraft Version"
            htmlFor="srv-version"
            hint={loadingVersions ? 'Syncing...' : selectedVersionMeta?.autoModpack ? 'Sync Ready' : undefined}
          >
            <Select
              id="srv-version"
              value={mcVersion}
              onChange={setMcVersion}
              options={versionOptions}
              searchable
              searchPlaceholder="Search version (e.g. 1.21.1)..."
              leftIcon={<Cube className="h-4 w-4" weight="duotone" />}
            />
          </Field>

          <Field label="Difficulty" htmlFor="srv-diff">
            <Select
              id="srv-diff"
              value={difficulty}
              onChange={(val) =>
                setDifficulty(val as 'peaceful' | 'easy' | 'normal' | 'hard')
              }
              options={difficultyOptions}
              leftIcon={<Sword className="h-4 w-4" weight="duotone" />}
            />
          </Field>

          <Field label="Max Players" htmlFor="srv-maxp">
            <NumberStepper
              id="srv-maxp"
              value={maxPlayers}
              onChange={setMaxPlayers}
              min={1}
              max={100}
              unit="slots"
            />
          </Field>
        </div>

        {/* Memory Allocator */}
        <RamAllocator valueMb={ramMb} onChange={setRamMb} />

        {/* Toggles */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {loader !== 'paper' && (
            <ToggleSwitch
              checked={autoModpackEnabled}
              onChange={setAutoModpackEnabled}
              label="Legacy AutoModpack Sync (Optional)"
              description="CraftDock Launcher syncs all mods & resource packs behind the scenes — only enable this for non-launcher friends."
            />
          )}
          <ToggleSwitch
            checked={geminiEnabled}
            onChange={setGeminiEnabled}
            label="Gemini AI Chat (/gemini)"
            description="Built-in server-side mod lets players chat with Gemini right from Minecraft."
          />
          <ToggleSwitch
            checked={onlineMode}
            onChange={setOnlineMode}
            label="Mojang Online Verification"
            description="Turn off to allow offline/TLauncher friends to join seamlessly."
          />
        </div>

        {/* Dynamic Starter Mods Picker with Live Search & Real Icons */}
        <div className="rounded-3xl bg-well/65 border border-border/35 p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <Sparkle className="h-4 w-4 text-accent" weight="duotone" aria-hidden="true" />
                <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-foreground">
                  Optional Starter {loader === 'paper' ? 'Plugins' : 'Mods'}
                </span>
                <Badge tone={selectedMods.length > 0 ? 'accent' : 'neutral'} className="px-2.5 py-0.5 text-[11px]">
                  {selectedMods.length}/{MAX_STARTER_MODS} selected
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {modQuery.trim()
                  ? `Showing live Modrinth matches for "${modQuery.trim()}" on ${loader} ${mcVersion}`
                  : recReason}
              </p>
            </div>

            <div className="w-full sm:w-72">
              <Input
                value={modQuery}
                onChange={(e) => setModQuery(e.target.value)}
                placeholder={`Search ${loader} ${loader === 'paper' ? 'plugins' : 'mods'}...`}
                aria-label="Search optional starter mods"
                leftIcon={<MagnifyingGlass className="h-4 w-4" weight="bold" />}
                className="min-h-[44px] py-2 text-sm"
              />
            </div>
          </div>

          {/* Selected Mods Tray */}
          {selectedMods.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5">
              {selectedMods.map((mod) => (
                <button
                  key={mod.slug}
                  type="button"
                  onClick={() => toggleMod(mod)}
                  title={`Remove ${mod.name}`}
                  className="inline-flex items-center gap-2 rounded-xl bg-accent/15 border border-accent/50 pl-2 pr-3 py-1.5 text-xs font-medium text-foreground hover:bg-destructive/15 hover:border-destructive/50 transition-colors"
                >
                  {mod.iconUrl ? (
                    <img
                      src={mod.iconUrl}
                      alt=""
                      className="h-5 w-5 rounded-md object-cover bg-canvas shrink-0"
                    />
                  ) : (
                    <Package className="h-4 w-4 text-accent shrink-0" weight="duotone" aria-hidden="true" />
                  )}
                  <span className="font-heading font-semibold">{mod.name}</span>
                  <X className="h-3.5 w-3.5 text-muted-foreground" weight="bold" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}

          {/* Live Recommendations / Search Results Grid */}
          {loadingMods ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div
                  key={n}
                  className="h-[88px] rounded-2xl bg-card/70 border border-border/25 animate-pulse flex items-center justify-center"
                >
                  {n === 2 && (
                    <CircleNotch className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
                  )}
                </div>
              ))}
            </div>
          ) : modResults.length === 0 ? (
            <div className="rounded-2xl bg-canvas/70 border border-border/30 py-8 px-6 text-center text-sm text-muted-foreground">
              No compatible {loader === 'paper' ? 'plugins' : 'mods'} found for {loader} {mcVersion}. Try a broader keyword.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {modResults.map((mod) => {
                const active = selectedMods.some((m) => m.slug === mod.slug);
                return (
                  <button
                    key={`${mod.source}:${mod.externalId}`}
                    type="button"
                    onClick={() => toggleMod(mod)}
                    aria-pressed={active}
                    className={cn(
                      'text-left rounded-2xl border p-4 transition-all duration-200 flex items-start gap-3.5',
                      active
                        ? 'bg-accent/12 border-accent/60 shadow-[var(--primitive-shadow-sm)]'
                        : 'bg-card/85 border-border/35 hover:border-accent/45 hover:bg-card'
                    )}
                  >
                    {mod.iconUrl ? (
                      <img
                        src={mod.iconUrl}
                        alt=""
                        loading="lazy"
                        className="h-11 w-11 rounded-xl object-cover bg-well border border-border/35 shrink-0"
                      />
                    ) : (
                      <div className="h-11 w-11 rounded-xl bg-well border border-border/35 flex items-center justify-center shrink-0">
                        <Package className="h-5 w-5 text-muted-foreground" weight="duotone" aria-hidden="true" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-heading text-sm font-bold text-foreground truncate">
                          {mod.name}
                        </span>
                        {active && (
                          <CheckCircle
                            className="h-4 w-4 text-accent shrink-0"
                            weight="fill"
                            aria-hidden="true"
                          />
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground line-clamp-2 leading-snug">
                        {mod.summary}
                      </p>
                      <div className="flex items-center gap-2 pt-0.5 font-mono text-[10px] text-muted-foreground">
                        <span>{formatDownloads(mod.downloads)} dl</span>
                        <span>·</span>
                        <span className="uppercase">{mod.side}</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Submit Bar */}
        <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-4 pt-6 border-t border-border/30">
          <div className="flex items-center gap-3 text-xs font-mono text-muted-foreground">
            <ShieldCheck className="h-4 w-4 text-accent shrink-0" weight="duotone" aria-hidden="true" />
            <span>Dependencies, ports &amp; isolated storage are provisioned automatically</span>
          </div>
          <div className="flex items-center gap-3">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={submitting}
              leftIcon={<RocketLaunch className="h-5 w-5" weight="duotone" />}
            >
              Deploy Server
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
