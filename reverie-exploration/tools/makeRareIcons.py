# Icons for the rarer kinds of survey data (server/lib/family.js: xenobiological, archaeological,
# anomaly, sleeper, conduit). Each is the same holo slate the six survey data icons use, drawn by
# the main repository's tools/ClientMods/make_survey_icons.py, in a colour and with a picture of
# its own.
#
#     python mods/reverie-exploration/tools/makeRareIcons.py [--sheet <preview png>]
#
# Writes client/assets/survey_<key>.png (64 px).
import argparse
import importlib.util
import math
import os

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, '..', 'client', 'assets')
SLATES = os.path.join(HERE, '..', '..', '..', 'tools', 'ClientMods', 'make_survey_icons.py')

KINDS = [
    ('xenobiological', (170, 240, 60)),
    ('archaeological', (225, 175, 95)),
    ('anomaly', (245, 245, 250)),
    ('sleeper', (70, 220, 210)),
    ('conduit', (255, 70, 55)),
]


def glyph(draw, key, c, width):
    """The picture on the slate, in flat slate coordinates, centred at (100, 132)."""
    cx, cy = 100, 132
    thin = max(3, width - 4)
    if key == 'xenobiological':
        # A shoot with two leaves.
        draw.line([(cx, cy + 62), (cx, cy - 20)], fill=c + (255,), width=width)
        for sign in (-1, 1):
            leaf = [(cx, cy + 14), (cx + sign * 26, cy - 22), (cx + sign * 58, cy - 44),
                    (cx + sign * 46, cy - 6), (cx + sign * 22, cy + 14)]
            draw.polygon(leaf, fill=c + (80,), outline=c + (255,), width=thin)
            draw.line([(cx, cy + 14), (cx + sign * 50, cy - 38)], fill=c + (255,), width=thin)
        draw.ellipse((cx - 13, cy - 46, cx + 13, cy - 20), fill=(255, 255, 255, 255))
    elif key == 'archaeological':
        # Two standing columns, a broken third and a fallen lintel.
        ground = cy + 60
        draw.line([(cx - 72, ground), (cx + 72, ground)], fill=c + (255,), width=width)
        for x, top in ((cx - 48, cy - 52), (cx, cy - 52), (cx + 48, cy + 4)):
            draw.rectangle((x - 12, top, x + 12, ground), fill=c + (80,), outline=c + (255,), width=thin)
        draw.rectangle((cx - 66, cy - 70, cx + 18, cy - 52), fill=c + (150,), outline=c + (255,), width=thin)
        draw.polygon([(cx + 30, cy - 26), (cx + 74, cy - 10), (cx + 70, cy + 4), (cx + 28, cy - 10)], fill=c + (150,), outline=c + (255,))
    elif key == 'anomaly':
        # A monolith, and what it sends out.
        draw.polygon([(cx - 16, cy + 62), (cx - 12, cy - 60), (cx + 12, cy - 60), (cx + 16, cy + 62)], fill=(255, 255, 255, 235), outline=c + (255,))
        for r, alpha in ((40, 230), (62, 150), (84, 90)):
            draw.arc((cx - r, cy - 10 - r * 0.8, cx + r, cy - 10 + r * 0.8), 200, 340, fill=c + (alpha,), width=thin)
            draw.arc((cx - r, cy - 10 - r * 0.8, cx + r, cy - 10 + r * 0.8), 20, 160, fill=c + (alpha,), width=thin)
    elif key == 'sleeper':
        # A hexagonal enclave seen from above, with its core.
        for r, fill, w in ((70, 60, width), (40, 0, thin)):
            pts = [(cx + math.cos(math.radians(60 * i + 30)) * r, cy + math.sin(math.radians(60 * i + 30)) * r) for i in range(6)]
            draw.polygon(pts, fill=c + (fill,), outline=c + (255,), width=w)
        for i in range(6):
            ang = math.radians(60 * i + 30)
            draw.line([(cx + math.cos(ang) * 40, cy + math.sin(ang) * 40), (cx + math.cos(ang) * 70, cy + math.sin(ang) * 70)], fill=c + (200,), width=thin)
        draw.ellipse((cx - 14, cy - 14, cx + 14, cy + 14), fill=(255, 255, 255, 255))
    elif key == 'conduit':
        # A downward triangle with a point of light at each corner.
        pts = [(cx - 70, cy - 50), (cx + 70, cy - 50), (cx, cy + 72)]
        draw.polygon(pts, fill=c + (60,), outline=c + (255,), width=width)
        inner = [(cx - 32, cy - 26), (cx + 32, cy - 26), (cx, cy + 30)]
        draw.polygon(inner, outline=c + (200,), width=thin)
        for x, y in pts:
            draw.ellipse((x - 12, y - 12, x + 12, y + 12), fill=(255, 255, 255, 255))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--sheet', default=None, help='also write a preview sheet here')
    args = parser.parse_args()
    spec = importlib.util.spec_from_file_location('make_survey_icons', SLATES)
    slates = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(slates)
    slates.glyph = glyph
    made = []
    for key, colour in KINDS:
        data = slates.data_slate(key, colour)
        out = os.path.normpath(os.path.join(ASSETS, 'survey_%s.png' % key))
        data.save(out)
        made.append(data)
        print(out)
    if args.sheet:
        cell = 192
        sheet = Image.new('RGBA', (cell * len(made), cell), (24, 26, 30, 255))
        for i, img in enumerate(made):
            big = img.resize((cell - 16, cell - 16), Image.LANCZOS)
            sheet.paste(big, (i * cell + 8, 8), big)
        sheet.save(args.sheet)
        print(args.sheet)


if __name__ == '__main__':
    main()
