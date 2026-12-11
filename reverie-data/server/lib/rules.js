"use strict";

// What counts as data, and how much Data Storage a hull has (doc/REVERIE_DATA.md). Ported from
// the Scarlet build's inventory/dataStorage.js with the same lists and sizes.
//
// - Data: Interstellar Navigation Logs, Encrypted Data Crystals, Communications Logs, Recovered
//   Data Cores, Sleeper components (group 880), Triglavian data (group 1995), blueprints
//   (category 9), and whatever another mod names as data (register(), or a
//   `contributes: { "reverie-data": { types, groups } }` block in its type layer).
// - Every ship has a drive sized by its hull class, with the exploration hulls carrying more.
//
// This file holds rules only. server/index.js applies them.

const { game, tryGame, layerData, toInt } = require("./game");
const family = require("./family");

const SHIP_CATEGORY_ID = 6;
const BLUEPRINT_CATEGORY_ID = 9;
const RIG_SIZE_ATTRIBUTE_ID = 1547;
const CARGO_FLAG = 5;
const CHIP_CONTENTS_FLAG = 4;

// m3 of Data Storage by ship group.
const DRIVE_M3_BY_GROUP = Object.freeze(new Map([
  // Frigates and destroyers.
  [25, 6], [31, 6], [237, 6], [324, 6], [831, 6], [834, 6], [893, 6], [1283, 6], [1527, 6],
  [5087, 6], [420, 6], [541, 6], [1305, 6], [1534, 6],
  [1022, 50], // Prototype Exploration Ship (Zephyr), counted with the exploration frigates
  [830, 80], // Covert Ops: Buzzard, Helios, Cheetah, Anathema
  // Cruisers and battlecruisers.
  [26, 10], [358, 10], [832, 10], [833, 10], [894, 10], [906, 10], [963, 10], [1972, 10],
  [419, 10], [540, 10], [1201, 10],
  // Battleships, industrials and barges.
  [27, 15], [898, 15], [900, 15], [28, 15], [380, 15], [1202, 15], [463, 15], [543, 15], [941, 15],
  [4902, 15],
  // Capitals and freighters.
  [30, 30], [485, 30], [513, 30], [547, 30], [659, 30], [883, 30], [902, 30], [1538, 30],
  [4594, 30], [5120, 30],
  [29, 0], // Capsule
]));
// Exploration hulls, ahead of their group. A tech 1 scanning frigate holds about what a first
// survey of a whole null security system records (some 500 units of survey data at 0.1 m3 each;
// PF-346 recorded 553 on 2026-12-10), and the hulls above it hold more in the same proportion.
const DRIVE_M3_BY_TYPE = Object.freeze(new Map([
  [605, 50], [586, 50], [607, 50], [29248, 50], // Heron, Probe, Imicus, Magnate
  [33468, 100], // Astero
  [33472, 150], // Nestor
  [33470, 200], // Stratios
]));
// A hull in none of those groups goes by its rig size.
const DRIVE_M3_BY_RIG_SIZE = Object.freeze({ 1: 6, 2: 10, 3: 15, 4: 30 });

const DATA_GROUP_IDS = Object.freeze([
  880, // Sleeper Components: Sleeper Data Library, Neural Network Analyzer, Ancient Coordinates Database, Sleeper Drone AI Nexus
  1995, // Triglavian Data: Triglavian Survey Database
]);
const DATA_TYPE_IDS = Object.freeze([
  56708, // Interstellar Navigation Logs
  28827, // Encrypted Data Crystals
  19730, // Communications Logs
  2900, // Recovered Data Core
]);

// What other mods registered while the server runs: mod ID -> { types: Set, groups: Set, bids: Map }.
const REGISTERED = Symbol.for("reverie-data.registered");
const registered = () => (globalThis[REGISTERED] = globalThis[REGISTERED] || new Map());

const ids = (list) => (Array.isArray(list) ? list.map((n) => toInt(n)).filter((n) => n > 0) : []);

// bids: [{ typeID, price }] or { typeID: price }, ISK a unit that NPC stations pay.
function bidPairs(bids) {
  const pairs = Array.isArray(bids)
    ? bids.map((bid) => [toInt(bid && bid.typeID), Number(bid && bid.price)])
    : Object.entries(bids && typeof bids === "object" ? bids : {}).map(([typeID, price]) => [toInt(typeID), Number(price)]);
  return pairs.filter(([typeID, price]) => typeID > 0 && Number.isFinite(price) && price > 0);
}

function register(modID, entry = {}) {
  registered().set(String(modID), { types: new Set(ids(entry.types)), groups: new Set(ids(entry.groups)), bids: new Map(bidPairs(entry.bids)) });
}

function unregister(modID) {
  registered().delete(String(modID));
}

// The type layer's partners (defs/layer.js after()): { types, groups, bids: { typeID: price } }.
function contributed() {
  const data = layerData();
  return (data && data.partners) || { types: [], groups: [], bids: {} };
}

