"use strict";

// Reverie's Field Assemblers and Deployables, the one table of the mod's items and numbers. The
// type layer (defs/layer.js) builds the client's and server's types from it, and the server
// (server/lib) reads the same table, so the two never disagree. doc/REVERIE_FIELD_ASSEMBLERS.md
// explains the design; Scarlet's own copies are server/src/services/shipSystems/fieldAssemblerFamily.js
// and fieldFuelFamily.js, whose IDs and numbers these keep.
//
// Type IDs, all in the mod's claims:
//   994000-994007  the field assemblers, one per kind (KINDS, in order: typeID = 994000 + index)
//   994500-994507  their blueprints (994500 + index)
//   995000, 995500 Ice Centrifuge I and its blueprint
//   995002, 995502 Field Reprocessor I and its blueprint (995001 is Scarlet's Fuel Scoop, which
//                  Reverie's Ship Fuel carries as 986800)
//   987000, 987500 Mobile Field Refinery and its blueprint
//   987001-987003  the planetary deployables, 987501-987503 their blueprints
//   987004, 987005 the Mobile Manufacturing Plant and the Mobile Shipyard, 987504 and 987505 their
//                  blueprints
//
// Only ever append kinds: the order is part of the ID scheme, and a player's fitted modules and
// blueprints keep their typeIDs from one version to the next.

const MOD_ID = "reverie-field-assemblers";

const CATEGORY = Object.freeze({ module: 7, blueprint: 9 });
const SKILL = Object.freeze({
  industry: 3380, drugManufacturing: 26224, reactions: 45746,
  reprocessing: 3385, iceHarvesting: 16281,
});

// Dogma attributes the types set.
const ATTR = Object.freeze({
  capacitorNeed: 6, power: 30, capacity: 38, cpu: 50, duration: 73,
  requiredSkill1: 182, requiredSkill2: 183, surveyScanRange: 197,
  requiredSkill1Level: 277, requiredSkill2Level: 278, techLevel: 422,
  chargeGroup1: 604, chargeGroup2: 605, chargeGroup3: 606, chargeGroup4: 609, chargeGroup5: 610,
  metaLevel: 633, disallowRepeatingActivation: 1014, metaGroupID: 1692,
  buildTimeMultiplier: 7920,
});
const CHARGE_GROUP_ATTRIBUTES = Object.freeze([
  ATTR.chargeGroup1, ATTR.chargeGroup2, ATTR.chargeGroup3, ATTR.chargeGroup4, ATTR.chargeGroup5,
]);

// The flag a loaded blueprint is parked in, on the ship: CCP's flagDustDatabank, which no hold,
// window or fitting uses, so the client never shows it and nothing in dogma sees a charge.
const LOADED_FLAG = 152;

// Their own groups, copies of Mining Survey Chipset (49, category Module).
const GROUPS = Object.freeze({
  assembler: Object.freeze({ groupID: 990_052, name: "Field Assembler", templateGroupID: 49, categoryID: CATEGORY.module }),
  centrifuge: Object.freeze({ groupID: 990_053, name: "Ice Centrifuge", templateGroupID: 49, categoryID: CATEGORY.module }),
  reprocessor: Object.freeze({ groupID: 990_054, name: "Field Reprocessor", templateGroupID: 49, categoryID: CATEGORY.module }),
});
// Every module of these groups may run while the ship is in warp (server/index.js patchWarp).
const WARP_SAFE_GROUPS = Object.freeze([GROUPS.assembler.groupID, GROUPS.centrifuge.groupID, GROUPS.reprocessor.groupID]);

const ATTRIBUTES = Object.freeze([
  Object.freeze({
    attributeID: ATTR.buildTimeMultiplier, name: "fieldAssemblerBuildTimeMultiplier", templateID: ATTR.duration,
    unitID: 104, highIsGood: false, displayText: "Build Time Multiplier",
    tooltip: "The factor by which a job in this module takes longer than the same job in a station.",
  }),
]);

