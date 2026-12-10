"use strict";

// Market stock: NPC sell stock for types the mods add. EveJS's market seeders build the market's
// NPC stock once, from the static data as it was then, so a type a mod adds later is on no
// market. A mod's type layer names what it wants sold (`marketStock`, client/compose.js), each
// entry like a type the market already sells: the new type is stocked at every station that
// stocks `like`, with the same quantity, at that station's price times the ratio of base prices.
// The rows follow whatever seed the server was built with (one hub, many stations, finite or
// endless stock), and nothing sets or holds a price afterwards.
//
// The market server keeps its stock in its own SQLite database, which has no RPC to add a row,
// so the rows are written into the database, and then `AdjustSeedStock` with no change is called
// on each one, which makes the running market server drop and rebuild every cache that row is in.
// Removing works the other way round: the stock is set to nothing through the RPC first (every
// read skips empty stock), then the row is deleted.
//
// Every row written is recorded in _local/reverie/marketStock.json, per database, and only those
// rows are ever changed or removed. A row the seeder made is never touched, and a reseeded
// database simply loses the rows and gets them again at the next sync.
//
// Sync runs in the game thread after the mods start, after each type layer change and after a
// mod reloads. It stocks the entries of mods that are running while the type layer is on, and
// takes away the rows of mods that are disabled or removed.
//
// A second pass (lib/blueprintStock.js) puts every Tech I blueprint on sale in every region that
// has NPC stations. Its rows are recorded beside the mods' rows, as `everywhere` in the same
// ledger record, and it is written in bulk, so the market server is told about one row at each
// station and not about every row. preferences.json turns it off, and a change to that file is
// picked up within a minute with no restart.

const fs = require("fs");
const path = require("path");
const paths = require("./paths");
const blueprintStock = require("./blueprintStock");

const LEDGER = () => path.join(paths.reverieDir, "marketStock.json");
const REASON = "reverie market stock";
const RETRY_MS = 30_000;
const SETTINGS_CHECK_MS = 60_000;
// Up to this many new blueprint rows, the market server is told about each one, which also
// refreshes an order book a pilot already has open. Past it, one row a station is touched.
const TOUCH_EACH = 200;
// The quantity of a row placed at a set of stations when the market sells nothing like it.
const PLACED_QUANTITY = 1000;

const DEFAULT_BLUEPRINTS = {
  enabled: () => blueprintStock.enabled(),
  stamp: () => blueprintStock.preferencesStamp(),
  wanted: () => ({ blueprints: blueprintStock.tech1Blueprints(), stations: blueprintStock.npcStations() }),
};

function readLedger() {
  try {
    const ledger = JSON.parse(fs.readFileSync(LEDGER(), "utf8"));
    if (ledger && typeof ledger.databases === "object") return ledger;
  } catch (_) { /* none yet */ }
  return { databases: {} };
}

