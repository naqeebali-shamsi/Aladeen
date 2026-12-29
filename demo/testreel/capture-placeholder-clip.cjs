// One-off: record a SHORT placeholder dashboard clip (webm) for Remotion's
// <OffthreadVideo src="dashboard.mp4">. The orchestrator/TestReel will later
// drop in the real, longer dashboard.mp4 and re-render; this just lets the
// Remotion project render today. Output is webm (Playwright native); we then
// remux to dashboard.mp4 via Remotion's bundled ffmpeg in a separate step.
//   node capture-placeholder-clip.cjs
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const OUT_DIR = path.resolve(__dirname, '..', 'remotion', 'public');
const TMP_DIR = path.resolve(__dirname, '.placeholder-rec');
const URL = 'http://127.0.0.1:4173';

(async () => {
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    recordVideo: { dir: TMP_DIR, size: { width: 1920, height: 1080 } },
  });
  const page = await context.newPage();
  await page.goto(URL, { waitUntil: 'networkidle', timeout: 30000 });

  // Dismiss QUICK-START dialog.
  try {
    await page.waitForSelector('[role=dialog]', { timeout: 4000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role=dialog]', { state: 'hidden', timeout: 4000 });
  } catch (_) {}

  // Sit on BRIDGE (money shot) a beat.
  try { await (await page.$('button[data-chan="bridge"]'))?.click(); } catch (_) {}
  await page.waitForTimeout(2200);

  // Click a fingerprint row → remedy fills the interface pane.
  try {
    const row = await page.$('.fprow');
    if (row) { await row.click(); await page.waitForTimeout(1800); }
  } catch (_) {}

  // Glance at PATTERNS, then back.
  try { await (await page.$('button[data-chan="patterns"]'))?.click(); await page.waitForTimeout(1600); } catch (_) {}
  try { await (await page.$('button[data-chan="bridge"]'))?.click(); await page.waitForTimeout(1200); } catch (_) {}

  // Closing the context finalizes the video file.
  await context.close();
  await browser.close();

  // Find the produced webm and move it to public/dashboard-placeholder.webm
  const files = fs.readdirSync(TMP_DIR).filter((f) => f.endsWith('.webm'));
  if (!files.length) { console.error('no webm produced'); process.exit(1); }
  const src = path.join(TMP_DIR, files[0]);
  const dst = path.join(OUT_DIR, 'dashboard-placeholder.webm');
  fs.copyFileSync(src, dst);
  console.log('wrote', dst, fs.statSync(dst).size, 'bytes');
})().catch((e) => {
  console.error('record failed:', e.message);
  process.exit(1);
});
