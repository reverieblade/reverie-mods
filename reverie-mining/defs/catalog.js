"use strict";

// The trace ores: one ore for each raw planetary material and fifteen compounds that hold a mix,
// found in small amounts through ordinary asteroids and ice (server/weights.json says which), and
// now and then gathered into rocks of their own (server/lib/belts.js). Each sits in the Trace Ore group of the
// Asteroid category, so the mining hold takes it beside the rock's own ore, and refines into its
// material. The numbers keep the agreed rate (doc/REVERIE_MINING.md): a unit is 0.1 m³ and holds
// 20 units' worth of planetary material by volume, which is how much trace ore a rock's share of
// the agreed rate makes. A batch of 100 refines into 1,400 of its main material and a mix of
// others (outputs below).

const TYPE_BASE = 974000;
const GROUP_ID = 990056;
const MARKET_GROUP_ID = 990127;
const MESSAGE_BASE = 9743000;

const UNIT_VOLUME = 0.1;
const PORTION = 100;
const MATERIAL_PER_UNIT = 20;

const SKILL = Object.freeze({ simpleOreProcessing: 60377, iceProcessing: 18025 });

// Each icon repaints one of the sheets the old Mining Crystal I types used (48_64_1 to 48_64_15).
// Those types are unpublished, and no other type, group, market group, attribute, effect or
// other SDE row, no other icon ID and no other mod names these icon IDs (checked 2026-12-11
// against the SDE of client 3724492 and every mod's claims). Exploration repaints 48_64_16.
// tools/buildIcons.py draws the pictures.
const CRYSTAL_ICONS = Object.freeze([2660, 2658, 2657, 2656, 2655, 2653, 2652, 2651, 2650, 2649, 2648, 2647, 2646, 2645, 2659]);
// The compound trace ores repaint fifteen more sheets, each named only by unpublished items that
// no player sees (old ship logs, Standup modules that were never released, an old superweapon and
// the like) and by no other row, icon or mod (checked 2026-12-12 against the SDE of client 3724492,
// the server's files and every mod's claims).
const COMPOUND_ICONS = Object.freeze([
  [1462, "res:/ui/texture/icons/25_64_8.png"], [2223, "res:/ui/texture/icons/40_64_15.png"],
  [2336, "res:/ui/texture/icons/43_64_9.png"], [2337, "res:/ui/texture/icons/43_64_10.png"],
  [2339, "res:/ui/texture/icons/43_64_12.png"], [2971, "res:/ui/texture/icons/36_64_13.png"],
  [3299, "res:/ui/texture/icons/70_64_9.png"], [3626, "res:/ui/texture/icons/76_64_9.png"],
  [21572, "res:/ui/texture/icons/124_64_11.png"], [21573, "res:/ui/texture/icons/124_64_13.png"],
  [21593, "res:/ui/texture/icons/126_64_1.png"], [25849, "res:/ui/texture/icons/84_64_15.png"],
  [21563, "res:/ui/texture/icons/123_64_8.png"], [21560, "res:/ui/texture/icons/123_64_5.png"],
  [3752, "res:/ui/texture/icons/83_64_12.png"],
].map(([iconID, resource]) => Object.freeze({ iconID, resource })));
const ICON_SLOTS = Object.freeze([
  ...CRYSTAL_ICONS.map((iconID, index) => Object.freeze({ iconID, resource: `res:/ui/texture/icons/48_64_${index + 1}.png` })),
  ...COMPOUND_ICONS,
]);

// What a batch of 100 refines into besides its main material (doc/REVERIE_MINING.md, "Mixed
// refining"): 70% of the old main amount, a second planetary material of the same family at 15%,
// a little of one mineral (or ice product) and a little of one simple moon material.
const MAIN_PER_PORTION = 1400;
const SECOND_PER_PORTION = 300;
const MINERAL = Object.freeze({ 34: 300, 35: 150, 36: 60, 37: 30, 38: 12, 39: 6, 40: 3, 16272: 20, 16273: 20, 16275: 5 });
const MOON = Object.freeze({ 16633: 6, 16634: 6, 16635: 6, 16636: 6, 16637: 4, 16638: 4, 16639: 4, 16640: 4 });

