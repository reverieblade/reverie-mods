"use strict";

// NPC buy orders for data (doc/REVERIE_DATA.md, "Selling data"). EveJS's market seeder gives a
// buy order to nearly everything, at every station that buys at all, but it leaves out a few
// kinds of data and knows nothing of the data another mod adds. This file works out which kinds
// of data need a buyer and at what price, and hands the list to Reverie Core, which is the one
// place that writes to the market (reverie-core/lib/marketBids.js, core 0.6.2). The core bids at
// one station in every solar system that has an NPC station, and the market gives an NPC buy
// order the range of its region.
//
//   - A kind of data anybody else already bids for is left alone (`unbidOnly`), and so is one
//     the core bids for because a mod's type layer asked it to (`marketBids`).
//   - The price is the one the other mod asks (the data service's register, or its type layer),
//     then the one set in server/defaults.json ("bids"), then 92% of the type's base price, which
//     is about what the seeder bids. A kind with none of the three gets no bid.
//   - Nothing holds the price afterwards.
//
// Before the core wrote buy orders this file wrote them itself and recorded each row in
// <data root>/reverie-data/bids.json. Rows still on that record are taken out at the next sync,
// and by purge.js when the mod is removed, so nothing is left behind by the older way.

const fs = require("fs");
const path = require("path");
const { MOD_ID, paths, tryGame, setting, flag, layerData, log, toInt } = require("./game");
const rules = require("./rules");

const SEEDER_SHARE = 0.92;
const BLUEPRINT_CATEGORY_ID = 9;
// Where the core places the buy orders: one station in every solar system that has one.
const PLACE = "systems";

const ledgerFile = () => path.join(paths().localDir, "reverie-data", "bids.json");

function readLedger(file = ledgerFile()) {
  try {
    const ledger = JSON.parse(fs.readFileSync(file, "utf8"));
    if (ledger && typeof ledger.databases === "object") return ledger;
  } catch (_) { /* none yet */ }
  return { databases: {} };
}

