"use strict";

// Where schematics turn up (doc/REVERIE_MODIFICATIONS.md "Where recipes come from"). The rates
// are the `drops` section of server/catalogue.json, read again whenever that file changes.
// Nothing here touches the game: index.js hands in what it knows of the source and adds the
// schematic this returns to the loot.

const catalogue = () => require("./catalogue");

const FACTION_NAMES = /\b(?:dread guristas|domination|dark blood|true sansha|shadow serpentis|dread|dark corp|true cent|shadow corel)|\b(?:navy|fleet|imperial navy|caldari navy|federation navy|republic fleet|ammatar navy|khanid navy|concord|ded)\b/i;
const ELITE_NAMES = /\b(?:commander|overseer|elite|veteran|chief|captain|lieutenant|lord|general|admiral|boss|leader|warden|dire|elder|arch|sentient|primus|overmind)\b/i;
const MINER_NAMES = /\b(?:mining|miner|barge|exhumer|venture|prospect|procurer|retriever|covetor|skiff|mackinaw|hulk)\b/i;
const DRONE_NAMES = /\b(?:rogue drone|drone|hive|swarm|infester|render|splinter|strain|alvi|alvum|alvatis|alvus)\b/i;
const SIZE_NAMES = [
  ["capital", /\b(?:titan|supercarrier|carrier|dreadnought|mothership|force auxiliary|capital)\b/i],
  ["battleship", /\bbattleship\b/i],
  ["battlecruiser", /\bbattlecruiser\b/i],
  ["cruiser", /\bcruiser\b/i],
  ["destroyer", /\bdestroyer\b/i],
];

// "officer", "faction", "elite" or "common", from the NPC's group and name.
function rankOf({ name = "", groupName = "" }) {
  const text = `${groupName} ${name}`;
  if (/\bofficer\b/i.test(groupName)) return "officer";
  if (FACTION_NAMES.test(text)) return "faction";
  if (ELITE_NAMES.test(text)) return "elite";
  return "common";
}

function sizeOf({ groupName = "" }) {
  for (const [size, pattern] of SIZE_NAMES) if (pattern.test(groupName)) return size;
  return "frigate";
}

function themeOf({ name = "", groupName = "" }) {
  const text = `${groupName} ${name}`;
  if (MINER_NAMES.test(text)) return "miner";
  if (DRONE_NAMES.test(text)) return "drone";
  return null;
}

function weighted(weights, random) {
  const total = weights.reduce((sum, weight) => sum + Math.max(0, Number(weight) || 0), 0);
  if (total <= 0) return -1;
  let roll = random() * total;
  for (let index = 0; index < weights.length; index += 1) {
    roll -= Math.max(0, Number(weights[index]) || 0);
    if (roll < 0) return index;
  }
  return weights.length - 1;
}

// Whether the game knows a schematic's type yet (index.js sets it). A family added to the
// catalogue drops only once the type layer that carries its schematics is on, so no wreck is ever
// given a type the server cannot load.
let typeKnown = () => true;
function setTypeCheck(check) {
  typeKnown = typeof check === "function" ? check : () => true;
}

// One schematic: a tier from `tiers` (weights for I to V) and a family from the theme's list, or
// from every family. Returns { typeID, tier, family } or null.
// `familyKeys`, when given, limits the families as a theme does.
function pickSchematic({ tiers, theme = null, familyKeys = null, random = Math.random }) {
  const cat = catalogue().current();
  const index = weighted(Array.isArray(tiers) ? tiers : [], random);
  if (index < 0) return null;
  const tier = index + 1;
  const ready = (family) => {
    // A family for another mod's modules stays out where the server has none of them.
    if (family.active === false) return false;
    try { return typeKnown(family.schematics[0].typeID) !== false; } catch (_) { return false; }
  };
  const themed = Array.isArray(familyKeys) ? familyKeys : theme && ((cat.raw.drops || {}).themes || {})[theme];
  const families = Array.isArray(themed) ? themed.map((key) => cat.byKey.get(key)).filter(Boolean).filter(ready) : [];
  const pool = families.length ? families : cat.families.filter(ready);
  if (!pool.length) return null;
  const family = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  const schematic = family.schematics[tier - 1];
  return schematic ? { typeID: schematic.typeID, tier, family: family.key } : null;
}

// What one NPC wreck adds: [] or [{ typeID, quantity: 1 }]. `npc` is { name, groupName };
// `weaveDepth` is the depth of a generated system (1 to 6), or 0 anywhere else.
function rollWreck({ npc = {}, weaveDepth = 0, random = Math.random }) {
  const drops = (catalogue().current().raw.drops) || {};
  const depth = Math.min(6, Math.max(0, Math.trunc(Number(weaveDepth) || 0)));
  const rank = rankOf(npc);
  const table = depth > 0 && Array.isArray(drops.weave) && drops.weave[depth - 1]
    ? drops.weave[depth - 1]
    : (drops.wreck || {})[rank];
  if (!table) return [];
  // Officers are not made any likelier by their hull; everything else carries more in a bigger one.
  const size = sizeOf(npc);
  const factor = rank === "officer" ? 1 : Number((drops.sizeFactor || {})[size]) || 1;
  if (random() >= Math.min(1, (Number(table.chance) || 0) * factor)) return [];
  const picked = pickSchematic({ tiers: table.tiers, theme: themeOf(npc), random });
  return picked ? [{ typeID: picked.typeID, quantity: 1, tier: picked.tier }] : [];
}