// Market groups: a leaf under Ship Equipment (9) for each family, and one under Ship Equipment
// blueprints (209) for its blueprints.
const MARKET_GROUPS = Object.freeze([
  Object.freeze({ key: "assemblers", marketGroupID: 990_120, parentGroupID: 9, templateMarketGroupID: 1715, name: "Field Assemblers",
    description: "Modules that manufacture ammunition, drones and other supplies in space, using a loaded blueprint and materials from the ship's holds." }),
  Object.freeze({ key: "assemblerBlueprints", marketGroupID: 990_121, parentGroupID: 209, templateMarketGroupID: 1712, name: "Field Assemblers",
    description: "Blueprints for field assemblers." }),
  Object.freeze({ key: "processing", marketGroupID: 990_122, parentGroupID: 9, templateMarketGroupID: 1715, name: "Field Processing",
    description: "Modules that process materials in space. Ice centrifuges extract isotopes from ice, and field reprocessors break alloys down into minerals." }),
  Object.freeze({ key: "processingBlueprints", marketGroupID: 990_123, parentGroupID: 209, templateMarketGroupID: 1712, name: "Field Processing",
    description: "Blueprints for field processing modules." }),
]);
const marketGroupID = (key) => MARKET_GROUPS.find((row) => row.key === key).marketGroupID;

// ---------------------------------------------------------------------------- field assemblers

const ASSEMBLER = Object.freeze({
  firstTypeID: 994_000,
  firstBlueprintTypeID: 994_500,
  cloneFrom: 6573, // 'Dactyl' Type-E Asteroid Analyzer: mid slot, online, an activated effect with cap and duration
  blueprintCloneFrom: 25862, // Salvager I Blueprint
  // A CCP icon used as is: res:/ui/texture/icons/78_64_8.png, a glowing three-axis grid.
  iconID: 3442,
  // One blueprint fits: blueprints are 0.01 m3, and the client counts charges as capacity / volume.
  capacity: 0.01,
  // Ten times faster than Scarlet's 1.5 (the user, 2026-12-05).
  buildTimeMultiplier: 0.15,
  fitting: Object.freeze({ power: 15, cpu: 25, capacitorNeed: 20, durationMs: 10_000 }),
  basePrice: 60_000,
  blueprint: Object.freeze({ time: 1800, materials: Object.freeze([[34, 3000], [35, 800], [36, 300], [37, 80], [38, 10]]), basePrice: 600_000 }),
});

