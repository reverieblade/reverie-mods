"use strict";

// Composite scrap (README.md "Composite scrap", doc/SALVAGE.md): the advanced
// materials of Tech II construction, recovered from wrecks instead of moons.
//
// A Tech II hull is built from components made of moon composites (Fernite
// Carbide, Fullerides, Ferrogel and the rest). Its wreck still holds a few
// percent of them as scrap, which any reprocessing facility turns back into
// the composites. Three kinds of wreck hold any:
//
//   - a ship whose own recipe holds composites (a pilot's Tech II hull);
//   - an elite or commander NPC, which flies advanced plating and electronics:
//     a share of what the Tech II hull of its size and people holds;
//   - an officer, which holds the most.
//
// An ordinary NPC and a Tech I hull hold none, so a pilot who wants composites
// has to know which wrecks to look for. Which carbide comes out follows who
// built the hull: Minmatar and Angel hulls hold Fernite Carbide, Caldari and
// Guristas Titanium Carbide, Gallente and Serpentis Crystalline Carbonide,
// Amarr, Blood Raider and Sansha Tungsten Carbide.
//
// The scrap rides with the wreck's salvaged parts (server/index.js, the
// salvage.rewardEntries hook), so a salvager brings it in from a plain wreck,
// a cut wreck hands it out in its containers, and a Wreck Breaker ruins half.
//
// Tunable (lib/game.js): EVEJS_SALVAGE_COMPOSITES, the share of a hull's
// composites left in its wreck (0.03; 0 turns the scrap off).

const { game, number } = require("./game");

const COMPOSITE_GROUP = "Composite";
const RECOVERY = 0.03;

// The moon composites, by name in CCP's data.
const C = Object.freeze({
  crystallineCarbonide: 16670,
  titaniumCarbide: 16671,
  tungstenCarbide: 16672,
  ferniteCarbide: 16673,
  sylramicFibers: 16678,
  fullerides: 16679,
  phenolicComposites: 16680,
  nanotransistors: 16681,
  hypersynapticFibers: 16682,
  ferrogel: 16683,
  fermionicCondensates: 17317,
  photonicMetamaterials: 33359,
  terahertzMetamaterials: 33360,
  plasmonicMetamaterials: 33361,
  nonlinearMetamaterials: 33362,
});

// One unit reprocesses into `contents`, in about the proportions a Tech II
// hull holds them. `key` is the composite the count is taken from.
const FIRST_TYPE_ID = 992_900;
const SCRAPS = Object.freeze([
  { typeID: 992_900, key: C.ferniteCarbide, name: "Fernite Carbide Scrap", people: "Minmatar", iconID: 3258, volume: 0.5, basePrice: 2_400,
    contents: [[C.ferniteCarbide, 100], [C.sylramicFibers, 22], [C.plasmonicMetamaterials, 1]] },
  { typeID: 992_901, key: C.titaniumCarbide, name: "Titanium Carbide Scrap", people: "Caldari", iconID: 3258, volume: 0.5, basePrice: 2_400,
    contents: [[C.titaniumCarbide, 100], [C.sylramicFibers, 22], [C.nonlinearMetamaterials, 1]] },
  { typeID: 992_902, key: C.crystallineCarbonide, name: "Crystalline Carbonide Scrap", people: "Gallente", iconID: 3258, volume: 0.5, basePrice: 2_400,
    contents: [[C.crystallineCarbonide, 100], [C.sylramicFibers, 22], [C.photonicMetamaterials, 1]] },
  { typeID: 992_903, key: C.tungstenCarbide, name: "Tungsten Carbide Scrap", people: "Amarr", iconID: 3258, volume: 0.5, basePrice: 2_400,
    contents: [[C.tungstenCarbide, 100], [C.sylramicFibers, 22], [C.terahertzMetamaterials, 1]] },
  { typeID: 992_904, key: C.fullerides, name: "Composite Circuitry Scrap", iconID: 3261, volume: 0.5, basePrice: 9_000,
    contents: [[C.fullerides, 10], [C.phenolicComposites, 9], [C.nanotransistors, 4]] },
  { typeID: 992_905, key: C.ferrogel, name: "Reactor Core Scrap", iconID: 3250, volume: 1, basePrice: 40_000,
    contents: [[C.ferrogel, 4], [C.hypersynapticFibers, 2], [C.fermionicCondensates, 1]] },
]);
const SCRAP_TYPE_IDS = Object.freeze(SCRAPS.map((scrap) => scrap.typeID));