const clampDepth = (value) => Math.min(6, Math.max(0, Math.trunc(Number(value) || 0)));

// What one site container adds. `band` is "highsec", "lowsec", "nullsec" or "wormhole";
// `weaveDepth` (1 to 6) takes its place in a generated system.
function rollContainer({ band = "nullsec", weaveDepth = 0, random = Math.random }) {
  const drops = (catalogue().current().raw.drops) || {};
  const rules = drops.containers || {};
  const depth = clampDepth(weaveDepth);
  let chance = 0;
  let tiers = null;
  if (depth > 0) {
    chance = Number((rules.weaveChance || [])[depth - 1]) || 0;
    tiers = ((drops.weave || [])[depth - 1] || {}).tiers;
  } else if (rules[band]) {
    chance = Number(rules[band].chance) || 0;
    tiers = rules[band].tiers;
  }
  if (!tiers || random() >= chance) return [];
  const picked = pickSchematic({ tiers, random });
  return picked ? [{ typeID: picked.typeID, quantity: 1, tier: picked.tier }] : [];
}

// What one hull section of a weave landmark adds, by the system's depth.
function rollDerelict({ weaveDepth = 1, random = Math.random }) {
  const drops = (catalogue().current().raw.drops) || {};
  const depth = Math.max(1, clampDepth(weaveDepth));
  const chance = Number(((drops.derelicts || {}).chance || [])[depth - 1]) || 0;
  const tiers = ((drops.weave || [])[depth - 1] || {}).tiers;
  if (!tiers || random() >= chance) return [];
  const picked = pickSchematic({ tiers, random });
  return picked ? [{ typeID: picked.typeID, quantity: 1, tier: picked.tier }] : [];
}

// What one successful salvage of an NPC's wreck adds. `npc` is the { name, groupName } of the
// NPC the wreck came from, and a wreck with no NPC behind it gives nothing. The tiers are the
// wreck table's for that rank, so a weak NPC's wreck gives only the low tiers.
function rollSalvage({ npc = null, random = Math.random }) {
  if (!npc) return [];
  const drops = (catalogue().current().raw.drops) || {};
  const chance = Number((drops.salvage || {}).chance) || 0;
  const table = (drops.wreck || {})[rankOf(npc)];
  if (!table || random() >= chance) return [];
  const picked = pickSchematic({ tiers: table.tiers, theme: themeOf(npc), random });
  return picked ? [{ typeID: picked.typeID, quantity: 1, tier: picked.tier }] : [];
}

// A module's grade for reprocessing: from its meta group (dogma attribute 1692) where it has
// one, otherwise from its meta level (633).
function gradeOf(attributes = {}) {
  const metaGroup = Math.trunc(Number(attributes["1692"]) || 0);
  if (metaGroup === 5) return "officer";
  if (metaGroup === 6) return "deadspace";
  if (metaGroup === 3 || metaGroup === 4) return "faction";
  if (metaGroup === 2) return "tech2";
  if (metaGroup === 1) return "tech1";
  const metaLevel = Number(attributes["633"]) || 0;
  if (metaLevel >= 10) return "deadspace";
  if (metaLevel >= 6) return "faction";
  if (metaLevel >= 5) return "tech2";
  return "tech1";
}

// What reprocessing `quantity` units of one module adds, one roll per unit. `familyKeys` are the
// families that work on the module's kind; with none, any family can come out.
function rollReprocess({ grade = "tech1", familyKeys = [], quantity = 1, random = Math.random }) {
  const rules = ((catalogue().current().raw.drops) || {}).reprocess || {};
  const chance = Number(rules.chance) || 0;
  const tiers = (rules.tiers || {})[grade] || (rules.tiers || {}).tech1;
  if (!tiers || chance <= 0) return [];
  const out = [];
  const units = Math.max(0, Math.trunc(Number(quantity) || 0));
  // One roll per unit, worked out by jumping from one success to the next (a geometric gap), so
  // a stack of any size costs only as many steps as it gives schematics.
  const certain = chance >= 1;
  let unit = -1;
  while (out.length < 1000) {
    unit += certain ? 1 : 1 + Math.floor(Math.log(1 - random()) / Math.log(1 - chance));
    if (!(unit < units)) break;
    const picked = pickSchematic({ tiers, familyKeys: familyKeys.length ? familyKeys : null, random });
    if (picked) out.push({ typeID: picked.typeID, quantity: 1, tier: picked.tier });
  }
  return out;
}

module.exports = { rankOf, sizeOf, themeOf, weighted, pickSchematic, rollWreck, rollContainer, rollDerelict, rollSalvage, rollReprocess, gradeOf, setTypeCheck };
