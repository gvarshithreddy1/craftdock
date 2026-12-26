import { useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  CheckCircle,
  CloudCheck,
  Cube,
  Key,
  PlugsConnected,
  ShieldCheck,
  SlidersHorizontal,
  Sparkle,
} from '@phosphor-icons/react';
import { getAgentUrl, setAgentUrl } from '../lib/api';
import { useAuth } from '../lib/auth';
import { cn } from '../lib/cn';
import { useIllustrationFloat, useStaggerReveal } from '../lib/motion';
import { CraftDockLogo } from '../components/illustrations/CraftDockLogo';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Field, Input } from '../components/ui/Input';

export function AuthPage() {
  const { login, register, health, refreshHealth } = useAuth();
  const rootRef = useRef<HTMLDivElement>(null);
  const illusRef = useRef<HTMLDivElement>(null);
  useStaggerReveal(rootRef, []);
  useIllustrationFloat(illusRef);

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [showAgentConfig, setShowAgentConfig] = useState(false);
  const [agentUrlInput, setAgentUrlInput] = useState(getAgentUrl());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(username.trim(), password);
      } else {
        await register(username.trim(), password, inviteCode.trim());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveAgent = async () => {
    setAgentUrl(agentUrlInput);
    await refreshHealth();
    setShowAgentConfig(false);
  };

  return (
    <div
      ref={rootRef}
      className="min-h-screen bg-canvas cd-grid-backdrop text-foreground flex flex-col justify-between"
    >
      <div className="mx-auto w-full max-w-[1360px] px-6 sm:px-10 lg:px-14 py-10 sm:py-16 flex-1 flex items-center">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-center w-full">
          {/* Left Editorial Showcase */}
          <div className="lg:col-span-7 space-y-10" data-reveal>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <CraftDockLogo size={46} subtitle="Modded Server Infrastructure" />
              <Badge tone={health ? 'accent' : 'warning'}>
                <PlugsConnected className="h-3.5 w-3.5" weight="duotone" aria-hidden="true" />
                <span>
                  {health
                    ? `${health.runtimeMode === 'docker' ? 'Docker' : 'Preview'} Agent Connected`
                    : 'Agent Unreachable'}
                </span>
              </Badge>
            </div>

            <div className="space-y-6 max-w-2xl">
              <h1 className="font-heading text-4xl sm:text-5xl font-bold leading-[1.1] text-foreground">
                Modded Minecraft servers that sync straight into your friends&apos; games.
              </h1>
              <p className="text-lg text-muted-foreground leading-relaxed">
                Launch Fabric, NeoForge, Forge, and Paper worlds in seconds. Install mods in one
                click from Modrinth, CurseForge, Hangar, SpigotMC, or GitHub — and let AutoModpack
                deliver every client mod automatically on join.
              </p>
            </div>

            {/* Bespoke 3D Editorial Illustration */}
            <div
              ref={illusRef}
              className="relative overflow-hidden rounded-[28px] border border-border/35 bg-well shadow-[var(--modal-shadow)]"
            >
              <img
                src="/illustrations/hero-realm.jpg"
                alt="Isometric dark obsidian CraftDock server monolith radiating emerald conduits to floating voxel realms"
                className="w-full aspect-[16/9] object-cover block"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas/80 via-transparent to-transparent" />
              <div className="absolute bottom-5 left-6 right-6 flex flex-wrap items-center gap-3">
                <Badge tone="accent">
                  <Sparkle className="h-3.5 w-3.5" weight="duotone" aria-hidden="true" />
                  <span>AutoModpack v5 Verified</span>
                </Badge>
                <Badge tone="info">
                  <Cube className="h-3.5 w-3.5" weight="duotone" aria-hidden="true" />
                  <span>Client-Only Safe Routing</span>
                </Badge>
                <Badge tone="neutral">
                  <CloudCheck className="h-3.5 w-3.5" weight="duotone" aria-hidden="true" />
                  <span>1-Click World Snapshots</span>
                </Badge>
              </div>
            </div>
          </div>

          {/* Right Spacious Auth Card */}
          <div className="lg:col-span-5" data-reveal>
            <Card className="space-y-8 border-border/45">
              <div className="space-y-3">
                <div
                  role="tablist"
                  aria-label="Authentication mode"
                  className="grid grid-cols-2 gap-2 rounded-2xl bg-well p-1.5 border border-border/35"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'login'}
                    onClick={() => {
                      setMode('login');
                      setError(null);
                    }}
                    className={cn(
                      'min-h-[44px] rounded-xl font-heading text-sm font-semibold transition-colors',
                      mode === 'login'
                        ? 'bg-primary text-foreground border border-border/50'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'register'}
                    onClick={() => {
                      setMode('register');
                      setUsername('');
                      setError(null);
                    }}
                    className={cn(
                      'min-h-[44px] rounded-xl font-heading text-sm font-semibold transition-colors',
                      mode === 'register'
                        ? 'bg-primary text-foreground border border-border/50'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    Use Invite Code
                  </button>
                </div>

                <div className="pt-3 space-y-1.5">
                  <h2 className="font-heading text-2xl font-bold text-foreground">
                    {mode === 'login' ? 'Enter Command Center' : 'Join Your Host Team'}
                  </h2>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    {mode === 'login'
                      ? 'Authenticate with your CraftDock agent credentials.'
                      : 'Redeem an invite code issued by your server administrator.'}
                  </p>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-2xl border border-destructive/55 bg-destructive/12 px-5 py-4 text-sm text-destructive leading-relaxed"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-6">
                <Field label="Username" htmlFor="auth-username">
                  <Input
                    id="auth-username"
                    name="username"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="admin"
                    required
                  />
                </Field>

                <Field label="Password" htmlFor="auth-password">
                  <Input
                    id="auth-password"
                    name="password"
                    type="password"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    required
                  />
                </Field>

                {mode === 'register' && (
                  <Field
                    label="Invite Code"
                    htmlFor="auth-invite"
                    hint="Format: CD-XXXXXXXX"
                  >
                    <Input
                      id="auth-invite"
                      name="inviteCode"
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder="CD-A1B2C3D4"
                      className="font-mono uppercase"
                      required
                    />
                  </Field>
                )}

                <Button
                  type="submit"
                  size="lg"
                  loading={submitting}
                  className="w-full"
                  rightIcon={<ArrowRight className="h-5 w-5" weight="bold" />}
                >
                  {mode === 'login' ? 'Sign In to CraftDock' : 'Create Account'}
                </Button>
              </form>

              <div className="pt-6 border-t border-border/30 space-y-4">
                <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-2 font-mono">
                    <ShieldCheck className="h-4 w-4 text-accent" weight="duotone" aria-hidden="true" />
                    <span>JWT Authenticated</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAgentConfig((v) => !v)}
                    className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" weight="bold" aria-hidden="true" />
                    <span>Agent Endpoint</span>
                  </button>
                </div>

                {showAgentConfig && (
                  <div className="rounded-2xl bg-well border border-border/40 p-5 space-y-4">
                    <Field
                      label="CraftDock Agent URL"
                      htmlFor="agent-url"
                      hint="Default: localhost:4000"
                    >
                      <Input
                        id="agent-url"
                        value={agentUrlInput}
                        onChange={(e) => setAgentUrlInput(e.target.value)}
                        placeholder="http://localhost:4000"
                        className="font-mono text-sm"
                      />
                    </Field>
                    <div className="flex justify-end gap-3">
                      <Button variant="ghost" size="sm" onClick={() => setShowAgentConfig(false)}>
                        Cancel
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={handleSaveAgent}
                        leftIcon={<CheckCircle className="h-4 w-4" weight="duotone" />}
                      >
                        Reconnect Agent
                      </Button>
                    </div>
                  </div>
                )}

                {mode === 'login' && (
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Key className="h-3.5 w-3.5 text-muted-foreground shrink-0" weight="duotone" aria-hidden="true" />
                    <span>
                      Local default credentials: <code className="font-mono text-foreground">admin</code> /{' '}
                      <code className="font-mono text-foreground">changeme123</code>
                    </span>
                  </p>
                )}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
