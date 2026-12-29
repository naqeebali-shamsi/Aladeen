from pathlib import Path

from PIL import Image, ImageDraw
import os

OUT = str(Path(__file__).parent / "launch")
AMBER = (255, 176, 0, 255)   # --primary #FFB000
DARK  = (10, 7, 0, 255)      # --bg #0A0700

def draw(size, fullbleed=False):
    S = 8                     # supersample for smooth (non-AA) line edges
    W = size * S
    img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    sc = W / 32.0
    if fullbleed:             # apple-touch: Apple applies its own rounded mask
        d.rectangle([0, 0, W, W], fill=AMBER)
    else:
        r = round(W * 0.1875)
        try:
            d.rounded_rectangle([0, 0, W - 1, W - 1], radius=r, fill=AMBER)
        except Exception:
            d.rectangle([0, 0, W, W], fill=AMBER)
    sw = max(2, round(3.4 * sc))
    P = lambda x, y: (x * sc, y * sc)
    # bold "A": two legs (peak) + crossbar, dark knockout
    d.line([P(8.5, 25), P(16, 7), P(23.5, 25)], fill=DARK, width=sw, joint='curve')
    d.line([P(11, 19), P(21, 19)], fill=DARK, width=sw)
    rr = sw / 2.0             # rounded caps at the open ends
    for (x, y) in [P(8.5, 25), P(23.5, 25), P(11, 19), P(21, 19)]:
        d.ellipse([x - rr, y - rr, x + rr, y + rr], fill=DARK)
    return img.resize((size, size), Image.LANCZOS)

draw(16).save(os.path.join(OUT, "favicon-16x16.png"))
draw(32).save(os.path.join(OUT, "favicon-32x32.png"))
draw(180, fullbleed=True).save(os.path.join(OUT, "apple-touch-icon.png"))
draw(64).save(os.path.join(OUT, "favicon.ico"), format='ICO',
              sizes=[(16, 16), (32, 32), (48, 48)])

svg = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">
  <rect width="32" height="32" rx="6" fill="#FFB000"/>
  <g fill="none" stroke="#0A0700" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">
    <polyline points="8.5,25 16,7 23.5,25"/>
    <line x1="11" y1="19" x2="21" y2="19"/>
  </g>
</svg>
'''
with open(os.path.join(OUT, "favicon.svg"), "w", encoding="utf-8") as f:
    f.write(svg)

print("generated:", sorted(f for f in os.listdir(OUT)
                            if f.startswith(("favicon", "apple"))))
