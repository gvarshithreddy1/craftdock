# Brand Guidelines v1.0 — CraftDock

> Last updated: 2026-12-26
> Status: Active

## Quick Reference

| Element | Value |
|---------|-------|
| Primary Surface | #1E293B |
| Accent / Run Green | #22C55E |
| Canvas Background | #0F172A |
| Display / Technical Font | JetBrains Mono |
| Body Font | IBM Plex Sans |
| Icon Library | Phosphor Icons (`@phosphor-icons/react`) |
| Spacing Philosophy | Spacious (Density 2/10 — 24px to 96px rhythm) |
| Voice | Crisp, Technical, Welcoming, Reliable |

---

## 1. Color Palette

### Primary & Accent Colors

| Name | Hex | RGB | Usage |
|------|-----|-----|-------|
| Run Emerald | #22C55E | rgb(34,197,94) | Primary CTAs, live online indicators, AutoModpack active states |
| Emerald Hover | #16A34A | rgb(22,163,74) | Hover/pressed primary button states |
| Emerald Glow | #4ADE80 | rgb(74,222,128) | Highlight strokes, subtle telemetry peaks |
| Obsidian Primary | #1E293B | rgb(30,41,59) | Secondary surfaces, elevated controls |
| Slate Secondary | #334155 | rgb(51,65,85) | Borders, hover fills, secondary buttons |

### Neutral OLED Dark Palette

| Name | Hex | RGB | Usage |
|------|-----|-----|-------|
| Canvas Background | #0F172A | rgb(15,23,42) | Root application background |
| Deep Well | #0B1120 | rgb(11,17,32) | Terminal console, code editor wells |
| Elevated Card | #1B2336 | rgb(27,35,54) | Primary card containers, drawers, modals |
| Muted Surface | #272F42 | rgb(39,47,66) | Nested panels, subtle badges, input surfaces |
| Foreground Ink | #F8FAFC | rgb(248,250,252) | Primary headings and body copy |
| Muted Foreground | #94A3B8 | rgb(148,163,184) | Secondary labels, metadata, timestamps |
| Structural Border | #475569 | rgb(71,85,105) | Hairline dividers, focusable outlines |

### Semantic Colors

| State | Hex | Usage |
|-------|-----|-------|
| Success / Online | #22C55E | Server running, synced mods, verified fingerprint |
| Warning / Pending | #F59E0B | Restart needed, starting state, client-only warnings |
| Destructive / Offline | #EF4444 | Stop/delete actions, rejected connections, errors |
| Info / Network | #38BDF8 | Loader badges, network throughput, telemetry |

### Accessibility

- Foreground (`#F8FAFC`) on Canvas (`#0F172A`): 17.4:1 contrast ratio (AAA)
- Foreground (`#F8FAFC`) on Card (`#1B2336`): 14.1:1 contrast ratio (AAA)
- Muted Foreground (`#94A3B8`) on Card (`#1B2336`): 5.7:1 contrast ratio (AA+)
- Dark Ink (`#0F172A`) on Run Emerald (`#22C55E`): 9.5:1 contrast ratio (AAA)
- All interactive controls feature high-contrast `:focus-visible` rings (`#F8FAFC` / `#22C55E`) and minimum 44px touch targets.

---

## 2. Typography

### Font Stack

```css
--font-heading: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;
--font-body: 'IBM Plex Sans', system-ui, -apple-system, sans-serif;
--font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;
```

### Type Scale

| Element | Size (Desktop) | Size (Mobile) | Weight | Line Height |
|---------|----------------|---------------|--------|-------------|
| Display | 56px | 36px | 700 | 1.1 |
| H1 | 40px | 30px | 700 | 1.15 |
| H2 | 28px | 24px | 600 | 1.25 |
| H3 | 22px | 18px | 600 | 1.3 |
| Body Large | 18px | 16px | 400 | 1.65 |
| Body | 16px | 15px | 400 | 1.6 |
| Small | 14px | 14px | 500 | 1.5 |
| Caption / Mono | 12px | 12px | 500 | 1.4 |

---

## 3. Logo Usage

CraftDock uses a custom geometric isometric cube-dock vector mark (`CraftDockLogo`) composed of interlocking obsidian facets and a luminous emerald core (`#22C55E`).

- Minimum clear space equals the height of the icon mark.
- Never place on low-contrast backgrounds or add drop-shadow clutter.
- Never replace structural UI icons with emojis.

---

## 4. Voice & Tone

| Trait | We Are | We Are Not |
|-------|--------|------------|
| Crisp | Direct, scannable, telemetry-first | Cluttered or overly verbose |
| Technical | Honest about loaders, ports, and sync state | Jargon-heavy without explanation |
| Welcoming | Effortless for friends joining via `/join/:id` | Intimidating for non-technical players |
| Reliable | Calm error recovery, automatic safety snapshots | Alarmist or ambiguous |

---

## 5. Spatial & Motion Philosophy

- **Generous Whitespace (Density 2/10):** Every primary card uses `28px–40px` internal padding (`--space-md` to `--space-lg`), section gaps use `48px–64px` (`--space-xl` to `--space-2xl`), and hero areas breathe with `64px–96px` vertical rhythm (`--space-2xl` to `--space-3xl`).
- **Complex Purposeful Motion (Motion 8/10):** Orchestrated GSAP stagger entrances, tactile card reveals, subtle ambient telemetry pulses, and animated world day/night dioramas — all gated behind `prefers-reduced-motion: reduce`.

---

## 6. AI Illustration Direction

### Base Prompt Template

```
Minimalist editorial isometric 3D architectural illustration on a solid deep midnight obsidian slate background (#0F172A), sleek matte dark graphite voxel blocks (#1B2336, #1E293B, #334155), crisp glowing emerald green (#22C55E) energy conduits and subtle sky cyan (#38BDF8) telemetry highlights, generous negative space, ultra-clean studio lighting, zero text, zero letters, zero watermarks.
```
