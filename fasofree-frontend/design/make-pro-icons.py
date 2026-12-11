"""Produit les icones PWA Pro (fond marine + badge Pro) a partir du colis Koliwa."""
import os
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

# Reutilise la pipeline du client
CLIENT_ROOT = Path(__file__).resolve().parents[2] / "fasofree-frontend-client"
os.chdir(CLIENT_ROOT)  # build_logo utilise des chemins relatifs
CLIENT_DESIGN = CLIENT_ROOT / "design"
sys.path.insert(0, str(CLIENT_DESIGN))
import build_logo as bl  # noqa: E402

PUB = Path(__file__).resolve().parents[1] / "public"
MARINE = (0x1E, 0x3A, 0x5F)
MARINE_DARK = (0x14, 0x2A, 0x47)
CREAM = (0xFF, 0xF1, 0xDD)
WHITE = (0xFF, 0xFF, 0xFF)


def art(size=1024):
    return bl.build("mixte", size=size)


def rounded_bg(size, radius_ratio=0.22, color=MARINE):
    base = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(base)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=round(size * radius_ratio), fill=color)
    return base


def square(img, size, ratio):
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    w = round(size * ratio)
    h = round(img.height * w / img.width)
    resized = img.resize((w, h), Image.LANCZOS)
    canvas.paste(resized, ((size - w) // 2, (size - h) // 2), resized)
    return canvas


def draw_badge(canvas, size, text="Pro"):
    """Badge blanc arrondi en bas a droite avec texte marine."""
    pad = round(size * 0.06)
    badge_w = round(size * 0.34)
    badge_h = round(size * 0.16)
    x1 = size - badge_w - pad
    y1 = size - badge_h - pad
    x2 = size - pad
    y2 = size - pad
    d = ImageDraw.Draw(canvas)
    d.rounded_rectangle([x1, y1, x2, y2], radius=round(badge_h * 0.45), fill=WHITE)
    # police
    font_size = round(badge_h * 0.72)
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/arialbd.ttf", font_size)
    except Exception:
        font = ImageFont.load_default()
    bbox = d.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = x1 + (badge_w - tw) // 2 - bbox[0]
    ty = y1 + (badge_h - th) // 2 - bbox[1]
    d.text((tx, ty), text, font=font, fill=MARINE)
    return canvas


def icon_with_badge(size, mark_ratio=0.62):
    mix = art(1024)
    base = rounded_bg(size, 0.22, MARINE)
    mark = square(mix, size, mark_ratio)
    base.paste(mark, (0, 0), mark)
    draw_badge(base, size)
    return base


def maskable_icon(size, mark_ratio=0.52):
    base = Image.new("RGBA", (size, size), MARINE)
    mix = art(1024)
    mark = square(mix, size, mark_ratio)
    base.paste(mark, (0, 0), mark)
    # pas de badge sur maskable (zone safe)
    return base


def bare_icon(size, mark_ratio=0.98):
    mix = art(1024)
    return square(mix, size, mark_ratio)


def svg_favicon(img, px=128):
    small = square(img, px, 0.98).resize((px, px), Image.LANCZOS)
    buf = __import__("io").BytesIO()
    small.save(buf, "PNG", optimize=True)
    import base64
    b64 = base64.b64encode(buf.getvalue()).decode()
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
        f'<image x="0" y="0" width="64" height="64" href="data:image/png;base64,{b64}"/>'
        "</svg>\n"
    )
    (PUB / "favicon.svg").write_text(svg, encoding="utf-8")


if __name__ == "__main__":
    mix = art(1024)

    # icones PWA Pro
    icon_with_badge(512).save(PUB / "icon-512.png", optimize=True)
    icon_with_badge(192).save(PUB / "icon-192.png", optimize=True)
    maskable_icon(512).save(PUB / "icon-512-maskable.png", optimize=True)
    icon_with_badge(180, 0.62).save(PUB / "apple-touch-icon.png", optimize=True)

    bare_icon(32).save(PUB / "favicon-32.png", optimize=True)
    bare_icon(16).save(PUB / "favicon-16.png", optimize=True)

    ico = [bare_icon(s) for s in (16, 32, 48)]
    ico[0].save(PUB / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])

    svg_favicon(mix, 128)
    print("ok Pro icons")
