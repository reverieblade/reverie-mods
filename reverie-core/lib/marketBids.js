"use strict";

// Market bids: NPC buy orders for types the mods add. EveJS's market seeders give buy orders to
// what the static data held when the market was built, at the stations the seed covers, so a type
// a mod adds later has no buyer, and a seed of one hub has no buyer anywhere else. A mod's type
// layer names what it wants bought (`marketBids`, client/compose.js): each entry is a type, a
// price and a set of stations (lib/blueprintStock.js stationsAt; "systems" is one station in
// every solar system that has an NPC station). The market server gives every NPC buy order the
// range of its region, so a pilot can sell to the entry from any station in a region that has one.
//
// A mod whose prices are worked out while the server runs hands its entries over instead
// (core.marketBids.set(modID, entries), the same shape), and every other writer stays out of the
// market's database: the core is the one place that writes NPC stock and buy orders.
//
//   - A buy order somebody else wrote for the type at a station (the seeder, another tool)
//     stands, and that station gets none of ours.
//   - An entry with `unbidOnly` is left out altogether while anybody else bids for its type
//     anywhere, so it only fills a type the market has no buyer for.
//   - The quantity is the one the seeder gives most of its own buy orders.
//   - Nothing holds the price afterwards. A changed price in the layer is written once.
//
// The market server keeps its orders in its own SQLite database and has no call that adds a buy
// order, so the rows are written into the database, with the summaries the market server keeps
// beside them where the database has those tables. The market server keeps each order book it has
// handed out, so for each (region, type) that changed it is told to drop that book through the
// one call that does so (AdjustSeedStock with no change), on a stock row that exists for an
// instant when the type is sold nowhere; every read skips empty stock.
//
// Every row written is recorded in _local/reverie/marketBids.json, per database, and only those
// rows are ever changed or removed. Sync runs with the market stock's: after the mods start,
// after each type layer change and after a mod reloads. It writes the entries of mods that are
// running, and takes away the rows of mods that are disabled or removed.

const fs = require("fs");
const path = require("path");
const paths = require("./paths");
const blueprintStock = require("./blueprintStock");
const marketStock = require("./marketStock");

const LEDGER = () => path.join(paths.reverieDir, "marketBids.json");
const REASON = "reverie market bids";
const RETRY_MS = 30_000;
// A station where another writer's buy order stood is looked at again this often, a few times,
// since a mod that used to write the order itself takes it away when it starts.
const BLOCKED_RETRY_MS = 60_000;
const BLOCKED_RETRIES = 3;
const DEFAULT_QUANTITY = 9_999_999;
// The sets of stations an entry can name (lib/blueprintStock.js stationsAt).
const BID_STATION_SETS = ["systems", "schools"];

function readLedger() {
  try {
    const ledger = JSON.parse(fs.readFileSync(LEDGER(), "utf8"));
    if (ledger && typeof ledger.databases === "object") return ledger;
  } catch (_) { /* none yet */ }
  return { databases: {} };
}

