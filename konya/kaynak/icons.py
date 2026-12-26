#!/usr/bin/env python3
"""GTA-style Konya PWA icons matching the Isparta arrow mark."""
from PIL import Image, ImageDraw
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent
COLORS = ["#e8a33d", "#4fa3e0", "#c2593f", "#9b6bd6", "#5fbf6f", "#e0607e"]


def make(size):
    im = Image.new("RGB", (size, size), "#14171b")
    d = ImageDraw.Draw(im, "RGBA")
    # stylized Konya zones
    d.polygon([(0, 0), (size * 0.48, 0), (size * 0.42, size * 0.46), (0, size * 0.38)], fill=(232, 163, 61, 210))
    d.polygon([(size * 0.48, 0), (size, 0), (size, size * 0.42), (size * 0.52, size * 0.50)], fill=(79, 163, 224, 210))
    d.polygon([(0, size * 0.38), (size * 0.42, size * 0.46), (size * 0.38, size), (0, size)], fill=(194, 89, 63, 210))
    d.polygon([(size * 0.52, size * 0.50), (size, size * 0.42), (size, size), (size * 0.46, size)], fill=(155, 107, 214, 210))
    d.line([(size * 0.08, size * 0.22), (size * 0.92, size * 0.70)], fill=(220, 220, 220, 230), width=max(3, size // 28))
    d.line([(size * 0.18, size * 0.88), (size * 0.78, size * 0.18)], fill=(200, 200, 200, 220), width=max(2, size // 36))
    # player arrow
    cx, cy = size * 0.50, size * 0.50
    s = size / 192
    arrow = [(cx, cy - 46 * s), (cx + 32 * s, cy + 38 * s), (cx, cy + 20 * s), (cx - 32 * s, cy + 38 * s)]
    d.polygon(arrow, fill="#111111")
    inner = [(cx, cy - 38 * s), (cx + 24 * s, cy + 30 * s), (cx, cy + 14 * s), (cx - 24 * s, cy + 30 * s)]
    d.polygon(inner, fill="#ffffff")
    return im


for name, size in [("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)]:
    make(size).save(OUT / name, "PNG")
    print("wrote", name)