// blueprintGroups: every blueprint group the kind loads. The first five are its chargeGroup1-5,
// the groups the client's own ammo menu offers; the login script (client/scripts/assemblers.py)
// loads the rest by drag and drop or its own menu, so the groups with most blueprints come first.
// productGroups: what the server lets it build, so a blueprint group with a product left out
// still loads only the blueprints wanted. activity: the blueprint activity a job runs.
const KINDS = Object.freeze([
  Object.freeze({
    key: "munitions", name: "Munitions Field Assembler", activity: "manufacturing", skill: SKILL.industry,
    blueprintGroups: [166, 165, 167, 168, 1993, 4065, 170],
    productGroups: [83, 85, 86, 1987, 4062, 372, 373, 374, 375, 376, 377, 1989, 4061,
      384, 385, 386, 387, 89, 772, 476, 1019, 394, 395, 396, 88, 648, 653, 654, 655, 656, 657, 1677, 1678],
    builds: "ammunition, frequency crystals, exotic plasma, condenser packs, rockets, missiles, torpedoes and defender missiles",
  }),
  Object.freeze({
    key: "drones", name: "Drone Field Assembler", activity: "manufacturing", skill: SKILL.industry,
    blueprintGroups: [176, 1144, 1143, 1142, 1147],
    productGroups: [100, 640, 639, 544, 641],
    builds: "combat, logistic, electronic warfare, neutralizer and webifying drones",
    // Its own drone bay and bandwidth, through Reverie's Holds and Bays when that is installed.
    droneBay: Object.freeze({ m3: 25, mbit: 25 }),
    fitting: Object.freeze({ power: 18, cpu: 35 }),
  }),
  Object.freeze({
    key: "capacitor", name: "Supply Field Assembler", activity: "manufacturing", skill: SKILL.industry,
    blueprintGroups: [169, 912],
    productGroups: [87, 916],
    builds: "capacitor booster charges and nanite repair paste",
  }),
  Object.freeze({
    key: "electronics", name: "Electronics Field Assembler", activity: "manufacturing", skill: SKILL.industry,
    blueprintGroups: [486, 912],
    productGroups: [479, 907, 908, 909, 910, 911, 1400, 1569, 1701, 1702, 1769, 1771, 1772, 1773, 1774, 4905],
    builds: "scanner probes, scripts and command burst charges",
  }),
  Object.freeze({
    key: "prospector", name: "Prospecting Field Assembler", activity: "manufacturing", skill: SKILL.industry,
    blueprintGroups: [727, 177, 1190, 1160],
    productGroups: [482, 663, 101, 1159, 492],
    builds: "mining crystals, mining and salvage drones and survey probes",
  }),
  // New in this mod. Fuel Block Blueprint (1137) holds CCP's four fuel blocks and, with Reverie's
  // Ship Fuel, its pressurized fuels and the two polymers that are manufactured rather than reacted.
  // The user, 2026-12-05: it is mainly for ship fuel, and fuel blocks are fine too. The polymers are
  // cracked into fuel by the Field Reprocessor (server/lib/processing.js polymerMaterials).
  Object.freeze({
    key: "fuel", name: "Fuel Field Assembler", activity: "manufacturing", skill: SKILL.industry,
    blueprintGroups: [1137],
    productGroups: [1136, 423, 712],
    builds: "fuel blocks",
    // The description when Reverie's Ship Fuel is installed too.
    buildsWithShipFuel: "pressurized ship fuels, fuel polymers and fuel blocks",
  }),
  Object.freeze({
    key: "boosters", name: "Booster Field Assembler", activity: "manufacturing", skill: SKILL.drugManufacturing,
    blueprintGroups: [718],
    productGroups: [303],
    builds: "boosters",
  }),
  // A reaction formula never loses runs, and its jobs take hours, so this kind has its own time
  // setting (reactionTimeMultiplier).
  Object.freeze({
    key: "reactor", name: "Field Reactor", activity: "reaction", skill: SKILL.reactions,
    blueprintGroups: [1888, 1890, 1889, 4097],
    productGroups: [428, 429, 4932, 974, 712, 4096],
    builds: "intermediate and composite materials, hybrid polymers, molecular-forged materials and booster materials",
    fitting: Object.freeze({ power: 25, cpu: 40, capacitorNeed: 30 }),
  }),
]);

const assemblerTypeID = (index) => ASSEMBLER.firstTypeID + index;
const assemblerBlueprintTypeID = (index) => ASSEMBLER.firstBlueprintTypeID + index;

// The kind of a typeID, with its IDs and fitting: null for any other type.
const kindRows = KINDS.map((kind, index) => Object.freeze({
  ...kind,
  index,
  typeID: assemblerTypeID(index),
  blueprintTypeID: assemblerBlueprintTypeID(index),
  fitting: Object.freeze({ ...ASSEMBLER.fitting, ...(kind.fitting || {}) }),
}));
const kindByTypeID = new Map(kindRows.map((row) => [row.typeID, row]));
function kindOf(typeID) {
  return kindByTypeID.get(Number(typeID)) || null;
}
function kinds() {
  return kindRows;
}

// ---------------------------------------------------------------------------- field processing

const ISOTOPE_TYPE_IDS = Object.freeze([16274, 17887, 17888, 17889]);
const ALLOY_GROUP_ID = 355; // Refinables: the alloys and compounds salvage gives

