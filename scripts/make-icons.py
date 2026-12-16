#!/usr/bin/env python3
"""Rigenera le icone PNG di Good Dose (serve Pillow). Uso: python3 scripts/make-icons.py"""
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "icons"
PINK, WHITE = (255, 61, 139), (242, 242, 242)


def capsule(size, scale):
    S = size * 4  # supersampling
    im = Image.new("RGB", (S, S), (0, 0, 0))
    w, h, c = 150 / 512 * S * scale, 320 / 512 * S * scale, S / 2
    gap = 10 / 512 * S * scale
    shape = Image.new("L", (S, S), 0)
    ImageDraw.Draw(shape).rounded_rectangle([c - w / 2, c - h / 2, c + w / 2, c + h / 2], radius=w / 2, fill=255)
    top = Image.new("L", (S, S), 0)
    ImageDraw.Draw(top).rectangle([0, 0, S, c - gap / 2], fill=255)
    bottom = Image.new("L", (S, S), 0)
    ImageDraw.Draw(bottom).rectangle([0, c + gap / 2, S, S], fill=255)
    im.paste(PINK, mask=ImageChops.multiply(shape, top))
    im.paste(WHITE, mask=ImageChops.multiply(shape, bottom))
    return im.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    for name, size, scale in [
        ("icon-192.png", 192, 1), ("icon-512.png", 512, 1),
        ("maskable-192.png", 192, 0.78), ("maskable-512.png", 512, 0.78),
        ("apple-touch-icon.png", 180, 0.92),
    ]:
        capsule(size, scale).save(OUT / name)
    print("icone scritte in", OUT)
