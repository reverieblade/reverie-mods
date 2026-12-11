"use strict";

// The arithmetic of a modification (doc/REVERIE_MODIFICATIONS.md "Recipes"), with no game state.
//
// A modified module keeps, per attribute, the total change as a fraction of its own type's value
// (`deltas`). Its value is base * (1 + delta), so a better meta module, with a better base, gains
// more from the same recipe. Each application of a recipe adds its steps, scaled by the tier's
// stepScale. A change is a benefit when delta * attributes[id].good grows. Benefits stop at the
// ceiling of the tier being applied: the first benefit present (the primary) decides how much of
// the step is taken, and an application with no room left on it is refused. Every other stat in
// the recipe is scaled by the same fraction, and a secondary benefit never passes the ceiling
// either. Costs have no ceiling, but a step that would take any of them past costLimit is refused.
//
// `good` is about the size of the change, so a bonus held as a negative number (a hardener's
// -25% resistance bonus, a missile computer's -5.5% explosion radius) has good +1: a growing
// delta makes it a bigger bonus. An attribute's `groups` map overrides it for module groups that
// read the value the other way (a target painter wants a larger signature radius modifier, a
// microwarpdrive a smaller one). A stat marked `around` is a multiplier whose bonus is its
// distance from 1 (a gyrostabilizer's 1.07 damage modifier, its 0.92 rate of fire), so the
// delta scales that distance: 1 + (base - 1) * (1 + delta). The record lists those attributes
// in `around`, so its values never depend on the catalogue.
//
// An attribute with a `max` in the catalogue is a share that cannot pass that value (the metal a
// hull cutter keeps, at most 0.99). A benefit on it stops at the ceiling or at the change that
// takes the module's own value to the maximum, whichever comes first.

const EPSILON = 1e-9;
const round6 = (value) => Math.round(Number(value) * 1e6) / 1e6;

// A multiplier read as its distance from 1: marked on the stat or the attribute, or, for an
// attribute the catalogue does not list, a modifier-percent unit in the game's data (the matcher
// fills `aroundAttrs`).
function aroundOf(cat, attr, stat) {
  if (stat && stat.around) return true;
  const entry = cat.attributes[String(attr)];
  if (entry) return Boolean(entry.around);
  return Boolean(cat.aroundAttrs && cat.aroundAttrs.has(Number(attr)));
}

function goodOf(cat, attr, groupID) {
  const entry = cat.attributes[String(attr)];
  // An attribute the catalogue does not list takes its direction in this group from the game's
  // data (the matcher's `goodByGroup`), else counts as high-is-good.
  if (!entry) {
    const derived = cat.goodByGroup && groupID !== undefined ? cat.goodByGroup.get(Number(groupID)) : null;
    return derived && derived.has(Number(attr)) ? derived.get(Number(attr)) : 1;
  }
  const own = entry.groups && groupID !== undefined ? entry.groups[String(groupID)] : undefined;
  const good = own !== undefined ? Number(own) : Number(entry.good);
  return good < 0 ? -1 : 1;
}

// A value after a change: base * (1 + delta), or around 1 for a multiplier.
function valueOf(base, delta, around = false) {
  const b = Number(base) || 0;
  const d = Number(delta) || 0;
  return round6(around ? 1 + (b - 1) * (1 + d) : b * (1 + d));
}

function sizeOf(baseAttrs, cat) {
  const sizes = cat.sizes || {};
  const charge = Number(baseAttrs["128"]);
  if (Number.isFinite(charge) && charge > 0 && sizes.chargeSize && sizes.chargeSize[String(Math.round(charge))]) {
    return Number(sizes.chargeSize[String(Math.round(charge))]) || 1;
  }
  const grid = Math.max(0, Number(baseAttrs["30"]) || 0);
  for (const [limit, size] of sizes.powergrid || []) {
    if (grid <= Number(limit)) return Number(size) || 1;
  }
  return 1;
}

