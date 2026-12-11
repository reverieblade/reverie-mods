"use strict";

// The items Reverie's Data adds, in one table for the type layer (defs/layer.js) and the server
// (doc/REVERIE_DATA.md). Ported from the Scarlet build's dataChipFamily.js and
// dataStorageExtensionFamily.js with the same IDs, sizes, prices and recipes.
//
//   991000          Starship Datacore: what is left of a lost ship's Data Storage, a container in
//                   space beside the wreck (a copy of the jetcan, Cargo Container 23)
//   991001-991005   data chips, containers that only take data (copies of Small Standard Container)
//   991100-991117   Data Storage Extensions, low slot modules: 991100 + size * 6 + tier
//   991501-991505   chip blueprints
//   991600-991605   extension blueprints: 991600 + size * 2 + (tech 2 ? 1 : 0)
//
// Only ever append to CHIPS, SIZES and TIERS: the type IDs are counted from their order.

const DATA_STORAGE_FLAG = 199;

const DATACORE_TYPE_ID = 991_000;
const FIRST_CHIP_TYPE_ID = 991_001;
const FIRST_EXTENSION_TYPE_ID = 991_100;
const FIRST_CHIP_BLUEPRINT_TYPE_ID = 991_501;
const FIRST_EXTENSION_BLUEPRINT_TYPE_ID = 991_600;
const DATACORE_CLONE_SOURCE = 23; // Cargo Container: the jetcan
const CHIP_CLONE_SOURCE = 3297; // Small Standard Container
const CHIP_CLONE_BLUEPRINT = 32859; // Small Standard Container Blueprint
const EXTENSION_CLONE_SOURCE = 1317; // Expanded Cargohold I
const EXTENSION_CLONE_BLUEPRINT = 1318; // Expanded Cargohold I Blueprint
const CHIP_VOLUME_M3 = 0.5;
const DATACORE_CAPACITY_M3 = 1000; // more than any hull's Data Storage

// Holds and Bays' Bay Extension group, which the mod requires.
const BAY_EXTENSION_GROUP_ID = 990_051;
const BAY_EXTENSION_GROUP_NAME = "Bay Extension";

const ATTR = Object.freeze({
  power: 30,
  cpu: 50,
  cargoMultiplier: 149,
  structureMultiplier: 150,
  velocityMultiplier: 306,
  requiredSkill1: 182,
  requiredSkill1Level: 277,
  techLevel: 422,
  metaLevel: 633,
  metaGroupID: 1692,
  dataStorageAdded: 7913,
});

// templateID 38 is the Capacity attribute (its icon and unit), as for the bay extensions.
const ATTRIBUTES = Object.freeze([
  { attributeID: ATTR.dataStorageAdded, name: "dataStorageCapacityAdded", templateID: 38, unitID: 9, highIsGood: true,
    displayText: "Data Storage Added",
    tooltip: "The capacity this module adds to the ship's Data Storage." },
]);

// Icon IDs that nothing in the client's data uses and no other mod claims, each with an image
// file no used icon shares (found with the SDE and every mod's claims on 2026-12-08).
const icon = (iconID, sheet, file) => Object.freeze({ iconID, resource: `res:/ui/texture/icons/${sheet}.png`, file: `client/assets/${file}` });
const ICONS = Object.freeze({
  chipSmall: icon(3238, "64_64_9", "data_chip_small.png"),
  chipMedium: icon(3239, "64_64_10", "data_chip_medium.png"),
  chipLarge: icon(3242, "64_64_13", "data_chip_large.png"),
  chipHuge: icon(3243, "64_64_14", "data_chip_huge.png"),
  chipGiant: icon(3244, "64_64_15", "data_chip_giant.png"),
  datacore: icon(3245, "64_64_16", "datacore_starship.png"),
  storage: icon(3731, "82_64_12", "data_storage.png"),
});

