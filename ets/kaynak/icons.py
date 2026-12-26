#!/usr/bin/env python3
"""GTA-style ETS discovery PWA icons."""
from PIL import Image, ImageDraw
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent


def make(size):
    im = Image.new("RGB", (size, size), "#14171b")
    d = ImageDraw.Draw(im, "RGBA")
    # fog tiles
    step = size / 6
    for i in range(6):
        for j in range(6):
            discovered = (i + j) % 3 != 0 and i + j > 3
            col = (232, 163, 61, 200) if discovered else (70, 74, 80, 180)
            x0, y0 = i * step + 2, j * step + 2
            d.rectangle([x0, y0, x0 + step - 4, y0 + step - 4], fill=col)
    # amber road
    d.line([(size * 0.08, size * 0.78), (size * 0.92, size * 0.28)], fill=(240, 180, 70, 240), width=max(4, size // 22))
    # player arrow
    cx, cy = size * 0.50, size * 0.52
    s = size / 192
    arrow = [(cx, cy - 46 * s), (cx + 32 * s, cy + 38 * s), (cx, cy + 20 * s), (cx - 32 * s, cy + 38 * s)]
    d.polygon(arrow, fill="#111111")
    inner = [(cx, cy - 38 * s), (cx + 24 * s, cy + 30 * s), (cx, cy + 14 * s), (cx - 24 * s, cy + 30 * s)]
    d.polygon(inner, fill="#ffffff")
    return im


for name, size in [("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)]:
    make(size).save(OUT / name, "PNG")
    print("wrote", name)