// key, ore name, the material it refines into and that material's typeID, the second material,
// mineral and moon material in its batch, and the ore whose rock it is drawn as when it takes a
// rock over (lookOf), with the colour ramp its icon was painted with (tools/buildIcons.py).
// `tune`, where given, adjusts the rock by eye (client/scripts/mining.py): `shade` scales its
// brightness, `vivid` gives it the icon's colour at full saturation, and `shine` scales an ice's
// sheen.
const SINGLES = Object.freeze([
  { key: "siderite", name: "Siderite", material: "Base Metals", materialTypeID: 2267, second: 2272, mineral: 34, moon: 16638, lookOf: 1228, ramp: [[34, 20, 10], [150, 96, 54], [236, 196, 150]], tune: { shade: 0.55, vivid: true } },
  { key: "galena", name: "Galena", material: "Heavy Metals", materialTypeID: 2272, second: 2267, mineral: 35, moon: 16637, lookOf: 1223, ramp: [[16, 18, 24], [112, 120, 136], [226, 232, 242]], tune: { shade: 0.45 } },
  { key: "calaverite", name: "Calaverite", material: "Noble Metals", materialTypeID: 2270, second: 2272, mineral: 38, moon: 16640, lookOf: 22, ramp: [[36, 28, 8], [196, 164, 76], [255, 242, 190]] },
  { key: "rhyolite", name: "Rhyolite", material: "Felsic Magma", materialTypeID: 2307, second: 2306, mineral: 36, moon: 16636, lookOf: 1227, ramp: [[40, 18, 18], [182, 112, 100], [248, 210, 196]] },
  { key: "tridymite", name: "Tridymite", material: "Non-CS Crystals", materialTypeID: 2306, second: 2307, mineral: 37, moon: 16636, lookOf: 18, ramp: [[24, 30, 40], [170, 190, 210], [250, 252, 255]] },
  { key: "mirabilite", name: "Mirabilite", material: "Aqueous Liquids", materialTypeID: 2268, second: 2309, mineral: 35, moon: 16635, lookOf: 1224, ramp: [[10, 32, 38], [104, 184, 192], [226, 250, 250]] },
  { key: "halite", name: "Halite", material: "Ionic Solutions", materialTypeID: 2309, second: 2268, mineral: 36, moon: 16635, lookOf: 1226, ramp: [[40, 20, 26], [214, 150, 164], [255, 232, 236]] },
  { key: "anthracite", name: "Anthracite", material: "Carbon Compounds", materialTypeID: 2288, second: 2311, mineral: 34, moon: 16633, lookOf: 1232, ramp: [[6, 6, 8], [52, 54, 62], [196, 202, 214]], tune: { shade: 0.3 } },
  { key: "fulgurite", name: "Fulgurite", material: "Suspended Plasma", materialTypeID: 2308, second: 2310, mineral: 39, moon: 16639, lookOf: 1231, ramp: [[22, 10, 40], [132, 86, 214], [236, 220, 255]] },
  { key: "cleveite", name: "Cleveite", material: "Noble Gas", materialTypeID: 2310, second: 2311, mineral: 40, moon: 16634, lookOf: 1229, ramp: [[14, 20, 8], [100, 128, 56], [214, 236, 160]] },
  { key: "nitratine", name: "Nitratine", material: "Reactive Gas", materialTypeID: 2311, second: 2310, mineral: 37, moon: 16634, lookOf: 21, ramp: [[36, 32, 10], [206, 194, 112], [255, 252, 214]] },
  { key: "cryoconite", name: "Cryoconite", material: "Microorganisms", materialTypeID: 2073, second: 2286, mineral: 16272, moon: 16634, lookOf: 16267, ramp: [[24, 16, 8], [138, 104, 64], [236, 220, 190]], tune: { shade: 0.6, shine: 0.3 }, ice: true },
  { key: "frazil", name: "Frazil Ice", material: "Planktic Colonies", materialTypeID: 2286, second: 2073, mineral: 16273, moon: 16635, lookOf: 16262, ramp: [[6, 30, 30], [96, 200, 186], [226, 255, 248]], ice: true },
  { key: "firn", name: "Algal Firn", material: "Autotrophs", materialTypeID: 2305, second: 2286, mineral: 16272, moon: 16633, lookOf: 16265, ramp: [[10, 28, 8], [98, 170, 72], [220, 248, 196]], tune: { shade: 0.8, shine: 0.5 }, ice: true },
  { key: "permafrost", name: "Permafrost", material: "Complex Organisms", materialTypeID: 2287, second: 2073, mineral: 16275, moon: 16633, lookOf: 16268, ramp: [[30, 14, 10], [140, 86, 66], [234, 206, 190]], tune: { shade: 0.6, shine: 0.3 }, ice: true },
].map((ore) => ({
  ...ore,
  // What one batch refines into, main material first.
  outputs: [
    [ore.materialTypeID, MAIN_PER_PORTION], [ore.second, SECOND_PER_PORTION],
    [ore.mineral, MINERAL[ore.mineral]], [ore.moon, MOON[ore.moon]],
  ],
})));

