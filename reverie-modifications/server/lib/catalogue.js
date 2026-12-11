"use strict";

// The recipe catalogue (server/catalogue.json, doc/REVERIE_MODIFICATIONS.md "Catalogue"), read
// again whenever the file's mtime changes, with lookups built once per read. Nothing here touches
// the game: the engine and the type layer both build on it.
//
// Schematic type IDs: firstTypeID + family.index * 10 + tier (1 to 5), so 988000 + 0..159 for
// the sixteen first families. A family's index never changes once a schematic has dropped.

const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "..", "catalogue.json");
const ROMAN = Object.freeze(["", "I", "II", "III", "IV", "V"]);
const MAX_TIER = 5;

let cache = { mtimeMs: -1, value: null, world: null };

// The game's module data for the matcher (server/lib/matcher.js), set by index.js. With none
// (the offline tests), each family works on its hand groups alone.
let worldSource = null;
function setWorld(source) {
  worldSource = typeof source === "function" ? source : null;
  cache = { mtimeMs: -1, value: null, world: null };
}

// A family's hand groups: group IDs, and names of `groupSets` entries.
function handGroups(family, raw) {
  const groupSets = raw.groupSets || {};
  const groups = new Set();
  for (const entry of family.groups || []) {
    if (typeof entry === "number") groups.add(entry);
    else for (const groupID of groupSets[entry] || []) groups.add(Number(groupID));
  }
  return [...groups];
}

// The hand `penaltyStat` entries, without the comment.
function handPenalties(raw) {
  const out = {};
  for (const [groupID, attr] of Object.entries(raw.penaltyStat || {})) if (Number(attr) > 0) out[groupID] = Number(attr);
  return out;
}

function build(raw, world) {
  const firstTypeID = Number(raw.firstTypeID) || 988000;
  const families = [];
  const byKey = new Map();
  const byTypeID = new Map();
  const valid = (raw.families || []).filter((family) => family && typeof family.key === "string" && Number.isInteger(family.index));
  let matched = null;
  if (world) {
    try {
      matched = require("./matcher.js").match(world, raw, valid, (family) => handGroups(family, raw));
    } catch (error) {
      matched = null;
      lastMatchError = error;
    }
  }
  // The module groups this server has. A family made for another mod's modules (the hull cutters
  // of Reverie's Salvage) is `active` only where those modules exist, so its schematics never
  // drop and never show in the book on a server without them.
  let present = null;
  if (world) {
    try {
      present = new Set(world.moduleTypes().map((type) => Number(type.groupID)));
    } catch (_) {
      present = null;
    }
  }
  for (const family of valid) {
    const customFrom = Number((raw.match || {}).customFrom) || Infinity;
    const groupIDs = (matched ? matched.groups.get(family.key) : handGroups(family, raw).sort((a, b) => a - b))
      .filter((groupID) => !present || groupID < customFrom || present.has(groupID));
    const record = { ...family, groupIDs, active: groupIDs.length > 0, schematics: [] };
    for (let tier = 1; tier <= MAX_TIER; tier += 1) {
      const typeID = firstTypeID + family.index * 10 + tier;
      const schematic = { typeID, tier, family: family.key, name: schematicName(family, tier), skills: requiredSkills(raw, family.key, tier) };
      record.schematics.push(schematic);
      byTypeID.set(typeID, schematic);
    }
    families.push(record);
    byKey.set(family.key, record);
  }
  return {
    raw,
    version: Number(raw.version) || 1,
    firstTypeID,
    tiers: raw.tiers || {},
    attributes: raw.attributes || {},
    mainStat: matched ? matched.mainStat : raw.mainStat || {},
    penaltyStat: matched ? matched.penaltyStat : handPenalties(raw),
    aroundAttrs: matched ? matched.aroundAttrs : new Set(),
    goodByGroup: matched ? matched.goodByGroup : new Map(),
    matched: Boolean(matched),
    components: raw.components || {},
    sizes: raw.sizes || {},
    families,
    byKey,
    byTypeID,
  };
}

// The skills one schematic asks for, as [{typeID, level}] in the ladder's order (Jury Rigging,
// then the family's upgrade, science and Sleeper skills), from `requiredSkills`. A family with no
// entry asks only for the ladder's Jury Rigging level.
const SKILL_ROLES = Object.freeze(["juryRigging", "upgrade", "science", "sleeper"]);
function requiredSkills(raw, familyKey, tier) {
  const block = raw.requiredSkills || {};
  const step = (block.ladder || {})[String(tier)] || {};
  const own = (block.families || {})[familyKey] || {};
  const out = [];
  for (const role of SKILL_ROLES) {
    const level = Math.trunc(Number(step[role]));
    const typeID = Math.trunc(Number(role === "juryRigging" ? block.juryRigging : own[role]));
    if (level >= 1 && typeID > 0 && !out.some((entry) => entry.typeID === typeID)) out.push({ typeID, level: Math.min(level, 5) });
  }
  return out;
}

function schematicName(family, tier) {
  return `${family.name} Schematic ${ROMAN[tier]}`;
}

function current() {
  let mtimeMs = 0;
  try {
    mtimeMs = fs.statSync(FILE).mtimeMs;
  } catch (_) {
    mtimeMs = 0;
  }
  if (cache.value && mtimeMs === cache.mtimeMs) return cache.value;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8").replace(/^﻿/, ""));
    let world = null;
    try {
      world = worldSource ? worldSource() : null;
    } catch (error) {
      lastMatchError = error;
    }
    cache = { mtimeMs, value: build(raw, world) };
  } catch (error) {
    // A half-written file keeps the catalogue read before it.
    if (!cache.value) throw error;
  }
  return cache.value;
}

function family(key) {
  return current().byKey.get(String(key)) || null;
}

function schematicOf(typeID) {
  return current().byTypeID.get(Number(typeID)) || null;
}

function isSchematic(typeID) {
  return current().byTypeID.has(Number(typeID));
}

// Every family that works on modules of this group.
function familiesForGroup(groupID) {
  const id = Number(groupID);
  return current().families.filter((entry) => entry.groupIDs.includes(id));
}

function lastTypeID() {
  const all = [...current().byTypeID.keys()];
  return all.length ? Math.max(...all) : current().firstTypeID;
}

// Every module group some family works on.
function moduleGroups() {
  const out = new Set();
  for (const entry of current().families) for (const groupID of entry.groupIDs) out.add(groupID);
  return [...out].sort((a, b) => a - b);
}

let lastMatchError = null;
const matchError = () => lastMatchError;

module.exports = { current, family, schematicOf, isSchematic, familiesForGroup, moduleGroups, lastTypeID, schematicName, setWorld, handGroups, build, matchError, ROMAN, MAX_TIER, FILE };
