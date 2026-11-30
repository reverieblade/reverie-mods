"use strict";

// The matcher's `world` (server/lib/matcher.js) read from the SDE's JSONL files in _local/sde,
// for the offline tools. The server builds the same thing from its own static data.

const fs = require("fs");
const path = require("path");

const SLOT_EFFECTS = { 12: "high", 13: "med", 11: "low", 2663: "rig", 3772: "subsystem", 6306: "service" };

function sdeFolder(root) {
  const base = path.join(root, "_local", "sde");
  const name = fs.readdirSync(base).filter((entry) => entry.endsWith("-jsonl")).sort().pop();
  if (!name) throw new Error(`no SDE JSONL folder in ${base}`);
  return path.join(base, name);
}

function load(root) {
  const folder = sdeFolder(root);
  const lines = (name) => fs.readFileSync(path.join(folder, name), "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  const en = (value) => (value && typeof value === "object" ? value.en : value);
  const groups = new Map(lines("groups.jsonl").map((row) => [row._key, row]));
  const attributes = new Map(lines("dogmaAttributes.jsonl").map((row) => [row._key, row]));
  const effects = new Map(lines("dogmaEffects.jsonl").map((row) => [row._key, row]));
  const dogma = new Map(lines("typeDogma.jsonl").map((row) => [row._key, row]));
  const types = lines("types.jsonl").filter((row) => row.published && groups.get(row.groupID) && groups.get(row.groupID).categoryID === 7);
  const attrCache = new Map();
  const world = {
    moduleTypes: () => types.map((row) => ({ typeID: row._key, groupID: row.groupID })),
    attrs(typeID) {
      if (!attrCache.has(typeID)) {
        attrCache.set(typeID, Object.fromEntries(((dogma.get(typeID) || {}).dogmaAttributes || []).map((row) => [String(row.attributeID), row.value])));
      }
      return attrCache.get(typeID);
    },
    slot(typeID) {
      for (const row of (dogma.get(typeID) || {}).dogmaEffects || []) if (SLOT_EFFECTS[row.effectID]) return SLOT_EFFECTS[row.effectID];
      return null;
    },
    outputs(typeID) {
      const out = [];
      for (const row of (dogma.get(typeID) || {}).dogmaEffects || []) {
        for (const modifier of (effects.get(row.effectID) || {}).modifierInfo || []) {
          if (modifier.modifyingAttributeID && !out.includes(modifier.modifyingAttributeID)) out.push(modifier.modifyingAttributeID);
        }
      }
      return out;
    },
    attribute(attributeID) {
      const row = attributes.get(Number(attributeID));
      return row ? { unitID: row.unitID, highIsGood: row.highIsGood, key: row.name, name: en(row.displayName) || row.name } : null;
    },
  };
  return {
    world,
    groupName: (groupID) => en((groups.get(Number(groupID)) || {}).name) || `Group ${groupID}`,
    typeName: (typeID) => en((types.find((row) => row._key === Number(typeID)) || {}).name) || `Type ${typeID}`,
    attributeName: (attributeID) => (world.attribute(attributeID) || {}).name || `Attribute ${attributeID}`,
    typesInGroup: (groupID) => types.filter((row) => row.groupID === Number(groupID)).length,
  };
}

module.exports = { load };
