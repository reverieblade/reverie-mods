"use strict";

// Which module groups each family works on, read from the game's own data instead of hand
// lists (doc/REVERIE_MODIFICATIONS.md "Generic matching"), so a module group the game gains
// later is covered the day it appears.
//
// A family fits a group when the engine itself would accept the family on most of the group's
// published modules (engine.resolveStats at tier I: every stat the family needs is there, at
// least one benefit, a cost when the family lists costs), and the group passes the family's
// `match` filters and the catalogue's `match.excludeGroups`. `match` may hold slots, active,
// projected, needsAny (the modules have one of these attributes) and without (they have none of
// them), each judged on most of the group's modules. A family's hand `groups` are always added,
// its `notGroups` (group IDs or `groupSets` names) always taken away, and `"match": false` keeps a
// family to its hand groups alone.
//
// What the matcher reads from the game data, for every attribute the catalogue does not list:
//   around      a multiplier read as its distance from 1, by its unit (modifier percents)
//   good        per group, the direction a growing change must move for a benefit: highIsGood,
//               flipped when the group's usual value is negative (or below 1 for a multiplier),
//               so a resistance of 0.9 and a power bonus of 1.05 are +1, and a signature bloom
//               of +2 or an Overdrive Injector's cargo multiplier of 0.85 are -1
//   main stat   per group, the hand `mainStat`, else the first of `match.mainStatOrder` most of
//               its modules have, else the first thing their effects apply that is a benefit (not
//               a penalty, an overload or heat attribute, or in `match.notMain`)
//   penalty     per group, the first thing their effects apply that is a drawback, for a family
//               stat marked `penalty` (Fine Calibration's cost on a module that needs no CPU)
//
// `world` is { moduleTypes(): [{ typeID, groupID }], attrs(typeID): { id: value },
// slot(typeID): "high" | "med" | "low" | "rig" | ..., outputs(typeID): [attributeID],
// attribute(id): { unitID, highIsGood, key } }, built from the server's static data by index.js
// and from the SDE files by tools/sdeWorld.js.

const engine = require("./engine.js");

const toInt = (value) => Math.trunc(Number(value)) || 0;
const EPSILON = 1e-9;

// Units the game shows as a percentage of a multiplier (inverse absolute percent, modifier
// percent, inversed modifier percent): values that sit around 1.
const AROUND_UNITS = new Set([108, 109, 111]);
// Fitting and identity attributes: never a module's main stat or its drawback.
const FITTING = new Set([4, 6, 9, 30, 50]);

const most = (list, test) => list.filter(test).length * 2 >= list.length;

// The published modules of every group the rules allow, with what the matcher needs of each.
function groupsOf(world, rules) {
  const slots = new Set(rules.slots || ["high", "med", "low"]);
  const excluded = new Set((rules.excludeGroups || []).map(toInt));
  // Groups from `customFrom` up belong to the server's own mods (field modules, bay extensions),
  // whose code reads their values from the type, so a modification would do nothing there.
  const customFrom = toInt(rules.customFrom) || Infinity;
  const groups = new Map();
  for (const type of world.moduleTypes()) {
    const groupID = toInt(type.groupID);
    if (!groupID || excluded.has(groupID) || groupID >= customFrom) continue;
    const slot = world.slot(type.typeID);
    if (!slots.has(slot)) continue;
    const attrs = world.attrs(type.typeID) || {};
    const has = (attr) => Number.isFinite(Number(attrs[String(attr)])) && Number(attrs[String(attr)]) !== 0;
    const entry = { typeID: toInt(type.typeID), attrs, slot, active: has(73) || has(51) };
    entry.projected = entry.active && has(54);
    if (!groups.has(groupID)) groups.set(groupID, []);
    groups.get(groupID).push(entry);
  }
  return groups;
}

// Which attributes are multipliers, and which way is good in each group.
function directions(world, raw, groups) {
  const aroundAttrs = new Set();
  const goodByGroup = new Map();
  const infoOf = new Map();
  const info = (attr) => {
    if (!infoOf.has(attr)) infoOf.set(attr, world.attribute ? world.attribute(attr) : null);
    return infoOf.get(attr);
  };
  for (const [groupID, list] of groups) {
    const tally = new Map();
    for (const entry of list) {
      for (const [key, value] of Object.entries(entry.attrs)) {
        const attr = toInt(key);
        const meta = info(attr);
        if (!meta || !Number.isFinite(Number(value))) continue;
        const around = AROUND_UNITS.has(toInt(meta.unitID));
        if (around) aroundAttrs.add(attr);
        const offset = around ? Number(value) - 1 : Number(value);
        if (Math.abs(offset) < EPSILON) continue;
        if (!tally.has(attr)) tally.set(attr, { up: 0, down: 0, high: meta.highIsGood === false ? -1 : 1 });
        if (offset > 0) tally.get(attr).up += 1;
        else tally.get(attr).down += 1;
      }
    }
    const good = new Map();
    for (const [attr, sum] of tally) good.set(attr, sum.down > sum.up ? -sum.high : sum.high);
    goodByGroup.set(groupID, good);
  }
  return { aroundAttrs, goodByGroup, info };
}