function writeLedger(ledger) {
  const file = LEDGER();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(ledger)}\n`);
  fs.renameSync(`${file}.tmp`, file);
}

const key = (stationID, typeID) => `${stationID}:${typeID}`;
const round2 = (value) => Math.round(Number(value) * 100) / 100;

// The rows to add, reprice and remove, worked out and written in one transaction. Exported for
// tests.
//   wanted: [{ typeID, price, at, mod, unbidOnly?, live? }]   live: handed over by a running mod
//   rows:   the ledger's rows for this database, [{ stationID, typeID, price, mod, at, live? }]
//   options.stationsAt   (set) => [npcStations() rows]
// Returns { rows, changed, added, repriced, removed, gone, blocked, stations }: the ledger rows
// to keep, one entry for each row that changed (with its place, for telling the market server),
// and the station IDs this call added to the market's own station list.
function plan(db, wanted, rows, { stationsAt = () => [] } = {}) {
  const summaries = blueprintStock.hasSummaryTables(db);
  const refresh = summaries ? blueprintStock.bidSummaryStatements(db) : null;
  const addStation = summaries ? db.prepare(`INSERT OR IGNORE INTO stations
    (station_id, solar_system_id, constellation_id, region_id, station_name, security) VALUES (?, ?, ?, ?, ?, ?)`) : null;
  const sets = new Map();
  const setOf = (name) => {
    if (!sets.has(name)) sets.set(name, new Map((stationsAt(name) || []).map((station) => [Number(station.stationID), station])));
    return sets.get(name);
  };
  const has = db.prepare("SELECT solar_system_id, constellation_id, region_id FROM seed_buy_orders WHERE station_id = ? AND type_id = ?");
  const insert = db.prepare(`INSERT INTO seed_buy_orders (station_id, solar_system_id, constellation_id, region_id, type_id,
    price, quantity, initial_quantity, price_version, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`);
  const update = db.prepare("UPDATE seed_buy_orders SET price = ?, price_version = price_version + 1, updated_at = ? WHERE station_id = ? AND type_id = ?");
  const del = db.prepare("DELETE FROM seed_buy_orders WHERE station_id = ? AND type_id = ?");
  const out = { rows: [], changed: [], added: 0, repriced: 0, removed: 0, gone: 0, blocked: 0, stations: [] };
  const wantedTypes = new Map(wanted.map((entry) => [Number(entry.typeID), entry]));
  db.transaction(() => {
    const now = new Date().toISOString();
    const regions = new Set(); // "regionID:typeID" whose summary is worked out again at the end
    const note = (stationID, typeID, price, place) => {
      const at = { solarSystemID: Number(place.solar_system_id), constellationID: Number(place.constellation_id), regionID: Number(place.region_id) };
      out.changed.push({ stationID, typeID, price, ...at });
      if (refresh) {
        refresh.system(at.solarSystemID, typeID, now);
        regions.add(`${at.regionID}:${typeID}`);
      }
    };
    const owned = new Set();
    const ownedTypes = new Set();
    for (const row of rows) {
      const stationID = Number(row.stationID);
      const typeID = Number(row.typeID);
      const place = has.get(stationID, typeID);
      // A reseed took it away; it is written again below if it is still wanted.
      if (!place) { out.gone += 1; continue; }
      const entry = wantedTypes.get(typeID);
      const stays = entry && entry.mod === row.mod && entry.at === row.at && setOf(entry.at).has(stationID);
      if (!stays) {
        del.run(stationID, typeID);
        out.removed += 1;
        note(stationID, typeID, round2(row.price), place);
        continue;
      }
      const price = round2(entry.price);
      if (round2(row.price) !== price) {
        update.run(price, now, stationID, typeID);
        out.repriced += 1;
        note(stationID, typeID, price, place);
      }
      out.rows.push({ stationID, typeID, price, mod: row.mod, at: row.at, ...(entry.live ? { live: true } : {}) });
      owned.add(key(stationID, typeID));
      ownedTypes.add(typeID);
    }
    const anyBid = db.prepare("SELECT 1 FROM seed_buy_orders WHERE type_id = ? LIMIT 1");
    let quantity = 0;
    const seederQuantity = () => {
      if (!quantity) {
        const most = db.prepare("SELECT initial_quantity AS quantity FROM seed_buy_orders GROUP BY initial_quantity ORDER BY COUNT(*) DESC LIMIT 1").get();
        quantity = Math.max(1, Number(most && most.quantity) || DEFAULT_QUANTITY);
      }
      return quantity;
    };
    for (const entry of wanted) {
      const typeID = Number(entry.typeID);
      const price = round2(entry.price);
      if (!(price > 0)) continue;
      // Rows of ours for the type mean it was unbid when they were written, so it is still filled.
      if (entry.unbidOnly && !ownedTypes.has(typeID) && anyBid.get(typeID)) continue;
      for (const station of setOf(entry.at).values()) {
        const stationID = Number(station.stationID);
        if (owned.has(key(stationID, typeID))) continue;
        if (has.get(stationID, typeID)) { out.blocked += 1; continue; }
        if (addStation && addStation.run(stationID, station.solarSystemID, station.constellationID, station.regionID, station.name, station.security).changes) {
          out.stations.push(stationID);
        }
        const amount = seederQuantity();
        insert.run(stationID, station.solarSystemID, station.constellationID, station.regionID, typeID, price, amount, amount, now);
        out.added += 1;
        out.rows.push({ stationID, typeID, price, mod: entry.mod, at: entry.at, ...(entry.live ? { live: true } : {}) });
        note(stationID, typeID, price, { solar_system_id: station.solarSystemID, constellation_id: station.constellationID, region_id: station.regionID });
      }
    }
    if (refresh) {
      for (const pair of regions) {
        const [regionID, typeID] = pair.split(":").map(Number);
        refresh.region(regionID, typeID, now);
      }
    }
  })();
  return out;
}

// Has the market server drop the order book of each (region, type) that changed. Returns how
// many it could not be told about.
async function refreshBooks(db, client, changed) {
  const seen = new Set();
  const stock = db.prepare("SELECT 1 FROM seed_stock WHERE station_id = ? AND type_id = ?");
  const insert = db.prepare(`INSERT INTO seed_stock (station_id, solar_system_id, constellation_id, region_id, type_id,
    price, quantity, initial_quantity, price_version, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 1, ?)`);
  const del = db.prepare("DELETE FROM seed_stock WHERE station_id = ? AND type_id = ? AND quantity = 0 AND initial_quantity = 0");
  let failed = 0;
  for (const row of changed) {
    const book = `${row.regionID}:${row.typeID}`;
    if (seen.has(book)) continue;
    seen.add(book);
    let temporary = false;
    try {
      if (!stock.get(row.stationID, row.typeID)) {
        insert.run(row.stationID, row.solarSystemID, row.constellationID, row.regionID, row.typeID, round2(row.price * 2) || 1, new Date().toISOString());
        temporary = true;
      }
      await client.call("AdjustSeedStock", { station_id: row.stationID, type_id: row.typeID, delta_quantity: 0, reason: REASON });
    } catch (_) {
      failed += 1;
    } finally {
      if (temporary) {
        try { del.run(row.stationID, row.typeID); } catch (_) { /* left empty, which every read skips */ }
      }
    }
  }
  return failed;
}

// onSettled(state) runs after every sync, as the market stock's does.
function createMarketBids({ typeLayer, host, log, client: givenClient = null, open = marketStock.openDatabase, onSettled = null,
  stationsAt = (set) => blueprintStock.stationsAt(set), booted = () => true } = {}) {
  let state = { at: null, result: "not run yet", bids: 0 };
  let running = null;
  let again = false;
  let retryTimer = null;
  let blockedTries = 0;

  function marketClient() {
    if (givenClient) return givenClient;
    const file = path.join(paths.srcRoot, "services", "market", "marketDaemonClient.js");
    if (!fs.existsSync(file)) return null;
    return require(file).marketDaemonClient || null;
  }

  // What running mods handed over: mod ID -> entries. A type a layer names keeps the layer's entry.
  const live = new Map();
  function wantedEntries() {
    const layer = typeLayer && typeLayer.layer();
    const out = (layer && Array.isArray(layer.marketBids) ? layer.marketBids : []).filter((entry) => host.isModActive(entry.mod));
    const named = new Set(out.map((entry) => Number(entry.typeID)));
    for (const [modID, entries] of live) {
      if (!host.isModActive(modID)) continue;
      for (const entry of entries) {
        if (named.has(entry.typeID)) continue;
        named.add(entry.typeID);
        out.push(entry);
      }
    }
    return out;
  }

  // A running mod's entries, replacing what it handed over before: [{ typeID, price, at,
  // unbidOnly? }]. An empty list takes its buy orders away. Returns the sync's promise.
  function set(modID, entries) {
    const id = String(modID || "");
    const list = [];
    const seen = new Set();
    for (const entry of Array.isArray(entries) ? entries : []) {
      const typeID = Math.trunc(Number(entry && entry.typeID));
      const price = round2(entry && entry.price);
      if (!(typeID > 0) || !(price > 0) || seen.has(typeID) || !BID_STATION_SETS.includes(entry.at)) continue;
      seen.add(typeID);
      list.push({ typeID, price, at: entry.at, mod: id, live: true, ...(entry.unbidOnly ? { unbidOnly: true } : {}) });
    }
    live.set(id, list);
    return sync(`set by ${id}`);
  }

  async function syncOnce() {
    const wanted = wantedEntries();
    const ledger = readLedger();
    const recorded = Object.values(ledger.databases).some((record) => (record.rows || []).length);
    if (!wanted.length && !recorded) return { result: "nothing to bid for", bids: 0 };
    if (!booted()) return { result: "waiting for the mods to start", bids: state.bids };

    const client = marketClient();
    if (!client) return { result: "this EveJS build has no market daemon client", bids: 0 };
    const health = await client.call("Health", {}, { suppressConnectFailureLog: true });
    const file = marketStock.resolveDatabase(health && health.database_path);
    if (!file) throw new Error(`the market server's database (${health && health.database_path}) was not found`);

    const record = ledger.databases[file] || { rows: [] };
    // A running mod that has not handed its entries over yet in this run keeps the rows it had;
    // it says so itself when it wants none.
    const waiting = (row) => row.live && !live.has(row.mod) && host.isModActive(row.mod);
    const held = (record.rows || []).filter(waiting);
    const db = open(file);
    let done;
    let failed = 0;
    try {
      done = plan(db, wanted, (record.rows || []).filter((row) => !waiting(row)), { stationsAt });
      done.rows.push(...held);
      const listed = [...new Set([...(record.stations || []), ...done.stations])];
      ledger.databases[file] = { rows: done.rows, stations: listed, at: new Date().toISOString() };
      writeLedger(ledger);
      failed = await refreshBooks(db, client, done.changed);
      const left = marketStock.dropUnusedStations(db, listed);
      if (left.length !== listed.length) {
        ledger.databases[file].stations = left;
        writeLedger(ledger);
      }
    } finally { db.close(); }

    const parts = [];
    if (done.added) parts.push(`wrote ${done.added} buy orders`);
    if (done.repriced) parts.push(`repriced ${done.repriced}`);
    if (done.removed) parts.push(`removed ${done.removed}`);
    if (done.gone) parts.push(`${done.gone} lost to a reseed`);
    if (failed) parts.push(`${failed} order books may show the change only after the market server restarts`);
    return {
      result: parts.join(", ") || "in place",
      bids: done.rows.length,
      types: [...new Set(done.rows.map((row) => row.typeID))].sort((a, b) => a - b),
      database: file,
      blocked: done.blocked,
    };
  }

  // Coalesced, and tried again every 30 seconds while the market server is not up.
  function sync(why = "") {
    if (running) { again = true; return running; }
    running = (async () => {
      do {
        again = false;
        try {
          const { blocked, ...out } = await syncOnce();
          state = { at: new Date().toISOString(), ...out };
          if (out.result !== "nothing to bid for" && out.result !== "in place" && out.result !== "waiting for the mods to start") {
            log.info(`market bids${why ? ` (${why})` : ""}: ${out.result}; ${out.bids} buy orders for ${(out.types || []).length} types`);
          }
          if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
          if (why !== "blocked") blockedTries = 0;
          if (blocked && blockedTries < BLOCKED_RETRIES) {
            blockedTries += 1;
            retryTimer = setTimeout(() => { retryTimer = null; sync("blocked").catch(() => { /* kept in its status */ }); }, BLOCKED_RETRY_MS);
            if (typeof retryTimer.unref === "function") retryTimer.unref();
          }
        } catch (error) {
          state = { at: new Date().toISOString(), result: `failed: ${error && error.message || error}`, bids: state.bids };
          log.warn(`market bids${why ? ` (${why})` : ""} failed, trying again in ${RETRY_MS / 1000} s: ${error && error.message || error}`);
          if (!retryTimer) {
            retryTimer = setTimeout(() => { retryTimer = null; sync("retry").catch(() => { /* kept in its status */ }); }, RETRY_MS);
            if (typeof retryTimer.unref === "function") retryTimer.unref();
          }
        }
      } while (again);
      running = null;
      if (typeof onSettled === "function") {
        try { onSettled({ ...state }); } catch (_) { /* the status is the caller's business */ }
      }
      return state;
    })();
    return running;
  }

  return { sync, set, status: () => ({ ...state }) };
}