// Market groups. The chips get a leaf under Cargo Containers (379), copied from Standard
// Containers (1657), and their blueprints join CCP's container blueprints (1008). The extensions
// get a leaf in each of Holds and Bays' "Bay Extensions" folders.
const HOLDS_MARKET_FOLDER = Object.freeze({ modules: 990_100, blueprints: 990_110 });
const MARKET_GROUPS = Object.freeze({
  chips: Object.freeze({ marketGroupID: 990_129, parentGroupID: 379, templateMarketGroupID: 1657, iconID: null,
    name: "Data Chips",
    description: "Containers that store data, such as survey data, Sleeper and Triglavian data and blueprints, in a ship's cargo hold." }),
  extensions: Object.freeze({ marketGroupID: 990_124, parentGroupID: HOLDS_MARKET_FOLDER.modules, templateMarketGroupID: 1197, iconID: ICONS.storage.iconID,
    name: "Data Storage Extensions",
    description: "Modules that increase the capacity of a ship's Data Storage, which holds survey data, blueprints and other records." }),
  extensionBlueprints: Object.freeze({ marketGroupID: 990_125, parentGroupID: HOLDS_MARKET_FOLDER.blueprints, templateMarketGroupID: 335, iconID: ICONS.storage.iconID,
    name: "Data Storage Extensions",
    description: "Blueprints for Data Storage extensions." }),
});
const CHIP_BLUEPRINT_MARKET_GROUP_ID = 1008;

// ---------------------------------------------------------------------------
// The Starship Datacore and the chips.

const CHIP_TEXT = [
  "Data chips are carried by survey crews, salvagers and archaeologists who expect to come home with more data than their ship's own storage can hold. Each chip is a block of crystalline memory sealed in a tinted polymer casing, and the colour of the casing shows how much the chip can store, from the blue of the smallest to the pink of the largest.",
  "Only data can be stored on a data chip.",
  "A data chip carried in a ship's cargo hold can survive the loss of the ship, along with everything stored on it.",
].join("\n\n");

const DATACORE_TEXT = [
  "A Starship Datacore is the armoured heart of a ship's onboard computer, built to come through the destruction of the hull around it. It does not always survive, but when it does, it is thrown clear of the wreck with everything that was held in the ship's Data Storage, and experienced explorers search a battlefield for one before they touch the wrecks.",
  "Data can be moved from a Starship Datacore into a ship's Data Storage or onto a data chip.",
  "The datacore cannot be moved, and nothing can be placed in it.",
].join("\n\n");

// The chips, smallest first. Every chip takes the same room in the hold, and each costs four
// times the one below it.
const CHIPS = Object.freeze([
  Object.freeze({ key: "small", name: "Small Data Chip", capacityM3: 2, basePrice: 100_000, icon: ICONS.chipSmall }),
  Object.freeze({ key: "medium", name: "Medium Data Chip", capacityM3: 4, basePrice: 400_000, icon: ICONS.chipMedium }),
  Object.freeze({ key: "large", name: "Large Data Chip", capacityM3: 8, basePrice: 1_600_000, icon: ICONS.chipLarge }),
  Object.freeze({ key: "huge", name: "Huge Data Chip", capacityM3: 16, basePrice: 6_400_000, icon: ICONS.chipHuge }),
  Object.freeze({ key: "giant", name: "Giant Data Chip", capacityM3: 32, basePrice: 25_600_000, icon: ICONS.chipGiant }),
]);

const DATACORE = Object.freeze({
  typeID: DATACORE_TYPE_ID, key: "datacore", cloneFrom: DATACORE_CLONE_SOURCE, name: "Starship Datacore",
  description: DATACORE_TEXT, published: false, marketGroupID: null, basePrice: 0,
  capacity: DATACORE_CAPACITY_M3, volume: null, icon: ICONS.datacore,
});

function chips() {
  if (!chips.list) {
    chips.list = Object.freeze(CHIPS.map((chip, index) => Object.freeze({
      typeID: FIRST_CHIP_TYPE_ID + index, key: chip.key, cloneFrom: CHIP_CLONE_SOURCE, name: chip.name,
      description: CHIP_TEXT, published: true, marketGroupID: MARKET_GROUPS.chips.marketGroupID,
      basePrice: chip.basePrice, capacity: chip.capacityM3, volume: CHIP_VOLUME_M3, icon: chip.icon,
    })));
  }
  return chips.list;
}

const isChip = (typeID) => Number(typeID) >= FIRST_CHIP_TYPE_ID && Number(typeID) < FIRST_CHIP_TYPE_ID + CHIPS.length;
const isDatacore = (typeID) => Number(typeID) === DATACORE_TYPE_ID;
const chipOf = (typeID) => (isChip(typeID) ? chips()[Number(typeID) - FIRST_CHIP_TYPE_ID] : null);

