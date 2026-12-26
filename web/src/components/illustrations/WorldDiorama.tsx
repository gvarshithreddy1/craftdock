import { CloudLightning, CloudRain, Compass, MoonStars, SunHorizon } from '@phosphor-icons/react';
import type { WorldInfo } from '../../lib/types';

function formatMcClock(timeOfDay: number): string {
  // 0 ticks = 06:00, 6000 = 12:00, 12000 = 18:00, 18000 = 00:00
  const totalMinutes = Math.floor(((timeOfDay + 6000) % 24000) * (1440 / 24000));
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Interactive bespoke SVG architectural diorama of the live Minecraft Overworld:
 * celestial sun/moon arc, live rain/thunder weather streaks, and isometric voxel terrain.
 */
export function WorldDiorama({ world }: { world: WorldInfo }) {
  const normalized = (world.timeOfDay % 24000) / 24000;
  const angle = normalized * Math.PI * 2;
  const celestialX = 210 + Math.cos(angle - Math.PI) * 145;
  const celestialY = 126 - Math.sin(angle) * 78;

  const weatherLabel = world.thundering
    ? 'Thunderstorm'
    : world.raining
      ? 'Rain'
      : world.isNight
        ? 'Clear Night'
        : 'Clear Day';

  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-2xl bg-well border border-border/35">
        <svg
          viewBox="0 0 420 200"
          className="w-full h-[200px] block"
          role="img"
          aria-label={`World diorama for ${world.levelName}, Day ${world.day}, ${weatherLabel}, spawn at X ${world.spawnX} Y ${world.spawnY} Z ${world.spawnZ}`}
        >
          <defs>
            <linearGradient id="cd-sky" x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="0%"
                stopColor={world.isNight ? 'var(--color-well)' : 'var(--color-primary)'}
              />
              <stop
                offset="100%"
                stopColor="var(--color-background)"
              />
            </linearGradient>
            <radialGradient id="cd-orb-glow" cx="50%" cy="50%" r="50%">
              <stop
                offset="0%"
                stopColor={world.isNight ? 'var(--color-info)' : 'var(--color-warning)'}
                stopOpacity="0.45"
              />
              <stop offset="100%" stopColor="var(--color-background)" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Sky Dome */}
          <rect width="420" height="200" fill="url(#cd-sky)" />

          {/* Subtle starfield at night */}
          {world.isNight && (
            <g fill="var(--color-foreground)" fillOpacity="0.45">
              <circle cx="52" cy="32" r="1.3" />
              <circle cx="96" cy="54" r="1" />
              <circle cx="152" cy="26" r="1.5" />
              <circle cx="268" cy="34" r="1.2" />
              <circle cx="328" cy="24" r="1.4" />
              <circle cx="372" cy="52" r="1" />
              <circle cx="204" cy="48" r="1" />
            </g>
          )}

          {/* Orbital dashed arc */}
          <path
            d="M 65 130 A 145 86 0 0 1 355 130"
            fill="none"
            stroke="var(--color-border)"
            strokeOpacity="0.32"
            strokeDasharray="4 6"
            strokeWidth="1.25"
          />

          {/* Sun / Moon celestial body */}
          <circle cx={celestialX} cy={celestialY} r="32" fill="url(#cd-orb-glow)" />
          <rect
            x={celestialX - 9}
            y={celestialY - 9}
            width="18"
            height="18"
            rx="3"
            fill={world.isNight ? 'var(--color-info)' : 'var(--color-warning)'}
          />

          {/* Weather animation */}
          {(world.raining || world.thundering) && (
            <g stroke="var(--color-info)" strokeWidth="1.5" strokeLinecap="round" opacity="0.65">
              {[58, 108, 158, 210, 260, 312, 360].map((x, idx) => (
                <line
                  key={x}
                  x1={x}
                  y1={20 + (idx % 3) * 12}
                  x2={x - 8}
                  y2={42 + (idx % 3) * 12}
                  className="animate-cd-rain"
                  style={{ animationDelay: `${idx * 180}ms` }}
                />
              ))}
            </g>
          )}

          {/* Isometric layered voxel terrain island */}
          <g transform="translate(210, 146)">
            {/* Base dark obsidian shadow */}
            <polygon
              points="0,42 -128,-8 0,-50 128,-8"
              fill="var(--color-well)"
              opacity="0.7"
            />
            {/* Stone lower stratum */}
            <polygon
              points="-110,-6 0,34 110,-6 110,-22 0,18 -110,-22"
              fill="var(--color-primary)"
              stroke="var(--color-border)"
              strokeOpacity="0.4"
              strokeWidth="1"
            />
            {/* Top grass/emerald plateau */}
            <polygon
              points="0,-54 110,-22 0,18 -110,-22"
              fill="var(--color-card)"
              stroke="var(--color-accent)"
              strokeOpacity="0.45"
              strokeWidth="1.2"
            />
            {/* Isometric grid lines on terrain */}
            <line x1="-55" y1="-38" x2="55" y2="-2" stroke="var(--color-border)" strokeOpacity="0.22" />
            <line x1="55" y1="-38" x2="-55" y2="-2" stroke="var(--color-border)" strokeOpacity="0.22" />

            {/* Spawn beacon monolith */}
            <polygon
              points="0,-32 14,-25 0,-18 -14,-25"
              fill="var(--color-accent)"
            />
            <polygon
              points="-14,-25 0,-18 0,-4 -14,-11"
              fill="var(--color-accent-hover)"
              fillOpacity="0.8"
            />
            <polygon
              points="14,-25 0,-18 0,-4 14,-11"
              fill="var(--color-accent-bright)"
              fillOpacity="0.6"
            />
            {/* Vertical beacon beam */}
            <line
              x1="0"
              y1="-32"
              x2="0"
              y2="-96"
              stroke="var(--color-accent)"
              strokeWidth="2"
              strokeOpacity="0.55"
              strokeDasharray="3 4"
            />
          </g>
        </svg>
      </div>

      {/* Clean spacious metadata strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-2xl bg-well/70 border border-border/30 p-4 space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-muted-foreground">
            {world.isNight ? (
              <MoonStars className="h-4 w-4 text-info" weight="duotone" aria-hidden="true" />
            ) : (
              <SunHorizon className="h-4 w-4 text-warning" weight="duotone" aria-hidden="true" />
            )}
            <span>World Clock</span>
          </div>
          <p className="font-heading text-lg font-semibold text-foreground">
            Day {world.day} · {formatMcClock(world.timeOfDay)}
          </p>
        </div>

        <div className="rounded-2xl bg-well/70 border border-border/30 p-4 space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-muted-foreground">
            {world.thundering ? (
              <CloudLightning className="h-4 w-4 text-warning" weight="duotone" aria-hidden="true" />
            ) : (
              <CloudRain className="h-4 w-4 text-info" weight="duotone" aria-hidden="true" />
            )}
            <span>Weather</span>
          </div>
          <p className="font-heading text-lg font-semibold text-foreground">{weatherLabel}</p>
        </div>

        <div className="rounded-2xl bg-well/70 border border-border/30 p-4 space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-muted-foreground">
            <Compass className="h-4 w-4 text-accent" weight="duotone" aria-hidden="true" />
            <span>Spawn Point</span>
          </div>
          <p className="font-heading text-lg font-semibold text-foreground">
            {world.spawnX}, {world.spawnY}, {world.spawnZ}
          </p>
        </div>
      </div>
    </div>
  );
}
