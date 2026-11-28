"""Renders the extension icons (a black star on an IMDb-yellow rounded square)."""
import math
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "extension" / "icons"
SCALE = 1024


def star(cx, cy, outer, inner, points=5):
    pts = []
    for i in range(points * 2):
        r = outer if i % 2 == 0 else inner
        a = -math.pi / 2 + i * math.pi / points
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def render():
    img = Image.new("RGBA", (SCALE, SCALE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle((32, 32, SCALE - 32, SCALE - 32), radius=200, fill=(245, 197, 24, 255))
    draw.polygon(star(SCALE / 2, SCALE / 2 + 30, 390, 160), fill=(0, 0, 0, 255))
    return img


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    base = render()
    for size in (16, 32, 48, 128):
        base.resize((size, size), Image.LANCZOS).save(OUT / f"icon{size}.png")
        print("wrote", OUT / f"icon{size}.png")


if __name__ == "__main__":
    main()