// Chip recipes: Isogen, with intact salvage and Sleeper components for the larger chips. Every
// input is found in space (ore, salvage, Sleeper sites); none is a moon material, an advanced
// component or a planetary commodity. The quantities add up to each chip's price at EVE's base
// prices.
const ISOGEN = 37;
const PART = Object.freeze({
  microCircuit: 25618,
  conductivePolymer: 25604,
  logicCircuit: 25619,
  conductiveThermoplastic: 25623,
  interfaceCircuit: 25620,
  powerCircuit: 25617,
  metatransistorArray: 54971, // Hyperbolic Metatransistor Array
  neuralNetworkAnalyzer: 30744,
  sleeperDataLibrary: 30745,
});
const INDUSTRY_SKILL = 3380;
const CHIP_RECIPES = Object.freeze([
  { time: 600, skills: [[INDUSTRY_SKILL, 1]],
    materials: [[ISOGEN, 600], [36, 300], [38, 25]] },
  { time: 1_200, skills: [[INDUSTRY_SKILL, 2]],
    materials: [[ISOGEN, 1_800], [38, 150], [PART.microCircuit, 6], [PART.conductivePolymer, 6]] },
  { time: 2_400, skills: [[INDUSTRY_SKILL, 3]],
    materials: [[ISOGEN, 6_000], [38, 400], [39, 100], [PART.microCircuit, 15], [PART.logicCircuit, 8], [PART.conductiveThermoplastic, 4]] },
  { time: 4_800, skills: [[INDUSTRY_SKILL, 4], [3388, 1]],
    materials: [[ISOGEN, 20_000], [39, 400], [40, 100], [PART.logicCircuit, 30], [PART.interfaceCircuit, 25], [PART.powerCircuit, 25]] },
  { time: 9_600, skills: [[INDUSTRY_SKILL, 5], [3388, 3], [21789, 1]],
    materials: [[ISOGEN, 48_000], [39, 1_200], [40, 500], [PART.interfaceCircuit, 60], [PART.metatransistorArray, 30], [PART.neuralNetworkAnalyzer, 15], [PART.sleeperDataLibrary, 10]] },
]);

// ---------------------------------------------------------------------------
// Data Storage Extensions: copies of Expanded Cargohold I with its cargo bonus and its velocity
// and structure penalties taken off. They carry no effect: the bay's size adds the Data Storage
// Added attribute of every online one in a low slot, with no stacking penalty. A drive is
// electronics, so they cost CPU and train on Electronics Upgrades.

const REMOVE_EFFECTS = Object.freeze([59, 3046, 3047]); // cargo bonus, structure and velocity penalties
const ELECTRONICS_UPGRADES_SKILL = 3432;

// A tech 1 extension adds about twice what the drive of the hull it is meant for holds, so one
// triples an ordinary hull's Data Storage, and three small ones bring a scanning frigate from 50
// to 86 m3 (the user on 2026-12-10: "Data modules should let you grow that by quite a bit").
const SIZES = Object.freeze([
  { key: "small", name: "Small", m3: 12, power: 1, cpu: 15, price: 20_000, buildScale: 1, time: 600 },
  { key: "medium", name: "Medium", m3: 24, power: 4, cpu: 25, price: 60_000, buildScale: 3, time: 1200 },
  { key: "large", name: "Large", m3: 48, power: 15, cpu: 40, price: 180_000, buildScale: 8, time: 2400 },
]);
const TIERS = Object.freeze([
  { key: "t1", metaGroupID: 1, metaLevel: 0, techLevel: 1, m3: 1, cpu: 1, power: 1, skill: 1, price: 1 },
  { key: "m1", prefix: "Upgraded", metaGroupID: 1, metaLevel: 1, techLevel: 1, m3: 1.05, cpu: 0.97, power: 1, skill: 1, price: 1.6 },
  { key: "m2", prefix: "Reinforced", metaGroupID: 1, metaLevel: 2, techLevel: 1, m3: 1.1, cpu: 0.94, power: 1, skill: 1, price: 2.2 },
  { key: "m3", prefix: "Experimental", metaGroupID: 1, metaLevel: 3, techLevel: 1, m3: 1.15, cpu: 0.91, power: 1, skill: 1, price: 3 },
  { key: "m4", prefix: "Prototype", metaGroupID: 1, metaLevel: 4, techLevel: 1, m3: 1.2, cpu: 0.88, power: 1, skill: 1, price: 4 },
  { key: "t2", metaGroupID: 2, metaLevel: 5, techLevel: 2, m3: 1.5, cpu: 1.15, power: 1.5, skill: 4, price: 9 },
]);

