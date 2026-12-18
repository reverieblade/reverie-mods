"""Builds the trace ore icons in client/assets: one of CCP's own ore or ice icons for each trace
ore, recoloured by mapping its brightness onto a ramp in the colour of the material the ore
holds. The rock ores take asteroid ore pictures and the four living materials take ice.

    python tools/buildIcons.py "<EVE client folder>" "<SDE jsonl folder>" [--sheet <preview png>]

The client folder is the one holding tq and ResFiles. The icon IDs and sheets the icons replace
are in defs/catalog.js (ICONS); the keys here must match it. Needs Pillow.
"""
import argparse
import json
import os

from PIL import Image, ImageEnhance

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "client", "assets")

# key: (the CCP icon to start from, shadow, body, highlight)
ORES = {
    "siderite": (1356, (34, 20, 10), (150, 96, 54), (236, 196, 150)),       # Scordite, rust brown
    "galena": (1273, (16, 18, 24), (112, 120, 136), (226, 232, 242)),       # Bistot, lead grey
    "calaverite": (1277, (36, 28, 8), (196, 164, 76), (255, 242, 190)),     # Arkonor, pale brass
    "rhyolite": (1271, (40, 18, 18), (182, 112, 100), (248, 210, 196)),     # Omber, rose grey
    "tridymite": (230, (24, 30, 40), (170, 190, 210), (250, 252, 255)),     # Plagioclase, clear silica
    "mirabilite": (231, (10, 32, 38), (104, 184, 192), (226, 250, 250)),    # Pyroxeres, pale aqua
    "halite": (1279, (40, 20, 26), (214, 150, 164), (255, 232, 236)),       # Jaspet, salt pink
    "anthracite": (1275, (6, 6, 8), (52, 54, 62), (196, 202, 214)),         # Dark Ochre, glossy black
    "fulgurite": (1282, (22, 10, 40), (132, 86, 214), (236, 220, 255)),     # Hemorphite, violet
    "cleveite": (1377, (14, 20, 8), (100, 128, 56), (214, 236, 160)),       # Gneiss, pitch green
    "nitratine": (1269, (36, 32, 10), (206, 194, 112), (255, 252, 214)),    # Hedbergite, pale yellow
    "cryoconite": (2557, (24, 16, 8), (138, 104, 64), (236, 220, 190)),     # Dark Glitter, dusty amber
    "frazil": (2556, (6, 30, 30), (96, 200, 186), (226, 255, 248)),         # Clear Icicle, sea green
    "firn": (2561, (10, 28, 8), (98, 170, 72), (220, 248, 196)),            # White Glaze, algal green
    "permafrost": (2558, (30, 14, 10), (140, 86, 66), (234, 206, 190)),     # Gelidus, frozen earth
}

# The compound trace ores hold a mix, so their icons are drawn in two colours. The parts of CCP's
# icon that CCP coloured (veins, crystals, glints) take the accent ramp, and the grey rock around
# them takes the body ramp, so each icon keeps the look of the ore it was drawn from.
# key: (the CCP icon to start from, body ramp, accent ramp, how much of the brightest grey rock
# also takes the accent, for icons CCP drew with little colour of their own)
COMPOUNDS = {
    "magnetite": (24136, ((10, 12, 18), (62, 72, 96), (190, 200, 222)), ((30, 34, 42), (168, 176, 190), (248, 250, 255)), 0.5),     # Talassonite, gunmetal with steel
    "sphalerite": (1274, ((40, 20, 4), (190, 118, 38), (255, 226, 150)), ((50, 8, 2), (196, 56, 26), (255, 186, 150)), 0.0),       # Spodumain, honey with ruby
    "kimberlite": (2102, ((14, 20, 18), (84, 104, 92), (200, 214, 204)), ((60, 70, 80), (220, 236, 246), (255, 255, 255)), 0.0),    # Mercoxit, blue ground with diamond
    "pitchblende": (24144, ((4, 6, 2), (44, 50, 30), (150, 160, 120)), ((20, 40, 0), (170, 230, 40), (240, 255, 190)), 0.6),         # Rakovene, pitch with a green glow
    "ilmenite": (232, ((22, 12, 16), (96, 70, 82), (216, 196, 206)), ((30, 36, 48), (150, 170, 200), (235, 242, 255)), 0.5),        # Veldspar, plum black with titanium
    "wolframite": (1272, ((10, 10, 12), (58, 58, 64), (170, 170, 180)), ((50, 30, 6), (204, 150, 56), (255, 230, 170)), 0.0),       # Crokite, gunmetal with bronze
    "erythrite": (1270, ((40, 6, 22), (186, 58, 116), (255, 200, 230)), ((6, 14, 50), (64, 96, 214), (200, 215, 255)), 0.0),        # Kernite, cobalt bloom with cobalt
    "columbite": (24143, ((6, 6, 16), (60, 58, 120), (190, 196, 250)), ((0, 30, 40), (60, 180, 200), (210, 250, 255)), 0.6),        # Bezdnacine, indigo with a teal sheen
    "pegmatite": (21794, ((48, 30, 22), (222, 172, 134), (255, 242, 228)), ((8, 8, 10), (62, 62, 72), (180, 180, 192)), 0.0),       # R16 moon ore, feldspar with tourmaline
    "carnallite": (21793, ((50, 14, 6), (214, 90, 42), (255, 208, 170)), ((60, 52, 48), (232, 222, 214), (255, 255, 255)), 0.0),    # R8 moon ore, red salt with white
    "asphaltite": (21795, ((8, 6, 4), (64, 48, 34), (196, 170, 136)), ((40, 24, 8), (164, 112, 50), (240, 210, 160)), 0.0),         # R32 moon ore, tar with a bronze sheen
    "salammoniac": (21792, ((44, 40, 6), (214, 204, 72), (255, 255, 214)), ((60, 60, 50), (236, 236, 222), (255, 255, 255)), 0.0),  # R4 moon ore, sulphur with white crust
    "chalcedony": (1279, ((24, 26, 48), (148, 158, 218), (240, 242, 255)), ((60, 46, 60), (228, 204, 228), (255, 250, 255)), 0.0),  # Jaspet, blue agate with milk
    "ikaite": (2555, ((30, 40, 50), (178, 204, 220), (255, 255, 255)), ((20, 30, 10), (112, 142, 72), (220, 240, 190)), 0.3),       # Glacial Mass, chalk ice with algae
    "hydrohalite": (2559, ((4, 24, 40), (62, 150, 208), (220, 245, 255)), ((50, 20, 30), (220, 130, 160), (255, 225, 235)), 0.3),   # Glare Crust, brine ice with pink bloom
}


