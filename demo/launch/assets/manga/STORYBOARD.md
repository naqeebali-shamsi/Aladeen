# Aladeen gallery — manga storyboard ("The Recurring Ghost")

Captured live from the dashboard on **263 sessions** (refreshed 2026-06-17). Arc:
**unease → alarm → realization → investigation → reveal → calm.** Every number is real.

## How to use
Feed each source frame + its prompt + the shared STYLE HEADER to your image editor
(Nano Banana / Flux / etc.). **Generate panel 1 first, then use that developer character as a
reference image for panels 2-6** so the protagonist stays consistent (manga needs that).

### STYLE HEADER (prepend to every prompt)
> Manga panel. High-contrast black-and-grey with screentone/halftone shading and a single amber
> (#FFB000) plus danger-red (#CC0000) accent, nothing else colored. Bold sumi-e linework, dramatic
> cinematic angle, clean gutters. Render the on-screen terminal/dashboard UI as a glowing in-world
> "screen," keeping its real text legible. Recurring character: a lone hoodie-wearing developer at a
> dark desk, face lit by the monitor. Add a manga caption box with the line, and SFX text where noted.

---

## Panel 1 — ESTABLISHING  ·  source: `panel-1-establishing.png`
Caption: **"263 runs. Four different agents. One of them keeps screaming."**
> Wide establishing shot. The developer (small, back to us) faces a towering wall-screen showing the
> ALADEEN dashboard, a glowing red ANOMALY reticle at its center like a watching eye. Vast dark room,
> one amber glow. Mood: quiet dread, the calm before.

## Panel 2 — ALARM  ·  source: `panel-2-alarm.png`
Caption: **"One error. 2,267 times. In a single run. It never even told me."**
> Impact panel. Extreme focus on the red PRIORITY ONE banner; the number "2,267" explodes off the
> panel with radiating speed-lines and a halftone burst. Inset reaction shot, top-right: the
> developer's wide sleepless eyes reflecting red. SFX text: 「PRIORITY ONE」 plus a heartbeat ドクン.
> Keep "worktree_collision 4.2k across 2 sessions" legible.

## Panel 3 — REALIZATION  ·  source: crop the ERROR CLASS panel from `bridge-full-source.png`
Caption: **"On a log scale, one failure dwarfs all the rest. Not bad luck. A shape."**
> Low angle, looking up. The ERROR CLASS log-scale bars become towering black monoliths against an
> amber sky; the "worktree_collision 4.2k" bar is a colossus dwarfing tool_error, parse_error,
> timeout, auth. The tiny developer stands at its base, dwarfed. Keep the class labels + 4.2k legible.

## Panel 4 — INVESTIGATION  ·  source: `panel-4-investigation.png`
Caption: **"So I asked the machine what it had seen."**
> Over-the-shoulder. The developer's hand reaches toward a glowing fingerprint row in the PATTERNS
> list. Focus-pull: the targeted row sharp and amber, the rest blurred with motion lines. Determined
> half-face. Subtle SFX ピッ (select).

## Panel 5 — THE REVEAL  ·  source: `panel-5-reveal-card.png` (use its card aesthetic, real text below)
Caption: **"It knew. It pointed at the exact fix. Say the word, it runs it in a sandbox."**
> The turn. A remedy card blazes with a "KNOWN FIX" badge in a beam of amber light; the developer
> leans in, relief breaking across their face, screen-light on their glasses. Radiant vs the dark
> earlier panels. SFX: a soft カチッ (lock-in). Make this card text legible (real KNOWN-FIX content):
>   KNOWN FIX — worktree_collision: a git worktree without its deps.
>   Fix: install deps in the worktree (bootstrap-deps, implement-feature.ts:88-99).
>   Read-only by default, or `--apply` to run it in an isolated worktree.
> NOTE: the captured card shows a NONE-tier example; restyle it to the KNOWN-FIX text above. Honest.

## Panel 6 — RESOLUTION / CTA  ·  source: footer + install (crop bottom of `bridge-full-source.png`)
Caption: **"Local. Read-only by default. Nothing runs without you."**
> Calm after the storm. Dashboard steady, the ANOMALY reticle now quiet amber (not red). The
> developer leans back, exhales, faint smile, room warm amber, no red anywhere. Foreground: a clean
> terminal line `npm i -g aladeen` and small trust chips `100% LOCAL · 127.0.0.1`. Quiet confidence.

---

## Honest notes
- **Numbers drift:** gallery is on 263 sessions; the deployed video/landing still say 199. Align later.
- **Panels 3 & 6** are crops from `bridge-full-source.png` (no dedicated close-up captured yet; can grab clean ones on request).
- **Panel 5**: the dashboard's clickable patterns are all *completed* shapes (NONE-tier remedies). The real KNOWN-FIX is the worktree_collision content above (from the CLI/playbook) — styled into the panel, not faked from a "none" card.