const EXTENSION_TEXT = "Increases the capacity of the ship's Data Storage, which holds survey data, blueprints, Sleeper and Triglavian data and other records.";

const round1 = (value) => Math.round(Number(value) * 10) / 10;
const extensionTypeID = (sizeIndex, tierIndex) => FIRST_EXTENSION_TYPE_ID + sizeIndex * TIERS.length + tierIndex;

function extensionName(size, tier) {
  const base = `${size.name} Data Storage Extension`;
  if (tier.key === "t1") return `${base} I`;
  if (tier.key === "t2") return `${base} II`;
  return `${tier.prefix} ${base}`;
}

function extensions() {
  if (extensions.list) return extensions.list;
  const list = [];
  SIZES.forEach((size, sizeIndex) => TIERS.forEach((tier, tierIndex) => {
    const typeID = extensionTypeID(sizeIndex, tierIndex);
    const t1TypeID = extensionTypeID(sizeIndex, 0);
    const m3 = round1(size.m3 * tier.m3);
    list.push(Object.freeze({
      typeID, size: size.key, tier: tier.key, name: extensionName(size, tier), description: EXTENSION_TEXT,
      cloneFrom: EXTENSION_CLONE_SOURCE,
      variationParentTypeID: typeID === t1TypeID ? 0 : t1TypeID,
      metaGroupID: tier.metaGroupID, metaLevel: tier.metaLevel, techLevel: tier.techLevel,
      basePrice: Math.round(size.price * tier.price),
      skills: [[ELECTRONICS_UPGRADES_SKILL, tier.skill]],
      icon: ICONS.storage, groupID: BAY_EXTENSION_GROUP_ID, marketGroupID: MARKET_GROUPS.extensions.marketGroupID,
      m3,
      attributes: {
        [ATTR.power]: Math.max(1, Math.round(size.power * tier.power)),
        [ATTR.cpu]: Math.max(1, Math.round(size.cpu * tier.cpu)),
        [ATTR.requiredSkill1]: ELECTRONICS_UPGRADES_SKILL,
        [ATTR.requiredSkill1Level]: tier.skill,
        [ATTR.techLevel]: tier.techLevel,
        [ATTR.metaLevel]: tier.metaLevel,
        [ATTR.metaGroupID]: tier.metaGroupID,
        [ATTR.dataStorageAdded]: m3,
        [ATTR.cargoMultiplier]: null,
        [ATTR.structureMultiplier]: null,
        [ATTR.velocityMultiplier]: null,
        ...(tier.key === "t2" ? { 1768: 11347 } : {}),
      },
      removeEffects: [...REMOVE_EFFECTS],
    }));
  }));
  extensions.list = Object.freeze(list);
  return extensions.list;
}

const isExtension = (typeID) => Number(typeID) >= FIRST_EXTENSION_TYPE_ID && Number(typeID) < FIRST_EXTENSION_TYPE_ID + SIZES.length * TIERS.length;
const extensionOf = (typeID) => (isExtension(typeID) ? extensions()[Number(typeID) - FIRST_EXTENSION_TYPE_ID] : null);

// Tech 1 is minerals and a few Micro Circuits. Tech 2 is the tech 1 module with intact salvage
// and the rarer minerals, invented from the tech 1 blueprint. The meta models come from loot only.
const T1_MATERIALS = Object.freeze([[34, 1000], [35, 400], [36, 150], [37, 200], [PART.microCircuit, 2]]);
const T2_MATERIALS = Object.freeze([[PART.logicCircuit, 2], [PART.interfaceCircuit, 1], [38, 60], [39, 10], [40, 2]]);
const INVENTION = Object.freeze({
  time: 13800,
  materials: [[20418, 2], [20414, 2]], // Datacore - Electronic Engineering, Datacore - Quantum Physics
  skills: [[11453, 1], [11455, 1], [21791, 1]], // Electronic Engineering, Quantum Physics, Minmatar Encryption Methods
  probability: 0.34,
  runs: 10,
});

