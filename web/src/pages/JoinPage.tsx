import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  CheckCircle,
  Copy,
  DownloadSimple,
  FolderOpen,
  GameController,
  Package,
  ShieldCheck,
  Sparkle,
} from '@phosphor-icons/react';
import { api, buildClientPackUrl } from '../lib/api';
import { useIllustrationFloat, useStaggerReveal } from '../lib/motion';
import type { PublicJoinInfo } from '../lib/types';
import { CraftDockLogo } from '../components/illustrations/CraftDockLogo';
import { LoaderIcon } from '../components/illustrations/LoaderIcon';
import { Badge, StatusBeacon } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { useToast } from '../components/ui/Toast';

export function JoinPage() {
  const { id } = useParams<{ id: string }>();
  const { notify } = useToast();
  const rootRef = useRef<HTMLDivElement>(null);
  const illusRef = useRef<HTMLDivElement>(null);

  const [info, setInfo] = useState<PublicJoinInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedFp, setCopiedFp] = useState(false);

  useEffect(() => {
    if (!id) return;
    api
      .publicJoin(id)
      .then((data) => {
        setInfo(data);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Server not found'))
      .finally(() => setLoading(false));
  }, [id]);

  useStaggerReveal(rootRef, [loading]);
  useIllustrationFloat(illusRef);

  const handleCopy = async () => {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(info.connectAddress);
      setCopied(true);
      notify('Server address copied!', 'success', 'Paste it in Minecraft Multiplayer -> Direct Connection.');
      window.setTimeout(() => setCopied(false), 2600);
    } catch {
      notify('Could not copy address', 'error');
    }
  };

  const handleCopyFingerprint = async () => {
    if (!info?.certificateFingerprint) return;
    try {
      await navigator.clipboard.writeText(info.certificateFingerprint);
      setCopiedFp(true);
      notify(
        'Certificate fingerprint copied!',
        'success',
        'Paste it into Minecraft’s Certificate Verification prompt and click Verify.'
      );
      window.setTimeout(() => setCopiedFp(false), 2600);
    } catch {
      notify('Could not copy fingerprint', 'error');
    }
  };

  return (
    <div ref={rootRef} className="min-h-screen bg-canvas cd-grid-backdrop text-foreground">
      <header className="border-b border-border/30 bg-canvas/85 backdrop-blur-xl">
        <div className="mx-auto flex h-20 max-w-[1200px] items-center justify-between px-6 sm:px-10">
          <CraftDockLogo size={38} subtitle="Friend Join Portal" />
          <Link to="/">
            <Button variant="ghost" size="sm">
              Host Dashboard
            </Button>
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-6 sm:px-10 py-14 sm:py-20 space-y-16">
        {loading ? (
          <div className="space-y-8">
            <div className="h-80 rounded-[32px] bg-card/70 animate-pulse" />
            <div className="h-64 rounded-[32px] bg-card/70 animate-pulse" />
          </div>
        ) : error || !info ? (
          <Card className="max-w-xl mx-auto text-center py-16 space-y-5">
            <h1 className="font-heading text-3xl font-bold text-foreground">Invite Link Unavailable</h1>
            <p className="text-muted-foreground leading-relaxed">
              {error || 'We could not find this Minecraft server. Ask your friend for an updated link.'}
            </p>
          </Card>
        ) : (
          <>
            {/* Editorial Join Hero */}
            <section
              data-reveal
              className="overflow-hidden rounded-[32px] bg-card border border-border/40 shadow-[var(--modal-shadow)]"
            >
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 p-8 sm:p-12 lg:p-14 items-center">
                <div className="lg:col-span-7 space-y-8">
                  <div className="flex flex-wrap items-center gap-3">
                    <StatusBeacon status={info.status} />
                    <Badge tone="info">
                      <LoaderIcon loader={info.loader} className="h-3.5 w-3.5" />
                      <span>{info.loader.toUpperCase()}</span>
                    </Badge>
                    <Badge tone="neutral">Minecraft {info.mcVersion}</Badge>
                    {info.fabricClientPack && (
                      <Badge tone="accent">
                        Fabric Loader {info.fabricClientPack.loaderVersion}
                      </Badge>
                    )}
                    {!info.onlineMode && <Badge tone="violet">Offline / TLauncher Friendly</Badge>}
                  </div>

                  <div className="space-y-4">
                    <h1 className="font-heading text-4xl sm:text-5xl font-bold leading-[1.1] text-foreground">
                      {info.name}
                    </h1>
                    <p className="text-base sm:text-lg text-muted-foreground leading-relaxed max-w-xl">
                      {info.autoModpackEnabled
                        ? 'Install just one tiny mod once, connect to the address below, and every required mod syncs straight into your Minecraft client automatically.'
                        : 'Copy the address below and jump straight into the world — no client mod setup required.'}
                    </p>
                  </div>

                  {/* Giant Copy Connect Box */}
                  <div className="rounded-2xl bg-well border border-accent/40 p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs uppercase tracking-[0.16em] text-accent">
                        {info.verifiedConnect
                          ? 'Verified Instant-Sync Address'
                          : 'Minecraft Server Address'}
                      </span>
                      {info.verifiedConnect && (
                        <span className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                          <ShieldCheck className="h-4 w-4 text-accent" weight="duotone" aria-hidden="true" />
                          <span>Auto-trusted fingerprint</span>
                        </span>
                      )}
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <code className="font-mono text-base sm:text-lg text-foreground break-all">
                        {info.connectAddress}
                      </code>
                      <Button
                        size="md"
                        onClick={handleCopy}
                        leftIcon={
                          copied ? (
                            <CheckCircle className="h-5 w-5" weight="fill" />
                          ) : (
                            <Copy className="h-5 w-5" weight="duotone" />
                          )
                        }
                        className="shrink-0"
                      >
                        {copied ? 'Copied!' : 'Copy Address'}
                      </Button>
                    </div>
                  </div>

                  {!info.verifiedConnect && info.certificateFingerprint && (
                    <div className="rounded-2xl bg-well/85 border border-info/40 p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-[0.14em] text-info">
                          <ShieldCheck className="h-4 w-4" weight="duotone" aria-hidden="true" />
                          <span>One-Time Certificate Verification Fingerprint</span>
                        </span>
                      </div>
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <code className="font-mono text-xs sm:text-sm text-foreground/90 break-all">
                          {info.certificateFingerprint}
                        </code>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={handleCopyFingerprint}
                          leftIcon={
                            copiedFp ? (
                              <CheckCircle className="h-4 w-4" weight="fill" />
                            ) : (
                              <Copy className="h-4 w-4" weight="duotone" />
                            )
                          }
                          className="shrink-0"
                        >
                          {copiedFp ? 'Copied!' : 'Copy Fingerprint'}
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        On your first join, Minecraft will ask for Certificate Verification — paste
                        this fingerprint once and click Verify.
                      </p>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-5" ref={illusRef}>
                  <div className="overflow-hidden rounded-3xl border border-border/35 bg-well">
                    <img
                      src="/illustrations/friend-sync.jpg"
                      alt="Glowing emerald AutoModpack portal beaming mod cubes into a Minecraft grass block"
                      className="w-full aspect-[16/10] object-cover block"
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* 3-Step AutoModpack Onboarding */}
            {info.autoModpackEnabled && (
              <section data-reveal className="space-y-8">
                <div className="space-y-2 max-w-2xl">
                  <p className="font-mono text-xs uppercase tracking-[0.18em] text-accent">
                    30-Second Setup
                  </p>
                  <h2 className="font-heading text-3xl font-bold text-foreground">
                    How to join with automatic mod sync
                  </h2>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-7 lg:gap-8">
                  <Card className="flex flex-col justify-between gap-6">
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-sm font-bold text-accent">STEP 01</span>
                        <DownloadSimple className="h-6 w-6 text-accent" weight="duotone" aria-hidden="true" />
                      </div>
                      <h3 className="font-heading text-xl font-bold text-foreground">
                        {info.fabricClientPack
                          ? 'Download 1-Click Client Pack'
                          : 'Download AutoModpack'}
                      </h3>
                      {info.fabricClientPack ? (
                        <p className="text-sm text-muted-foreground leading-relaxed">
                          Bundles{' '}
                          <strong className="text-foreground">
                            Fabric Loader {info.fabricClientPack.loaderVersion}
                          </strong>
                          {info.autoModpackDownload ? (
                            <>
                              {' '}
                              +{' '}
                              <strong className="text-foreground">
                                AutoModpack v{info.autoModpackDownload.versionNumber}
                              </strong>
                            </>
                          ) : null}{' '}
                          ready for TLauncher &amp; Official Launcher so you never hit loader
                          version errors.
                        </p>
                      ) : (
                        <p className="text-sm text-muted-foreground leading-relaxed">
                          Grab the single matching AutoModpack `.jar` for{' '}
                          <strong className="text-foreground">
                            {info.loader.toUpperCase()} {info.mcVersion}
                          </strong>
                          . You only ever need to download this once.
                        </p>
                      )}
                    </div>

                    <div className="space-y-2.5">
                      {info.fabricClientPack && (
                        <a
                          href={buildClientPackUrl(info.id)}
                          download={info.fabricClientPack.fileName}
                          className="block"
                        >
                          <Button
                            className="w-full"
                            leftIcon={<DownloadSimple className="h-4 w-4" weight="bold" />}
                          >
                            Download Client Pack (.zip)
                          </Button>
                        </a>
                      )}

                      {info.autoModpackDownload ? (
                        <a
                          href={info.autoModpackDownload.downloadUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="block"
                        >
                          <Button
                            variant={info.fabricClientPack ? 'outline' : 'primary'}
                            size={info.fabricClientPack ? 'sm' : 'md'}
                            className="w-full"
                            leftIcon={<DownloadSimple className="h-4 w-4" weight="bold" />}
                          >
                            {info.fabricClientPack
                              ? `AutoModpack v${info.autoModpackDownload.versionNumber} .jar only`
                              : `Download v${info.autoModpackDownload.versionNumber}`}
                          </Button>
                        </a>
                      ) : !info.fabricClientPack ? (
                        <Badge tone="neutral">Download via Modrinth</Badge>
                      ) : null}
                    </div>
                  </Card>

                  <Card className="space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-sm font-bold text-info">STEP 02</span>
                      <FolderOpen className="h-6 w-6 text-info" weight="duotone" aria-hidden="true" />
                    </div>
                    <h3 className="font-heading text-xl font-bold text-foreground">
                      {info.fabricClientPack ? 'Extract into `.minecraft`' : 'Drop into `mods/`'}
                    </h3>
                    {info.fabricClientPack ? (
                      <div className="space-y-3 text-sm text-muted-foreground leading-relaxed">
                        <p>
                          <strong className="text-foreground">TLauncher / Official:</strong> Extract
                          the `.zip` into your <code className="font-mono text-foreground">.minecraft</code>{' '}
                          folder (merges <code className="font-mono text-foreground">versions/</code> +{' '}
                          <code className="font-mono text-foreground">mods/</code>), restart the
                          launcher, and select{' '}
                          <code className="font-mono text-foreground text-xs break-all">
                            {info.fabricClientPack.profileId}
                          </code>
                          .
                        </p>
                        <p className="text-xs text-muted-foreground/90">
                          <strong className="text-foreground">Prism / Modrinth App:</strong> Set
                          Fabric Loader to{' '}
                          <strong className="text-foreground">
                            {info.fabricClientPack.loaderVersion}+
                          </strong>{' '}
                          and drop the `.jar` into <code className="font-mono text-foreground">mods/</code>.
                        </p>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground leading-relaxed">
                        Install the <strong className="text-foreground">{info.loader}</strong> loader
                        for Minecraft <strong className="text-foreground">{info.mcVersion}</strong>{' '}
                        (Prism, Modrinth App, CurseForge, or TLauncher), and drop the downloaded `.jar`
                        into your instance&apos;s <code className="font-mono text-foreground">mods</code>{' '}
                        folder.
                      </p>
                    )}
                  </Card>

                  <Card className="space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-sm font-bold text-violet">STEP 03</span>
                      <GameController className="h-6 w-6 text-violet" weight="duotone" aria-hidden="true" />
                    </div>
                    <h3 className="font-heading text-xl font-bold text-foreground">
                      Connect &amp; Auto-Sync
                    </h3>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Launch Minecraft, paste the server address above into Multiplayer, and hit
                      Join.
                      {info.certificateFingerprint
                        ? ' When prompted once for Certificate Verification, paste the fingerprint above and click Verify.'
                        : ''}{' '}
                      AutoModpack downloads all {info.syncedMods.length} mods cleanly and reloads
                      you right into the world!
                    </p>
                  </Card>
                </div>
              </section>
            )}

            {/* Synced Mods Showcase */}
            <section data-reveal className="space-y-8">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="space-y-2">
                  <p className="font-mono text-xs uppercase tracking-[0.18em] text-accent">
                    Included Modpack
                  </p>
                  <h2 className="font-heading text-3xl font-bold text-foreground">
                    {info.syncedMods.length} Auto-Synced Mods
                  </h2>
                </div>
                {info.serverOnlyModsCount > 0 && (
                  <Badge tone="neutral">
                    <Sparkle className="h-3.5 w-3.5" weight="duotone" aria-hidden="true" />
                    <span>+{info.serverOnlyModsCount} server-side optimizations</span>
                  </Badge>
                )}
              </div>

              {info.syncedMods.length === 0 ? (
                <Card className="text-center py-12 text-muted-foreground text-sm">
                  No client mods installed yet — ready for a clean modded start!
                </Card>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                  {info.syncedMods.map((mod) => (
                    <div
                      key={`${mod.name}-${mod.versionNumber}`}
                      className="flex items-center gap-4 rounded-2xl bg-card border border-border/35 p-5"
                    >
                      {mod.iconUrl ? (
                        <img
                          src={mod.iconUrl}
                          alt=""
                          className="h-12 w-12 rounded-xl object-cover bg-well border border-border/35 shrink-0"
                        />
                      ) : (
                        <div className="h-12 w-12 rounded-xl bg-well border border-border/35 flex items-center justify-center shrink-0">
                          <Package className="h-5 w-5 text-muted-foreground" weight="duotone" aria-hidden="true" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="font-heading text-sm font-bold text-foreground truncate">
                          {mod.name}
                        </p>
                        <p className="font-mono text-xs text-muted-foreground truncate">
                          v{mod.versionNumber} · {mod.side === 'client' ? 'Client Enhancement' : 'Gameplay Mod'}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