function writeLedger(ledger) {
  fs.mkdirSync(path.dirname(LEDGER()), { recursive: true });
  const file = LEDGER();
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(ledger, null, 1)}\n`);
  fs.renameSync(`${file}.tmp`, file);
}

const key = (stationID, typeID) => `${stationID}:${typeID}`;
const round2 = (value) => Math.round(value * 100) / 100;

// better-sqlite3 from the EveJS server's own dependencies, so the version matches its Node.
function openDatabase(file, root = paths.serverRoot) {
  const Database = require(require.resolve("better-sqlite3", { paths: [root] }));
  const db = new Database(file, { fileMustExist: true });
  db.pragma("busy_timeout = 5000");
  return db;
}

// The database the market server says it uses; relative paths are the market server's own.
function resolveDatabase(reported) {
  if (!reported) return null;
  if (path.isAbsolute(reported)) return fs.existsSync(reported) ? path.normalize(reported) : null;
  for (const base of [path.join(paths.repoRoot, "externalservices", "market-server"), paths.repoRoot, paths.serverRoot]) {
    const candidate = path.resolve(base, reported);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

// The rows to add and remove, worked out and written in one transaction. Exported for tests.
//   wanted: [{ typeID, like, basePrice, likeBasePrice, mod }]
//   rows:   the ledger's rows for this database, [{ stationID, typeID, mod }]
// Returns { added: [rows], removing: [rows], rows: [ledger rows kept and added], gone }.
//
// An entry with `at` names a set of stations (blueprintStock.stationsAt, "schools") and is sold
// at every station of the set, whether or not the seed stocks anything there. Its price is what
// `like` sells for in this market (the average of each selling region's lowest price) times the
// ratio of base prices, or its own base price when nobody sells `like`. Such rows carry `at` in
// the ledger. Where the database has the market server's summary tables, the summaries are
// written with the rows, and the caller touches one row a station (`bulk` on the added row).
//   options.stationsAt   (set) => [npcStations() rows]
// Also returns `stations`: the station IDs this call added to the market's own station list.
function planAndInsert(db, wanted, rows, { stationsAt = () => [] } = {}) {
  const summaries = blueprintStock.hasSummaryTables(db);
  const refresh = summaries ? blueprintStock.summaryStatements(db) : null;
  const addStation = summaries ? db.prepare(`INSERT OR IGNORE INTO stations
    (station_id, solar_system_id, constellation_id, region_id, station_name, security) VALUES (?, ?, ?, ?, ?, ?)`) : null;
  const sets = new Map();
  const setOf = (name) => {
    if (!sets.has(name)) sets.set(name, new Map((stationsAt(name) || []).map((station) => [Number(station.stationID), station])));
    return sets.get(name);
  };
  const exists = db.prepare("SELECT 1 FROM seed_stock WHERE station_id = ? AND type_id = ?");
  const stationsOf = db.prepare(`SELECT station_id, solar_system_id, constellation_id, region_id, price, initial_quantity
    FROM seed_stock WHERE type_id = ? AND quantity > 0 ORDER BY station_id`);
  const insert = db.prepare(`INSERT INTO seed_stock (station_id, solar_system_id, constellation_id, region_id, type_id,
    price, quantity, initial_quantity, price_version, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`);
  const out = { added: [], removing: [], rows: [], gone: 0, stations: [] };
  const wantedTypes = new Map(wanted.map((entry) => [Number(entry.typeID), entry]));
  db.transaction(() => {
    const owned = new Set();
    for (const row of rows) {
      // A reseed took it away; it is added again below if it is still wanted.
      if (!exists.get(row.stationID, row.typeID)) { out.gone += 1; continue; }
      const entry = wantedTypes.get(Number(row.typeID));
      // Sold where `like` is sold: a station that lost `like` loses the row too. A row placed
      // at a set of stations stays while its station is in the set.
      const stays = entry && entry.mod === row.mod && (entry.at
        ? row.at === entry.at && setOf(entry.at).has(Number(row.stationID))
        : !row.at && Boolean(exists.get(row.stationID, entry.like)));
      if (!stays) { out.removing.push(row); continue; }
      out.rows.push(row);
      owned.add(key(row.stationID, row.typeID));
    }
    const now = new Date().toISOString();
    for (const entry of wanted) {
      const ratio = entry.basePrice / entry.likeBasePrice;
      if (entry.at) {
        const lowest = new Map(); // regionID -> the lowest price `like` sells for there
        const quantities = new Map();
        for (const like of stationsOf.all(entry.like)) {
          const price = Number(like.price);
          if (!lowest.has(like.region_id) || price < lowest.get(like.region_id)) lowest.set(like.region_id, price);
          const amount = Math.max(1, Number(like.initial_quantity) || 1);
          quantities.set(amount, (quantities.get(amount) || 0) + 1);
        }
        const reference = lowest.size ? [...lowest.values()].reduce((sum, value) => sum + value, 0) / lowest.size : null;
        const price = round2(reference !== null ? reference * ratio : entry.basePrice);
        let quantity = PLACED_QUANTITY;
        let most = 0;
        for (const [amount, count] of quantities) if (count > most) { most = count; quantity = amount; }
        if (!(price > 0)) continue;
        for (const station of setOf(entry.at).values()) {
          const stationID = Number(station.stationID);
          if (owned.has(key(stationID, entry.typeID)) || exists.get(stationID, entry.typeID)) continue;
          if (addStation && addStation.run(stationID, station.solarSystemID, station.constellationID, station.regionID, station.name, station.security).changes) {
            out.stations.push(stationID);
          }
          insert.run(stationID, station.solarSystemID, station.constellationID, station.regionID, entry.typeID, price, quantity, quantity, now);
          if (refresh) refresh(station.regionID, station.solarSystemID, Number(entry.typeID), now);
          const row = { stationID, typeID: Number(entry.typeID), mod: entry.mod, at: entry.at };
          out.added.push({ ...row, regionID: station.regionID, bulk: Boolean(refresh) });
          out.rows.push(row);
        }
        continue;
      }
      for (const like of stationsOf.all(entry.like)) {
        const stationID = Number(like.station_id);
        if (owned.has(key(stationID, entry.typeID)) || exists.get(stationID, entry.typeID)) continue;
        const quantity = Math.max(1, Number(like.initial_quantity) || 1);
        insert.run(stationID, like.solar_system_id, like.constellation_id, like.region_id, entry.typeID,
          round2(Number(like.price) * ratio), quantity, quantity, now);
        const row = { stationID, typeID: Number(entry.typeID), mod: entry.mod };
        out.added.push(row);
        out.rows.push(row);
      }
    }
  })();
  return out;
}

// Deletes rows of ours and, where the database has the summary tables, puts the summaries right
// for what is left. Returns how many rows went.
function deleteRows(db, rows) {
  if (!rows.length) return 0;
  const place = db.prepare("SELECT solar_system_id, region_id FROM seed_stock WHERE station_id = ? AND type_id = ?");
  const del = db.prepare("DELETE FROM seed_stock WHERE station_id = ? AND type_id = ?");
  const refresh = blueprintStock.hasSummaryTables(db) ? blueprintStock.summaryStatements(db) : null;
  const now = new Date().toISOString();
  let removed = 0;
  db.transaction(() => {
    for (const row of rows) {
      const at = place.get(row.stationID, row.typeID);
      if (!at) continue;
      removed += del.run(row.stationID, row.typeID).changes;
      if (refresh) refresh(Number(at.region_id), Number(at.solar_system_id), Number(row.typeID), now);
    }
  })();
  return removed;
}

// A station a placed row added to the market's station list goes again once nothing sells or
// buys there. Returns the stations still listed.
function dropUnusedStations(db, stationIDs) {
  if (!stationIDs.length || !blueprintStock.hasSummaryTables(db)) return stationIDs;
  const used = db.prepare(`SELECT EXISTS(SELECT 1 FROM seed_stock WHERE station_id = @id)
    OR EXISTS(SELECT 1 FROM seed_buy_orders WHERE station_id = @id)
    OR EXISTS(SELECT 1 FROM market_orders WHERE station_id = @id) AS used`);
  const drop = db.prepare("DELETE FROM stations WHERE station_id = ?");
  return stationIDs.filter((stationID) => {
    try { if (used.get({ id: stationID }).used) return true; } catch (_) { return false; /* a table this database lacks: leave the station */ }
    drop.run(stationID);
    return false;
  });
}

// onSettled(state) runs after every sync, the retries after a failure included, so the core's
// status.json follows a market server that came up late.
// `blueprints` is the Tech I blueprint pass ({ enabled, stamp, wanted }); null leaves it out.
function createMarketStock({ typeLayer, host, log, client: givenClient = null, open = openDatabase, onSettled = null, blueprints = DEFAULT_BLUEPRINTS,
  stationsAt = (set) => blueprintStock.stationsAt(set) } = {}) {
  let state = { at: null, result: "not run yet", stocked: 0 };
  let running = null;
  let again = false;
  let retryTimer = null;
  let settingsStamp = blueprints ? blueprints.stamp() : 0;

  // After a bulk write: the market server keeps each order book it has handed out, with no
  // expiry, so a blueprint somebody looked at before its row arrived would go on showing no
  // seller. Each new row's book is read (0.2 ms), and one that lacks the row is dropped through
  // the per-row call. Runs after the sync, in the background.
  let checkingBooks = false;
  function checkBooks(client, rows) {
    if (checkingBooks || !rows.length) return;
    checkingBooks = true;
    (async () => {
      let refreshed = 0;
      try {
        const diagnostics = await client.call("GetDiagnostics", {});
        if (!(Number(diagnostics && diagnostics.order_book_cache_entries) > 0)) return;
        for (const row of rows) {
          const book = await client.call("GetOrders", { region_id: row.regionID, type_id: row.typeID });
          if ((book && book.sells || []).some((order) => Number(order.station_id) === row.stationID)) continue;
          await client.call("AdjustSeedStock", { station_id: row.stationID, type_id: row.typeID, delta_quantity: 0, reason: REASON });
          refreshed += 1;
        }
        if (refreshed) log.info(`market stock: refreshed ${refreshed} order books that were read before their Tech I blueprint rows arrived`);
      } catch (error) {
        log.warn(`market stock: the order book check stopped after ${refreshed}: ${error && error.message || error}`);
      } finally { checkingBooks = false; }
    })();
  }

  // The Tech I blueprint pass, on the database the mods' rows were just written to.
  async function syncBlueprints(db, client, ledger, file) {
    const record = ledger.databases[file];
    const had = blueprintStock.countRows(record.everywhere);
    const on = Boolean(blueprints && blueprints.enabled());
    if (!on && !had && !blueprintStock.countStations(record.everywhere)) return null;
    let wanted = null;
    if (on) {
      try { wanted = blueprints.wanted(); } catch (error) {
        log.warn(`market stock: the Tech I blueprint list could not be read, so its rows stay as they are: ${error && error.message || error}`);
        return { rows: had, added: 0, removed: 0, gone: 0 };
      }
      if (!wanted || !wanted.blueprints.length || !wanted.stations.length) return { rows: had, added: 0, removed: 0, gone: 0 };
    }
    const plan = blueprintStock.plan(db, wanted, record.everywhere, { online: true });
    // Recorded before the market server is told, as with the mods' rows.
    record.everywhere = plan.record;
    record.at = new Date().toISOString();
    writeLedger(ledger);
    if (plan.skipped) return { rows: had, added: 0, removed: 0, gone: 0, skipped: plan.skipped };

    const each = plan.addedRows.length <= TOUCH_EACH;
    const touches = plan.addedRows.length && each
      ? [...plan.touch.filter((entry) => entry.empty), ...plan.addedRows.map((row) => ({ stationID: row.stationID, typeID: row.typeID, empty: false }))]
      : plan.touch;
    if (!each) checkBooks(client, plan.addedRows);
    const emptied = [];
    for (const entry of touches) {
      try {
        await client.call("AdjustSeedStock", entry.empty
          ? { station_id: entry.stationID, type_id: entry.typeID, new_quantity: 0, reason: REASON }
          : { station_id: entry.stationID, type_id: entry.typeID, delta_quantity: 0, reason: REASON });
        if (entry.empty) emptied.push(entry);
      } catch (error) {
        log.warn(`market stock: the market server did not take the change at station ${entry.stationID}: ${error && error.message || error}`);
      }
    }
    if (emptied.length) {
      record.everywhere = blueprintStock.finish(db, plan.record, emptied);
      writeLedger(ledger);
    }
    return {
      rows: blueprintStock.countRows(record.everywhere),
      added: plan.added, removed: plan.removed + emptied.length, gone: plan.gone,
      regions: Object.keys(record.everywhere.types || {}).length, // one station a region
    };
  }

  function marketClient() {
    if (givenClient) return givenClient;
    const file = path.join(paths.srcRoot, "services", "market", "marketDaemonClient.js");
    if (!fs.existsSync(file)) return null;
    return require(file).marketDaemonClient || null;
  }

  function wantedEntries() {
    const layer = typeLayer && typeLayer.layer();
    if (!layer || !Array.isArray(layer.marketStock)) return [];
    return layer.marketStock.filter((entry) => host.isModActive(entry.mod));
  }

  async function syncOnce() {
    const wanted = wantedEntries();
    const ledger = readLedger();
    const anyRecorded = Object.values(ledger.databases).some((db) => (db.rows || []).length || blueprintStock.countRows(db.everywhere) || blueprintStock.countStations(db.everywhere));
    const blueprintsOn = Boolean(blueprints && blueprints.enabled());
    if (!wanted.length && !anyRecorded && !blueprintsOn) return { result: "nothing to stock", stocked: 0 };

    const client = marketClient();
    if (!client) return { result: "this EveJS build has no market daemon client", stocked: 0 };
    const health = await client.call("Health", {}, { suppressConnectFailureLog: true });
    const file = resolveDatabase(health && health.database_path);
    if (!file) throw new Error(`the market server's database (${health && health.database_path}) was not found`);

    const record = ledger.databases[file] || { rows: [] };
    const db = open(file);
    let plan;
    let everywhere = null;
    const removed = [];
    const kept = [];
    try {
      plan = planAndInsert(db, wanted, record.rows || [], { stationsAt });
      // Recorded before anything else can fail, so no row is ever left that nobody owns.
      const listed = [...new Set([...(record.stations || []), ...plan.stations])];
      ledger.databases[file] = { ...record, rows: [...plan.rows, ...plan.removing], stations: listed, at: new Date().toISOString() };
      writeLedger(ledger);

      // New rows: the market server rebuilds every cache they are in. Rows whose summaries were
      // written with them need one touch a station, and any order book read before they came.
      const touched = new Set();
      for (const row of plan.added) {
        if (row.bulk) {
          if (touched.has(row.stationID)) continue;
          touched.add(row.stationID);
        }
        await client.call("AdjustSeedStock", { station_id: row.stationID, type_id: row.typeID, delta_quantity: 0, reason: REASON });
      }
      checkBooks(client, plan.added.filter((row) => row.bulk));
      // Rows no longer wanted: emptied through the market server, then deleted.
      for (const row of plan.removing) {
        try {
          await client.call("AdjustSeedStock", { station_id: row.stationID, type_id: row.typeID, new_quantity: 0, reason: REASON });
          removed.push(row);
        } catch (error) {
          kept.push(row);
          log.warn(`market stock: could not empty type ${row.typeID} at station ${row.stationID}: ${error && error.message || error}`);
        }
      }
      deleteRows(db, removed);
      ledger.databases[file] = { ...ledger.databases[file], rows: [...plan.rows, ...kept], stations: dropUnusedStations(db, listed), at: new Date().toISOString() };
      writeLedger(ledger);
      // After the mods' rows, so a blueprint a mod stocks itself is counted as sold already.
      everywhere = await syncBlueprints(db, client, ledger, file);
    } finally { db.close(); }

    const types = new Set(plan.rows.map((row) => row.typeID));
    const parts = [];
    if (plan.added.length) parts.push(`added ${plan.added.length} rows`);
    if (removed.length) parts.push(`removed ${removed.length}`);
    if (plan.gone) parts.push(`${plan.gone} lost to a reseed`);
    if (everywhere) {
      if (everywhere.added) parts.push(`added ${everywhere.added} Tech I blueprint rows`);
      if (everywhere.removed) parts.push(`removed ${everywhere.removed} Tech I blueprint rows`);
      if (everywhere.gone) parts.push(`${everywhere.gone} Tech I blueprint rows lost to a reseed`);
      if (everywhere.skipped) parts.push(`Tech I blueprints left out because ${everywhere.skipped}`);
    }
    return {
      result: parts.join(", ") || "in place",
      stocked: plan.rows.length,
      types: [...types].sort((a, b) => a - b),
      blueprints: everywhere ? { rows: everywhere.rows, regions: everywhere.regions || 0 } : null,
      database: file,
      // A mod's blueprint stocked like one of these follows it, so the mods' pass runs once more.
      // A placed row is not written while an older row of the same type is still at its station
      // (one a core before 0.6.2 stocked like another type), so that also runs once more.
      rerun: Boolean(everywhere && (everywhere.added || everywhere.removed)) || Boolean(removed.length && wanted.some((entry) => entry.at)),
    };
  }

  // Coalesced: a sync asked for while one runs runs once more afterwards. A market server that is
  // not up yet is tried again every 30 seconds until it answers.
  function sync(why = "") {
    if (running) { again = true; return running; }
    running = (async () => {
      let carried = null; // what the pass before a rerun did, so the status keeps it
      do {
        again = false;
        try {
          const { rerun, ...out } = await syncOnce();
          if (rerun) again = true;
          if (carried) out.result = out.result === "in place" || out.result === "nothing to stock" ? carried : `${carried}, ${out.result}`;
          carried = rerun ? out.result : null;
          state = { at: new Date().toISOString(), ...out };
          if (out.result !== "nothing to stock" && out.result !== "in place") {
            const blueprintNote = out.blueprints ? `, and ${out.blueprints.rows} Tech I blueprint rows in ${out.blueprints.regions} regions` : "";
            log.info(`market stock${why ? ` (${why})` : ""}: ${out.result}; ${out.stocked} rows of ${(out.types || []).length} types stocked${blueprintNote}`);
          }
          if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
        } catch (error) {
          state = { at: new Date().toISOString(), result: `failed: ${error && error.message || error}`, stocked: state.stocked };
          log.warn(`market stock${why ? ` (${why})` : ""} failed, trying again in ${RETRY_MS / 1000} s: ${error && error.message || error}`);
          if (!retryTimer) {
            retryTimer = setTimeout(() => { retryTimer = null; sync("retry"); }, RETRY_MS);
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

  // The setting is read at every sync; this notices a change to it between syncs.
  let settingsTimer = null;
  function watchSettings() {
    if (!blueprints || settingsTimer) return;
    settingsTimer = setInterval(() => {
      const stamp = blueprints.stamp();
      if (stamp === settingsStamp) return;
      settingsStamp = stamp;
      sync("settings").catch(() => { /* reported in its status */ });
    }, SETTINGS_CHECK_MS);
    if (typeof settingsTimer.unref === "function") settingsTimer.unref();
  }

  return { sync: (why) => { watchSettings(); return sync(why); }, status: () => ({ ...state }) };
}

// For the launcher helper when the core itself is disabled or removed, with no server running:
// every recorded row is deleted from its database directly. The market server, if it is still
// up, may show the rows until it restarts. Returns a sentence for the helper's message.
function removeAllOffline(serverRoot) {
  const ledger = readLedger();
  let removed = 0;
  const failures = [];
  for (const [file, record] of Object.entries(ledger.databases)) {
    const rows = record.rows || [];
    if (!rows.length && !blueprintStock.countRows(record.everywhere)) continue;
    try {
      const db = openDatabase(file, serverRoot);
      try {
        removed += deleteRows(db, rows);
        removed += blueprintStock.removeOffline(db, record.everywhere);
        dropUnusedStations(db, record.stations || []);
      } finally { db.close(); }
      ledger.databases[file] = { rows: [], at: new Date().toISOString() };
    } catch (error) {
      failures.push(`${file}: ${error && error.message || error}`);
    }
  }
  if (removed || failures.length) writeLedger(ledger);
  if (failures.length) return `The market stock Reverie added could not be taken out of ${failures.join("; ")}; it stays until the market is seeded again.`;
  return removed ? `The market stock Reverie added (${removed} rows) was taken out.` : "";
}

module.exports = { createMarketStock, planAndInsert, removeAllOffline, resolveDatabase, openDatabase, dropUnusedStations, LEDGER };