// For the launcher helper when the core itself is disabled or removed, with no server running:
// every recorded row is deleted from its database directly. Returns a sentence for the helper's
// message.
function removeAllOffline(serverRoot) {
  const ledger = readLedger();
  let removed = 0;
  const failures = [];
  for (const [file, record] of Object.entries(ledger.databases)) {
    const rows = record.rows || [];
    if (!rows.length && !(record.stations || []).length) continue;
    try {
      const db = marketStock.openDatabase(file, serverRoot);
      try {
        const done = plan(db, [], rows);
        removed += done.removed;
        marketStock.dropUnusedStations(db, record.stations || []);
      } finally { db.close(); }
      ledger.databases[file] = { rows: [], stations: [], at: new Date().toISOString() };
    } catch (error) {
      if (!fs.existsSync(file)) ledger.databases[file] = { rows: [], stations: [], at: new Date().toISOString() };
      else failures.push(`${file}: ${error && error.message || error}`);
    }
  }
  if (Object.keys(ledger.databases).length) writeLedger(ledger);
  if (failures.length) return `The buy orders Reverie added could not be taken out of ${failures.join("; ")}; they stay until the market is seeded again.`;
  return removed ? `The buy orders Reverie added (${removed}) were taken out.` : "";
}

module.exports = { createMarketBids, plan, refreshBooks, removeAllOffline, LEDGER };