function match(world, raw, families, groupIDsOf) {
  const rules = raw.match || {};
  const hand = raw.mainStat || {};
  const groups = groupsOf(world, rules);
  const { aroundAttrs, goodByGroup, info } = directions(world, raw, groups);
  const handPenalty = {};
  for (const [groupID, attr] of Object.entries(raw.penaltyStat || {})) if (toInt(attr) > 0) handPenalty[groupID] = toInt(attr);
  const cat = { ...raw, attributes: raw.attributes || {}, tiers: raw.tiers || {}, mainStat: { ...hand }, penaltyStat: { ...handPenalty }, aroundAttrs, goodByGroup };
  const notMain = new Set((rules.notMain || []).map(toInt));
  const overheat = (attr) => /overload|heat/i.test(String((info(attr) || {}).key || ""));

  for (const [groupID, list] of groups) {
    // An attribute "is there" when it does something: non-zero, or away from 1 for a multiplier.
    const there = (entry, attr) => {
      const value = Number(entry.attrs[String(attr)]);
      if (!Number.isFinite(value)) return false;
      return engine.aroundOf(cat, attr) ? Math.abs(value - 1) > EPSILON : value !== 0;
    };
    const firstOutput = (wanted) => {
      const counts = new Map();
      for (const entry of list) {
        for (const attr of world.outputs(entry.typeID) || []) {
          if (FITTING.has(toInt(attr)) || overheat(attr) || !there(entry, attr) || !wanted(toInt(attr))) continue;
          counts.set(toInt(attr), (counts.get(toInt(attr)) || 0) + 1);
          break;
        }
      }
      let best = 0;
      let bestCount = 0;
      for (const [attr, count] of counts) if (count > bestCount) [best, bestCount] = [attr, count];
      return bestCount * 2 >= list.length ? best : 0;
    };
    const good = (attr) => engine.goodOf(cat, attr, groupID);
    if (!hand[String(groupID)]) {
      const ordered = (rules.mainStatOrder || []).map(toInt).find((attr) => most(list, (entry) => there(entry, attr)));
      const main = ordered || firstOutput((attr) => !notMain.has(attr) && good(attr) > 0);
      if (main) cat.mainStat[String(groupID)] = main;
    }
    if (!handPenalty[String(groupID)]) {
      const penalty = firstOutput((attr) => good(attr) < 0 && toInt(attr) !== toInt(cat.mainStat[String(groupID)]));
      if (penalty) cat.penaltyStat[String(groupID)] = penalty;
    }
  }

  const out = new Map();
  for (const family of families) {
    const chosen = new Set(groupIDsOf(family));
    if (family.match !== false) {
      for (const [groupID, list] of groups) {
        if (chosen.has(groupID) || !passesFilters(family.match, list)) continue;
        const probe = { ...family, groupIDs: [groupID] };
        if (most(list, (entry) => !engine.resolveStats(probe, groupID, entry.attrs, 1, cat).reason)) chosen.add(groupID);
      }
    }
    for (const entry of family.notGroups || []) {
      for (const groupID of typeof entry === "number" ? [entry] : (raw.groupSets || {})[entry] || []) chosen.delete(toInt(groupID));
    }
    out.set(family.key, [...chosen].sort((a, b) => a - b));
  }
  return { mainStat: cat.mainStat, penaltyStat: cat.penaltyStat, aroundAttrs, goodByGroup, groups: out, considered: groups.size };
}

function passesFilters(filter, list) {
  if (!filter || typeof filter !== "object") return true;
  const has = (entry, attr) => Number.isFinite(Number(entry.attrs[String(attr)])) && Number(entry.attrs[String(attr)]) !== 0;
  if (Array.isArray(filter.slots) && !most(list, (entry) => filter.slots.includes(entry.slot))) return false;
  if (filter.active === true && !most(list, (entry) => entry.active)) return false;
  if (filter.active === false && most(list, (entry) => entry.active)) return false;
  if (filter.projected === true && !most(list, (entry) => entry.projected)) return false;
  if (filter.projected === false && most(list, (entry) => entry.projected)) return false;
  if (Array.isArray(filter.needsAny) && !most(list, (entry) => filter.needsAny.some((attr) => has(entry, attr)))) return false;
  if (Array.isArray(filter.without) && !most(list, (entry) => !filter.without.some((attr) => has(entry, attr)))) return false;
  return true;
}

module.exports = { match, groupsOf, directions };
