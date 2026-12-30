# Aladeen — Launch Kit

Everything for the launch is built. What's left is **your** part: deploy the landing page, host one GIF, create the Product Hunt listing, swap a few placeholder URLs, then post (the day-of copy is all written). Repo stays **private**; the npm package is public; every CTA points to npm or the landing page. Zero budget — all organic.

## Assets (all ready, in this repo)

| Asset | Path | Where it goes |
|---|---|---|
| **Official cut** — 60s, clean (keyboard · ting · error UI sounds) | `demo/out/aladeen-demo.mp4` | Product Hunt gallery · landing page · YouTube · LinkedIn |
| **Social cut** — 60s, meme (FAAH on the drop + sourced trap beat) | `demo/out/aladeen-demo-faah.mp4` | X · the energetic share |
| **9:16 vertical** — TikTok/Reels/Shorts cut of the social edit | `demo/out/aladeen-demo-faah-vertical.mp4` | TikTok · Reels · YouTube Shorts |
| **Landing page** — single-file, deployable, on-brand | `demo/landing/index.html` | the public homepage all CTAs link to |
| **Product Hunt media** — full-demo WebP (8.95 MB, silent) + report GIF | `demo/launch/assets/aladeen-demo.webp` · `aladeen-report.gif` | Product Hunt gallery (autoplays muted) |
| **GIF + posters** | `demo/launch/assets/` | npm README · thumbnails · social previews |
| **Channel copy pack** | `demo/launch/copy-pack.md` | PH · Show HN · Reddit×4 · X · LinkedIn · newsletter · day-of checklist |
| **README hero** | `README.md` | the npm package page |

## Go-live steps (your ~30–60 min)

1. **Deploy the landing page.** Copy `demo/out/aladeen-demo.mp4` → `demo/landing/aladeen-demo.mp4` (it's git-ignored), then drag the `demo/landing/` folder onto **Netlify Drop** (or push to GitHub Pages). `poster.jpg` is already in the folder. Note the URL.
2. **Host the GIF.** Put `demo/launch/assets/aladeen-report.gif` on the landing domain (or any public host) for the npm README + social previews.
3. **Create the Product Hunt listing** (draft, don't publish): gallery = the official cut + the poster frames; tagline + maker first-comment from `copy-pack.md` §1.
4. **Swap placeholders:** `YOUR-LANDING-URL` in `README.md`, the PH link in `demo/landing/index.html`, and the `[link]` slots in `copy-pack.md`.
5. **(optional) Re-publish npm** to push the new README live: `npm version patch && npm publish`.

## Launch day

Follow **`copy-pack.md` §7** — the ordered checklist. Sequence: **Product Hunt 00:01 PT → Show HN (AM) → X thread → Reddit (staggered) → agent-CLI communities → newsletters.** Native copy for each is in the pack. Be present to reply for the first few hours everywhere.

## Channel → asset map

- **Product Hunt** — official cut + poster · copy §1
- **Show HN** — landing-page link · copy §2
- **Reddit ×4** (r/ChatGPTCoding, r/ClaudeAI, r/LocalLLaMA, r/SideProject) — official cut · copy §3
- **X** — faah cut + the thread · copy §4
- **TikTok / Reels / Shorts** — the 9:16 vertical · copy §4 meme line
- **LinkedIn** — official cut · copy §5
- **Newsletters** (TLDR / Ben's Bites / Console.dev) — pitch §6
- **Tier-0 bullseye** — the Claude Code / Codex / Gemini / opencode communities (highest fit)

## Rebuild any asset

- Videos: `demo/remotion` → `npx remotion render <AladeenDemo|AladeenDemoClean|AladeenDemoVertical> ../out/<name>.mp4` (audio bed via `demo/remotion/scripts/build-audio.ps1`).
- GIF/posters: re-extract from the cuts with ffmpeg (see `demo/launch/assets/`).

Full go-to-market strategy: `~/.claude/projects/N--Aladeen/memory/project_release_plan.md`.