// What a pilot reads on each scrap's Show Info.
function descriptionOf(scrap) {
  if (scrap.people) {
    return `Armor plating cut from the wreck of an advanced ${scrap.people} hull, too badly torn to be fitted to a ship again. ` +
      "The carbide and fibers it was pressed from can be recovered at any reprocessing facility.";
  }
  if (scrap.key === C.fullerides) {
    return "Boards and wiring stripped from the electronics of an advanced ship after its destruction. " +
      "The composites they were built from can be recovered at any reprocessing facility.";
  }
  return "Fragments of the reactor core and field regulators of an advanced ship, which salvagers seldom find in a state worth carrying home. " +
    "They can be reprocessed into the rare composites that such systems are built from.";
}

// What an NPC's wreck holds of the stand-in hull's composites.
const GRADES = Object.freeze({ elite: 0.25, commander: 0.5, officer: 1 });
// The pirates' elite ships by their own names (Arch Gistii, Dire Pithi, Elder
// Corpii, Centii Loyal, Coreli Guardian and their larger kin), which are not
// the common "Arch Angel" or "Dire Guristas" of the null security belts.
const ELITE_NAMES = /\b(?:arch gist\w+|dire pith\w+|elder corp\w+|cent\w+ loyal|corel\w+ guardian|elite|sentient|overseer)\b/i;