def read_jsonl(folder, name):
    with open(os.path.join(folder, name), encoding="utf8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def resource_index(client):
    index = {}
    with open(os.path.join(client, "tq", "resfileindex.txt"), encoding="utf8") as handle:
        for line in handle:
            parts = line.strip().split(",")
            if len(parts) >= 2:
                index[parts[0].lower()] = parts[1]
    return index


def load_resource(client, index, resource):
    relative = index.get(resource.lower())
    if not relative:
        raise SystemExit("The client has no " + resource)
    return Image.open(os.path.join(client, "ResFiles", relative)).convert("RGBA")


def recolour(art, shadow, body, highlight):
    """Maps the picture's brightness onto the three-colour ramp, keeping its alpha."""
    grey = ImageEnhance.Contrast(art.convert("L")).enhance(1.1)
    ramp = []
    for value in range(256):
        t = value / 255.0
        low, high, f = (shadow, body, t / 0.5) if t < 0.5 else (body, highlight, (t - 0.5) / 0.5)
        ramp.append(tuple(int(round(low[c] + (high[c] - low[c]) * f)) for c in range(3)))
    out = Image.new("RGBA", art.size)
    pixels = out.load()
    source = grey.load()
    alpha = art.getchannel("A").load()
    for y in range(art.size[1]):
        for x in range(art.size[0]):
            r, g, b = ramp[source[x, y]]
            pixels[x, y] = (r, g, b, alpha[x, y])
    return out


def ramp_colour(ramp, t):
    shadow, body, highlight = ramp
    low, high, f = (shadow, body, t / 0.5) if t < 0.5 else (body, highlight, (t - 0.5) / 0.5)
    return tuple(low[c] + (high[c] - low[c]) * f for c in range(3))


def smoothstep(low, high, value):
    t = max(0.0, min(1.0, (value - low) / (high - low)))
    return t * t * (3 - 2 * t)


def recolour_compound(art, body, accent, glint):
    """Grey rock takes the body ramp and CCP's coloured parts the accent ramp, both by brightness.
    glint gives the brightest grey rock some of the accent too, for icons with little colour."""
    grey = ImageEnhance.Contrast(art.convert("L")).enhance(1.1).load()
    source = art.load()
    out = Image.new("RGBA", art.size)
    pixels = out.load()
    for y in range(art.size[1]):
        for x in range(art.size[0]):
            r, g, b, a = source[x, y]
            top, bottom = max(r, g, b), min(r, g, b)
            saturation = (top - bottom) / float(top) if top else 0.0
            t = grey[x, y] / 255.0
            mask = max(smoothstep(0.18, 0.5, saturation) * smoothstep(0.08, 0.25, t), glint * smoothstep(0.62, 0.9, t))
            low = ramp_colour(body, t)
            high = ramp_colour(accent, t)
            pixels[x, y] = tuple(int(round(low[c] + (high[c] - low[c]) * mask)) for c in range(3)) + (a,)
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("client")
    parser.add_argument("sde")
    parser.add_argument("--sheet", help="also write every source and result side by side to this png")
    args = parser.parse_args()
    index = resource_index(args.client)
    icons = {row["_key"]: row.get("iconFile") for row in read_jsonl(args.sde, "icons.jsonl")}
    os.makedirs(OUT, exist_ok=True)
    pairs = []
    jobs = [(key, source, lambda art, ramp=(shadow, body, highlight): recolour(art, *ramp))
            for key, (source, shadow, body, highlight) in ORES.items()]
    jobs += [(key, source, lambda art, spec=(body, accent, glint): recolour_compound(art, *spec))
             for key, (source, body, accent, glint) in COMPOUNDS.items()]
    for key, source, paint in jobs:
        if not icons.get(source):
            raise SystemExit("No icon file for icon " + str(source))
        art = load_resource(args.client, index, icons[source])
        if art.size != (64, 64):
            art = art.resize((64, 64), Image.LANCZOS)
        icon = paint(art)
        path = os.path.join(OUT, "trace_" + key + ".png")
        icon.save(path)
        pairs.append((art, icon))
        print("wrote", os.path.relpath(path, os.path.join(HERE, "..")), "from icon", source)
    if args.sheet:
        sheet = Image.new("RGBA", (len(pairs) * 68, 136), (24, 26, 30, 255))
        for i, (art, icon) in enumerate(pairs):
            sheet.alpha_composite(art, (i * 68 + 2, 2))
            sheet.alpha_composite(icon, (i * 68 + 2, 70))
        sheet = sheet.resize((sheet.width * 2, sheet.height * 2), Image.NEAREST)
        sheet.save(args.sheet)
        print("wrote", args.sheet)


if __name__ == "__main__":
    main()
