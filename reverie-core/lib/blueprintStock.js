"use strict";

// Tech I blueprints in every region. EveJS's market seeds sell blueprints where their source
// says: one hub, or CCP's own NPC orders, which leave pirate null security with about thirty
// blueprints a region. A pilot who lives out there and builds with field assemblers has
// nowhere to buy the rest. This pass puts every Tech I blueprint original on sale in every
// region that has NPC stations, at one station a region, wherever the region does not sell
// it already. It covers CCP's blueprints and the ones mods add alike.
//
//   which      published blueprints with a market group, a base price and a manufacturing
//              activity whose product is Tech I (meta group none, Tech I or Structure Tech I)
//   where      the region's hub: the station the seed stocks most, or in a region the seed
//              left empty, the best-served station of the system with the most NPC stations.
//              The choice is recorded and stays.
//   price      what the blueprint sells for elsewhere in this market (the average of each
//              selling region's lowest price), or its base price times the seed's own
//              blueprint markup when nobody sells it
//   quantity   the quantity the seed gives its own blueprint rows
//
// The rows go in as one transaction, with the market server's region and system summary rows
// for them, because its per-row call takes about 0.2 s and there are tens of thousands of rows.
// The caller then touches one row at each station through the market server, which drops its
// in-memory summaries for that station, system and region (lib/marketStock.js).
//
// preferences.json `blueprintsEverywhere: false` turns the pass off and takes its rows out.

const fs = require("fs");
const path = require("path");
const paths = require("./paths");

const PREFERENCES = () => path.join(__dirname, "..", "preferences.json");
const TECH1_META_GROUPS = new Set([0, 1, 54]); // none, Tech I, Structure Tech I
const ATTRIBUTE_TECH_LEVEL = 422;
const DEFAULT_QUANTITY = 1000;

const round2 = (value) => Math.round(value * 100) / 100;

function enabled() {
  try {
    const parsed = JSON.parse(fs.readFileSync(PREFERENCES(), "utf8").replace(/^﻿/, ""));
    return !(parsed && parsed.blueprintsEverywhere === false);
  } catch (_) { return true; }
}

function preferencesStamp() {
  try { return fs.statSync(PREFERENCES()).mtimeMs; } catch (_) { return 0; }
}

// [{ typeID, basePrice }] from the server's static data, the type layer's types included.
function tech1Blueprints(srcRoot = paths.srcRoot) {
  const ref = require(path.join(srcRoot, "services", "_shared", "referenceData"));
  const types = new Map(ref.readStaticRows(ref.TABLE.ITEM_TYPES).map((row) => [Number(row.typeID), row]));
  const definitions = (ref.readStaticTable("industryBlueprints") || {}).blueprintDefinitions || [];
  const dogma = (ref.readStaticTable("typeDogma") || {}).typesByTypeID || {};
  const techLevel = (typeID) => {
    const row = dogma[typeID] || dogma[String(typeID)];
    const value = row && row.attributes ? row.attributes[ATTRIBUTE_TECH_LEVEL] : undefined;
    return value === undefined || value === null ? null : Number(value);
  };
  const out = [];
  for (const definition of definitions) {
    const typeID = Number(definition.blueprintTypeID);
    const blueprint = types.get(typeID);
    if (!blueprint || !blueprint.published || definition.published === false) continue;
    if (!(Number(blueprint.marketGroupID) > 0) || !(Number(blueprint.basePrice) > 0)) continue;
    if (!definition.activities || !definition.activities.manufacturing) continue;
    const product = types.get(Number(definition.productTypeID));
    if (!product || !product.published) continue;
    if (!TECH1_META_GROUPS.has(Number(product.metaGroupID) || 0) || !TECH1_META_GROUPS.has(Number(blueprint.metaGroupID) || 0)) continue;
    const tech = techLevel(Number(definition.productTypeID));
    if (tech !== null && tech > 1) continue;
    out.push({ typeID, basePrice: Number(blueprint.basePrice) });
  }
  return out.sort((a, b) => a.typeID - b.typeID);
}