function dataTypeIDs() {
  const out = new Set([...DATA_TYPE_IDS, ...ids(contributed().types)]);
  for (const entry of registered().values()) for (const typeID of entry.types) out.add(typeID);
  return out;
}

function dataGroupIDs() {
  const out = new Set([...DATA_GROUP_IDS, ...ids(contributed().groups)]);
  for (const entry of registered().values()) for (const groupID of entry.groups) out.add(groupID);
  return out;
}

// The bids other mods ask for on their own data types: Map typeID -> price.
function partnerBids() {
  const out = new Map(bidPairs(contributed().bids));
  for (const entry of registered().values()) for (const [typeID, price] of entry.bids) out.set(typeID, price);
  return out;
}

function typeOf(itemOrTypeID) {
  if (!itemOrTypeID) return null;
  if (typeof itemOrTypeID === "object" && toInt(itemOrTypeID.groupID) > 0 && toInt(itemOrTypeID.categoryID) > 0) return itemOrTypeID;
  const typeID = typeof itemOrTypeID === "object" ? toInt(itemOrTypeID.typeID || itemOrTypeID.itemTypeID) : toInt(itemOrTypeID);
  if (typeID <= 0) return null;
  const types = tryGame("services/inventory/itemTypeRegistry");
  let type = null;
  try { type = types ? types.resolveItemByTypeID(typeID) : null; } catch (_) { type = null; }
  return type || (typeof itemOrTypeID === "object" ? { ...itemOrTypeID, typeID } : null);
}

// True for the kinds of item that are data.
function isData(itemOrTypeID) {
  const type = typeOf(itemOrTypeID);
  if (!type) return false;
  if (toInt(type.categoryID) === BLUEPRINT_CATEGORY_ID) return true;
  if (dataTypeIDs().has(toInt(type.typeID))) return true;
  return dataGroupIDs().has(toInt(type.groupID));
}

// m3 of Data Storage a hull type is built with.
function driveSize(shipTypeID) {
  const typeID = toInt(shipTypeID);
  if (DRIVE_M3_BY_TYPE.has(typeID)) return DRIVE_M3_BY_TYPE.get(typeID);
  const type = typeOf(typeID);
  if (!type || toInt(type.categoryID) !== SHIP_CATEGORY_ID) return 0;
  const groupID = toInt(type.groupID);
  if (DRIVE_M3_BY_GROUP.has(groupID)) return DRIVE_M3_BY_GROUP.get(groupID);
  let rigSize = 0;
  try {
    const attributes = game("services/fitting/liveFittingState").getTypeDogmaAttributes(typeID) || {};
    rigSize = toInt(attributes[RIG_SIZE_ATTRIBUTE_ID] ?? attributes[String(RIG_SIZE_ATTRIBUTE_ID)]);
  } catch (_) { rigSize = 0; }
  return DRIVE_M3_BY_RIG_SIZE[rigSize] || 6;
}

const store = () => game("services/inventory/itemStore");

function unitVolume(item) {
  try {
    const each = Number(store().getInventoryItemUnitVolume(item));
    if (each >= 0) return each;
  } catch (_) { /* fall through to the type */ }
  const type = typeOf(item);
  return Math.max(0, Number(type && type.volume) || 0);
}

function stackVolume(item) {
  const stack = toInt(item && item.singleton) === 1 ? 1 : Math.max(1, toInt(item && (item.stacksize ?? item.quantity), 1));
  return unitVolume(item) * stack;
}

// True when the item sits in a ship's Data Storage.
function inDataStorage(item) {
  if (!item || toInt(item.flagID) !== family.DATA_STORAGE_FLAG) return false;
  let holder = null;
  try { holder = store().findItemById(toInt(item.locationID)); } catch (_) { holder = null; }
  return Boolean(holder && toInt(holder.categoryID || (typeOf(holder) || {}).categoryID) === SHIP_CATEGORY_ID);
}

// Assembled data chips in a ship's cargo hold that still have room: [{ chip, room }] (m3).
function chipsWithRoom(shipID) {
  let cargo = [];
  try { cargo = store().listContainerItems(null, toInt(shipID), CARGO_FLAG) || []; } catch (_) { cargo = []; }
  const found = [];
  for (const chip of cargo) {
    if (!family.isChip(chip.typeID) || toInt(chip.singleton) !== 1) continue;
    let inside = [];
    try { inside = store().listContainerItems(null, toInt(chip.itemID), null) || []; } catch (_) { inside = []; }
    const room = family.chipOf(chip.typeID).capacity - inside.reduce((sum, item) => sum + stackVolume(item), 0);
    if (room > 1e-6) found.push({ chip, room: Math.round(room * 1e6) / 1e6 });
  }
  return found;
}

module.exports = {
  CARGO_FLAG,
  CHIP_CONTENTS_FLAG,
  DATA_GROUP_IDS,
  DATA_TYPE_IDS,
  register,
  unregister,
  dataTypeIDs,
  dataGroupIDs,
  partnerBids,
  typeOf,
  isData,
  driveSize,
  unitVolume,
  stackVolume,
  inDataStorage,
  chipsWithRoom,
};