// Whose hull it is, from the words in an NPC's name and group.
const PEOPLE = Object.freeze([
  ["minmatar", /\b(?:angel|gist\w*|domination|minmatar|republic|thukker)\b/i],
  ["caldari", /\b(?:guristas?|pith\w*|caldari|state|mordu'?s?)\b/i],
  ["gallente", /\b(?:serpentis|core|corel\w*|shadow|gallente|federation)\b/i],
  ["amarr", /\b(?:blood|corpi\w*|corpu\w*|sansha'?s?|centi\w*|centu\w*|amarr|imperial|khanid|ammatar)\b/i],
]);
const RACE_IDS = Object.freeze({ 1: "caldari", 2: "minmatar", 4: "amarr", 8: "gallente" });

// The Tech II hull that stands for an elite NPC of each size and people.
const STAND_INS = Object.freeze({
  minmatar: { frigate: "Wolf", destroyer: "Sabre", cruiser: "Muninn", hauler: "Muninn", battlecruiser: "Sleipnir", battleship: "Vargur", capital: "Vargur" },
  caldari: { frigate: "Harpy", destroyer: "Flycatcher", cruiser: "Cerberus", hauler: "Cerberus", battlecruiser: "Nighthawk", battleship: "Golem", capital: "Golem" },
  gallente: { frigate: "Enyo", destroyer: "Eris", cruiser: "Deimos", hauler: "Deimos", battlecruiser: "Astarte", battleship: "Kronos", capital: "Kronos" },
  amarr: { frigate: "Retribution", destroyer: "Heretic", cruiser: "Zealot", hauler: "Zealot", battlecruiser: "Absolution", battleship: "Paladin", capital: "Paladin" },
});
// A capital NPC holds this many battleships' worth.
const CAPITAL_MULTIPLE = 8;
const SHIP_CATEGORY = 6;

const registry = () => game("services/inventory/itemTypeRegistry");
const typeOf = (typeID) => registry().resolveItemByTypeID(Number(typeID)) || null;

function recovery() {
  return Math.max(0, Math.min(1, number("EVEJS_SALVAGE_COMPOSITES", RECOVERY)));
}

function isComposite(typeID) {
  const type = typeOf(typeID);
  return Boolean(type) && String(type.groupName || "") === COMPOSITE_GROUP;
}

function manufacturingOf(typeID) {
  try {
    const blueprint = game("services/industry/industryStaticData").getBlueprintDefinitionByProductTypeID(Number(typeID));
    return (blueprint && blueprint.activities && blueprint.activities.manufacturing) || null;
  } catch (_) {
    return null;
  }
}

// The composites in everything a type is built from, { compositeTypeID: quantity }.
function addComposites(typeID, multiple, out, depth) {
  if (isComposite(typeID)) {
    out[typeID] = (out[typeID] || 0) + multiple;
    return;
  }
  const job = depth < 4 ? manufacturingOf(typeID) : null;
  if (!job || !Array.isArray(job.materials)) return;
  const product = (job.products || []).find((entry) => Number(entry.typeID) === Number(typeID));
  const made = Math.max(1, Number(product && product.quantity) || 1);
  for (const row of job.materials) {
    const quantity = Number(row.quantity);
    if (quantity > 0) addComposites(Number(row.typeID), multiple * quantity / made, out, depth + 1);
  }
}

let cache = new Map();
// { compositeTypeID: quantity } built into a type, or null when it holds none.
function compositesOf(typeID) {
  const key = Number(typeID) || 0;
  if (key <= 0) return null;
  if (cache.has(key)) return cache.get(key);
  const out = {};
  addComposites(key, 1, out, 0);
  const found = Object.keys(out).length ? out : null;
  cache.set(key, found);
  return found;
}

function hullByName(name) {
  for (const match of registry().listExactItemMatchesByName(name) || []) {
    if (Number(match.categoryID) === SHIP_CATEGORY) return Number(match.typeID);
  }
  return 0;
}

function peopleOf(text) {
  for (const [people, pattern] of PEOPLE) if (pattern.test(text)) return people;
  return null;
}

function gradeOf(groupName, name) {
  if (/\bofficer\b/i.test(groupName)) return "officer";
  if (/\bcommander\b/i.test(groupName)) return "commander";
  return ELITE_NAMES.test(`${name} ${groupName}`) ? "elite" : null;
}

// What a wreck's source hull holds: { composites, share, grade, people } or null.
// `text` is anything else known of the wreck (its name, its faction).
function sourceOf(sourceTypeID, text = "") {
  const type = typeOf(sourceTypeID);
  if (!type) return null;
  const own = compositesOf(sourceTypeID);
  if (Number(type.categoryID) === SHIP_CATEGORY) {
    return own ? { composites: own, share: 1, grade: "hull", people: RACE_IDS[Number(type.raceID)] || null } : null;
  }
  const name = String(type.name || "");
  const groupName = String(type.groupName || "");
  const grade = gradeOf(groupName, name);
  if (!grade) return null;
  const people = peopleOf(`${name} ${groupName} ${text}`);
  if (!people) return null;
  let size = null;
  try {
    size = require("./npcAlloyLoot").classifySize(groupName, name);
  } catch (_) {
    size = null;
  }
  // An officer flies a battleship whatever its group is called.
  if (!size && grade === "officer") size = "battleship";
  const standIn = size && STAND_INS[people][size];
  const composites = standIn ? compositesOf(hullByName(standIn)) : null;
  if (!composites) return null;
  return { composites, share: GRADES[grade] * (size === "capital" ? CAPITAL_MULTIPLE : 1), grade, people };
}

// The scrap a wreck holds, [{ itemType, quantity }] in the salvager's grant
// shape. options.share is the part of the hull still on the wreck (1 =
// untouched); options.text is the wreck's own name and faction.
function scrapFor(sourceTypeID, random = Math.random, options = {}) {
  const rate = recovery();
  if (!(rate > 0)) return [];
  let source = null;
  try {
    source = sourceOf(sourceTypeID, options.text || "");
  } catch (_) {
    source = null;
  }
  if (!source) return [];
  const left = Number.isFinite(Number(options.share)) ? Math.max(0, Math.min(1, Number(options.share))) : 1;
  const fraction = rate * source.share * left;
  const out = [];
  for (const scrap of SCRAPS) {
    // The scrap types come with the mod's type layer; without it there is nothing to hand out.
    if (!typeOf(scrap.typeID)) continue;
    const held = Number(source.composites[scrap.key]) || 0;
    const per = scrap.contents.find(([typeID]) => typeID === scrap.key)[1];
    const count = held * fraction / per;
    // A fraction of a unit is a chance of one, so small hulls give the rare
    // scrap now and then and the share holds on average.
    const quantity = Math.floor(count) + (random() < count % 1 ? 1 : 0);
    if (quantity > 0) out.push({ itemType: scrap.typeID, quantity });
  }
  return out;
}

function resetCache() {
  cache = new Map();
}

module.exports = {
  C,
  SCRAPS,
  SCRAP_TYPE_IDS,
  FIRST_TYPE_ID,
  GRADES,
  descriptionOf,
  compositesOf,
  sourceOf,
  scrapFor,
  resetCache,
};