// The stats a family changes on a module of this group, or the reason it cannot work on it.
function resolveStats(family, groupID, baseAttrs, tier, cat) {
  if (!family || !family.groupIDs.includes(Number(groupID))) return { reason: "group" };
  const scale = Number((cat.tiers.stepScale || [])[tier - 1]) || 1;
  // Costs grow more slowly than gains, so a higher tier does more for what it takes away.
  const costScale = Number((cat.tiers.costScale || [])[tier - 1]) || scale;
  const stats = [];
  let listsCosts = false;
  for (const stat of family.stats || []) {
    // A stat with `fromTier` is one only the higher schematics of the family know how to change.
    if (Number(stat.fromTier) > tier) continue;
    // `main` is the group's main stat and `penalty` its drawback, both worked out by the matcher.
    const attr = stat.main ? Number(cat.mainStat[String(groupID)]) || 0
      : stat.penalty ? Number((cat.penaltyStat || {})[String(groupID)]) || 0
        : Number(stat.attr) || 0;
    const good = goodOf(cat, attr, groupID);
    // A main-stat entry moves the module's main stat the wrong way, as a cost, unless it is marked
    // `gain`, when it raises it (Fine Calibration). A penalty entry makes the drawback larger, or,
    // marked `shrink`, smaller, which it does only on a module already paying another cost here.
    if (stat.penalty && stat.shrink && !stats.some((entry) => !entry.benefit)) continue;
    const size = Math.abs(Number(stat.step) || 0);
    const raw = stat.main ? (stat.gain ? size : -size) * good
      : stat.penalty ? (stat.shrink ? size : -size) * good : Number(stat.step) || 0;
    const benefit = raw * good > 0;
    if (!benefit) listsCosts = true;
    const around = aroundOf(cat, attr, stat);
    const base = Number(baseAttrs[String(attr)]);
    const present = attr > 0 && Number.isFinite(base) && (around ? Math.abs(base - 1) > EPSILON : base !== 0);
    if (!present) {
      if (stat.optional) continue;
      return { reason: "missing-stat", attr };
    }
    if (stats.some((entry) => entry.attr === attr)) continue;
    stats.push({ attr, step: raw * (benefit ? scale : costScale), good, benefit, base, around });
  }
  if (!stats.some((entry) => entry.benefit)) return { reason: "missing-stat" };
  // A recipe that lists costs must cost something on this module, so nothing comes free.
  if (listsCosts && !stats.some((entry) => !entry.benefit)) return { reason: "no-cost" };
  return { stats };
}

function ceilingOf(cat, tier) {
  return Number((cat.tiers.ceilings || [])[tier - 1]) || 0;
}

// How far a benefit can take this stat: the tier's ceiling, or less when the attribute has a
// maximum the module's own value is already close to.
function limitOf(cat, stat, ceiling) {
  const max = Number((cat.attributes[String(stat.attr)] || {}).max);
  if (!Number.isFinite(max) || stat.around || !(stat.base > 0) || stat.good < 0) return ceiling;
  return Math.max(0, Math.min(ceiling, round6(max / stat.base - 1)));
}

// What one application would do. `record` is the module's current modification (or null).
function preview({ family, tier, groupID, baseAttrs, record, cat }) {
  const resolved = resolveStats(family, groupID, baseAttrs, tier, cat);
  if (resolved.reason) return { ok: false, reason: resolved.reason, attr: resolved.attr || 0 };
  const deltas = (record && record.deltas) || {};
  const ceiling = ceilingOf(cat, tier);
  const costLimit = Number(cat.tiers.costLimit) || 0.6;
  const primary = resolved.stats.find((entry) => entry.benefit);
  const primaryNow = (Number(deltas[String(primary.attr)]) || 0) * primary.good;
  const primaryLimit = limitOf(cat, primary, ceiling);
  const room = primaryLimit - primaryNow;
  if (room <= 0.001) {
    return primaryLimit < ceiling
      ? { ok: false, reason: "maximum", attr: primary.attr, ceiling }
      : { ok: false, reason: "ceiling", attr: primary.attr, ceiling };
  }
  const fraction = Math.min(1, room / Math.abs(primary.step));
  const changes = [];
  for (const stat of resolved.stats) {
    const before = Number(deltas[String(stat.attr)]) || 0;
    let after = before + stat.step * fraction;
    if (stat.benefit) {
      // A secondary benefit already past the ceiling (from a higher tier) stays where it is.
      const measure = after * stat.good;
      const limit = limitOf(cat, stat, ceiling);
      if (measure > limit) after = Math.max(before * stat.good, limit) * stat.good;
    } else if (-after * stat.good > costLimit + EPSILON) {
      return { ok: false, reason: "cost-limit", attr: stat.attr, costLimit };
    }
    after = round6(after);
    changes.push({
      attr: stat.attr,
      benefit: stat.benefit,
      base: stat.base,
      around: stat.around,
      deltaBefore: round6(before),
      deltaAfter: after,
      valueBefore: valueOf(stat.base, before, stat.around),
      valueAfter: valueOf(stat.base, after, stat.around),
    });
  }
  return { ok: true, fraction: round6(fraction), ceiling, changes };
}