function writeLedger(ledger, file = ledgerFile()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(ledger, null, 1)}\n`);
  fs.renameSync(`${file}.tmp`, file);
}

const round2 = (value) => Math.round(Number(value) * 100) / 100;

// better-sqlite3 from the EveJS server's own dependencies, so the version matches its Node.
function openDatabase(file, serverRoot = paths().serverRoot) {
  const Database = require(require.resolve("better-sqlite3", { paths: [serverRoot] }));
  const db = new Database(file, { fileMustExist: true });
  db.pragma("busy_timeout = 5000");
  return db;
}

const theCore = () => globalThis[Symbol.for("reverie.core")] || null;

// The types Reverie Core bids for itself, on behalf of the mods whose type layers name them.
function coreBidTypes() {
  const core = theCore();
  let layer = null;
  try { layer = core && core.typeLayer && typeof core.typeLayer.layer === "function" ? core.typeLayer.layer() : null; } catch (_) { layer = null; }
  return new Set(((layer && layer.marketBids) || []).map((bid) => toInt(bid.typeID)));
}

// Every kind of data that could be sold, with the price to bid: Map typeID -> price. Blueprints
// are data too, but they are bought and sold like any other item and get nothing here.
function wantedBids() {
  const out = new Map();
  if (!flag("buyOrders", true)) return out;
  const registry = tryGame("services/inventory/itemTypeRegistry");
  if (!registry) return out;
  const partner = rules.partnerBids();
  const configured = setting("bids");
  const own = configured && typeof configured === "object" ? configured : {};
  const candidates = new Set([...rules.dataTypeIDs(), ...partner.keys()]);
  const market = (layerData() || {}).market || {};
  for (const typeID of Object.keys(market)) candidates.add(toInt(typeID));
  const coreBids = coreBidTypes();
  for (const typeID of candidates) {
    if (coreBids.has(typeID)) continue;
    let type = null;
    try { type = registry.resolveItemByTypeID(typeID); } catch (_) { type = null; }
    if (!type || type.published === false || toInt(type.categoryID) === BLUEPRINT_CATEGORY_ID) continue;
    const asked = Number(partner.get(typeID));
    const set = Number(own[String(typeID)]);
    const base = Number(type.basePrice) * SEEDER_SHARE;
    const price = asked > 0 ? asked : set > 0 ? set : base > 0 ? base : 0;
    if (price > 0) out.set(typeID, round2(price));
  }
  return out;
}

// The list as the core takes it.
const entriesOf = (wanted) => [...wanted].map(([typeID, price]) => ({ typeID, price, at: PLACE, unbidOnly: true }));

// Kept across a hot reload.
const STATE = Symbol.for("reverie-data.bids");
const state = () => (globalThis[STATE] = globalThis[STATE] || { last: { result: "not run yet", rows: 0 }, warned: false, watcher: null, stamp: "" });

// Hands the list to the core, which writes and removes the rows and reports through its own
// status (core.marketBids.status()).
async function sync(why = "") {
  const s = state();
  const core = theCore();
  const bids = core && core.marketBids;
  if (!bids || typeof bids.set !== "function") {
    s.last = { at: new Date().toISOString(), result: "this Reverie Core writes no buy orders, so data has only the buyers the market was seeded with", rows: 0 };
    if (!s.warned) { s.warned = true; log().warn(`[reverie-data] buy orders${why ? ` (${why})` : ""}: ${s.last.result}`); }
    return s.last;
  }
  try {
    const older = removeAllOffline(paths().localDir, paths().serverRoot);
    if (older) log().info(`[reverie-data] ${older} buy orders an older version of the mod wrote were taken out; Reverie Core writes them now`);
  } catch (_) { /* the record stays, and the next sync tries again */ }
  const wanted = wantedBids();
  try {
    const out = await bids.set(MOD_ID, entriesOf(wanted));
    s.last = { at: new Date().toISOString(), result: (out && out.result) || "handed to Reverie Core", rows: wanted.size };
  } catch (error) {
    s.last = { at: new Date().toISOString(), result: `failed: ${error && error.message || error}`, rows: wanted.size };
  }
  return s.last;
}

// The settings are read at every sync; this notices a change to them between syncs. It also
// notices a change to what the type layer names (a mod enabled or removed while the server runs
// changes the layer, and with it the kinds of data partners ask bids for).
const SETTINGS_CHECK_MS = 60_000;
function settingsStamp() {
  const stampOf = (file) => { try { return fs.statSync(file).mtimeMs; } catch (_) { return 0; } };
  let named = "";
  try {
    const market = (layerData() || {}).market || {};
    named = JSON.stringify([[...rules.partnerBids()], Object.keys(market), [...coreBidTypes()]]);
  } catch (_) { named = ""; }
  return `${stampOf(require("./game").PREFERENCES_FILE)}:${stampOf(path.join(__dirname, "..", "defaults.json"))}:${named}`;
}

function watch() {
  const s = state();
  if (s.watcher) clearInterval(s.watcher);
  s.stamp = settingsStamp();
  s.watcher = setInterval(() => {
    const stamp = settingsStamp();
    if (stamp === s.stamp) return;
    s.stamp = stamp;
    require("./bids").sync("settings").catch(() => { /* kept in its status */ });
  }, SETTINGS_CHECK_MS);
  if (typeof s.watcher.unref === "function") s.watcher.unref();
}

function stop() {
  const s = state();
  if (s.watcher) { clearInterval(s.watcher); s.watcher = null; }
}

// The rows an older version of the mod wrote itself: every one on its record is deleted from its
// database. Used at a sync and by purge.js with no server running. Returns how many rows went.
function removeAllOffline(localDir, serverRoot) {
  const file = path.join(localDir, "reverie-data", "bids.json");
  const ledger = readLedger(file);
  let removed = 0;
  let changed = false;
  for (const [database, record] of Object.entries(ledger.databases)) {
    const rows = record.rows || [];
    if (!rows.length) continue;
    try {
      const db = openDatabase(database, serverRoot);
      try {
        const del = db.prepare("DELETE FROM seed_buy_orders WHERE station_id = ? AND type_id = ?");
        db.transaction(() => { for (const row of rows) removed += del.run(row.stationID, row.typeID).changes; })();
      } finally { db.close(); }
      ledger.databases[database] = { rows: [], at: new Date().toISOString() };
      changed = true;
    } catch (_) {
      // A database that is gone took its rows with it; one that could not be opened keeps its record.
      if (!fs.existsSync(database)) { ledger.databases[database] = { rows: [], at: new Date().toISOString() }; changed = true; }
    }
  }
  if (changed) writeLedger(ledger, file);
  return removed;
}

module.exports = { sync, watch, stop, wantedBids, entriesOf, removeAllOffline, status: () => ({ ...state().last }), ledgerFile, SEEDER_SHARE };
