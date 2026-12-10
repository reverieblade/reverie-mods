"use strict";

// Data Storage Extensions in NPC loot (doc/REVERIE_DATA.md, "Where to find them"). Ported from
// the Scarlet build's npcLootOverhaul.js rollDataExtensions with the same chances: Sleeper,
// Drifter and Triglavian ships carry one far more often than anyone else, the size follows the
// hull, and the quality is the usual module roll, with meta spread over the four meta levels.
//
// EveJS's own loot tables have no overhaul context, so the NPC's size and rank come from its
// type's name and group, with Holds and Bays' classifier (the mod requires it).
//
// Only while the type layer is on, so a type the server does not know never drops. Setting
// extensionLoot scales the chance; 0 turns it off.

const path = require("path");
const { number, layerData } = require("./game");
const family = require("./family");

const holdsLoot = () => require(path.join(__dirname, "..", "..", "..", "reverie-holds", "server", "lib", "npcBayLoot"));

const CHANCE = Object.freeze({ ancient: 0.08, other: 0.02 });
const ANCIENT = /sleeper|drifter|triglavian/i;
const META_LEVELS = Object.freeze([["m1", 4], ["m2", 3], ["m3", 2], ["m4", 1]]);
// The share of each quality when a module drops, and how much a kill holds, by rank (the Scarlet
// build's MODULE_QUALITY and LUCK, as Holds and Bays has them).
const MODULE_QUALITY = Object.freeze({
  common: [["t1", 78.9], ["meta", 21], ["t2", 0.1], ["faction", 0]],
  elite: [["t1", 63.4], ["meta", 36], ["t2", 0.6], ["faction", 0]],
  faction: [["t1", 53.5], ["meta", 42], ["t2", 1.5], ["faction", 3]],
  burner: [["t1", 40], ["meta", 52], ["t2", 8], ["faction", 0]],
});
const LUCK = Object.freeze({
  common: [[0.5, 18], [1, 65], [1.6, 15], [2.2, 2]],
  elite: [[0.6, 12], [1, 63], [1.7, 21], [2.4, 4]],
  faction: [[0.7, 8], [1, 60], [1.8, 25], [2.6, 7]],
  burner: [[0.8, 5], [1, 55], [1.8, 30], [2.6, 10]],
});
const BAND_BY_SIZE = Object.freeze({
  frigate: "small", destroyer: "small", hauler: "small", cruiser: "medium", battlecruiser: "medium",
  battleship: "large", capital: "large",
});

function pickWeighted(random, entries) {
  const total = entries.reduce((sum, entry) => sum + Math.max(0, entry[1]), 0);
  if (!(total > 0)) return null;
  let roll = random() * total;
  for (const entry of entries) {
    roll -= Math.max(0, entry[1]);
    if (roll < 0) return entry[0];
  }
  return entries[entries.length - 1][0];
}

// The Data Storage Extension an NPC of this kind drops, or null: { typeID, quantity }.
// source: { npcTypeName, npcGroupName, random }.
function rollExtension(source = {}) {
  if (!layerData()) return null;
  const tune = number("extensionLoot", 1, 0, 5);
  if (!(tune > 0)) return null;
  const random = typeof source.random === "function" ? source.random : Math.random;
  const name = String(source.npcTypeName || "");
  const group = String(source.npcGroupName || "");
  const size = holdsLoot().classifySize(group, name);
  if (!size) return null;
  const rank = holdsLoot().rankOf(name);
  const luck = pickWeighted(random, LUCK[rank]);
  const base = ANCIENT.test(`${group} ${name}`) ? CHANCE.ancient : CHANCE.other;
  if (!(random() < Math.min(0.5, base * tune * Math.sqrt(luck)))) return null;
  const quality = pickWeighted(random, MODULE_QUALITY[rank]);
  const tier = quality === "t2" ? "t2" : quality === "faction" ? "m4"
    : quality === "meta" ? pickWeighted(random, META_LEVELS) : "t1";
  const band = BAND_BY_SIZE[size] || "small";
  const chosen = family.extensions().find((variant) => variant.size === band && variant.tier === tier);
  return chosen ? { typeID: chosen.typeID, quantity: 1 } : null;
}

module.exports = { rollExtension, CHANCE };
