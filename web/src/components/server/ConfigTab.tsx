import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  FileCode,
  FloppyDisk,
  SlidersHorizontal,
  Sword,
  Trash,
  WarningOctagon,
} from '@phosphor-icons/react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import type { ConfigFileItem, ServerItem } from '../../lib/types';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Field, Input, NumberStepper, Select, Textarea, ToggleSwitch, type SelectOption } from '../ui/Input';
import { RamAllocator } from '../ui/RamAllocator';
import { useToast } from '../ui/Toast';

export function ConfigTab({
  server,
  onMutated,
  onDeleted,
}: {
  server: ServerItem;
  onMutated: () => Promise<void>;
  onDeleted: () => void;
}) {
  const { notify } = useToast();

  // Core server settings
  const [name, setName] = useState(server.name);
  const [ramMb, setRamMb] = useState(server.ram_mb);
  const [difficulty, setDifficulty] = useState(server.difficulty);
  const [maxPlayers, setMaxPlayers] = useState(server.max_players);
  const [motd, setMotd] = useState(server.motd);
  const [onlineMode, setOnlineMode] = useState(Boolean(server.online_mode));
  const [autoModpack, setAutoModpack] = useState(Boolean(server.automodpack_enabled));
  const [geminiEnabled, setGeminiEnabled] = useState(server.gemini_enabled !== 0);
  const [savingCore, setSavingCore] = useState(false);

  // server.properties
  const [props, setProps] = useState<Record<string, string>>({});
  const [savingProps, setSavingProps] = useState(false);

  // Mod config files
  const [files, setFiles] = useState<ConfigFileItem[]>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState('');
  const [loadingFile, setLoadingFile] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadConfigData = useCallback(async () => {
    try {
      const [pRes, fRes] = await Promise.all([
        api.getProperties(server.id),
        api.listConfigs(server.id),
      ]);
      setProps(pRes.properties);
      setFiles(fRes.files);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load configuration', 'error');
    }
  }, [notify, server.id]);

  useEffect(() => {
    loadConfigData();
  }, [loadConfigData]);

  const handleSaveCore = async (e: FormEvent) => {
    e.preventDefault();
    setSavingCore(true);
    try {
      await api.updateServer(server.id, {
        name: name.trim(),
        ramMb,
        difficulty,
        maxPlayers,
        motd: motd.trim(),
        onlineMode,
        autoModpackEnabled: server.loader === 'paper' ? false : autoModpack,
        geminiEnabled,
      });
      notify('Server settings saved', 'success', 'Restart the server for RAM or loader changes to apply.');
      await onMutated();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save settings', 'error');
    } finally {
      setSavingCore(false);
    }
  };

  const handleSaveProps = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProps(true);
    try {
      const res = await api.updateProperties(server.id, props);
      setProps(res.properties);
      notify('server.properties updated', 'success');
      await onMutated();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update server.properties', 'error');
    } finally {
      setSavingProps(false);
    }
  };

  const openFile = async (relPath: string) => {
    setSelectedFile(relPath);
    setLoadingFile(true);
    try {
      const res = await api.readConfig(server.id, relPath);
      setFileContent(res.content);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not open file', 'error');
    } finally {
      setLoadingFile(false);
    }
  };

  const handleSaveFile = async () => {
    if (!selectedFile) return;
    setSavingFile(true);
    try {
      await api.writeConfig(server.id, selectedFile, fileContent);
      notify(`Saved config/${selectedFile}`, 'success');
      await onMutated();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save config file', 'error');
    } finally {
      setSavingFile(false);
    }
  };

  const handleDeleteServer = async () => {
    if (
      !window.confirm(
        `Permanently delete "${server.name}" including its world, mods, configs, and backups? This cannot be undone.`
      )
    ) {
      return;
    }
    setDeleting(true);
    try {
      await api.deleteServer(server.id);
      notify(`Deleted ${server.name}`, 'info');
      onDeleted();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete server', 'error');
      setDeleting(false);
    }
  };

  const difficultyOptions: SelectOption[] = [
    { value: 'peaceful', label: 'Peaceful', description: 'No hostile mobs, rapid regen' },
    { value: 'easy', label: 'Easy', description: 'Relaxed survival' },
    { value: 'normal', label: 'Normal', description: 'Classic balanced survival' },
    { value: 'hard', label: 'Hard', description: 'Tougher combat & raids' },
  ];

  const setPropBool = (key: string, val: boolean) =>
    setProps((prev) => ({ ...prev, [key]: val ? 'true' : 'false' }));

  return (
    <div className="space-y-12">
      {/* Core Runtime Settings */}
      <Card className="space-y-8">
        <div className="flex items-center gap-3">
          <SlidersHorizontal className="h-6 w-6 text-accent" weight="duotone" aria-hidden="true" />
          <h3 className="font-heading text-2xl font-bold text-foreground">
            Server Runtime &amp; Identity
          </h3>
        </div>

        <form onSubmit={handleSaveCore} className="space-y-7">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Field label="Server Name" htmlFor="cfg-name">
              <Input id="cfg-name" value={name} onChange={(e) => setName(e.target.value)} required />
            </Field>
            <Field label="MOTD" htmlFor="cfg-motd">
              <Input id="cfg-motd" value={motd} onChange={(e) => setMotd(e.target.value)} />
            </Field>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Field label="Difficulty" htmlFor="cfg-diff">
              <Select
                id="cfg-diff"
                value={difficulty}
                onChange={(val) =>
                  setDifficulty(val as 'peaceful' | 'easy' | 'normal' | 'hard')
                }
                options={difficultyOptions}
                leftIcon={<Sword className="h-4 w-4" weight="duotone" />}
              />
            </Field>

            <Field label="Max Players" htmlFor="cfg-maxp">
              <NumberStepper
                id="cfg-maxp"
                value={maxPlayers}
                onChange={setMaxPlayers}
                min={1}
                max={100}
                unit="slots"
              />
            </Field>
          </div>

          <RamAllocator valueMb={ramMb} onChange={setRamMb} />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {server.loader !== 'paper' && (
              <ToggleSwitch
                checked={autoModpack}
                onChange={setAutoModpack}
                label="AutoModpack Client Sync"
                description="Hosts modpack files so friends auto-download mods when connecting."
              />
            )}
            <ToggleSwitch
              checked={geminiEnabled}
              onChange={setGeminiEnabled}
              label="Gemini AI Chat (/gemini)"
              description="Built-in server-side mod lets players ask Gemini anything via /gemini."
            />
            <ToggleSwitch
              checked={onlineMode}
              onChange={setOnlineMode}
              label="Mojang Online Verification"
              description="Disable to allow offline/cracked launchers."
            />
          </div>

          <div className="flex justify-end">
            <Button
              type="submit"
              loading={savingCore}
              leftIcon={<FloppyDisk className="h-4 w-4" weight="duotone" />}
            >
              Save Runtime Settings
            </Button>
          </div>
        </form>
      </Card>

      {/* World Properties */}
      <Card className="space-y-8">
        <div className="space-y-1">
          <h3 className="font-heading text-2xl font-bold text-foreground">
            World Rules (`server.properties`)
          </h3>
          <p className="text-sm text-muted-foreground">
            Adjust gameplay rules and chunk render distances cleanly without syntax mistakes.
          </p>
        </div>

        <form onSubmit={handleSaveProps} className="space-y-7">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <Field label="View Distance" htmlFor="prop-vd">
              <NumberStepper
                id="prop-vd"
                min={4}
                max={32}
                value={Number(props['view-distance'] || 10)}
                onChange={(v) => setProps((p) => ({ ...p, 'view-distance': String(v) }))}
                unit="chunks"
              />
            </Field>
            <Field label="Simulation Distance" htmlFor="prop-sd">
              <NumberStepper
                id="prop-sd"
                min={4}
                max={32}
                value={Number(props['simulation-distance'] || 8)}
                onChange={(v) => setProps((p) => ({ ...p, 'simulation-distance': String(v) }))}
                unit="chunks"
              />
            </Field>
            <Field label="Spawn Protection" htmlFor="prop-sp">
              <NumberStepper
                id="prop-sp"
                min={0}
                max={64}
                value={Number(props['spawn-protection'] || 0)}
                onChange={(v) => setProps((p) => ({ ...p, 'spawn-protection': String(v) }))}
                unit="blocks"
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <ToggleSwitch
              checked={props['pvp'] !== 'false'}
              onChange={(v) => setPropBool('pvp', v)}
              label="Player vs Player (PvP)"
              description="Allow players to damage each other in combat."
            />
            <ToggleSwitch
              checked={props['allow-flight'] !== 'false'}
              onChange={(v) => setPropBool('allow-flight', v)}
              label="Allow Flight"
              description="Recommended ON for modded servers with jetpacks, elytra, or magic."
            />
            <ToggleSwitch
              checked={props['enable-command-block'] === 'true'}
              onChange={(v) => setPropBool('enable-command-block', v)}
              label="Enable Command Blocks"
              description="Allow command blocks to execute server commands."
            />
            <ToggleSwitch
              checked={props['allow-nether'] !== 'false'}
              onChange={(v) => setPropBool('allow-nether', v)}
              label="Enable The Nether"
              description="Allow portals into the Nether dimension."
            />
          </div>

          <div className="flex justify-end">
            <Button
              type="submit"
              variant="secondary"
              loading={savingProps}
              leftIcon={<FloppyDisk className="h-4 w-4" weight="duotone" />}
            >
              Update server.properties
            </Button>
          </div>
        </form>
      </Card>

      {/* Mod Config File Editor */}
      <Card className="space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <FileCode className="h-6 w-6 text-info" weight="duotone" aria-hidden="true" />
            <h3 className="font-heading text-2xl font-bold text-foreground">Mod Config Editor</h3>
          </div>
          <span className="font-mono text-xs text-muted-foreground">{files.length} files in config/</span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 rounded-2xl bg-well border border-border/35 p-3 max-h-[420px] overflow-y-auto space-y-1.5">
            {files.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">
                No mod config files generated yet. Boot the server once after adding mods to populate `config/`.
              </p>
            ) : (
              files.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => openFile(f.path)}
                  className={cn(
                    'w-full text-left rounded-xl px-4 py-3 font-mono text-xs transition-colors truncate',
                    selectedFile === f.path
                      ? 'bg-primary text-accent font-semibold border border-accent/40'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                  )}
                >
                  {f.path}
                </button>
              ))
            )}
          </div>

          <div className="lg:col-span-8 space-y-4">
            {selectedFile ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <span className="font-mono text-sm text-foreground">config/{selectedFile}</span>
                  <Button
                    size="sm"
                    loading={savingFile}
                    onClick={handleSaveFile}
                    leftIcon={<FloppyDisk className="h-4 w-4" weight="duotone" />}
                  >
                    Save File
                  </Button>
                </div>
                <Textarea
                  value={loadingFile ? 'Loading file...' : fileContent}
                  onChange={(e) => setFileContent(e.target.value)}
                  disabled={loadingFile}
                  aria-label={`Editor for ${selectedFile}`}
                  className="font-mono text-xs sm:text-sm min-h-[360px]"
                />
              </>
            ) : (
              <div className="h-full min-h-[280px] rounded-2xl bg-well/65 border border-border/30 flex items-center justify-center p-8 text-center text-sm text-muted-foreground">
                Select any `.toml`, `.json`, `.yml`, or `.cfg` file on the left to inspect and edit it cleanly in-browser.
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* Danger Zone */}
      <Card className="border-destructive/45 bg-destructive/8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div className="flex items-start gap-4 max-w-2xl">
          <WarningOctagon className="h-7 w-7 text-destructive shrink-0 mt-0.5" weight="duotone" aria-hidden="true" />
          <div className="space-y-1.5">
            <h3 className="font-heading text-xl font-bold text-foreground">Delete This Server</h3>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Stops the container and permanently wipes its world folder, installed mods, config
              files, and all stored backups.
            </p>
          </div>
        </div>
        <Button
          variant="danger"
          loading={deleting}
          onClick={handleDeleteServer}
          leftIcon={<Trash className="h-4 w-4" weight="duotone" />}
          className="shrink-0"
        >
          Delete Server
        </Button>
      </Card>
    </div>
  );
}