const PROCESSING = Object.freeze([
  Object.freeze({
    key: "centrifuge", name: "Ice Centrifuge I", typeID: 995_000, blueprintTypeID: 995_500,
    group: GROUPS.centrifuge, cloneFrom: 6573, iconID: 2526, // the ice harvester's icon, a CCP ID used as is
    skills: [[SKILL.iceHarvesting, 1], [SKILL.reprocessing, 1]],
    basePrice: 80_000,
    // One unit of ice a cycle, in Ice Harvester II's base cycle, so one centrifuge keeps pace with
    // one harvester (the type requires Ice Harvesting, so the same bonuses shorten both).
    durationMs: 200_000, capacitorNeed: 30, power: 8, cpu: 20,
    yieldShare: 0.75,
    bay: Object.freeze({ kind: "fuel", m3: 200 }),
    blueprint: Object.freeze({ time: 1800, materials: Object.freeze([[34, 4000], [35, 1200], [36, 400], [37, 100], [38, 12]]), basePrice: 800_000 }),
  }),
  Object.freeze({
    key: "reprocessor", name: "Field Reprocessor I", typeID: 995_002, blueprintTypeID: 995_502,
    group: GROUPS.reprocessor, cloneFrom: 6573, iconID: 21597, // Standup Reprocessing Facility I's icon, used as is
    skills: [[SKILL.reprocessing, 1]],
    basePrice: 90_000,
    durationMs: 60_000, capacitorNeed: 20, power: 10, cpu: 25,
    efficiency: 0.4, volumePerCycleM3: 20,
    bay: Object.freeze({ kind: "mineral", m3: 3000 }),
    blueprint: Object.freeze({ time: 1800, materials: Object.freeze([[34, 4500], [35, 1400], [36, 450], [37, 120], [38, 15]]), basePrice: 900_000 }),
  }),
]);
const processingOf = (typeID) => PROCESSING.find((row) => row.typeID === Number(typeID)) || null;
const processingByKey = (key) => PROCESSING.find((row) => row.key === key) || null;

// ---------------------------------------------------------------------------- deployables

// What the market sells a Mobile Depot for. The game's data gives the depot no base price (only its
// blueprint has one), so a deployable is priced at this times its priceFactor, and stations sell it
// wherever they sell its blueprint.
const MOBILE_DEPOT_PRICE = 70_000;

const DEPLOYABLES = Object.freeze([
  Object.freeze({
    key: "refinery",
    typeID: 987_000,
    blueprintTypeID: 987_500,
    cloneFrom: 33_474, // Mobile Depot, in the depot's own group (1246)
    blueprintCloneFrom: 33_517,
    name: "Mobile Field Refinery",
    // Twice the 'Wetu' depot's size in cargo, and ten times the plain depot's hold.
    volume: 100,
    capacity: 30_000,
    graphicID: 20_390, // the Mobile Depot's own look
    // The blueprint costs three times the depot's, and its recipe takes three times the materials.
    priceFactor: 3,
    materialFactor: 3,
  }),
  // The planetary deployables (the user, 2026-12-13): one for each of a colony's three kinds of
  // factory, running CCP's own schematics at a colony factory's pace (defs/schematics.json, built
  // by tools/build-schematics.js). The owner picks a schematic in the window, with no blueprint.
  // They work only while Reverie's Mining is installed, which is where their raw materials come
  // from, and are sold only then; the types stay in the layer either way, so a structure already
  // in the game never becomes an unknown type. Each wears an old starbase module's model, scaled by
  // the login script from that model's own radius (modelRadius) down to the radius given here.
  // fuelPerHour is in isotopes, burned from the cargo bay as the Mobile Field Refinery burns them.
  Object.freeze({
    key: "planetary", facility: "basic",
    typeID: 987_001, blueprintTypeID: 987_501, cloneFrom: 33_474, blueprintCloneFrom: 33_517,
    name: "Mobile Planetary Refinery",
    menuLabel: "Open Planetary Refinery",
    volume: 250, capacity: 10_000, radius: 120,
    graphicID: 2_300, modelRadius: 506, // Reprocessing Array
    fuelPerHour: 10,
    priceFactor: 4, materialFactor: 4,
    requires: "reverie-mining",
  }),
  Object.freeze({
    key: "planetary", facility: "advanced",
    typeID: 987_002, blueprintTypeID: 987_502, cloneFrom: 33_474, blueprintCloneFrom: 33_517,
    name: "Mobile Planetary Factory",
    menuLabel: "Open Planetary Factory",
    volume: 400, capacity: 10_000, radius: 150,
    graphicID: 2_377, modelRadius: 937, // the reactor arrays
    fuelPerHour: 15,
    priceFactor: 6, materialFactor: 6,
    requires: "reverie-mining",
  }),
  Object.freeze({
    key: "planetary", facility: "hightech",
    typeID: 987_003, blueprintTypeID: 987_503, cloneFrom: 33_474, blueprintCloneFrom: 33_517,
    name: "Mobile High-Tech Assembly Plant",
    menuLabel: "Open Assembly Plant",
    volume: 600, capacity: 20_000, radius: 200,
    graphicID: 2_366, modelRadius: 1_672, // Equipment Assembly Array
    fuelPerHour: 25,
    priceFactor: 10, materialFactor: 10,
    requires: "reverie-mining",
  }),
  // The manufacturing deployables (the user, 2026-12-13). The plant runs ordinary manufacturing jobs
  // from a blueprint in its cargo bay, for anything that is not a ship. The shipyard builds ships,
  // and only ships, a little at a time: the hull advances as far as the materials delivered to its
  // bay and its fuel allow, so it can be fed over many trips, and the finished ship is put in space
  // beside the yard. Both run whether or not Reverie's Mining is installed, wear old starbase
  // models as the planetary deployables do, and burn fuelPerHour isotopes for each hour they work.
  Object.freeze({
    key: "industry", role: "plant",
    typeID: 987_004, blueprintTypeID: 987_504, cloneFrom: 33_474, blueprintCloneFrom: 33_517,
    name: "Mobile Manufacturing Plant",
    menuLabel: "Open Manufacturing Plant",
    volume: 500, capacity: 30_000, radius: 160,
    graphicID: 2_301, modelRadius: 911, // the Corporate Hangar Array
    fuelPerHour: 10,
    priceFactor: 8, materialFactor: 8,
  }),
  Object.freeze({
    key: "industry", role: "shipyard",
    typeID: 987_005, blueprintTypeID: 987_505, cloneFrom: 33_474, blueprintCloneFrom: 33_517,
    name: "Mobile Shipyard",
    menuLabel: "Open Shipyard",
    volume: 1_000, capacity: 60_000, radius: 450,
    graphicID: 2_625, modelRadius: 1_624, // the Ship Assembly Arrays
    fuelPerHour: 20,
    priceFactor: 15, materialFactor: 15,
  }),
]);
const planetaryOf = (typeID) => DEPLOYABLES.find((row) => row.key === "planetary" && row.typeID === Number(typeID)) || null;
const industryOf = (typeID) => DEPLOYABLES.find((row) => row.key === "industry" && row.typeID === Number(typeID)) || null;