// Every NPC station the server knows, in the shape the market's `stations` table takes.
function npcStations(srcRoot = paths.srcRoot) {
  const ref = require(path.join(srcRoot, "services", "_shared", "referenceData"));
  const out = [];
  for (const row of ref.readStaticRows(ref.TABLE.STATIONS)) {
    const stationID = Number(row.stationID);
    const solarSystemID = Number(row.solarSystemID);
    const constellationID = Number(row.constellationID);
    const regionID = Number(row.regionID);
    if (!(stationID > 0) || !(solarSystemID > 0) || !(constellationID > 0) || !(regionID > 0)) continue;
    const security = Number(row.security);
    out.push({
      stationID, solarSystemID, constellationID, regionID,
      name: String(row.stationName || row.itemName || `Station ${stationID}`),
      security: Number.isFinite(security) ? Math.max(-1, Math.min(1, security)) : 0,
      services: Array.isArray(row.serviceIDs) ? row.serviceIDs.length : 0,
      corporationID: Number(row.corporationID) || 0,
    });
  }
  return out;
}

// The twelve schools a new character can enrol in. EveJS's own schools table
// (characterCreationSchools) names eight of them; the four military academies are added, and
// any school that table gains later is taken from it.
const SCHOOL_CORPORATIONS = Object.freeze([
  1000044, 1000045, 1000077, 1000115, 1000165, 1000166, 1000167, 1000168, 1000169, 1000170, 1000171, 1000172,
]);

// The stations a named set stands for, as npcStations() rows. A mod's market stock names a set
// with `at` (lib/marketStock.js). "schools": every station a school corporation owns.
// "systems": one station in every solar system that has an NPC station, the one with the most
// services (the lowest ID among equals), which a mod's buy orders use (lib/marketBids.js).
function stationsAt(set, srcRoot = paths.srcRoot) {
  if (set === "systems") {
    const best = new Map();
    for (const station of npcStations(srcRoot)) {
      const held = best.get(station.solarSystemID);
      if (!held || station.services > held.services || (station.services === held.services && station.stationID < held.stationID)) {
        best.set(station.solarSystemID, station);
      }
    }
    return [...best.values()].sort((a, b) => a.stationID - b.stationID);
  }
  if (set !== "schools") return [];
  const corporations = new Set(SCHOOL_CORPORATIONS);
  try {
    const ref = require(path.join(srcRoot, "services", "_shared", "referenceData"));
    for (const school of (ref.readStaticTable("characterCreationSchools") || {}).schools || []) {
      if (Number(school.corporationID) > 0) corporations.add(Number(school.corporationID));
    }
  } catch (_) { /* an EveJS without the table: the twelve above */ }
  return npcStations(srcRoot).filter((station) => corporations.has(station.corporationID));
}

function emptyRecord() { return { hubs: {}, types: {}, stations: [] }; }

function normalRecord(record) {
  const out = emptyRecord();
  if (!record || typeof record !== "object") return out;
  if (record.hubs && typeof record.hubs === "object") out.hubs = { ...record.hubs };
  if (record.types && typeof record.types === "object") {
    for (const [stationID, typeIDs] of Object.entries(record.types)) {
      if (Array.isArray(typeIDs) && typeIDs.length) out.types[stationID] = typeIDs.map(Number);
    }
  }
  if (Array.isArray(record.stations)) out.stations = record.stations.map(Number);
  return out;
}

function countRows(record) {
  return Object.values(normalRecord(record).types).reduce((sum, typeIDs) => sum + typeIDs.length, 0);
}

// Stations this pass added to the market's list and has not taken out again.
function countStations(record) { return normalRecord(record).stations.length; }

