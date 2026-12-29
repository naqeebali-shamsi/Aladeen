# ALADEEN landing page

Single-file, buildless static site. Drag-and-drop deployable.

## Files needed before deploy

| File | Where to get it |
|------|-----------------|
| `aladeen-demo.mp4` | Copy from `demo/out/aladeen-demo.mp4` (git-ignored; do not commit) |
| `poster.jpg` | A still frame from the video — export the first clear frame. Shown while video loads. Optional but recommended. |

Drop both files into `demo/landing/` alongside `index.html`. The HTML references them as relative paths (`./aladeen-demo.mp4`, `poster.jpg`).

## Deploy to Netlify (recommended — free tier, instant)

1. Open [app.netlify.com/drop](https://app.netlify.com/drop).
2. Drag the entire `demo/landing/` folder onto the browser drop zone.
3. Netlify assigns a `*.netlify.app` URL immediately.
4. To use a custom domain: go to Site settings → Domain management → Add custom domain.

No `netlify.toml` needed — single HTML file, no build step.

## Deploy to GitHub Pages

1. Ensure the repository is **public** (required for free GH Pages, and required for the Product Hunt CTA to link to a real page).
2. Copy `demo/landing/index.html` (+ the video + poster) to the root or a `docs/` folder on the branch you want to publish from.
3. In Settings → Pages, set Source to your branch / folder.
4. GitHub Pages serves `index.html` automatically.

Alternatively, push just the landing folder to a dedicated `gh-pages` branch.

## Notes

- The video is referenced as `./aladeen-demo.mp4` — it must be in the same folder as `index.html` at deploy time.
- The page renders fine without the video (shows a "drop the file here" notice).
- Fonts load from Google Fonts CDN. For a fully offline / CDN-free deploy, download Orbitron and IBM Plex Mono woff2 files and update the `<link>` tag to local paths.
- The Product Hunt link (`https://www.producthunt.com/posts/aladeen`) is a placeholder — update it with the real URL once the launch is scheduled.