// What the manufacturing deployables take. Ships are the product category the shipyard builds and
// the plant refuses. The shipyard leaves out the capital-sized hull groups (Titan, Dreadnought,
// Freighter, Carrier, Supercarrier, Capital Industrial Ship, Jump Freighter, Force Auxiliary,
// Lancer Dreadnought, Command Carrier) and the capsule.
const SHIP_CATEGORY_ID = 6;
const SHIPYARD_REFUSED_GROUPS = Object.freeze([29, 30, 485, 513, 547, 659, 883, 902, 1538, 4594, 5120]);

// What each planetary deployable is called on its kind of schematic, for the window and the text.
const FACILITY_WORDS = Object.freeze({
  basic: Object.freeze({ inputs: "raw planetary resources", outputs: "basic commodities" }),
  advanced: Object.freeze({ inputs: "basic and refined commodities", outputs: "refined and specialized commodities" }),
  hightech: Object.freeze({ inputs: "specialized commodities", outputs: "advanced commodities" }),
});

// ---------------------------------------------------------------------------- what Scarlet owns

// In Scarlet (the tree this mod was ported from) the server's own files already define the field
// assemblers and processing modules, and its own client patch carries them. There the layer leaves
// those types out and the server half of each stays idle, while the refinery still works.
const SCARLET_FILES = Object.freeze({
  assemblers: "services/shipSystems/fieldAssembler.js",
  processing: "services/shipSystems/fieldCentrifuge.js",
});

module.exports = {
  MOD_ID, CATEGORY, SKILL, ATTR, CHARGE_GROUP_ATTRIBUTES, LOADED_FLAG, GROUPS, WARP_SAFE_GROUPS, ATTRIBUTES,
  MARKET_GROUPS, marketGroupID, ASSEMBLER, KINDS, kinds, kindOf, assemblerTypeID, assemblerBlueprintTypeID,
  ISOTOPE_TYPE_IDS, ALLOY_GROUP_ID, PROCESSING, processingOf, processingByKey, DEPLOYABLES, SCARLET_FILES,
  planetaryOf, FACILITY_WORDS, MOBILE_DEPOT_PRICE, industryOf, SHIP_CATEGORY_ID, SHIPYARD_REFUSED_GROUPS,
};
