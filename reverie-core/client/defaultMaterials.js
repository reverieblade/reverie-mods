"use strict";

// Reprocessing materials for the things mods add and did not give any (core 0.6.3). The user
// asked on 2026-12-11 that every module a mod adds can be reprocessed, with a rule for future
// mods; this is the rule, kept in one place, so a mod's layer cannot forget it.
//
// A module, charge, drone, deployable, ship or fighter that a mod adds reprocesses, per portion,
// into what the layer's blueprint takes to build it. An input that is itself such an item (the
// Tech I module a Tech II blueprint takes) counts as its own materials. An item with no
// blueprint (a meta, faction or officer version) gives what its variation parent gives, and one
// with neither gives what the type it was cloned from gives. A layer's own `materials` entry
// always wins.
//
// A game type a mod edits is covered as well when a layer blueprint builds it (the hull cutters
// that Reverie's Salvage makes of three unused mining lasers), since CCP's materials for it, if it
// has any, are those of the thing it used to be.
//
// derive() returns { materials, missing }: the entries to add, and the items left with nothing.

const BUILT_CATEGORIES = new Set([6, 7, 8, 18, 22, 87]);

function derive({ types, typeEdits, blueprints, blueprintEdits, materials, tables }) {
  const added = new Map((types || []).map((type) => [Number(type.typeID), type]));
  const edited = new Map((typeEdits || []).map((edit) => [Number(edit.typeID), edit]));
  const explicit = new Map((materials || []).map((entry) => [Number(entry.typeID), entry]));
  const builtBy = new Map();
  const learn = (activity, mod) => {
    for (const product of (activity && activity.products) || []) {
      const id = Number(product.typeID);
      if (!builtBy.has(id) && Number(product.quantity) > 0) builtBy.set(id, { materials: activity.materials || [], quantity: Number(product.quantity), mod: String(mod || "") });
    }
  };
  for (const blueprint of blueprints || []) learn(((blueprint.definition || {}).activities || {}).manufacturing, blueprint.mod);
  // A game blueprint a mod rewrote builds its product from the new materials as well.
  for (const edit of blueprintEdits || []) learn((edit.activities || {}).manufacturing, (edit.mods || [])[0]);
  const rowOf = (typeID) => {
    const own = added.get(typeID);
    if (own) return own.row || {};
    const game = tables.itemType(typeID) || {};
    const edit = edited.get(typeID);
    return edit ? { ...game, ...(edit.row || {}) } : game;
  };
  const portionOf = (typeID) => Math.max(1, Number(rowOf(typeID).portionSize) || 1);
  const isBuilt = (typeID) => BUILT_CATEGORIES.has(Number(rowOf(typeID).categoryID));
  const ours = (typeID) => added.has(typeID) || (edited.has(typeID) && builtBy.has(typeID));

  // What one unit of a type gives, as Map(materialTypeID -> quantity), or null for nothing.
  const cache = new Map();
  const fromList = (list, divisor) => {
    const out = new Map();
    for (const material of list || []) {
      const quantity = Number(material.quantity) / divisor;
      if (Number(material.materialTypeID) > 0 && quantity > 0) out.set(Number(material.materialTypeID), (out.get(Number(material.materialTypeID)) || 0) + quantity);
    }
    return out.size ? out : null;
  };
  function perUnit(typeID, seen = new Set()) {
    if (cache.has(typeID)) return cache.get(typeID);
    if (seen.has(typeID)) return null;
    seen.add(typeID);
    let result = null;
    if (explicit.has(typeID)) {
      result = fromList(explicit.get(typeID).materials, portionOf(typeID));
    } else if (!ours(typeID)) {
      result = fromList(tables.materials(typeID), portionOf(typeID));
    } else {
      const recipe = builtBy.get(typeID);
      if (recipe) {
        const out = new Map();
        for (const input of recipe.materials) {
          const inputID = Number(input.typeID);
          const each = Number(input.quantity) / recipe.quantity;
          if (!(inputID > 0) || !(each > 0)) continue;
          const inner = isBuilt(inputID) ? perUnit(inputID, seen) : null;
          if (inner) for (const [id, quantity] of inner) out.set(id, (out.get(id) || 0) + quantity * each);
          else out.set(inputID, (out.get(inputID) || 0) + each);
        }
        result = out.size ? out : null;
      }
      const type = added.get(typeID);
      const parent = type ? Number((type.client || {}).variationParentTypeID) || 0 : 0;
      if (!result && parent && parent !== typeID) result = perUnit(parent, seen);
      if (!result && type && Number(type.cloneFrom) > 0) result = fromList(tables.materials(Number(type.cloneFrom)), Math.max(1, Number((tables.itemType(Number(type.cloneFrom)) || {}).portionSize) || 1));
    }
    seen.delete(typeID);
    cache.set(typeID, result);
    return result;
  }

  const out = [];
  const missing = [];
  const candidates = [
    ...[...added.values()].map((type) => ({ typeID: Number(type.typeID), mod: type.mod })),
    // A type one mod adds and another edits is already in the first list.
    ...[...edited.values()].filter((edit) => !added.has(Number(edit.typeID)) && builtBy.has(Number(edit.typeID))).map((edit) => ({ typeID: Number(edit.typeID), mod: builtBy.get(Number(edit.typeID)).mod })),
  ];
  for (const { typeID, mod } of candidates) {
    if (explicit.has(typeID) || !isBuilt(typeID)) continue;
    const row = rowOf(typeID);
    const unit = perUnit(typeID);
    const portion = portionOf(typeID);
    const list = unit ? [...unit].map(([materialTypeID, quantity]) => ({ materialTypeID, quantity: Math.round(quantity * portion) })).filter((material) => material.quantity > 0) : [];
    if (!list.length) { missing.push({ typeID, name: String(row.name || ""), mod }); continue; }
    list.sort((a, b) => a.materialTypeID - b.materialTypeID);
    const entry = { typeID, materials: list, recyclable: true, refinable: false, skillTypeID: 0, family: "general", mod, derived: true };
    // An edited game type is not in the layer's types, so the entry carries what the server's
    // reprocessing profile needs of its row (lib/typeLayer.js indexMaterials).
    if (!added.has(typeID)) {
      entry.row = {
        name: String(row.name || ""), groupID: Number(row.groupID) || 0, categoryID: Number(row.categoryID) || 0,
        groupName: String(row.groupName || ""), portionSize: portion, basePrice: Math.max(0, Number(row.basePrice) || 0), published: row.published !== false,
      };
    }
    out.push(entry);
  }
  return { materials: out, missing };
}

module.exports = { derive, BUILT_CATEGORIES };
