"use strict";

// Fuel in NPC wrecks (ported from Scarlet's npcLootOverhaul.js rollFuel). Almost every ship has
// fuel in its bay, so a wreck drops what was left there: the isotope its people refine (Amarr and
// the cartels near them helium, and so on), in a share of a bay sized for the hull. Frigates and
// destroyers leave fuel only now and then, and little of it. Fuel blocks are not ship fuel and turn
// up only as cargo, mostly on haulers.
//
// The game calls rollNpcLootEntries for every NPC drop; server/index.js adds these to its result.

const catalog = require("../../defs/catalog");

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

// Per hull: [chance of fuel, typical peak recharge GJ/s, chance of blocks as cargo, min blocks, max blocks].
const FUEL_BY_HULL = Object.freeze({
  frigate: [0.25, 5, 0.02, 2, 10], destroyer: [0.25, 4.6, 0.02, 2, 12],
  cruiser: [0.95, 7.5, 0.03, 5, 25], battlecruiser: [0.95, 10, 0.03, 5, 30],
  battleship: [0.97, 12.9, 0.04, 10, 60], capital: [1, 36, 0.1, 100, 600], hauler: [0.98, 4.5, 0.2, 20, 150],
});
// Share of the bay left in the wreck, [low, high].
const FILL_BY_HULL = Object.freeze({ frigate: [0.03, 0.1], destroyer: [0.03, 0.1] });
const FILL_DEFAULT = Object.freeze([0.15, 0.85]);

const RACE_BY_FACTION = Object.freeze({
  amarr: "amarr", blood: "amarr", sansha: "amarr",
  caldari: "caldari", guristas: "caldari", mordu: "caldari",
  gallente: "gallente", serpentis: "gallente", sisters: "gallente",
  minmatar: "minmatar", angel: "minmatar", thukker: "minmatar",
});
const FACTION_BY_ID = Object.freeze({
  500010: "guristas", 500011: "angel", 500012: "blood", 500019: "sansha", 500020: "serpentis",
  500003: "amarr", 500001: "caldari", 500002: "minmatar", 500004: "gallente",
  500018: "mordu", 500016: "sisters", 500015: "thukker", 500007: "amarr", 500008: "amarr",
});
const FACTION_BY_NAME = Object.freeze([
  [/guristas|\bpith/i, "guristas"],
  [/angel|\bgist|domination/i, "angel"],
  [/blood raider|dark blood|\bcorp(?:ii|ior|um|atis|us)\b|\bblood\b/i, "blood"],
  [/sansha|\bcent(?:ii|ior|um|atis|us)\b/i, "sansha"],
  [/serpentis|\bcorel/i, "serpentis"],
  [/mordu/i, "mordu"],
  [/sisters|\bsoe\b/i, "sisters"],
  [/thukker/i, "thukker"],
  [/imperial|amarr|ammatar|khanid|sarum/i, "amarr"],
  [/caldari|\bstate\b|taibu|kaalakiota/i, "caldari"],
  [/federation|gallente|federal/i, "gallente"],
  [/republic|minmatar|tribal/i, "minmatar"],
]);

const NOT_A_SHIP = /sentry|container|structure|billboard|cloud|cache|capture point|infrastructure hub|beacon|bunker|tower|stargate|station|wreck|cargo|asteroid$|deadspace overseer's belongings|drone/i;

// "frigate" ... "capital", or null for things that are not ships (drones carry no fuel bay).
function classifySize(groupName, typeName) {
  const group = String(groupName || "");
  const text = `${group} ${typeName || ""}`;
  if (!group && !typeName) return null;
  if (NOT_A_SHIP.test(group)) return null;
  if (/titan|supercarrier|carrier|dreadnought|force auxiliary|capital|mothership/i.test(text)) return "capital";
  if (/industrial command ship|\b(?:orca|porpoise)\b/i.test(text)) return "battlecruiser";
  if (/mining barge|exhumer/i.test(group)) return "cruiser";
  if (/hauler|industrial|convoy|transport|freighter/i.test(text)) return "hauler";
  if (/battle\s*cruiser/i.test(text)) return "battlecruiser";
  if (/battleship/i.test(text)) return "battleship";
  if (/destroyer/i.test(text)) return "destroyer";
  if (/cruiser/i.test(text)) return "cruiser";
  return "frigate";
}

function raceOf(source, random) {
  const byID = FACTION_BY_ID[toInt(source.factionID)];
  const text = `${source.npcTypeName || ""} ${source.factionName || ""} ${source.profileID || ""}`;
  const faction = byID || (FACTION_BY_NAME.find(([pattern]) => pattern.test(text)) || [])[1];
  return RACE_BY_FACTION[faction] || catalog.ISOTOPES[Math.floor(random() * catalog.ISOTOPES.length)].race;
}

const between = (random, low, high) => low + Math.floor(random() * (high - low + 1));

// source: the loot roll's source (npcTypeName, npcGroupName, factionName, factionID, profileID).
// -> [{ typeID, quantity }]
function rollFuel(source, random = Math.random) {
  const size = classifySize(source.npcGroupName, source.npcTypeName);
  if (!size) return [];
  const [odds, peak, blockOdds, blockLow, blockHigh] = FUEL_BY_HULL[size];
  const race = raceOf(source, random);
  const iso = catalog.ISOTOPES.find((row) => row.race === race) || catalog.ISOTOPES[0];
  const drops = [];
  if (random() < odds) {
    const units = catalog.fuelBayCapacity(peak) / catalog.gradeOf(1).volume;
    const [low, high] = FILL_BY_HULL[size] || FILL_DEFAULT;
    const fill = low + (high - low) * random();
    drops.push({ typeID: iso.typeID, quantity: Math.min(Math.floor(units), Math.max(1, Math.round(units * fill))) });
  }
  if (random() < blockOdds) drops.push({ typeID: iso.fuelBlockTypeID, quantity: between(random, blockLow, blockHigh) });
  return drops;
}

module.exports = { rollFuel, _testing: { classifySize, raceOf, FUEL_BY_HULL } };
