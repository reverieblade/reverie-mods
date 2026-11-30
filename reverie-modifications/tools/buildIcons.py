"""Builds the schematic icons in client/assets: the client's own blueprint-original frame
(res:/ui/texture/icons/bpo.png) recoloured gold, with the icon of a module of the kind the
schematic works on laid over it, as the client lays a product over a blueprint frame.

    python tools/buildIcons.py "<EVE client folder>" "<SDE jsonl folder>"

The client folder is the one holding tq and ResFiles. Run it again after adding a kind to
KINDS (and to server/catalogue.json and defs/layer.js ICONS). Needs Pillow.
"""
import json
import os
import sys

from PIL import Image, ImageChops, ImageEnhance

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "client", "assets")

# Each kind's module, by name, whose icon goes on the frame.
KINDS = {
    "turret": "150mm Light AutoCannon I",
    "weapon": "Light Missile Launcher I",
    "propulsion": "1MN Afterburner I",
    "shield": "Small Shield Booster I",
    "repair": "Small Remote Armor Repairer I",
    "armor": "Small Armor Repairer I",
    "capacitor": "Small Capacitor Booster I",
    "tackle": "Stasis Webifier I",
    "drain": "Small Energy Neutralizer I",
    "mining": "Miner I",
    "fitting": "Co-Processor I",
    "hardener": "Multispectrum Shield Hardener I",
    "sensor": "Sensor Booster I",
    "guidance": "Tracking Computer I",
    "ewar": "Target Painter I",
    "damage": "Gyrostabilizer I",
    "salvage": "Salvager I",
    "remote": "Small Remote Shield Booster I",
}

# Shadow, body and highlight of the gold the frame is recoloured to.
GOLD = ((38, 24, 4), (196, 138, 32), (255, 236, 168))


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


def gold(frame):
    """Maps the frame's brightness onto the gold ramp, keeping its alpha."""
    grey = frame.convert("L")
    grey = ImageEnhance.Contrast(grey).enhance(1.15)
    ramp = []
    for value in range(256):
        t = value / 255.0
        if t < 0.5:
            low, high, f = GOLD[0], GOLD[1], t / 0.5
        else:
            low, high, f = GOLD[1], GOLD[2], (t - 0.5) / 0.5
        ramp.append(tuple(int(round(low[c] + (high[c] - low[c]) * f)) for c in range(3)))
    out = Image.new("RGBA", frame.size)
    pixels = out.load()
    source = grey.load()
    alpha = frame.getchannel("A").load()
    for y in range(frame.size[1]):
        for x in range(frame.size[0]):
            r, g, b = ramp[source[x, y]]
            pixels[x, y] = (r, g, b, alpha[x, y])
    return out


def main():
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    client, sde = sys.argv[1], sys.argv[2]
    index = resource_index(client)
    icons = {row["_key"]: row.get("iconFile") for row in read_jsonl(sde, "icons.jsonl")}
    types = {}
    for row in read_jsonl(sde, "types.jsonl"):
        name = (row.get("name") or {}).get("en")
        if name:
            types[name] = row
    frame = gold(load_resource(client, index, "res:/ui/texture/icons/bpo.png"))
    os.makedirs(OUT, exist_ok=True)
    for kind, name in KINDS.items():
        row = types.get(name)
        if not row or not row.get("iconID") or not icons.get(row["iconID"]):
            raise SystemExit("No icon for " + name)
        art = load_resource(client, index, icons[row["iconID"]]).resize((64, 64), Image.LANCZOS)
        # A warm cast on the module so it sits in the gold frame.
        tint = Image.new("RGBA", art.size, (255, 226, 170, 255))
        art = Image.merge("RGBA", (*ImageChops.multiply(art.convert("RGB"), tint.convert("RGB")).split(), art.getchannel("A")))
        icon = frame.copy()
        icon.alpha_composite(art)
        path = os.path.join(OUT, "schematic_" + kind + ".png")
        icon.save(path)
        print("wrote", os.path.relpath(path, os.path.join(HERE, "..")), "from", name)


if __name__ == "__main__":
    main()
