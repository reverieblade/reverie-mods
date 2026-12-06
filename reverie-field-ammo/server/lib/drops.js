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

module.exports = { rankOf, sizeFactorOf, themeOf, pickSchematic, rollWreck, rollSalvage, setTypeCheck };
