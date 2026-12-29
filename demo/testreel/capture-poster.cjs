// One-off: capture a poster frame of the live dashboard for the Remotion
// dashboard.mp4 placeholder + <Img> fallback. Run from demo/testreel.
//   node capture-poster.cjs
// Requires the dashboard server live on http://127.0.0.1:4173.
const { chromium } = require('playwright');
const path = require('path');

const OUT_DIR = path.resolve(__dirname, '..', 'remotion', 'public');
const URL = 'http://127.0.0.1:4173';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
  });
  await page.goto(URL, { waitUntil: 'networkidle', timeout: 30000 });

  // Dismiss the QUICK-START dialog (auto-opens on load) per dashboard-notes.md.
  try {
    await page.waitForSelector('[role=dialog]', { timeout: 4000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role=dialog]', { state: 'hidden', timeout: 4000 });
  } catch (_) {
    // dialog may already be gone — fine.
  }

  // Make sure we are on BRIDGE (the money shot with the PRIORITY ONE banner).
  try {
    const bridge = await page.$('button[data-chan="bridge"]');
    if (bridge) {
      await bridge.click();
    }
  } catch (_) {}

  // Let the boot/animations settle.
  await page.waitForTimeout(2500);

  const out = path.join(OUT_DIR, 'dashboard-poster.png');
  await page.screenshot({ path: out, clip: { x: 0, y: 0, width: 1920, height: 1080 } });
  console.log('wrote', out);

  await browser.close();
})().catch((e) => {
  console.error('capture failed:', e.message);
  process.exit(1);
});
