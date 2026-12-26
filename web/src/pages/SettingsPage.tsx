import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle,
  CloudArrowUp,
  Copy,
  GameController,
  Key,
  MagicWand,
  ShieldCheck,
  Sparkle,
  Ticket,
  Trash,
  UsersThree,
} from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useStaggerReveal } from '../lib/motion';
import type {
  AuthUser,
  CloudVaultConfig,
  IntegrationSettings,
  InviteItem,
  LauncherProfile,
} from '../lib/types';
import { AppShell } from '../components/layout/AppShell';
import { SetupWizardModal } from '../components/onboarding/SetupWizardModal';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, SectionHeader } from '../components/ui/Card';
import { Field, Input, NumberStepper, Select, type SelectOption } from '../components/ui/Input';
import { useToast } from '../components/ui/Toast';

export function SettingsPage() {
  const { notify } = useToast();
  const rootRef = useRef<HTMLDivElement>(null);

  const [integrations, setIntegrations] = useState<IntegrationSettings | null>(null);
  const [cfKey, setCfKey] = useState('');
  const [savingCf, setSavingCf] = useState(false);

  const [geminiKey, setGeminiKey] = useState('');
  const [geminiModel, setGeminiModel] = useState('gemini-2.5-flash');
  const [savingGemini, setSavingGemini] = useState(false);

  const [launcherProfile, setLauncherProfile] = useState<LauncherProfile | null>(null);
  const [mcUsername, setMcUsername] = useState('Player');
  const [clientRamGb, setClientRamGb] = useState(4);
  const [savingProfile, setSavingProfile] = useState(false);

  const [vaultConfig, setVaultConfig] = useState<CloudVaultConfig | null>(null);
  const [vaultRepo, setVaultRepo] = useState('');
  const [vaultToken, setVaultToken] = useState('');
  const [vaultPublicAddr, setVaultPublicAddr] = useState('');
  const [vaultInviteInput, setVaultInviteInput] = useState('');
  const [savingVault, setSavingVault] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);

  const [invites, setInvites] = useState<InviteItem[]>([]);
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [inviteRole, setInviteRole] = useState<'friend' | 'admin'>('friend');
  const [inviteUses, setInviteUses] = useState(10);
  const [creatingInvite, setCreatingInvite] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [intRes, invRes, profRes] = await Promise.all([
        api.getIntegrations(),
        api.getInvites(),
        api.getLauncherProfile(),
      ]);
      setIntegrations(intRes);
      if (intRes.gemini?.model) setGeminiModel(intRes.gemini.model);
      setInvites(invRes.invites);
      setUsers(invRes.users);
      setLauncherProfile(profRes.profile);
      setMcUsername(profRes.profile.username);
      setClientRamGb(Math.max(1, Math.round(profRes.profile.ramMb / 1024)));
      setVaultConfig(profRes.cloudVault);
      setVaultRepo(profRes.cloudVault.repo);
      setVaultPublicAddr(profRes.cloudVault.publicAddress);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load settings', 'error');
    }
  }, [notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useStaggerReveal(rootRef, [integrations !== null]);

  const handleSaveCf = async (e: FormEvent) => {
    e.preventDefault();
    setSavingCf(true);
    try {
      await api.setCurseForgeKey(cfKey.trim());
      notify('CurseForge API key verified and saved', 'success');
      setCfKey('');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Invalid CurseForge API key', 'error');
    } finally {
      setSavingCf(false);
    }
  };

  const handleClearCf = async () => {
    setSavingCf(true);
    try {
      await api.setCurseForgeKey('');
      notify('CurseForge API key cleared', 'info');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to clear key', 'error');
    } finally {
      setSavingCf(false);
    }
  };

  const handleSaveGemini = async (e: FormEvent) => {
    e.preventDefault();
    setSavingGemini(true);
    try {
      const payload: { apiKey?: string; model?: string } = { model: geminiModel };
      if (geminiKey.trim()) payload.apiKey = geminiKey.trim();
      await api.setGeminiConfig(payload);
      notify(
        geminiKey.trim() ? 'Gemini API key verified and saved' : 'Gemini model updated',
        'success',
        'Players can now use /gemini <question> in-game.'
      );
      setGeminiKey('');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Invalid Gemini API key', 'error');
    } finally {
      setSavingGemini(false);
    }
  };

  const handleClearGemini = async () => {
    setSavingGemini(true);
    try {
      await api.setGeminiConfig({ apiKey: '' });
      notify('Gemini API key removed', 'info');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to clear Gemini key', 'error');
    } finally {
      setSavingGemini(false);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await api.saveLauncherProfile({
        username: mcUsername.trim(),
        ramMb: clientRamGb * 1024,
      });
      setLauncherProfile(res.profile);
      notify('Minecraft player profile saved', 'success', `Playing as ${res.profile.username}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save profile', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveVault = async (e: FormEvent) => {
    e.preventDefault();
    if (!vaultPublicAddr.trim()) {
      notify('Public tunnel address is required so friends can connect to your server.', 'error');
      return;
    }
    setSavingVault(true);
    try {
      const res = await api.saveCloudVault({
        repo: vaultRepo.trim(),
        token: vaultToken.trim() || undefined,
        publicAddress: vaultPublicAddr.trim(),
      });
      setVaultConfig(res.config);
      setVaultToken('');
      notify('GitHub Cloud Sync Vault verified & connected', 'success', res.config.repo);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not connect Cloud Vault', 'error');
    } finally {
      setSavingVault(false);
    }
  };

  const handleCopyVaultInvite = async () => {
    try {
      const res = await api.createVaultInvite();
      await navigator.clipboard.writeText(res.code);
      notify('Invite code copied', 'success', 'Send this to friends to join your shared servers.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not generate vault invite', 'error');
    }
  };

  const handleJoinVault = async (e: FormEvent) => {
    e.preventDefault();
    if (!vaultInviteInput.trim()) return;
    setSavingVault(true);
    try {
      const res = await api.joinCloudVault(vaultInviteInput.trim());
      setVaultConfig(res.config);
      setVaultRepo(res.config.repo);
      setVaultInviteInput('');
      notify(
        'Connected to friends’ shared servers!',
        'success',
        `${res.realms.length} shared server(s) found.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Invalid vault invite code', 'error');
    } finally {
      setSavingVault(false);
    }
  };

  const handleCreateInvite = async (e: FormEvent) => {
    e.preventDefault();
    setCreatingInvite(true);
    try {
      const created = await api.createInvite(inviteRole, inviteUses);
      await navigator.clipboard.writeText(created.code).catch(() => {});
      notify('Invite code created & copied', 'success', created.code);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create invite', 'error');
    } finally {
      setCreatingInvite(false);
    }
  };

  return (
    <AppShell>
      <div ref={rootRef} className="space-y-14">
        <div data-reveal className="flex flex-col sm:flex-row sm:items-end justify-between gap-6">
          <SectionHeader
            eyebrow="Settings"
            title="Settings & Integrations"
            description="Set up your Minecraft player name, shared Cloud Sync with friends, in-game Gemini AI, and optional mod sites."
          />
          <Button
            onClick={() => setWizardOpen(true)}
            leftIcon={<MagicWand className="h-4 w-4" weight="duotone" />}
            className="shrink-0"
          >
            Open Setup Wizard
          </Button>
        </div>

        {/* Built-in Minecraft Launcher Player Profile */}
        <Card data-reveal className="space-y-8 border-info/35">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <div className="flex items-center gap-3">
                <GameController className="h-6 w-6 text-info" weight="duotone" aria-hidden="true" />
                <h3 className="font-heading text-2xl font-bold text-foreground">
                  Minecraft Launcher Profile
                </h3>
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed">
                CraftDock launches Minecraft directly with the exact Java 21, Fabric Loader, mods,
                and resource packs for every server — no TLauncher needed.
              </p>
            </div>
            {launcherProfile && (
              <Badge tone="info">UUID {launcherProfile.uuid.slice(0, 8)}…</Badge>
            )}
          </div>

          <form onSubmit={handleSaveProfile} className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
            <Field label="In-Game Username" htmlFor="launcher-username">
              <Input
                id="launcher-username"
                value={mcUsername}
                onChange={(e) => setMcUsername(e.target.value)}
                placeholder="zondertron"
                maxLength={16}
                required
              />
            </Field>
            <Field label="Client Memory (RAM)" htmlFor="launcher-ram">
              <NumberStepper
                id="launcher-ram"
                min={2}
                max={16}
                value={clientRamGb}
                onChange={setClientRamGb}
                unit="GB"
              />
            </Field>
            <Button
              type="submit"
              loading={savingProfile}
              leftIcon={<CheckCircle className="h-4 w-4" weight="duotone" />}
            >
              Save Player Profile
            </Button>
          </form>
        </Card>

        {/* GitHub Cloud Sync Vault (Peer-Hosted Realms) */}
        <Card data-reveal className="space-y-8 border-accent/35">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <div className="flex items-center gap-3">
                <CloudArrowUp className="h-6 w-6 text-accent" weight="duotone" aria-hidden="true" />
                <h3 className="font-heading text-2xl font-bold text-foreground">
                  Cloud Sync (Share Servers with Friends)
                </h3>
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Keep worlds, mods, and the active Host Lock synced between friends for $0 (no credit
                card). Whoever clicks Play first pulls the latest world and hosts; everyone else
                joins automatically!
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <Badge tone={vaultConfig?.configured ? 'accent' : 'neutral'}>
                {vaultConfig?.configured ? `Connected (${vaultConfig.repo})` : 'Not Connected'}
              </Badge>
              {vaultConfig?.configured && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleCopyVaultInvite}
                  leftIcon={<Copy className="h-4 w-4" weight="duotone" />}
                >
                  Copy Friend Invite
                </Button>
              )}
            </div>
          </div>

          <form onSubmit={handleSaveVault} className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
            <div className="lg:col-span-4">
              <Field
                label="GitHub Repository Link"
                htmlFor="vault-repo"
                hint="Full URL from github.com/new"
              >
                <Input
                  id="vault-repo"
                  value={vaultRepo}
                  onChange={(e) => setVaultRepo(e.target.value)}
                  placeholder="https://github.com/yourname/craftdock-sync"
                  className="font-mono"
                  required
                />
              </Field>
            </div>
            <div className="lg:col-span-4">
              <Field
                label="GitHub Access Token"
                htmlFor="vault-token"
                hint="Contents: Read and write"
              >
                <Input
                  id="vault-token"
                  type="password"
                  value={vaultToken}
                  onChange={(e) => setVaultToken(e.target.value)}
                  placeholder={vaultConfig?.configured ? 'Leave blank to keep token' : 'github_pat_...'}
                  className="font-mono"
                  required={!vaultConfig?.configured}
                />
              </Field>
            </div>
            <div className="lg:col-span-4">
              <Field
                label="Public Tunnel Address (Required)"
                htmlFor="vault-addr"
                hint="From playit.gg (Minecraft Java tunnel)"
              >
                <Input
                  id="vault-addr"
                  value={vaultPublicAddr}
                  onChange={(e) => setVaultPublicAddr(e.target.value)}
                  placeholder="my-server.gl.joinmc.link"
                  className="font-mono"
                  required
                />
              </Field>
            </div>
            <div className="lg:col-span-12 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                <a
                  href="https://github.com/new"
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent underline underline-offset-4 hover:text-accent-bright"
                >
                  Create Private Repo
                </a>
                <a
                  href="https://github.com/settings/personal-access-tokens/new"
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent underline underline-offset-4 hover:text-accent-bright"
                >
                  Create GitHub Token
                </a>
                <a
                  href="https://playit.gg/download"
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent underline underline-offset-4 hover:text-accent-bright"
                >
                  Download playit.gg
                </a>
              </div>
              <Button
                type="submit"
                loading={savingVault}
                disabled={!vaultRepo.trim() || !vaultPublicAddr.trim()}
                leftIcon={<CheckCircle className="h-4 w-4" weight="duotone" />}
              >
                Verify &amp; Save Cloud Sync
              </Button>
            </div>
          </form>

          <form
            onSubmit={handleJoinVault}
            className="flex flex-col sm:flex-row gap-4 items-end pt-6 border-t border-border/30"
          >
            <div className="flex-1 w-full">
              <Field label="Or Join a Friend's Cloud Vault" htmlFor="vault-join-code">
                <Input
                  id="vault-join-code"
                  value={vaultInviteInput}
                  onChange={(e) => setVaultInviteInput(e.target.value)}
                  placeholder="craftdock-vault:eyJyZXBvIjoi..."
                  className="font-mono"
                />
              </Field>
            </div>
            <Button
              type="submit"
              variant="secondary"
              loading={savingVault}
              disabled={!vaultInviteInput.trim()}
            >
              Connect Friend Vault
            </Button>
          </form>
        </Card>

        {/* Google Gemini In-Game Chat AI */}
        <Card data-reveal className="space-y-8 border-accent/35">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <div className="flex items-center gap-3">
                <Sparkle className="h-6 w-6 text-accent" weight="duotone" aria-hidden="true" />
                <h3 className="font-heading text-2xl font-bold text-foreground">
                  Google Gemini In-Game Chat (`/gemini`)
                </h3>
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Enabled by default on every server. Players type{' '}
                <code className="font-mono text-foreground">/gemini &lt;question&gt;</code> (or{' '}
                <code className="font-mono text-foreground">!gemini</code>) in Minecraft chat to
                talk with Gemini — aware of your server&apos;s version and installed mods. Get a
                key at{' '}
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent underline underline-offset-4 hover:text-accent-bright"
                >
                  aistudio.google.com/apikey
                </a>
                .
              </p>
            </div>
            <Badge tone={integrations?.gemini?.configured ? 'accent' : 'neutral'}>
              {integrations?.gemini?.configured
                ? `Active (${integrations.gemini.source.toUpperCase()})`
                : 'Not Configured'}
            </Badge>
          </div>

          <form onSubmit={handleSaveGemini} className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
            <div className="lg:col-span-5">
              <Field label="Gemini API Key" htmlFor="gemini-api-key">
                <Input
                  id="gemini-api-key"
                  type="password"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder={
                    integrations?.gemini?.configured
                      ? 'Leave blank to keep existing key'
                      : 'AIzaSy...'
                  }
                  className="font-mono"
                />
              </Field>
            </div>

            <div className="lg:col-span-4">
              <Field label="Model" htmlFor="gemini-model">
                <Select
                  id="gemini-model"
                  value={geminiModel}
                  onChange={setGeminiModel}
                  options={(
                    integrations?.gemini?.availableModels || [
                      {
                        id: 'gemini-2.5-flash',
                        label: 'Gemini 2.5 Flash',
                        description: 'Fast, smart, best for live chat',
                      },
                    ]
                  ).map((m) => ({
                    value: m.id,
                    label: m.label,
                    description: m.description,
                  }))}
                />
              </Field>
            </div>

            <div className="lg:col-span-3 flex items-center gap-3">
              <Button
                type="submit"
                loading={savingGemini}
                disabled={!geminiKey.trim() && geminiModel === integrations?.gemini?.model}
                leftIcon={<CheckCircle className="h-4 w-4" weight="duotone" />}
                className="flex-1"
              >
                {geminiKey.trim() ? 'Verify & Save' : 'Save Model'}
              </Button>
              {integrations?.gemini?.configured && integrations.gemini.source === 'db' && (
                <Button
                  variant="danger"
                  loading={savingGemini}
                  onClick={handleClearGemini}
                  leftIcon={<Trash className="h-4 w-4" weight="duotone" />}
                >
                  Remove
                </Button>
              )}
            </div>
          </form>
        </Card>

        {/* CurseForge Integration */}
        <Card data-reveal className="space-y-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <div className="flex items-center gap-3">
                <Key className="h-6 w-6 text-accent" weight="duotone" aria-hidden="true" />
                <h3 className="font-heading text-2xl font-bold text-foreground">
                  CurseForge Search API
                </h3>
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Modrinth, Hangar, SpigotMC, GitHub Releases, and local `.jar` uploads work out of
                the box. Add a free CurseForge API key from{' '}
                <a
                  href="https://console.curseforge.com/"
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent underline underline-offset-4 hover:text-accent-bright"
                >
                  console.curseforge.com
                </a>{' '}
                to unlock unified CurseForge search results too.
              </p>
            </div>
            <Badge tone={integrations?.curseforge.configured ? 'accent' : 'neutral'}>
              {integrations?.curseforge.configured
                ? `Active (${integrations.curseforge.source.toUpperCase()})`
                : 'Not Configured'}
            </Badge>
          </div>

          <form onSubmit={handleSaveCf} className="flex flex-col sm:flex-row gap-4 items-end">
            <div className="flex-1 w-full">
              <Field label="CurseForge API Key" htmlFor="cf-api-key">
                <Input
                  id="cf-api-key"
                  type="password"
                  value={cfKey}
                  onChange={(e) => setCfKey(e.target.value)}
                  placeholder="$2a$10$..."
                  className="font-mono"
                />
              </Field>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <Button
                type="submit"
                loading={savingCf}
                disabled={!cfKey.trim()}
                leftIcon={<CheckCircle className="h-4 w-4" weight="duotone" />}
              >
                Verify & Save
              </Button>
              {integrations?.curseforge.configured && integrations.curseforge.source === 'db' && (
                <Button
                  variant="danger"
                  loading={savingCf}
                  onClick={handleClearCf}
                  leftIcon={<Trash className="h-4 w-4" weight="duotone" />}
                >
                  Remove
                </Button>
              )}
            </div>
          </form>
        </Card>

        {/* Team & Invites */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10">
          <Card data-reveal className="lg:col-span-7 space-y-8">
            <div className="flex items-center gap-3">
              <Ticket className="h-6 w-6 text-info" weight="duotone" aria-hidden="true" />
              <h3 className="font-heading text-2xl font-bold text-foreground">Invite Codes</h3>
            </div>

            <form onSubmit={handleCreateInvite} className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
              <Field label="Role" htmlFor="inv-role">
                <Select
                  id="inv-role"
                  value={inviteRole}
                  onChange={(val) => setInviteRole(val as 'friend' | 'admin')}
                  options={
                    [
                      {
                        value: 'friend',
                        label: 'Friend',
                        description: 'Can manage servers, mods & console',
                      },
                      {
                        value: 'admin',
                        label: 'Admin',
                        accentTag: 'Full Access',
                        description: 'Can also issue invites & API keys',
                      },
                    ] as SelectOption[]
                  }
                />
              </Field>
              <Field label="Max Uses" htmlFor="inv-uses">
                <NumberStepper
                  id="inv-uses"
                  min={1}
                  max={50}
                  value={inviteUses}
                  onChange={setInviteUses}
                  unit="uses"
                />
              </Field>
              <Button type="submit" loading={creatingInvite}>
                Generate Code
              </Button>
            </form>

            <div className="space-y-4">
              {invites.length === 0 ? (
                <p className="text-sm text-muted-foreground py-4">
                  No invite codes issued yet. Generate one above to invite friends to the dashboard.
                </p>
              ) : (
                invites.map((inv) => (
                  <div
                    key={inv.code}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-well border border-border/35 px-5 py-4"
                  >
                    <div className="space-y-1">
                      <p className="font-mono text-base font-semibold text-foreground">{inv.code}</p>
                      <p className="text-xs text-muted-foreground font-mono">
                        {inv.role.toUpperCase()} · {inv.uses}/{inv.max_uses} redeemed · by {inv.created_by}
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        navigator.clipboard.writeText(inv.code).catch(() => {});
                        notify('Invite code copied', 'success', inv.code);
                      }}
                      leftIcon={<Copy className="h-4 w-4" weight="duotone" />}
                    >
                      Copy Code
                    </Button>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card data-reveal className="lg:col-span-5 space-y-8">
            <div className="flex items-center gap-3">
              <UsersThree className="h-6 w-6 text-accent" weight="duotone" aria-hidden="true" />
              <h3 className="font-heading text-2xl font-bold text-foreground">Members</h3>
            </div>

            <div className="space-y-4">
              {users.map((u) => (
                <div
                  key={u.id}
                  className="flex items-center justify-between gap-4 rounded-2xl bg-well border border-border/35 px-5 py-4"
                >
                  <div className="space-y-0.5">
                    <p className="font-medium text-foreground">{u.username}</p>
                    {u.created_at && (
                      <p className="font-mono text-xs text-muted-foreground">
                        Joined {new Date(u.created_at).toLocaleDateString()}
                      </p>
                    )}
                  </div>
                  <Badge tone={u.role === 'admin' ? 'accent' : 'info'}>
                    <ShieldCheck className="h-3.5 w-3.5" weight="duotone" aria-hidden="true" />
                    <span>{u.role}</span>
                  </Badge>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      <SetupWizardModal
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCompleted={loadAll}
      />
    </AppShell>
  );
}
