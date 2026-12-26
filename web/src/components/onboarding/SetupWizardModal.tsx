import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowSquareOut,
  CheckCircle,
  CloudArrowUp,
  Copy,
  GameController,
  Globe,
  MagicWand,
  Sparkle,
  UsersThree,
} from '@phosphor-icons/react';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import type { CloudRealmSummary, CloudVaultConfig, TunnelState } from '../../lib/types';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Field, Input, Select } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/Toast';

export const SETUP_WIZARD_DONE_KEY = 'craftdock_setup_wizard_done_v1';

const GITHUB_PREFILLED_TOKEN_URL =
  'https://github.com/settings/tokens/new?description=CraftDock+Launcher&scopes=repo';

type WizardRole = 'owner' | 'friend';

const RAM_PRESETS = [
  { gb: 4, label: '4 GB', note: 'Balanced' },
  { gb: 6, label: '6 GB', note: 'Heavy Modded' },
  { gb: 8, label: '8 GB', note: 'Large Packs' },
] as const;

export function SetupWizardModal({
  open,
  onClose,
  onCompleted,
}: {
  open: boolean;
  onClose: () => void;
  onCompleted?: () => void;
}) {
  const { notify } = useToast();

  const [step, setStep] = useState(0);
  const [role, setRole] = useState<WizardRole>('owner');
  const [loadingInit, setLoadingInit] = useState(false);

  // Step 1: Player Profile
  const [username, setUsername] = useState('');
  const [ramGb, setRamGb] = useState(4);
  const [javaReady, setJavaReady] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  // Step 2 (Owner): Automatic Public Tunnel (playit.gg)
  const [tunnel, setTunnel] = useState<TunnelState | null>(null);
  const [tunnelAddress, setTunnelAddress] = useState('');
  const [startingTunnel, setStartingTunnel] = useState(false);
  const [savingTunnel, setSavingTunnel] = useState(false);

  // Step 3 (Owner) / Step 2 (Friend): Cloud Sync
  const [vaultConfig, setVaultConfig] = useState<CloudVaultConfig | null>(null);
  const [useManualRepo, setUseManualRepo] = useState(false);
  const [vaultRepo, setVaultRepo] = useState('');
  const [vaultToken, setVaultToken] = useState('');
  const [friendInviteCode, setFriendInviteCode] = useState('');
  const [discoveredServers, setDiscoveredServers] = useState<CloudRealmSummary[]>([]);
  const [generatedInvite, setGeneratedInvite] = useState<string | null>(null);
  const [savingVault, setSavingVault] = useState(false);

  // Step 4 (Owner): Gemini AI
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [geminiKey, setGeminiKey] = useState('');
  const [geminiModel, setGeminiModel] = useState('gemini-2.5-flash');
  const [geminiModels, setGeminiModels] = useState<
    Array<{ id: string; label: string; description: string }>
  >([
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', description: 'Fast, smart, best for live chat' },
    { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', description: 'Ultra-fast & lightweight' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', description: 'Deep reasoning for complex builds' },
  ]);
  const [savingGemini, setSavingGemini] = useState(false);

  const [error, setError] = useState<string | null>(null);

  const steps =
    role === 'owner'
      ? [
          { id: 'profile', label: 'Player' },
          { id: 'tunnel', label: 'Public Address' },
          { id: 'vault', label: 'Cloud Sync' },
          { id: 'gemini', label: 'Gemini AI' },
          { id: 'done', label: 'Ready' },
        ]
      : [
          { id: 'profile', label: 'Player' },
          { id: 'vault', label: 'Join Friends' },
          { id: 'done', label: 'Ready' },
        ];

  const currentStepId = steps[Math.min(step, steps.length - 1)].id;

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setError(null);
    setGeneratedInvite(null);
    setUseManualRepo(false);
    setLoadingInit(true);

    Promise.all([api.getLauncherProfile(), api.getIntegrations().catch(() => null)])
      .then(([profRes, intRes]) => {
        setUsername(profRes.profile.username === 'Player' ? '' : profRes.profile.username);
        setRamGb(Math.max(2, Math.min(16, Math.round(profRes.profile.ramMb / 1024))));
        setJavaReady(Boolean(profRes.java));
        setVaultConfig(profRes.cloudVault);
        setVaultRepo(
          profRes.cloudVault.repo ? `https://github.com/${profRes.cloudVault.repo}` : ''
        );
        setTunnelAddress(profRes.cloudVault.publicAddress || profRes.tunnel?.publicAddress || '');
        if (profRes.tunnel) setTunnel(profRes.tunnel);

        if (intRes?.gemini) {
          setGeminiConfigured(intRes.gemini.configured);
          setGeminiModel(intRes.gemini.model || 'gemini-2.5-flash');
          if (intRes.gemini.availableModels?.length) {
            setGeminiModels(intRes.gemini.availableModels);
          }
        }
      })
      .catch(() => {})
      .finally(() => setLoadingInit(false));
  }, [open]);

  // Poll built-in playit tunnel while downloading / awaiting claim / connecting so address auto-fills live!
  useEffect(() => {
    if (!open || currentStepId !== 'tunnel') return;
    const activeStates = new Set(['downloading', 'awaiting_claim', 'connecting']);
    if (!tunnel || !activeStates.has(tunnel.status)) return;

    const timer = window.setInterval(() => {
      api
        .getTunnelStatus()
        .then((res) => {
          setTunnel(res.tunnel);
          if (res.tunnel.publicAddress) {
            setTunnelAddress(res.tunnel.publicAddress);
          }
        })
        .catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [open, currentStepId, tunnel]);

  const markFinished = () => {
    try {
      localStorage.setItem(SETUP_WIZARD_DONE_KEY, '1');
    } catch {
      // ignore
    }
    onCompleted?.();
    onClose();
  };

  const handleSaveProfileNext = async () => {
    setError(null);
    const clean = username.trim().replace(/[^A-Za-z0-9_]/g, '');
    if (clean.length < 2) {
      setError('Enter a Minecraft username (2–16 letters, numbers, or underscores).');
      return;
    }
    setSavingProfile(true);
    try {
      await api.saveLauncherProfile({ username: clean, ramMb: ramGb * 1024 });
      setUsername(clean);
      setStep(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save player profile');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleStartBuiltInTunnel = async () => {
    setError(null);
    setStartingTunnel(true);
    try {
      const res = await api.startTunnel();
      setTunnel(res.tunnel);
      if (res.tunnel.publicAddress) {
        setTunnelAddress(res.tunnel.publicAddress);
        notify('Public tunnel connected!', 'success', res.tunnel.publicAddress);
      } else if (res.tunnel.claimUrl) {
        window.open(res.tunnel.claimUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start built-in tunnel');
    } finally {
      setStartingTunnel(false);
    }
  };

  const handleSaveTunnelNext = async () => {
    setError(null);
    const addr = tunnelAddress.trim();
    if (!addr) {
      setError(
        'Start the built-in tunnel above or paste your playit.gg public address so friends can join your server.'
      );
      return;
    }
    setSavingTunnel(true);
    try {
      const res = await api.saveTunnelAddress(addr);
      setTunnel(res.tunnel);
      setVaultConfig(res.cloudVault);
      setStep((s) => s + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save tunnel address');
    } finally {
      setSavingTunnel(false);
    }
  };

  const handleAutoSetupGitHub = async () => {
    setError(null);
    if (!useManualRepo) {
      if (!vaultToken.trim()) {
        if (vaultConfig?.configured) {
          setStep((s) => s + 1);
          return;
        }
        setError('Click the GitHub button above, generate the token, and paste it here.');
        return;
      }
      setSavingVault(true);
      try {
        const res = await api.autoSetupCloudVault({
          token: vaultToken.trim(),
          publicAddress: tunnelAddress.trim() || undefined,
        });
        setVaultConfig(res.config);
        setVaultRepo(res.repoUrl);
        setGeneratedInvite(res.inviteCode);
        setVaultToken('');
        notify(
          res.createdNewRepo
            ? `Created private repo ${res.config.repo} automatically!`
            : `Connected to ${res.config.repo}!`,
          'success'
        );
        setStep((s) => s + 1);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'GitHub auto-setup failed');
      } finally {
        setSavingVault(false);
      }
      return;
    }

    // Manual existing repository link mode
    if (!vaultRepo.trim()) {
      setError('Paste your full GitHub repository link.');
      return;
    }
    if (!vaultToken.trim() && !vaultConfig?.configured) {
      setError('Paste your GitHub Access Token.');
      return;
    }
    setSavingVault(true);
    try {
      const res = await api.saveCloudVault({
        repo: vaultRepo.trim(),
        token: vaultToken.trim() || undefined,
        publicAddress: tunnelAddress.trim() || undefined,
      });
      setVaultConfig(res.config);
      setVaultToken('');
      try {
        const inv = await api.createVaultInvite();
        setGeneratedInvite(inv.code);
      } catch {
        // ignore
      }
      notify('Cloud Sync connected!', 'success', res.config.repo);
      setStep((s) => s + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify GitHub repository');
    } finally {
      setSavingVault(false);
    }
  };

  const handleJoinFriendVault = async () => {
    setError(null);
    if (!friendInviteCode.trim()) {
      setError('Paste the craftdock-vault:... invite code your friend sent you.');
      return;
    }
    setSavingVault(true);
    try {
      const res = await api.joinCloudVault(friendInviteCode.trim());
      setVaultConfig(res.config);
      setDiscoveredServers(res.realms);
      setFriendInviteCode('');
      notify('Connected to friends’ servers!', 'success', `${res.realms.length} shared server(s) found.`);
      setStep((s) => s + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid invite code');
    } finally {
      setSavingVault(false);
    }
  };

  const handleSaveGeminiNext = async () => {
    setError(null);
    if (!geminiKey.trim() && !geminiConfigured) {
      setStep((s) => s + 1);
      return;
    }
    setSavingGemini(true);
    try {
      const payload: { apiKey?: string; model?: string } = { model: geminiModel };
      if (geminiKey.trim()) payload.apiKey = geminiKey.trim();
      const res = await api.setGeminiConfig(payload);
      setGeminiConfigured(res.configured);
      setGeminiKey('');
      notify('Gemini /gemini AI configured!', 'success');
      setStep((s) => s + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gemini rejected this API key');
    } finally {
      setSavingGemini(false);
    }
  };

  const copyInviteCode = async () => {
    try {
      const code = generatedInvite || (await api.createVaultInvite()).code;
      setGeneratedInvite(code);
      await navigator.clipboard.writeText(code);
      notify('Friend invite code copied!', 'success', 'Friends paste this once in CraftDock Setup.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not copy invite code', 'error');
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="CraftDock Setup Wizard"
      description="Automated 1-click setup to play and share modded Minecraft servers with friends."
      maxWidth="max-w-2xl"
    >
      <div className="space-y-8">
        {/* Stepper Bar */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {steps.map((s, idx) => {
            const done = idx < step;
            const active = idx === step;
            return (
              <div key={s.id} className="flex-1 flex items-center">
                <div
                  className={cn(
                    'flex items-center gap-2 rounded-xl border px-2.5 py-2 w-full transition-colors',
                    done
                      ? 'border-accent/45 bg-accent/10 text-accent'
                      : active
                        ? 'border-info/55 bg-info/12 text-foreground'
                        : 'border-border/25 bg-well/50 text-muted-foreground'
                  )}
                >
                  <span
                    className={cn(
                      'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold',
                      done
                        ? 'bg-accent text-on-accent'
                        : active
                          ? 'bg-info text-well'
                          : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {done ? '✓' : idx + 1}
                  </span>
                  <span className="font-mono text-[10px] sm:text-[11px] uppercase tracking-wider truncate">
                    {s.label}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {loadingInit ? (
          <div className="h-56 rounded-2xl bg-well/60 animate-pulse" />
        ) : (
          <>
            {/* STEP 1: Player Profile & Role */}
            {currentStepId === 'profile' && (
              <div className="space-y-7">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <button
                    type="button"
                    onClick={() => setRole('owner')}
                    className={cn(
                      'text-left rounded-2xl border p-5 space-y-2.5 transition-all',
                      role === 'owner'
                        ? 'border-accent bg-accent/10 shadow-[var(--primitive-shadow-sm)]'
                        : 'border-border/35 bg-well/60 hover:border-border'
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <MagicWand className="h-6 w-6 text-accent" weight="duotone" aria-hidden="true" />
                      {role === 'owner' && <Badge tone="accent">Selected</Badge>}
                    </div>
                    <p className="font-heading text-lg font-bold text-foreground">
                      I&apos;m Creating &amp; Hosting Servers
                    </p>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Auto-sets up your public tunnel, private GitHub sync repo, and optional
                      in-game `/gemini` AI.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setRole('friend')}
                    className={cn(
                      'text-left rounded-2xl border p-5 space-y-2.5 transition-all',
                      role === 'friend'
                        ? 'border-info bg-info/10 shadow-[var(--primitive-shadow-sm)]'
                        : 'border-border/35 bg-well/60 hover:border-border'
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <UsersThree className="h-6 w-6 text-info" weight="duotone" aria-hidden="true" />
                      {role === 'friend' && <Badge tone="info">Selected</Badge>}
                    </div>
                    <p className="font-heading text-lg font-bold text-foreground">
                      I&apos;m Joining a Friend&apos;s Server
                    </p>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Just pick your Minecraft name and paste your friend&apos;s 1-click invite
                      code.
                    </p>
                  </button>
                </div>

                <Field
                  label="Your Minecraft Username"
                  htmlFor="wiz-username"
                  hint="Used directly in-game (no Mojang or TLauncher account needed)."
                >
                  <Input
                    id="wiz-username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. zondertron"
                    maxLength={16}
                    leftIcon={<GameController className="h-5 w-5" weight="duotone" />}
                    autoFocus
                  />
                </Field>

                <div className="space-y-2.5">
                  <span className="block font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">
                    Game Memory (RAM)
                  </span>
                  <div className="grid grid-cols-3 gap-3">
                    {RAM_PRESETS.map((p) => {
                      const active = ramGb === p.gb;
                      return (
                        <button
                          key={p.gb}
                          type="button"
                          onClick={() => setRamGb(p.gb)}
                          className={cn(
                            'rounded-xl border px-4 py-3 text-left transition-colors',
                            active
                              ? 'border-accent bg-accent/12 text-foreground'
                              : 'border-border/35 bg-well/60 text-muted-foreground hover:text-foreground'
                          )}
                        >
                          <p className="font-heading text-base font-bold">{p.label}</p>
                          <p className="font-mono text-[11px] text-muted-foreground">{p.note}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* STEP 2 (Owner): Automatic Public Tunnel (playit.gg) */}
            {currentStepId === 'tunnel' && (
              <div className="space-y-6">
                <div className="rounded-2xl bg-well/75 border border-info/35 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <Globe className="h-5 w-5 text-info" weight="duotone" aria-hidden="true" />
                      <p className="font-heading text-base font-bold text-foreground">
                        Public Server Address (Required so Friends Can Join)
                      </p>
                    </div>
                    {tunnel?.status === 'connected' || tunnel?.status === 'system_running' ? (
                      <Badge tone="accent">playit.gg Active</Badge>
                    ) : tunnel?.status === 'awaiting_claim' ? (
                      <Badge tone="warning">Approve in Browser</Badge>
                    ) : null}
                  </div>

                  <p className="text-sm text-muted-foreground leading-relaxed">
                    CraftDock includes a built-in <strong>playit.gg</strong> tunnel ($0, no credit
                    card, no router port-forwarding). Click below and CraftDock downloads &amp;
                    connects it automatically.
                  </p>

                  {tunnel?.status === 'system_running' ? (
                    <div className="rounded-xl bg-accent/10 border border-accent/35 px-4 py-3 text-xs sm:text-sm text-foreground">
                      <strong>playit.gg is already running on your PC!</strong> Confirm your public
                      tunnel address below (from{' '}
                      <a
                        href="https://playit.gg/account/tunnels"
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent underline underline-offset-4"
                      >
                        playit.gg/account/tunnels
                      </a>
                      ).
                    </div>
                  ) : tunnel?.status === 'awaiting_claim' && tunnel.claimUrl ? (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl bg-warning/10 border border-warning/40 p-4">
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-foreground">
                          1-Click Approval Required
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Approve the tunnel in your browser, create a Minecraft Java tunnel (port
                          25565), and CraftDock will auto-detect your address right here.
                        </p>
                      </div>
                      <a href={tunnel.claimUrl} target="_blank" rel="noreferrer" className="shrink-0">
                        <Button
                          size="sm"
                          rightIcon={<ArrowSquareOut className="h-4 w-4" weight="bold" />}
                        >
                          Approve in Browser
                        </Button>
                      </a>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-3">
                      <Button
                        variant={tunnelAddress ? 'secondary' : 'primary'}
                        loading={
                          startingTunnel ||
                          tunnel?.status === 'downloading' ||
                          tunnel?.status === 'connecting'
                        }
                        onClick={handleStartBuiltInTunnel}
                        leftIcon={<Globe className="h-4 w-4" weight="duotone" />}
                      >
                        {tunnel?.status === 'downloading'
                          ? 'Downloading playit.gg...'
                          : tunnel?.status === 'connecting'
                            ? 'Connecting Tunnel...'
                            : tunnel?.status === 'connected'
                              ? 'Tunnel Connected'
                              : 'Auto-Start Free Built-in Tunnel'}
                      </Button>
                      {tunnel?.detail && (
                        <span className="font-mono text-xs text-muted-foreground">
                          {tunnel.detail}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <Field
                  label="Your Public Tunnel Address"
                  htmlFor="wiz-tunnel-addr"
                  hint="Auto-filled once playit connects, or paste your existing playit.gg Minecraft address."
                >
                  <Input
                    id="wiz-tunnel-addr"
                    value={tunnelAddress}
                    onChange={(e) => setTunnelAddress(e.target.value)}
                    placeholder="example-name.gl.joinmc.link"
                    className="font-mono"
                    required
                  />
                </Field>
              </div>
            )}

            {/* STEP 2 (Friend): Paste Invite Code */}
            {currentStepId === 'vault' && role === 'friend' && (
              <div className="space-y-6">
                <div className="rounded-2xl bg-well/75 border border-info/35 p-5 space-y-2">
                  <div className="flex items-center gap-2.5">
                    <CloudArrowUp className="h-5 w-5 text-info" weight="duotone" aria-hidden="true" />
                    <p className="font-heading text-base font-bold text-foreground">
                      Connect to your friends&apos; shared servers
                    </p>
                  </div>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    Ask your friend to click <strong>Copy Friend Invite</strong> in CraftDock and
                    paste the code below. All shared worlds and mods will sync automatically.
                  </p>
                </div>

                <Field label="Friend's Invite Code" htmlFor="wiz-friend-code">
                  <Input
                    id="wiz-friend-code"
                    value={friendInviteCode}
                    onChange={(e) => setFriendInviteCode(e.target.value)}
                    placeholder="craftdock-vault:eyJyZXBvIjoi..."
                    className="font-mono"
                    autoFocus
                  />
                </Field>
              </div>
            )}

            {/* STEP 3 (Owner): 1-Click Automated GitHub Cloud Sync */}
            {currentStepId === 'vault' && role === 'owner' && (
              <div className="space-y-6">
                <div className="rounded-2xl bg-well/75 border border-accent/35 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <CloudArrowUp className="h-5 w-5 text-accent" weight="duotone" aria-hidden="true" />
                      <p className="font-heading text-base font-bold text-foreground">
                        1-Click GitHub World Sync ($0 · Auto-Creates Private Repo)
                      </p>
                    </div>
                    {vaultConfig?.configured && <Badge tone="accent">Connected</Badge>}
                  </div>

                  {!useManualRepo ? (
                    <div className="space-y-3 text-sm text-muted-foreground leading-relaxed">
                      <p>
                        No manual repo creation needed — just click the pre-filled button below,
                        scroll down &amp; click <strong>Generate token</strong>, and paste it here.
                        CraftDock automatically creates your private{' '}
                        <code className="font-mono text-foreground">craftdock-sync</code> repo!
                      </p>
                      <a
                        href={GITHUB_PREFILLED_TOKEN_URL}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-block"
                      >
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          rightIcon={<ArrowSquareOut className="h-4 w-4" weight="bold" />}
                        >
                          Open GitHub &amp; Generate Token (Pre-Filled)
                        </Button>
                      </a>
                    </div>
                  ) : (
                    <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                      Paste an existing private GitHub repo link and a Fine-Grained or Classic token
                      with <strong>Contents: Read and write</strong> access.
                    </p>
                  )}
                </div>

                {useManualRepo && (
                  <Field
                    label="Existing GitHub Repository Link"
                    htmlFor="wiz-repo"
                    hint="Full URL (e.g. https://github.com/yourname/craftdock-sync)"
                  >
                    <Input
                      id="wiz-repo"
                      value={vaultRepo}
                      onChange={(e) => setVaultRepo(e.target.value)}
                      placeholder="https://github.com/yourname/craftdock-sync"
                      className="font-mono"
                    />
                  </Field>
                )}

                <Field
                  label="GitHub Access Token"
                  htmlFor="wiz-token"
                  hint={
                    useManualRepo
                      ? 'Starts with ghp_... or github_pat_...'
                      : 'Paste the ghp_... token from the GitHub page above — CraftDock does the rest!'
                  }
                >
                  <Input
                    id="wiz-token"
                    type="password"
                    value={vaultToken}
                    onChange={(e) => setVaultToken(e.target.value)}
                    placeholder={
                      vaultConfig?.configured ? 'Saved (leave blank to keep)' : 'ghp_...'
                    }
                    className="font-mono"
                  />
                </Field>

                <button
                  type="button"
                  onClick={() => setUseManualRepo((v) => !v)}
                  className="font-mono text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
                >
                  {useManualRepo
                    ? '← Switch back to 1-click automatic repo creation'
                    : 'Or use an existing GitHub repository link instead'}
                </button>
              </div>
            )}

            {/* STEP 4: Gemini AI (Owner only) */}
            {currentStepId === 'gemini' && (
              <div className="space-y-6">
                <div className="rounded-2xl bg-well/75 border border-accent/35 p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <Sparkle className="h-5 w-5 text-accent" weight="duotone" aria-hidden="true" />
                      <p className="font-heading text-base font-bold text-foreground">
                        In-Game Gemini AI (`/gemini`)
                      </p>
                    </div>
                    {geminiConfigured && <Badge tone="accent">Active</Badge>}
                  </div>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    Every server ships with <code className="font-mono text-foreground">/gemini</code>{' '}
                    enabled by default. Grab a free API key to chat with Gemini right in Minecraft.
                  </p>
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block"
                  >
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      rightIcon={<ArrowSquareOut className="h-4 w-4" weight="bold" />}
                    >
                      Get Free Gemini API Key
                    </Button>
                  </a>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="Gemini API Key" htmlFor="wiz-gemini-key">
                    <Input
                      id="wiz-gemini-key"
                      type="password"
                      value={geminiKey}
                      onChange={(e) => setGeminiKey(e.target.value)}
                      placeholder={geminiConfigured ? 'Saved (leave blank to keep)' : 'AIzaSy...'}
                      className="font-mono"
                    />
                  </Field>
                  <Field label="Model" htmlFor="wiz-gemini-model">
                    <Select
                      id="wiz-gemini-model"
                      value={geminiModel}
                      onChange={setGeminiModel}
                      options={geminiModels.map((m) => ({
                        value: m.id,
                        label: m.label,
                        description: m.description,
                      }))}
                    />
                  </Field>
                </div>
              </div>
            )}

            {/* FINAL STEP: Summary */}
            {currentStepId === 'done' && (
              <div className="space-y-6">
                <div className="rounded-2xl bg-accent/10 border border-accent/40 p-6 space-y-4">
                  <div className="flex items-center gap-3">
                    <CheckCircle className="h-7 w-7 text-accent shrink-0" weight="fill" aria-hidden="true" />
                    <div>
                      <h3 className="font-heading text-xl font-bold text-foreground">
                        You&apos;re all set, {username || 'Player'}!
                      </h3>
                      <p className="text-sm text-muted-foreground">
                        Click <strong>Play</strong> on any server — CraftDock syncs mods, resource
                        packs, and Fabric Loader automatically before Minecraft opens.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                    <div className="rounded-xl bg-well/80 border border-border/30 px-4 py-3">
                      <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                        Player Profile
                      </p>
                      <p className="text-sm font-semibold text-foreground mt-0.5">
                        {username || 'Player'} · {ramGb} GB RAM
                      </p>
                    </div>

                    <div className="rounded-xl bg-well/80 border border-border/30 px-4 py-3">
                      <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                        Public Address
                      </p>
                      <p className="text-sm font-semibold text-foreground mt-0.5 truncate font-mono">
                        {tunnelAddress || 'Local only'}
                      </p>
                    </div>

                    <div className="rounded-xl bg-well/80 border border-border/30 px-4 py-3">
                      <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                        Cloud Sync
                      </p>
                      <p className="text-sm font-semibold text-foreground mt-0.5 truncate">
                        {vaultConfig?.configured
                          ? role === 'friend' && discoveredServers.length > 0
                            ? `${discoveredServers.length} shared server(s) ready`
                            : vaultConfig.repo
                          : 'Local only (set up anytime)'}
                      </p>
                    </div>

                    <div className="rounded-xl bg-well/80 border border-border/30 px-4 py-3">
                      <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                        {role === 'owner' ? 'Gemini AI (/gemini)' : 'Java 21 Runtime'}
                      </p>
                      <p className="text-sm font-semibold text-foreground mt-0.5">
                        {role === 'owner'
                          ? geminiConfigured
                            ? `Active (${geminiModel})`
                            : 'Skipped (enable anytime)'
                          : javaReady
                            ? 'Detected & Ready'
                            : 'Auto-downloads on Play'}
                      </p>
                    </div>
                  </div>
                </div>

                {role === 'owner' && vaultConfig?.configured && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl bg-well border border-border/40 px-5 py-4">
                    <div className="space-y-0.5">
                      <p className="text-sm font-semibold text-foreground">
                        Invite friends to your shared servers
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Friends paste this 1 code in their CraftDock Setup Wizard.
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={copyInviteCode}
                      leftIcon={<Copy className="h-4 w-4" weight="duotone" />}
                      className="shrink-0"
                    >
                      Copy Friend Invite
                    </Button>
                  </div>
                )}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-2xl bg-destructive/12 border border-destructive/45 px-5 py-3.5 text-sm text-destructive"
              >
                {error}
              </div>
            )}

            {/* Footer Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-4 pt-6 border-t border-border/30">
              <div>
                {step > 0 && currentStepId !== 'done' ? (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setError(null);
                      setStep((s) => Math.max(0, s - 1));
                    }}
                    leftIcon={<ArrowLeft className="h-4 w-4" weight="bold" />}
                  >
                    Back
                  </Button>
                ) : (
                  <Button variant="ghost" onClick={markFinished}>
                    Skip Setup
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-3">
                {currentStepId === 'profile' && (
                  <Button
                    loading={savingProfile}
                    onClick={handleSaveProfileNext}
                    rightIcon={<ArrowRight className="h-4 w-4" weight="bold" />}
                  >
                    Save &amp; Continue
                  </Button>
                )}

                {currentStepId === 'tunnel' && (
                  <>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setError(null);
                        setStep((s) => s + 1);
                      }}
                    >
                      Local Play Only
                    </Button>
                    <Button
                      loading={savingTunnel}
                      onClick={handleSaveTunnelNext}
                      rightIcon={<ArrowRight className="h-4 w-4" weight="bold" />}
                    >
                      Save Address &amp; Continue
                    </Button>
                  </>
                )}

                {currentStepId === 'vault' && (
                  <>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setError(null);
                        setStep((s) => s + 1);
                      }}
                    >
                      Skip for Now
                    </Button>
                    <Button
                      loading={savingVault}
                      onClick={role === 'owner' ? handleAutoSetupGitHub : handleJoinFriendVault}
                      rightIcon={<ArrowRight className="h-4 w-4" weight="bold" />}
                    >
                      {role === 'owner'
                        ? vaultConfig?.configured && !vaultToken.trim()
                          ? 'Keep & Continue'
                          : useManualRepo
                            ? 'Verify & Connect'
                            : 'Auto-Create Repo & Connect'
                        : 'Join Friends'}
                    </Button>
                  </>
                )}

                {currentStepId === 'gemini' && (
                  <>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setError(null);
                        setStep((s) => s + 1);
                      }}
                    >
                      Skip for Now
                    </Button>
                    <Button
                      loading={savingGemini}
                      onClick={handleSaveGeminiNext}
                      rightIcon={<ArrowRight className="h-4 w-4" weight="bold" />}
                    >
                      {geminiKey.trim() ? 'Verify & Continue' : 'Continue'}
                    </Button>
                  </>
                )}

                {currentStepId === 'done' && (
                  <Button
                    onClick={markFinished}
                    leftIcon={<GameController className="h-5 w-5" weight="duotone" />}
                  >
                    Go to My Servers
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