// The record after an application.
function applyRecord(record, result, { family, tier, characterID, now = Date.now() }) {
  const next = record && typeof record === "object"
    ? JSON.parse(JSON.stringify(record))
    : { v: 1, deltas: {}, applied: {}, count: 0, firstAt: now, by: Number(characterID) || 0 };
  next.deltas = next.deltas || {};
  next.applied = next.applied || {};
  // What each schematic and tier has done to the module in all, by attribute, as shares of the
  // standard value, so the window can show what every modification contributes.
  next.effects = next.effects || {};
  const key = `${family.key}:${tier}`;
  const effects = next.effects[key] || {};
  const around = new Set((Array.isArray(next.around) ? next.around : []).map(Number));
  for (const change of result.changes) {
    if (Math.abs(change.deltaAfter) < EPSILON) delete next.deltas[String(change.attr)];
    else next.deltas[String(change.attr)] = change.deltaAfter;
    if (change.around) around.add(Number(change.attr));
    const step = round6((Number(effects[String(change.attr)]) || 0) + change.deltaAfter - change.deltaBefore);
    if (Math.abs(step) < EPSILON) delete effects[String(change.attr)];
    else effects[String(change.attr)] = step;
  }
  next.effects[key] = effects;
  if (around.size) next.around = [...around].sort((a, b) => a - b);
  next.applied[key] = (Number(next.applied[key]) || 0) + 1;
  next.count = (Number(next.count) || 0) + 1;
  next.lastAt = now;
  next.lastBy = Number(characterID) || 0;
  return next;
}

// The module's final values for every attribute it has changed.
function attributesOf(record, baseAttrs) {
  const out = {};
  const around = new Set(((record && record.around) || []).map(String));
  for (const [attr, delta] of Object.entries((record && record.deltas) || {})) {
    const base = Number(baseAttrs[attr]);
    if (!Number.isFinite(base)) continue;
    out[attr] = valueOf(base, delta, around.has(String(attr)));
  }
  return out;
}

// What one application asks for: salvage and minerals scaled by size, spare modules, and the
// tier's choice slots, each of which takes any one type from its groups (a criminal tag, a
// datacore), scaled by size as well.
function componentsOf(family, tier, size, cat) {
  const spec = cat.components[String(tier)] || {};
  const scale = Math.max(1, Number(size) || 1);
  const items = new Map();
  const add = (typeID, quantity) => {
    const id = Number(typeID);
    const amount = Math.ceil(Number(quantity) * scale);
    if (id > 0 && amount > 0) items.set(id, (items.get(id) || 0) + amount);
  };
  const salvage = family.salvage || [];
  if (salvage[0]) add(salvage[0], Number(spec.common) || 0);
  if (salvage[1]) add(salvage[1], Number(spec.rare) || 0);
  for (const [typeID, quantity] of Object.entries(spec.minerals || {})) add(typeID, quantity);
  const slots = (Array.isArray(spec.slots) ? spec.slots : [])
    .map((slot) => ({
      key: String(slot.key || ""),
      name: String(slot.name || slot.key || ""),
      rule: String(slot.rule || ""),
      groups: (Array.isArray(slot.groups) ? slot.groups : []).map(Number).filter((id) => id > 0),
      quantity: Math.ceil((Number(slot.quantity) || 0) * scale),
    }))
    .filter((slot) => slot.key && slot.groups.length && slot.quantity > 0);
  return {
    items: [...items.entries()].map(([typeID, quantity]) => ({ typeID, quantity })),
    spare: Math.max(0, Math.trunc(Number(spec.spare) || 0)),
    slots,
  };
}

module.exports = { preview, applyRecord, attributesOf, componentsOf, resolveStats, sizeOf, goodOf, aroundOf, valueOf, ceilingOf, round6 };