// Every blueprint: { typeID, productTypeID, kind: "chip" | "extension", name, techLevel,
// metaGroupID, icon, marketGroupID, cloneFrom, priceScale, manufacturing, invention? }.
function blueprints() {
  if (blueprints.list) return blueprints.list;
  const list = [];
  chips().forEach((chip, index) => {
    const recipe = CHIP_RECIPES[index];
    list.push(Object.freeze({
      typeID: FIRST_CHIP_BLUEPRINT_TYPE_ID + index, productTypeID: chip.typeID, kind: "chip",
      name: `${chip.name} Blueprint`, techLevel: 1, metaGroupID: 1, icon: chip.icon,
      marketGroupID: CHIP_BLUEPRINT_MARKET_GROUP_ID, cloneFrom: CHIP_CLONE_BLUEPRINT,
      // A blueprint costs ten times what it makes, as CCP's container blueprints roughly do.
      basePrice: chip.basePrice * 10,
      manufacturing: { time: recipe.time, materials: recipe.materials.map((pair) => [...pair]), skills: recipe.skills.map((pair) => [...pair]) },
    }));
  });
  SIZES.forEach((size, sizeIndex) => {
    const t1 = extensions()[sizeIndex * TIERS.length];
    const t2 = extensions()[sizeIndex * TIERS.length + TIERS.length - 1];
    const t1BlueprintTypeID = FIRST_EXTENSION_BLUEPRINT_TYPE_ID + sizeIndex * 2;
    const scale = (pairs) => pairs.map(([typeID, quantity]) => [typeID, Math.max(1, Math.round(quantity * size.buildScale))]);
    const shared = { kind: "extension", icon: ICONS.storage, marketGroupID: MARKET_GROUPS.extensionBlueprints.marketGroupID, cloneFrom: EXTENSION_CLONE_BLUEPRINT, buildScale: size.buildScale };
    list.push(Object.freeze({
      ...shared, typeID: t1BlueprintTypeID, productTypeID: t1.typeID, name: `${t1.name} Blueprint`, techLevel: 1, metaGroupID: 1,
      manufacturing: { time: size.time, materials: scale(T1_MATERIALS), skills: [[INDUSTRY_SKILL, 1]] },
      invention: { ...INVENTION, productTypeID: t1BlueprintTypeID + 1 },
    }));
    list.push(Object.freeze({
      ...shared, typeID: t1BlueprintTypeID + 1, productTypeID: t2.typeID, name: `${t2.name} Blueprint`, techLevel: 2, metaGroupID: 2,
      manufacturing: { time: size.time * 2, materials: [[t1.typeID, 1], ...scale(T2_MATERIALS)], skills: [[INDUSTRY_SKILL, 5], [11453, 1], [11455, 1]] },
    }));
  });
  blueprints.list = Object.freeze(list);
  return blueprints.list;
}

const materialList = (pairs) => pairs.map(([typeID, quantity]) => ({ quantity, typeID }));
const skillList = (pairs) => pairs.map(([typeID, level]) => ({ level, typeID }));

function manufacturingActivity(blueprint) {
  const m = blueprint.manufacturing;
  return { materials: materialList(m.materials), products: [{ quantity: 1, typeID: blueprint.productTypeID }], skills: skillList(m.skills), time: m.time };
}

function inventionActivity(invention) {
  return {
    materials: materialList(invention.materials),
    products: [{ probability: invention.probability, quantity: invention.runs, typeID: invention.productTypeID }],
    skills: skillList(invention.skills),
    time: invention.time,
  };
}

module.exports = {
  DATA_STORAGE_FLAG,
  DATACORE_TYPE_ID,
  FIRST_CHIP_TYPE_ID,
  FIRST_EXTENSION_TYPE_ID,
  FIRST_CHIP_BLUEPRINT_TYPE_ID,
  FIRST_EXTENSION_BLUEPRINT_TYPE_ID,
  CHIP_CLONE_BLUEPRINT,
  EXTENSION_CLONE_SOURCE,
  EXTENSION_CLONE_BLUEPRINT,
  BAY_EXTENSION_GROUP_ID,
  BAY_EXTENSION_GROUP_NAME,
  ATTR,
  ATTRIBUTES,
  ICONS,
  MARKET_GROUPS,
  CHIPS,
  DATACORE,
  SIZES,
  TIERS,
  chips,
  chipOf,
  isChip,
  isDatacore,
  extensions,
  extensionOf,
  isExtension,
  blueprints,
  manufacturingActivity,
  inventionActivity,
};