// The statements that keep the market server's two summary tables right for one type in one
// place, after a row of ours came or went. They mirror the market server's own queries
// (externalservices/market-server/src/state.rs, query_summary_rows_for_scope and
// compute_single_system_seed_summary_row), for the selling side only.
function summaryStatements(db) {
  const regionSeed = db.prepare(`INSERT OR IGNORE INTO region_summaries
    (region_id, type_id, total_ask_quantity, total_bid_quantity, updated_at) VALUES (?, ?, 0, 0, ?)`);
  const regionAsk = db.prepare(`WITH sells AS (
      SELECT price, quantity AS amount, station_id FROM seed_stock
        WHERE region_id = @region AND type_id = @type AND quantity > 0
      UNION ALL
      SELECT price, vol_remaining AS amount, station_id FROM market_orders
        WHERE region_id = @region AND type_id = @type AND state = 'open' AND bid = 0 AND vol_remaining > 0
    )
    UPDATE region_summaries SET
      best_ask_price = (SELECT MIN(price) FROM sells),
      total_ask_quantity = COALESCE((SELECT SUM(amount) FROM sells), 0),
      best_ask_station_id = (SELECT MIN(station_id) FROM sells WHERE price = (SELECT MIN(price) FROM sells)),
      updated_at = @now
    WHERE region_id = @region AND type_id = @type`);
  const regionDrop = db.prepare(`DELETE FROM region_summaries
    WHERE region_id = ? AND type_id = ? AND best_ask_price IS NULL AND best_bid_price IS NULL`);
  const systemSeed = db.prepare(`INSERT OR IGNORE INTO system_seed_summaries
    (solar_system_id, type_id, total_ask_quantity, total_bid_quantity, updated_at) VALUES (?, ?, 0, 0, ?)`);
  const systemAsk = db.prepare(`WITH sells AS (
      SELECT price, quantity AS amount, station_id FROM seed_stock
        WHERE solar_system_id = @system AND type_id = @type AND quantity > 0
    )
    UPDATE system_seed_summaries SET
      best_ask_price = (SELECT MIN(price) FROM sells),
      total_ask_quantity = COALESCE((SELECT SUM(amount) FROM sells), 0),
      best_ask_station_id = (SELECT MIN(station_id) FROM sells WHERE price = (SELECT MIN(price) FROM sells)),
      updated_at = @now
    WHERE solar_system_id = @system AND type_id = @type`);
  const systemDrop = db.prepare(`DELETE FROM system_seed_summaries
    WHERE solar_system_id = ? AND type_id = ? AND best_ask_price IS NULL AND best_bid_price IS NULL`);
  return (regionID, solarSystemID, typeID, now) => {
    regionSeed.run(regionID, typeID, now);
    regionAsk.run({ region: regionID, type: typeID, now });
    regionDrop.run(regionID, typeID);
    systemSeed.run(solarSystemID, typeID, now);
    systemAsk.run({ system: solarSystemID, type: typeID, now });
    systemDrop.run(solarSystemID, typeID);
  };
}

// The same for the buying side, as the market server works its summaries out: a region's best
// bid counts NPC bids and pilots' open buy orders, a system's counts NPC bids alone. Returns
// { region(regionID, typeID, now), system(solarSystemID, typeID, now) }.
function bidSummaryStatements(db) {
  const regionSeed = db.prepare(`INSERT OR IGNORE INTO region_summaries
    (region_id, type_id, total_ask_quantity, total_bid_quantity, updated_at) VALUES (?, ?, 0, 0, ?)`);
  const regionBid = db.prepare(`WITH buys AS (
      SELECT price, quantity AS amount, station_id FROM seed_buy_orders
        WHERE region_id = @region AND type_id = @type AND quantity > 0
      UNION ALL
      SELECT price, vol_remaining AS amount, station_id FROM market_orders
        WHERE region_id = @region AND type_id = @type AND state = 'open' AND bid = 1 AND source = 'player' AND vol_remaining > 0
    )
    UPDATE region_summaries SET
      best_bid_price = (SELECT MAX(price) FROM buys),
      total_bid_quantity = COALESCE((SELECT SUM(amount) FROM buys), 0),
      best_bid_station_id = (SELECT MIN(station_id) FROM buys WHERE price = (SELECT MAX(price) FROM buys)),
      updated_at = @now
    WHERE region_id = @region AND type_id = @type`);
  const regionDrop = db.prepare(`DELETE FROM region_summaries
    WHERE region_id = ? AND type_id = ? AND best_ask_price IS NULL AND best_bid_price IS NULL`);
  const systemSeed = db.prepare(`INSERT OR IGNORE INTO system_seed_summaries
    (solar_system_id, type_id, total_ask_quantity, total_bid_quantity, updated_at) VALUES (?, ?, 0, 0, ?)`);
  const systemBid = db.prepare(`WITH buys AS (
      SELECT price, quantity AS amount, station_id FROM seed_buy_orders
        WHERE solar_system_id = @system AND type_id = @type AND quantity > 0
    )
    UPDATE system_seed_summaries SET
      best_bid_price = (SELECT MAX(price) FROM buys),
      total_bid_quantity = COALESCE((SELECT SUM(amount) FROM buys), 0),
      best_bid_station_id = (SELECT MIN(station_id) FROM buys WHERE price = (SELECT MAX(price) FROM buys)),
      updated_at = @now
    WHERE solar_system_id = @system AND type_id = @type`);
  const systemDrop = db.prepare(`DELETE FROM system_seed_summaries
    WHERE solar_system_id = ? AND type_id = ? AND best_ask_price IS NULL AND best_bid_price IS NULL`);
  return {
    region(regionID, typeID, now) {
      regionSeed.run(regionID, typeID, now);
      regionBid.run({ region: regionID, type: typeID, now });
      regionDrop.run(regionID, typeID);
    },
    system(solarSystemID, typeID, now) {
      systemSeed.run(solarSystemID, typeID, now);
      systemBid.run({ system: solarSystemID, type: typeID, now });
      systemDrop.run(solarSystemID, typeID);
    },
  };
}