// The compound trace ores (doc/REVERIE_MINING.md, "Compound trace ores"): each holds two
// planetary materials and a larger share of minerals, ice products or simple moon materials than
// a single trace ore does, and lies only in the ores and ices server/weights.json names for it.
// A batch of 100 refines into `outputs`, main material first. `ramp` colours the rock and `accent`
// its veins and crystals (tools/buildIcons.py paints the icon with the same two).
const COMPOUNDS = Object.freeze([
  { key: "magnetite", name: "Magnetite", outputs: [[2267, 900], [2272, 300], [34, 1200], [35, 300]], lookOf: 52306, ramp: [[10, 12, 18], [62, 72, 96], [190, 200, 222]], accent: [[30, 34, 42], [168, 176, 190], [248, 250, 255]], tune: { shade: 0.6 } },
  { key: "sphalerite", name: "Sphalerite", outputs: [[2272, 900], [2267, 300], [36, 300], [37, 60]], lookOf: 19, ramp: [[40, 20, 4], [190, 118, 38], [255, 226, 150]], accent: [[50, 8, 2], [196, 56, 26], [255, 186, 150]] },
  { key: "kimberlite", name: "Kimberlite", outputs: [[2306, 700], [2307, 300], [38, 60], [39, 20]], lookOf: 11396, ramp: [[14, 20, 18], [84, 104, 92], [200, 214, 204]], accent: [[60, 70, 80], [220, 236, 246], [255, 255, 255]] },
  { key: "pitchblende", name: "Pitchblende", outputs: [[2308, 700], [2270, 300], [39, 30], [40, 20]], lookOf: 52315, ramp: [[4, 6, 2], [44, 50, 30], [150, 160, 120]], accent: [[20, 40, 0], [170, 230, 40], [240, 255, 190]] },
  { key: "ilmenite", name: "Ilmenite", outputs: [[2267, 900], [2307, 300], [16638, 40], [16636, 20]], lookOf: 1230, ramp: [[22, 12, 16], [96, 70, 82], [216, 196, 206]], accent: [[30, 36, 48], [150, 170, 200], [235, 242, 255]] },
  { key: "wolframite", name: "Wolframite", outputs: [[2272, 900], [2270, 300], [16637, 40], [16639, 20]], lookOf: 1225, ramp: [[10, 10, 12], [58, 58, 64], [170, 170, 180]], accent: [[50, 30, 6], [204, 150, 56], [255, 230, 170]] },
  { key: "erythrite", name: "Erythrite", outputs: [[2268, 700], [2267, 300], [16640, 40], [16635, 20]], lookOf: 20, ramp: [[40, 6, 22], [186, 58, 116], [255, 200, 230]], accent: [[6, 14, 50], [64, 96, 214], [200, 215, 255]] },
  { key: "columbite", name: "Columbite", outputs: [[2270, 700], [2272, 300], [16642, 10], [16641, 10]], lookOf: 52316, ramp: [[6, 6, 16], [60, 58, 120], [190, 196, 250]], accent: [[0, 30, 40], [60, 180, 200], [210, 250, 255]], tune: { shade: 0.5, vivid: true } },
  { key: "pegmatite", name: "Pegmatite", outputs: [[2307, 600], [2306, 400], [2270, 300], [37, 30]], lookOf: 45498, ramp: [[48, 30, 22], [222, 172, 134], [255, 242, 228]], accent: [[8, 8, 10], [62, 62, 72], [180, 180, 192]] },
  { key: "carnallite", name: "Carnallite", outputs: [[2309, 900], [2268, 400], [16635, 40]], lookOf: 45494, ramp: [[50, 14, 6], [214, 90, 42], [255, 208, 170]], accent: [[60, 52, 48], [232, 222, 214], [255, 255, 255]], tune: { vivid: true } },
  { key: "asphaltite", name: "Asphaltite", outputs: [[2288, 900], [2311, 300], [16633, 40]], lookOf: 1227, ramp: [[8, 6, 4], [64, 48, 34], [196, 170, 136]], accent: [[40, 24, 8], [164, 112, 50], [240, 210, 160]], tune: { shade: 0.4, vivid: true } },
  { key: "salammoniac", name: "Salammoniac", outputs: [[2311, 800], [2310, 400], [16634, 40]], lookOf: 45490, ramp: [[44, 40, 6], [214, 204, 72], [255, 255, 214]], accent: [[60, 60, 50], [236, 236, 222], [255, 255, 255]], tune: { vivid: true } },
  { key: "chalcedony", name: "Chalcedony", outputs: [[2306, 900], [2268, 300], [16636, 40]], lookOf: 1226, ramp: [[24, 26, 48], [148, 158, 218], [240, 242, 255]], accent: [[60, 46, 60], [228, 204, 228], [255, 250, 255]], tune: { shade: 0.6, vivid: true } },
  { key: "ikaite", name: "Ikaite", outputs: [[2286, 900], [2288, 300], [16272, 20]], lookOf: 16263, ramp: [[30, 40, 50], [178, 204, 220], [255, 255, 255]], accent: [[20, 30, 10], [112, 142, 72], [220, 240, 190]], ice: true },
  { key: "hydrohalite", name: "Hydrohalite", outputs: [[2073, 900], [2309, 300], [16273, 20]], lookOf: 16266, ramp: [[4, 24, 40], [62, 150, 208], [220, 245, 255]], accent: [[50, 20, 30], [220, 130, 160], [255, 225, 235]], ice: true },
].map((ore) => ({ ...ore, compound: true })));

