"use strict";

// Where ammunition schematics turn up (doc/REVERIE_AMMO.md "Schematics"): now and then in the
// wreck of an NPC, and more rarely from salvaging one. The rates are in server/defaults.json and
// the mod's settings, read again whenever either file changes. Nothing here touches the game:
// index.js hands in what it knows of the NPC and places the schematic this returns.
//
// A pirate carries the schematics of the ammunition it shoots more often than any other, so a
// pilot who wants crystal parts hunts the Blood Raiders and one who wants missile parts hunts the
// Guristas.

const catalog = require("../../defs/catalog");
const ids = require("../../defs/ids.json");
const settings = require("./settings");

const FACTION_NAMES = /\b(?:dread guristas|domination|dark blood|true sansha|shadow serpentis|dread|dark corp|true cent|shadow corel)|\b(?:navy|fleet|concord|ded)\b/i;
const ELITE_NAMES = /\b(?:commander|overseer|elite|veteran|chief|captain|lieutenant|lord|general|admiral|boss|leader|warden|dire|elder|arch|sentient|primus|overmind)\b/i;
const SIZE_FACTOR = [
  [/\b(?:titan|supercarrier|carrier|dreadnought|capital)\b/i, 4],
  [/\bbattleship\b/i, 3],
  [/\bbattlecruiser\b/i, 2.5],
  [/\bcruiser\b/i, 2],
  [/\bdestroyer\b/i, 1.5],
];
// The families an NPC's own weapons use, by its name or group.
const THEMES = [
  [/\b(?:blood|sansha|amarr|imperial|khanid|ammatar|corpi[a-z]*|centi[a-z]*)\b/i, ["crystal"]],
  [/\b(?:gurista[s]?|pith[a-z]*|caldari|mordu)\b/i, ["missile", "hybrid"]],
  [/\b(?:serpentis|corel[a-z]*|gallente|federation)\b/i, ["hybrid"]],
  [/\b(?:angel|gist[a-z]*|minmatar|republic|domination)\b/i, ["projectile", "missile"]],
];
const THEME_SHARE = 0.7;

function rankOf({ name = "", groupName = "" }) {
  const text = `${groupName} ${name}`;
  if (/\bofficer\b/i.test(groupName)) return "officer";
  if (FACTION_NAMES.test(text)) return "faction";
  if (ELITE_NAMES.test(text)) return "elite";
  return "common";
}
function sizeFactorOf({ groupName = "" }) {
  for (const [pattern, factor] of SIZE_FACTOR) if (pattern.test(groupName)) return factor;
  return 1;
}
function themeOf({ name = "", groupName = "" }) {
  const text = `${groupName} ${name}`;
  for (const [pattern, families] of THEMES) if (pattern.test(text)) return families;
  return null;
}

let typeKnown = () => true;
function setTypeCheck(check) {
  typeKnown = typeof check === "function" ? check : () => true;
}

// One schematic, from the NPC's own kind of ammunition most of the time. -> { typeID, key } or null
function pickSchematic({ npc = {}, random = Math.random }) {
  const all = catalog.schematics().map((entry) => ({ ...entry, typeID: Number(ids.schematics[entry.key]) }))
    .filter((entry) => entry.typeID > 0 && typeKnown(entry.typeID) !== false)
    // A part that burns another mod's fuel is found only where that fuel exists.
    .filter((entry) => !entry.part.needs || entry.part.cost.every(([typeID]) => typeKnown(typeID) !== false));
  if (!all.length) return null;
  const theme = themeOf(npc);
  const themed = theme && random() < THEME_SHARE ? all.filter((entry) => theme.includes(entry.family.key)) : [];
  const pool = themed.length ? themed : all;
  const picked = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  return { typeID: picked.typeID, key: picked.key, name: picked.name };
}

function chanceOf(percentName, npc) {
  const current = settings.current();
  const base = Math.max(0, Number(current[percentName]) || 0) / 100;
  const rank = rankOf(npc);
  const rankFactor = Number((current.rankFactor || {})[rank]) || 1;
  // An officer is not made any likelier by its hull.
  return Math.min(1, base * rankFactor * (rank === "officer" ? 1 : sizeFactorOf(npc)));
}

// What one NPC wreck adds: [] or [{ typeID, quantity: 1 }].
function rollWreck({ npc = {}, random = Math.random }) {
  if (random() >= chanceOf("wreckDropPercent", npc)) return [];
  const picked = pickSchematic({ npc, random });
  return picked ? [{ ...picked, quantity: 1 }] : [];
}

// What one successful salvage of an NPC's wreck adds.
function rollSalvage({ npc = null, random = Math.random }) {
  if (!npc || random() >= chanceOf("salvageDropPercent", npc)) return [];
  const picked = pickSchematic({ npc, random });
  return picked ? [{ ...picked, quantity: 1 }] : [];
}

// ---------------------------------------------------------------------------- designed rounds
//
// Now and then an NPC carries a few designed rounds (the user, 2026-12-07: "NPCs should be allowed
// to occasionally drop custom ammo, but not all the time"). The designs are kept out of the game's
// own loot pools (index.js keepRoundsOutOfLoot), where thousands of them at equal weight crowded
// out everything else, and this roll is the only way one reaches a wreck. The round is of the
// NPC's own kind of ammunition most of the time and of a size its hull would fire.

const SIZE_BAND = [
  [/\b(?:battleship|titan|supercarrier|carrier|dreadnought|capital)\b/i, 2],
  [/\b(?:cruiser|battlecruiser)\b/i, 1],
];
const MISSILE_BANDS = [["rocket", "light"], ["ham", "heavy"], ["cruise", "torpedo"]];

function sizeBandOf({ groupName = "" }) {
  for (const [pattern, band] of SIZE_BAND) if (pattern.test(groupName)) return band;
  return 0;
}
const pickOne = (list, random) => list[Math.min(list.length - 1, Math.floor(random() * list.length))];

// One stack of one design. -> { typeID, key, name, quantity } or null
function pickRound({ npc = {}, random = Math.random }) {
  const theme = themeOf(npc);
  const themed = theme && random() < THEME_SHARE ? catalog.FAMILIES.filter((family) => theme.includes(family.key)) : [];
  const family = pickOne(themed.length ? themed : catalog.FAMILIES, random);
  const band = sizeBandOf(npc);
  const size = family.missile ? catalog.sizeOf(family, pickOne(MISSILE_BANDS[band], random)) : family.sizes[band];
  if (!size) return null;
  // A part that burns another mod's fuel is carried only where that fuel exists.
  const parts = family.slots.map((slot) => pickOne(
    slot.parts.filter((entry) => !entry.needs || entry.cost.every(([typeID]) => typeKnown(typeID) !== false)), random));
  const key = catalog.roundKey(family, size, parts);
  const typeID = Number(ids.rounds[key]);
  if (!(typeID > 0) || typeKnown(typeID) === false) return null;
  // Part of a batch, or a single crystal.
  const batch = catalog.batchOf(family, size);
  const quantity = batch <= 1 ? 1 : Math.max(1, Math.round(batch * (0.2 + 0.8 * random())));
  return { typeID, key, name: catalog.roundName(family, size, parts), quantity };
}

// The designed rounds one NPC wreck adds: [] or [{ typeID, quantity }].
function rollRounds({ npc = {}, random = Math.random }) {
  if (random() >= chanceOf("roundDropPercent", npc)) return [];
  const picked = pickRound({ npc, random });
  return picked ? [picked] : [];
}

module.exports = { rankOf, sizeFactorOf, themeOf, pickSchematic, rollWreck, rollSalvage, pickRound, rollRounds, setTypeCheck };
