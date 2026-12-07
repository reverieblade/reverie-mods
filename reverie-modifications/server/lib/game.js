"use strict";

// Everything the mod does to the game's items, given the game modules by bind() (looked up per
// call, so a hot reload of either side reaches the other). doc/REVERIE_MODIFICATIONS.md
// "Modifying".
//
// A modified module carries two keys in its customInfo:
//   evejsDynamicItem      what the game already reads for per-item attributes (fitting, weapons,
//                         Show Info): sourceTypeID is the module's own type, attributes its final
//                         values, baseAttributes its type's values
//   reverieModifications  this mod's record (engine.applyRecord): deltas, recipes applied, who
// Other keys already on the item are kept.

const fs = require("fs");
const path = require("path");

const DYNAMIC_KEY = "evejsDynamicItem";
const OWN_KEY = "reverieModifications";
const PARKED_BLUEPRINT_FLAG = 152;
// Which versions of a module belong together (tools/variations.js), read again when it changes.
const VARIATIONS_FILE = path.join(__dirname, "..", "variations.json");

const shared = { game: null };
const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

function bind(game) {
  shared.game = game;
}

function game() {
  if (!shared.game) throw new Error("reverie-modifications used before init");
  return shared.game;
}

function parseInfo(item) {
  if (!item || !item.customInfo) return {};
  try {
    const parsed = JSON.parse(String(item.customInfo));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function recordOf(item) {
  const record = parseInfo(item)[OWN_KEY];
  return record && typeof record === "object" ? record : null;
}

function isModified(item) {
  return Boolean(recordOf(item));
}

// An abyssal module made by a mutaplasmid: per-item stats that are not ours.
function isMutated(item) {
  const info = parseInfo(item);
  return Boolean(info[DYNAMIC_KEY]) && !info[OWN_KEY];
}

function sessionInfo(session) {
  return {
    characterID: toInt(session && (session.characterID || session.charid), 0),
    shipID: toInt(session && (session.shipID || session.shipid), 0),
    dockedID: toInt(session && (session.stationid || session.stationID || session.structureid || session.structureID), 0),
  };
}

// Where the module is, as the mod sees it: fitted to the active ship, in one of its holds, or in
// the station hangar where the pilot is docked. Anything else is out of reach.
function placeOf(item, session) {
  const where = sessionInfo(session);
  if (!item || toInt(item.ownerID) !== where.characterID) return null;
  const g = game();
  if (where.shipID && toInt(item.locationID) === where.shipID) {
    if (g.isFittingFlag(item.flagID)) return "fitted";
    if (toInt(item.flagID) === g.flags.SHIP_HANGAR || toInt(item.flagID) === PARKED_BLUEPRINT_FLAG) return null;
    return "hold";
  }
  if (where.dockedID && toInt(item.locationID) === where.dockedID && toInt(item.flagID) === g.flags.HANGAR) return "hangar";
  return null;
}

// The places components and spare modules are taken from: the ship's holds, and the hangar when
// docked. Each entry is { locationID, flagID, label }.
function sourcesFor(session) {
  const where = sessionInfo(session);
  const g = game();
  const out = [];
  if (where.dockedID) out.push({ locationID: where.dockedID, flags: new Set([g.flags.HANGAR]) });
  if (where.shipID) out.push({ locationID: where.shipID, flags: null });
  return out;
}

function sourceRows(characterID, session) {
  const g = game();
  const rows = [];
  for (const source of sourcesFor(session)) {
    for (const item of g.itemStore().listCharacterItems(characterID, { locationID: source.locationID })) {
      const flagID = toInt(item.flagID);
      if (source.flags ? !source.flags.has(flagID) : (g.isFittingFlag(flagID) || flagID === g.flags.SHIP_HANGAR || flagID === PARKED_BLUEPRINT_FLAG)) continue;
      rows.push(item);
    }
  }
  return rows;
}

const quantityOf = (item) => (toInt(item.singleton) === 1 ? 1 : Math.max(0, toInt(item.quantity, 0), toInt(item.stacksize, 0)));

function componentCounts(characterID, session) {
  const counts = new Map();
  for (const item of sourceRows(characterID, session)) {
    if (item.customInfo && (isModified(item) || isMutated(item))) continue;
    counts.set(toInt(item.typeID), (counts.get(toInt(item.typeID)) || 0) + quantityOf(item));
  }
  return counts;
}

const variationCache = { mtime: -1, parents: new Map(), roots: new Set() };

function variations() {
  let mtime = 0;
  try {
    mtime = fs.statSync(VARIATIONS_FILE).mtimeMs;
  } catch (_) {
    mtime = 0;
  }
  if (mtime !== variationCache.mtime) {
    variationCache.mtime = mtime;
    variationCache.parents = new Map();
    variationCache.roots = new Set();
    try {
      const parsed = JSON.parse(fs.readFileSync(VARIATIONS_FILE, "utf8"));
      for (const [child, parent] of Object.entries(parsed.parents || {})) {
        variationCache.parents.set(toInt(child), toInt(parent));
        variationCache.roots.add(toInt(parent));
      }
    } catch (_) {
      // No table: every module falls back to its market group.
    }
  }
  return variationCache;
}

// The kind of module a spare has to be. A module's meta, Tech II, faction and officer versions all
// vary one type, and any of them will do. A module with no versions takes any module from its
// market group (a small railgun for a small railgun), or else one of its group and size.
function flavourOf(typeID) {
  const id = toInt(typeID);
  const { parents, roots } = variations();
  if (parents.has(id)) return { key: `v:${parents.get(id)}`, rootTypeID: parents.get(id) };
  if (roots.has(id)) return { key: `v:${id}`, rootTypeID: id };
  const type = game().type(id);
  if (!type) return { key: `t:${id}`, rootTypeID: 0 };
  if (toInt(type.marketGroupID) > 0) return { key: `m:${toInt(type.marketGroupID)}`, rootTypeID: 0 };
  const engine = require("./engine");
  const size = engine.sizeOf(game().baseAttributes(id), require("./catalogue").current());
  return { key: `g:${toInt(type.groupID)}:${size}`, rootTypeID: 0 };
}

// Spare modules of the module's own kind (flavourOf), cheapest first: never the module itself,
// never modified or mutated.
function spareModules(characterID, session, moduleTypeID, exceptItemID) {
  const g = game();
  const want = flavourOf(moduleTypeID).key;
  const keys = new Map();
  const keyOf = (typeID) => {
    if (!keys.has(typeID)) {
      const type = g.type(typeID);
      keys.set(typeID, type && toInt(type.categoryID) === 7 ? flavourOf(typeID).key : null);
    }
    return keys.get(typeID);
  };
  // The module being modified is never its own spare, but the rest of its stack can be: a
  // stack of five offers four.
  return sourceRows(characterID, session)
    .map((item) => (toInt(item.itemID) === toInt(exceptItemID)
      ? (quantityOf(item) > 1 ? { ...item, quantity: quantityOf(item) - 1, stacksize: quantityOf(item) - 1 } : null)
      : item))
    .filter(Boolean)
    .filter((item) => !isModified(item) && !isMutated(item))
    .filter((item) => keyOf(toInt(item.typeID)) === want)
    .map((item) => ({ item, meta: Number(g.baseAttributes(item.typeID)["633"]) || 0 }))
    .sort((a, b) => a.meta - b.meta || toInt(a.item.itemID) - toInt(b.item.itemID))
    .map((entry) => entry.item);
}

function spareCount(characterID, session, moduleTypeID, exceptItemID) {
  return spareModules(characterID, session, moduleTypeID, exceptItemID).reduce((sum, item) => sum + quantityOf(item), 0);
}

// Takes the components and then the spare modules named in `spares` (item IDs, one entry for
// each module, so a stack can be named more than once), and puts everything back if any step
// fails. Returns { ok, changes } or { ok: false, typeID }.
function takeComponents(characterID, session, needs, spares) {
  const g = game();
  const store = g.itemStore();
  const applied = [];
  const undo = () => {
    if (!applied.length) return;
    const restored = store.restoreInventoryItemChangesAtomic(applied);
    if (!restored || restored.success !== true) g.log(`could not put back components for ${characterID}: ${restored && restored.errorMsg}`);
  };
  for (const need of needs.items) {
    let remaining = need.quantity;
    for (const source of sourcesFor(session)) {
      if (remaining <= 0) break;
      const flags = source.flags ? [...source.flags] : [...new Set(sourceRows(characterID, session)
        .filter((item) => toInt(item.locationID) === source.locationID && toInt(item.typeID) === need.typeID)
        .map((item) => toInt(item.flagID)))];
      for (const flagID of flags) {
        if (remaining <= 0) break;
        const here = sourceRows(characterID, session)
          .filter((item) => toInt(item.locationID) === source.locationID && toInt(item.flagID) === flagID && toInt(item.typeID) === need.typeID)
          .filter((item) => !isModified(item) && !isMutated(item))
          .reduce((sum, item) => sum + quantityOf(item), 0);
        const take = Math.min(here, remaining);
        if (take <= 0) continue;
        const result = store.takeItemTypeFromCharacterLocation(characterID, source.locationID, flagID, need.typeID, take);
        if (!result || result.success !== true) {
          undo();
          return { ok: false, typeID: need.typeID };
        }
        applied.push(...((result.data && result.data.changes) || []));
        remaining -= take;
      }
    }
    if (remaining > 0) {
      undo();
      return { ok: false, typeID: need.typeID };
    }
  }
  const byItem = new Map();
  for (const itemID of Array.isArray(spares) ? spares : []) byItem.set(toInt(itemID), (byItem.get(toInt(itemID)) || 0) + 1);
  if (byItem.size === 0 && needs.spare > 0) {
    undo();
    return { ok: false, spare: true };
  }
  for (const [itemID, take] of byItem) {
    const result = store.consumeInventoryItemQuantity(itemID, take, { removeContents: true });
    if (!result || result.success !== true) {
      undo();
      return { ok: false, spare: true };
    }
    applied.push(...((result.data && result.data.changes) || []));
  }
  return { ok: true, changes: applied, undo };
}

// The modules fitted to the pilot's active ship, in the slot order of the fitting window.
const SLOT_RANGES = [["high", 27, 34], ["med", 19, 26], ["low", 11, 18]];
function fittedModules(session) {
  const where = sessionInfo(session);
  const g = game();
  if (!where.characterID || !where.shipID) return [];
  const out = [];
  for (const item of g.itemStore().listCharacterItems(where.characterID, { locationID: where.shipID }) || []) {
    const flagID = toInt(item.flagID);
    const range = SLOT_RANGES.find(([, low, high]) => flagID >= low && flagID <= high);
    const type = range && g.type(item.typeID);
    if (!type || toInt(type.categoryID) !== 7) continue;
    out.push({ item, type, slot: range[0], flagID });
  }
  const order = (slot) => SLOT_RANGES.findIndex(([name]) => name === slot);
  return out.sort((a, b) => order(a.slot) - order(b.slot) || a.flagID - b.flagID);
}

function customInfoFor(item, record, attributes, baseAttributes, schematicTypeID, itemID) {
  const info = parseInfo(item);
  const previous = info[DYNAMIC_KEY] && typeof info[DYNAMIC_KEY] === "object" ? info[DYNAMIC_KEY] : {};
  info[DYNAMIC_KEY] = {
    ...previous,
    itemID: toInt(itemID),
    resultTypeID: toInt(item.typeID),
    sourceTypeID: toInt(item.typeID),
    sourceItemID: toInt(previous.sourceItemID || itemID),
    mutatorTypeID: toInt(schematicTypeID),
    mutatorItemID: 0,
    characterID: toInt(record.by),
    createdAtMs: toInt(record.firstAt),
    modifiers: {},
    attributes,
    baseAttributes,
  };
  info[OWN_KEY] = record;
  return JSON.stringify(info);
}

// Writes the module's new record. A module in a stack (or not yet assembled) is split off as an
// assembled item of its own first, as a mutaplasmid's result is; an assembled one is changed in
// place. Returns { ok, item, changes } with the item's (possibly new) row.
function writeModule(item, record, attributes, baseAttributes, schematicTypeID) {
  const g = game();
  const store = g.itemStore();
  if (toInt(item.singleton) === 1 && quantityOf(item) === 1) {
    const customInfo = customInfoFor(item, record, attributes, baseAttributes, schematicTypeID, item.itemID);
    const written = store.writeItemCustomInfo(item.itemID, customInfo, { force: true });
    if (!written || written.success !== true) return { ok: false };
    return { ok: true, item: { ...item, customInfo }, changes: [] };
  }
  const consumed = store.consumeInventoryItemQuantity(item.itemID, 1, { removeContents: true });
  if (!consumed || consumed.success !== true) return { ok: false };
  const consumedChanges = (consumed.data && consumed.data.changes) || [];
  const granted = store.grantItemToCharacterLocation(toInt(item.ownerID), toInt(item.locationID), toInt(item.flagID), toInt(item.typeID), 1, {
    singleton: 1,
    customInfo: customInfoFor(item, record, attributes, baseAttributes, schematicTypeID, 0),
  });
  if (!granted || granted.success !== true) {
    store.restoreInventoryItemChangesAtomic(consumedChanges);
    return { ok: false };
  }
  const newItem = granted.data && Array.isArray(granted.data.items) ? granted.data.items[0] : null;
  const changes = [...consumedChanges, ...((granted.data && granted.data.changes) || [])];
  if (newItem && newItem.itemID) {
    const customInfo = customInfoFor({ ...item, customInfo: newItem.customInfo }, record, attributes, baseAttributes, schematicTypeID, newItem.itemID);
    store.writeItemCustomInfo(newItem.itemID, customInfo, { force: true });
    newItem.customInfo = customInfo;
    for (const change of changes) {
      if (change && change.item && toInt(change.item.itemID) === toInt(newItem.itemID)) change.item.customInfo = customInfo;
    }
  }
  return { ok: true, item: newItem, changes };
}

// A modified module keeps its final values (attributes) beside the type's values they were worked
// out from (baseAttributes). When a type's own values change under it, as Reverie's Missile Rework
// changes a launcher's rate of fire, the module is worked out again from its record's deltas and
// the type's values now, so it keeps its modification and takes the type's change as well. The
// type layer changes only at a restart, so index.js runs this once a boot; a module already in step
// is left alone, which makes a second run write nothing. -> { checked, rebased }
function rebaseModules() {
  const engine = require("./engine");
  const g = game();
  const store = g.itemStore();
  if (typeof store.listItemsMatching !== "function") return { checked: 0, rebased: 0 };
  const marker = `"${OWN_KEY}"`;
  const items = store.listItemsMatching((item) => Boolean(item) && typeof item.customInfo === "string" && item.customInfo.includes(marker)) || [];
  let rebased = 0;
  for (const item of items) {
    const info = parseInfo(item);
    const record = info[OWN_KEY];
    const dynamic = info[DYNAMIC_KEY];
    if (!record || typeof record !== "object" || !dynamic || typeof dynamic !== "object") continue;
    const base = g.baseAttributes(toInt(dynamic.sourceTypeID) || toInt(item.typeID));
    const stored = dynamic.baseAttributes || {};
    const attrs = Object.keys(record.deltas || {}).filter((attr) => Number.isFinite(Number(base[attr])));
    const stale = attrs.some((attr) => {
      const now = Number(base[attr]);
      const was = Number(stored[attr]);
      return !Number.isFinite(was) || Math.abs(now - was) > 1e-9 * Math.max(1, Math.abs(now));
    });
    if (!stale) continue;
    const baseAttributes = {};
    for (const attr of attrs) baseAttributes[attr] = Number(base[attr]);
    info[DYNAMIC_KEY] = { ...dynamic, attributes: engine.attributesOf(record, base), baseAttributes };
    const written = store.writeItemCustomInfo(item.itemID, JSON.stringify(info), { force: true });
    if (written && written.success === true) rebased += 1;
  }
  return { checked: items.length, rebased };
}

module.exports = {
  bind, game, parseInfo, recordOf, isModified, isMutated, sessionInfo, placeOf, sourcesFor, sourceRows,
  componentCounts, spareModules, spareCount, flavourOf, fittedModules, takeComponents, writeModule, customInfoFor, quantityOf, toInt,
  rebaseModules, DYNAMIC_KEY, OWN_KEY,
};