const ORES = Object.freeze([...SINGLES, ...COMPOUNDS].map((ore, index) => {
  const typeID = TYPE_BASE + index;
  const slot = ICON_SLOTS[index];
  return Object.freeze({
    ...ore,
    ice: ore.ice === true,
    compound: ore.compound === true,
    typeID,
    // A compound's main material is its first output.
    materialTypeID: ore.materialTypeID || ore.outputs[0][0],
    // The name server/weights.json gives what the ore carries: its material for a single trace
    // ore, and its own name for a compound, which weights.json maps to the ore's own typeID.
    traceName: ore.compound ? ore.name : ore.material,
    traceTypeID: ore.compound ? typeID : ore.materialTypeID,
    outputs: Object.freeze(ore.outputs.map(([materialTypeID, quantity]) => Object.freeze({ materialTypeID, quantity }))),
    // Refined with the skill for the ore or ice the trace ore comes from, as CCP's ores are.
    skillTypeID: ore.ice ? SKILL.iceProcessing : SKILL.simpleOreProcessing,
    // The SDE gives raw planetary materials no base price, so this is a flat guess at 20 units of
    // material; the market sets the real price.
    basePrice: 100,
    iconID: slot.iconID,
    icon: Object.freeze({ iconID: slot.iconID, resource: slot.resource, file: `client/assets/trace_${ore.key}.png` }),
  });
}));

const byMaterial = new Map(ORES.map((ore) => [ore.traceName, ore]));
const byTypeID = new Map(ORES.map((ore) => [ore.typeID, ore]));
// What lib/traces.js hands out, by the typeID weights.json gives it: a planetary material for a
// single trace ore, the ore itself for a compound.
const byMaterialTypeID = new Map(ORES.map((ore) => [ore.traceTypeID, ore]));

module.exports = {
  TYPE_BASE, GROUP_ID, MARKET_GROUP_ID, MESSAGE_BASE, UNIT_VOLUME, PORTION, MATERIAL_PER_UNIT, SKILL, ICON_SLOTS,
  MAIN_PER_PORTION, SECOND_PER_PORTION, MINERAL, MOON, ORES, SINGLES, COMPOUNDS, byMaterial, byTypeID, byMaterialTypeID,
};