function hasSummaryTables(db) {
  const names = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));
  return names.has("region_summaries") && names.has("system_seed_summaries") && names.has("market_orders") && names.has("stations");
}

// The region's hub. A region the seed stocks keeps its trade where the seed put it.
function pickHub(db, regionID, stationsOfRegion) {
  const seeded = db.prepare(`SELECT station_id, solar_system_id, constellation_id, COUNT(*) AS n FROM seed_stock
    WHERE region_id = ? GROUP BY station_id ORDER BY n DESC, station_id LIMIT 1`).get(regionID);
  if (seeded) return Number(seeded.station_id);
  const perSystem = new Map();
  for (const station of stationsOfRegion) perSystem.set(station.solarSystemID, (perSystem.get(station.solarSystemID) || 0) + 1);
  const rank = (station) => [perSystem.get(station.solarSystemID), station.services, -station.solarSystemID, -station.stationID];
  const better = (a, b) => {
    for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return a[index] > b[index];
    return false;
  };
  let best = null;
  for (const station of stationsOfRegion) if (!best || better(rank(station), rank(best))) best = station;
  return best ? best.stationID : null;
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

// Works out and writes the pass in one transaction. Exported for tests.
//   wanted    { blueprints: [{ typeID, basePrice }], stations: [npcStations() rows] }, or null
//             when the pass is off, which takes every recorded row out
//   record    the ledger's record of what an earlier run wrote
//   online    true when the caller can reach the market server: a station that would be left
//             with no row keeps one for the caller to empty through it (see `touch`)
// Returns { record, added, removed, gone, regions, touch: [{ stationID, typeID, empty }] }.
// `touch` names one row at each station that changed. `empty` rows are ones the caller sets
// to nothing through the market server and then hands to `finish`.
function plan(db, wanted, record, { online = false } = {}) {
  const previous = normalRecord(record);
  const out = { record: emptyRecord(), added: 0, removed: 0, gone: 0, regions: 0, touch: [], addedRows: [] };
  if (!hasSummaryTables(db)) { out.record = previous; out.skipped = "this market database has no summary tables"; return out; }
  const blueprints = wanted ? wanted.blueprints : [];
  const wantedTypes = new Map(blueprints.map((entry) => [Number(entry.typeID), entry]));
  const stationsByID = new Map();
  const stationsByRegion = new Map();
  for (const station of wanted ? wanted.stations : []) {
    stationsByID.set(station.stationID, station);
    if (!stationsByRegion.has(station.regionID)) stationsByRegion.set(station.regionID, []);
    stationsByRegion.get(station.regionID).push(station);
  }

  const exists = db.prepare("SELECT solar_system_id, region_id FROM seed_stock WHERE station_id = ? AND type_id = ?");
  const cheapest = db.prepare(`SELECT station_id, price, initial_quantity FROM seed_stock
    WHERE region_id = ? AND type_id = ? AND quantity > 0 ORDER BY price, station_id LIMIT 1`);
  const stationRow = db.prepare("SELECT solar_system_id, constellation_id, region_id FROM stations WHERE station_id = ?");
  const stationSeedRow = db.prepare("SELECT solar_system_id, constellation_id, region_id FROM seed_stock WHERE station_id = ? LIMIT 1");
  const addStation = db.prepare(`INSERT OR IGNORE INTO stations
    (station_id, solar_system_id, constellation_id, region_id, station_name, security) VALUES (?, ?, ?, ?, ?, ?)`);
  const insert = db.prepare(`INSERT INTO seed_stock (station_id, solar_system_id, constellation_id, region_id, type_id,
    price, quantity, initial_quantity, price_version, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`);
  const remove = db.prepare("DELETE FROM seed_stock WHERE station_id = ? AND type_id = ?");
  const refresh = summaryStatements(db);
  const now = new Date().toISOString();

  db.transaction(() => {
    // What an earlier run wrote: kept, taken out, or lost to a reseed.
    const owned = new Map(); // stationID -> Set of typeIDs still ours and still wanted
    const changed = new Map(); // stationID -> a typeID of ours still at the station, or null
    for (const [stationKey, typeIDs] of Object.entries(previous.types)) {
      const stationID = Number(stationKey);
      const keep = new Set();
      const leaving = [];
      for (const typeID of typeIDs) {
        const row = exists.get(stationID, typeID);
        if (!row) { out.gone += 1; continue; }
        if (wantedTypes.has(typeID)) keep.add(typeID); else leaving.push({ typeID, row });
      }
      if (keep.size) owned.set(stationID, keep);
      if (!leaving.length) continue;
      // A station left with nothing keeps one row until the market server has been told.
      let held = null;
      if (online && !keep.size && !db.prepare("SELECT 1 FROM seed_stock WHERE station_id = ? AND type_id NOT IN (" +
        leaving.map(() => "?").join(",") + ") LIMIT 1").get(stationID, ...leaving.map((entry) => entry.typeID))) {
        held = leaving.pop();
      }
      for (const { typeID, row } of leaving) {
        remove.run(stationID, typeID);
        refresh(Number(row.region_id), Number(row.solar_system_id), typeID, now);
        out.removed += 1;
      }
      if (held) {
        if (!owned.has(stationID)) owned.set(stationID, new Set());
        owned.get(stationID).add(held.typeID);
        out.touch.push({ stationID, typeID: held.typeID, empty: true });
      } else if (leaving.length) {
        changed.set(stationID, keep.size ? [...keep][0] : null);
      }
    }

    // Hubs stay where they were chosen, for the regions that still have stations.
    const hubs = {};
    for (const [regionKey, stationID] of Object.entries(previous.hubs)) {
      if (!wanted || stationsByRegion.has(Number(regionKey))) hubs[regionKey] = Number(stationID);
    }

    // What every region sells already, and what the market asks for it.
    const regions = [...stationsByRegion.keys()].sort((a, b) => a - b);
    const pending = [];
    const markups = [];
    const quantities = new Map();
    for (const blueprint of blueprints) {
      const typeID = Number(blueprint.typeID);
      const missing = [];
      const prices = [];
      for (const regionID of regions) {
        const row = cheapest.get(regionID, typeID);
        if (!row) { missing.push(regionID); continue; }
        const set = owned.get(Number(row.station_id));
        if (set && set.has(typeID)) continue; // ours, so it says nothing about the seed's price
        prices.push(Number(row.price));
        const quantity = Math.max(1, Number(row.initial_quantity) || 1);
        quantities.set(quantity, (quantities.get(quantity) || 0) + 1);
      }
      const reference = prices.length ? prices.reduce((sum, value) => sum + value, 0) / prices.length : null;
      if (reference !== null) markups.push(reference / blueprint.basePrice);
      if (missing.length) pending.push({ typeID, basePrice: blueprint.basePrice, reference, missing });
    }
    const markup = median(markups) || 1;
    let quantity = DEFAULT_QUANTITY;
    let most = 0;
    for (const [value, count] of quantities) if (count > most) { most = count; quantity = value; }

    const stationsAdded = new Set(previous.stations);
    const hubPlace = new Map(); // stationID -> { solarSystemID, constellationID, regionID } or null
    const placeOf = (stationID) => {
      if (hubPlace.has(stationID)) return hubPlace.get(stationID);
      let place = null;
      const known = stationRow.get(stationID) || stationSeedRow.get(stationID);
      const fromStatic = stationsByID.get(stationID);
      if (fromStatic) {
        if (addStation.run(stationID, fromStatic.solarSystemID, fromStatic.constellationID, fromStatic.regionID, fromStatic.name, fromStatic.security).changes) {
          stationsAdded.add(stationID);
        }
        place = { solarSystemID: fromStatic.solarSystemID, constellationID: fromStatic.constellationID, regionID: fromStatic.regionID };
      } else if (known) {
        place = { solarSystemID: Number(known.solar_system_id), constellationID: Number(known.constellation_id), regionID: Number(known.region_id) };
      }
      hubPlace.set(stationID, place);
      return place;
    };

    const regionsTouched = new Set();
    for (const entry of pending) {
      const price = round2(entry.reference !== null ? entry.reference : entry.basePrice * markup);
      if (!(price > 0)) continue;
      for (const regionID of entry.missing) {
        let hub = hubs[regionID];
        if (!hub) {
          hub = pickHub(db, regionID, stationsByRegion.get(regionID));
          if (!hub) continue;
          hubs[regionID] = hub;
        }
        const place = placeOf(hub);
        if (!place || place.regionID !== regionID) continue;
        insert.run(hub, place.solarSystemID, place.constellationID, regionID, entry.typeID, price, quantity, quantity, now);
        refresh(regionID, place.solarSystemID, entry.typeID, now);
        if (!owned.has(hub)) owned.set(hub, new Set());
        owned.get(hub).add(entry.typeID);
        if (!changed.has(hub)) changed.set(hub, entry.typeID);
        out.added += 1;
        out.addedRows.push({ stationID: hub, regionID, typeID: entry.typeID });
        regionsTouched.add(regionID);
      }
    }
    out.regions = regionsTouched.size;

    for (const [stationID, typeID] of changed) {
      if (out.touch.some((entry) => entry.stationID === stationID)) continue;
      const set = owned.get(stationID);
      const pick = typeID !== null ? typeID : set && set.size ? [...set][0] : null;
      if (pick !== null) out.touch.push({ stationID, typeID: pick, empty: false });
      else {
        const other = db.prepare("SELECT type_id FROM seed_stock WHERE station_id = ? LIMIT 1").get(stationID);
        if (other) out.touch.push({ stationID, typeID: Number(other.type_id), empty: false });
      }
    }

    for (const [stationID, set] of owned) if (set.size) out.record.types[stationID] = [...set].sort((a, b) => a - b);
    out.record.hubs = hubs;
    out.record.stations = [...stationsAdded];
    dropUnusedStations(db, out.record);
  })();
  return out;
}

// A station this pass added to the market's list goes again once nothing refers to it.
function dropUnusedStations(db, record) {
  if (!record.stations.length) return;
  const used = db.prepare(`SELECT EXISTS(SELECT 1 FROM seed_stock WHERE station_id = @id)
    OR EXISTS(SELECT 1 FROM seed_buy_orders WHERE station_id = @id)
    OR EXISTS(SELECT 1 FROM market_orders WHERE station_id = @id) AS used`);
  const drop = db.prepare("DELETE FROM stations WHERE station_id = ?");
  record.stations = record.stations.filter((stationID) => {
    if (Object.prototype.hasOwnProperty.call(record.types, stationID)) return true;
    // Something else still sells or buys there (a mod's stock, a pilot's order): asked again later.
    try { if (used.get({ id: stationID }).used) return true; } catch (_) { return false; /* a table this database lacks: leave the station */ }
    drop.run(stationID);
    return false;
  });
}

// After the market server emptied a held row (`touch` with `empty`), the row itself goes.
function finish(db, record, emptied) {
  const next = normalRecord(record);
  if (!emptied.length) return next;
  const exists = db.prepare("SELECT solar_system_id, region_id FROM seed_stock WHERE station_id = ? AND type_id = ?");
  const remove = db.prepare("DELETE FROM seed_stock WHERE station_id = ? AND type_id = ?");
  const refresh = summaryStatements(db);
  const now = new Date().toISOString();
  db.transaction(() => {
    for (const { stationID, typeID } of emptied) {
      const row = exists.get(stationID, typeID);
      if (row) {
        remove.run(stationID, typeID);
        refresh(Number(row.region_id), Number(row.solar_system_id), typeID, now);
      }
      const left = (next.types[stationID] || []).filter((id) => id !== typeID);
      if (left.length) next.types[stationID] = left; else delete next.types[stationID];
    }
    dropUnusedStations(db, next);
  })();
  return next;
}

// With no server running: every recorded row goes, and the summary tables follow.
function removeOffline(db, record) {
  if (!countRows(record) && !countStations(record)) return 0;
  if (!hasSummaryTables(db)) {
    const remove = db.prepare("DELETE FROM seed_stock WHERE station_id = ? AND type_id = ?");
    let removed = 0;
    db.transaction(() => {
      for (const [stationID, typeIDs] of Object.entries(normalRecord(record).types)) for (const typeID of typeIDs) removed += remove.run(Number(stationID), typeID).changes;
    })();
    return removed;
  }
  return plan(db, null, record, { online: false }).removed;
}

module.exports = { enabled, preferencesStamp, tech1Blueprints, npcStations, stationsAt, summaryStatements, bidSummaryStatements, hasSummaryTables, SCHOOL_CORPORATIONS, plan, finish, removeOffline, countRows, countStations, emptyRecord, PREFERENCES };
