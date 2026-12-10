"use strict";

// Offline test of Reverie's Data against a clean EveJS:
//
//   node mods/reverie-data/test/run.js "<EveJS root>"      (or REVERIE_TEST_EVEJS)
//
// Builds a throwaway install in the temp folder from that EveJS (its server/src copied, its
// node_modules linked, nothing of it changed), copies the core, Holds and Bays and this mod into
// it, enables them with the core's own CLI, and runs the pilot's way through Data Storage
// (workflow.js, type layer on from boot). The buy orders and the removal purge are then checked
// here against small databases shaped like the market server's and the saved game.

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const MOD = path.resolve(__dirname, "..");
const CORE = path.resolve(MOD, "..", "reverie-core");
const HOLDS = path.resolve(MOD, "..", "reverie-holds");
const source = path.resolve(process.argv[2] || process.env.REVERIE_TEST_EVEJS || "");
if (!process.argv[2] && !process.env.REVERIE_TEST_EVEJS) {
  console.error("Name a clean EveJS root: node mods/reverie-data/test/run.js \"D:/path/to/EveJS\"");
  process.exit(2);
}
if (!fs.existsSync(path.join(source, "server", "src"))) {
  console.error(`${source} has no server/src`);
  process.exit(2);
}
if (fs.existsSync(path.join(source, "server", "src", "services", "inventory", "dataStorage.js"))) {
  console.error(`${source} already has Data Storage in its own files; give a clean EveJS`);
  process.exit(2);
}
if (!fs.existsSync(path.join(HOLDS, "reverie.json"))) {
  console.error("Reverie's Holds and Bays must sit beside this mod");
  process.exit(2);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), "reverie-data-test-"));
function step(text) { console.log(`--    ${text}`); }

step(`building a test install in ${root}`);
fs.cpSync(path.join(source, "server", "src"), path.join(root, "server", "src"), { recursive: true });
for (const file of ["package.json", "index.js", "bootstrap.js"]) {
  if (fs.existsSync(path.join(source, "server", file))) fs.copyFileSync(path.join(source, "server", file), path.join(root, "server", file));
}
for (const dir of ["server/node_modules", "node_modules"]) {
  const from = path.join(source, ...dir.split("/"));
  if (fs.existsSync(from)) fs.symlinkSync(fs.realpathSync(from), path.join(root, ...dir.split("/")), "junction");
}
if (fs.existsSync(path.join(source, "package.json"))) fs.copyFileSync(path.join(source, "package.json"), path.join(root, "package.json"));
for (const rel of ["tools/DatabaseCreator", "tools/ClientDungeonCompiler"]) {
  const from = path.join(source, ...rel.split("/"));
  if (fs.existsSync(from)) fs.cpSync(from, path.join(root, ...rel.split("/")), { recursive: true });
}
for (const table of ["itemTypes", "typeDogma", "shipTypes", "skillTypes", "industryBlueprints", "reprocessingStatic", "stations"]) {
  const from = path.join(source, "_local", "gameStore", "data", table);
  if (fs.existsSync(from)) fs.cpSync(from, path.join(root, "_local", "gameStore", "data", table), { recursive: true });
}
fs.cpSync(CORE, path.join(root, "mods", "reverie-core"), { recursive: true, filter: (src) => src !== path.join(CORE, "test") });
fs.cpSync(HOLDS, path.join(root, "mods", "reverie-holds"), { recursive: true,
  filter: (src) => path.basename(src) !== "preferences.json" && src !== path.join(HOLDS, "test") });
fs.cpSync(MOD, path.join(root, "mods", "reverie-data"), { recursive: true, filter: (src) => path.basename(src) !== "preferences.json" });
for (const id of ["reverie-core", "reverie-holds", "reverie-data"]) {
  const enabled = path.join(root, "mods", id, "loader.js");
  if (fs.existsSync(enabled)) fs.renameSync(enabled, `${enabled}.disabled`);
}
{
  const seeded = spawnSync(process.execPath, [path.join(MOD, "test", "seedStore.js"), path.join(root, "server", "src"),
    path.join(root, "_local", "gameStore", "gamestore.sqlite")], { cwd: path.join(root, "server"), encoding: "utf8" });
  if (seeded.status !== 0) console.log(`--    no empty game store: ${seeded.stderr.split("\n").slice(0, 3).join(" ")}`);
}

const env = { ...process.env };
delete env.REVERIE_REPO_ROOT; delete env.REVERIE_SERVER_ROOT; delete env.REVERIE_LOCAL_DIR;
const cli = (...args) => spawnSync(process.execPath, [path.join(root, "mods", "reverie-core", "cli.js"), ...args], { cwd: root, env, encoding: "utf8" });

let failures = 0;
function check(name, fn) {
  try { fn(); console.log(`ok    ${name}`); } catch (error) {
    failures += 1;
    console.log(`FAIL  ${name}\n      ${String(error && error.stack || error).split("\n").join("\n      ")}`);
  }
}

// The script owns the throwaway store with a short lease, which must outlast the longest stretch
// it holds the event loop (static tables loading).
const STORE_LEASE_MS = 30000;

function runInGame(script, extraEnv = {}) {
  const out = spawnSync(process.execPath, ["-r", path.join(root, "mods", "reverie-core", "loader.js"), path.join(root, "mods", "reverie-data", "test", script)], {
    cwd: path.join(root, "server"),
    env: { ...env, REVERIE_ROLE: "game", REVERIE_STANDALONE: "1", REVERIE_RELOAD_POLL_MS: "600000", EVEJS_GAMESTORE_OWNER_ROLE: "maintenance",
      EVEJS_PERSISTENCE_OWNER_LEASE_MS: String(STORE_LEASE_MS), ...extraEnv },
    encoding: "utf8",
    timeout: 240000,
  });
  const shown = process.env.REVERIE_TEST_VERBOSE === "1"
    ? out.stdout.split("\n")
    : out.stdout.split("\n").filter((line) => /^(ok|FAIL|--) /.test(line) || /^ {6}\S/.test(line) && !/^ {6}at /.test(line));
  process.stdout.write(shown.map((line) => `   ${line}`).join("\n") + "\n");
  assert.strictEqual(out.status, 0, `${script} exited ${out.status}${out.stderr ? `\n${out.stderr.slice(-2000)}` : ""}`);
}

check("the core, Holds and Bays and the mod enable with no errors", () => {
  for (const id of ["reverie-core", "reverie-holds", "reverie-data"]) {
    const out = cli("enable", id);
    assert.strictEqual(out.status, 0, out.stdout + out.stderr);
    assert.doesNotMatch(out.stdout, /[1-9]\d* errors/, out.stdout);
  }
});

function waitOutLease() {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, STORE_LEASE_MS + 1000);
}

check("the type layer composes with the mod's types, icons, market groups and stock (composeLayer.js)", () => runInGame("composeLayer.js"));

check("a pilot's ship carries data in Data Storage and on chips, and nowhere else (workflow.js)", () => {
  waitOutLease(); // composeLayer.js's
  runInGame("workflow.js", { REVERIE_TYPE_LAYER: "server" });
});

check("a worker thread loads and reloads the mod without opening the game store (workerLoad.js)", () => {
  runInGame("workerLoad.js", { REVERIE_ROLE: "worker", REVERIE_TYPE_LAYER: "server" });
});

const Database = require(require.resolve("better-sqlite3", { paths: [path.join(root, "server")] }));

// The buy orders: Reverie Core writes them; the mod hands over its list and takes out the rows
// an older version of the mod wrote itself.
const afterLoop = [];
function later(name, fn) { afterLoop.push([name, fn]); }

later("the buy orders go to the core, and rows an older version wrote are taken out of the market", async () => {
  const bids = require(path.join(MOD, "server", "lib", "bids"));
  const file = path.join(root, "market2.sqlite");
  const db = new Database(file);
  db.exec(`CREATE TABLE seed_buy_orders (station_id INTEGER, solar_system_id INTEGER, constellation_id INTEGER, region_id INTEGER,
      type_id INTEGER, price REAL, quantity INTEGER, initial_quantity INTEGER, price_version INTEGER, updated_at TEXT,
      PRIMARY KEY (station_id, type_id));`);
  const seed = db.prepare("INSERT INTO seed_buy_orders VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'then')");
  for (const stationID of [60000001, 60000002, 60000003]) {
    seed.run(stationID, 30000001, 20000001, 10000001, 34, 4, 5000, 5000);       // the seeder's
    seed.run(stationID, 30000001, 20000001, 10000001, 19730, 15000, 5000, 5000); // the older mod's
  }
  db.close();
  const localDir = path.join(root, "ledger");
  fs.mkdirSync(path.join(localDir, "reverie-data"), { recursive: true });
  const oldRows = [60000001, 60000002, 60000003].map((stationID) => ({ stationID, typeID: 19730, price: 15000 }));
  fs.writeFileSync(path.join(localDir, "reverie-data", "bids.json"), JSON.stringify({ databases: { [file]: { rows: oldRows } } }));

  assert.deepStrictEqual(bids.entriesOf(new Map([[19730, 15000]])), [{ typeID: 19730, price: 15000, at: "systems", unbidOnly: true }]);

  // A stand-in core: the mod's sync takes the old rows out and hands its list over.
  const CORE = Symbol.for("reverie.core");
  const before = globalThis[CORE];
  const handed = [];
  globalThis[CORE] = {
    paths: { localDir, serverRoot: path.join(root, "server"), repoRoot: root, resolveTarget: () => path.join(root, "nothing-here.js") },
    marketBids: { set: async (modID, entries) => { handed.push([modID, entries]); return { result: "in place" }; } },
  };
  try {
    const out = await bids.sync("test");
    assert.strictEqual(out.result, "in place");
    assert.strictEqual(handed.length, 1);
    assert.strictEqual(handed[0][0], "reverie-data");
    assert.ok(Array.isArray(handed[0][1]));
    // A core that writes no buy orders is said plainly, and nothing is written.
    delete globalThis[CORE].marketBids;
    assert.match((await bids.sync("old core")).result, /writes no buy orders/);
  } finally {
    if (before === undefined) delete globalThis[CORE]; else globalThis[CORE] = before;
  }
  const check2 = new Database(file);
  assert.strictEqual(check2.prepare("SELECT COUNT(*) AS n FROM seed_buy_orders").get().n, 3, "the seeder's three bids stay");
  assert.strictEqual(check2.prepare("SELECT COUNT(*) AS n FROM seed_buy_orders WHERE type_id = 19730").get().n, 0);
  check2.close();
  assert.strictEqual(bids.removeAllOffline(localDir, path.join(root, "server")), 0, "a second run finds nothing");
});

// The removal purge, against a small save shaped like EveJS's: `items` is a view whose inserts
// are upserts.
check("removal moves data to cargo holds and off chips, and takes the mod's own items out", () => {
  const purge = require(path.join(MOD, "purge"));
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE item_rows (key TEXT PRIMARY KEY, json TEXT);
    CREATE VIEW items AS SELECT key, json FROM item_rows;
    CREATE TRIGGER items_upsert INSTEAD OF INSERT ON items BEGIN
      INSERT INTO item_rows (key, json) VALUES (NEW.key, NEW.json) ON CONFLICT(key) DO UPDATE SET json = excluded.json;
    END;
    CREATE TRIGGER items_remove INSTEAD OF DELETE ON items BEGIN DELETE FROM item_rows WHERE key = OLD.key; END;
    CREATE TABLE industryBlueprintState (key TEXT PRIMARY KEY, json TEXT);
    CREATE TABLE industryJobs (key TEXT PRIMARY KEY, json TEXT);`);
  const SEP = String.fromCharCode(31);
  const put = (item) => db.prepare("INSERT INTO items (key, json) VALUES (?, ?)").run(String(item.itemID), JSON.stringify({ ownerID: 90000001, singleton: 0, quantity: 1, ...item }));
  put({ itemID: 1, typeID: 587, categoryID: 6, locationID: 60003760, flagID: 4, singleton: 1 });
  put({ itemID: 11, typeID: 56708, locationID: 1, flagID: 199, quantity: 40 }); // logs in Data Storage
  put({ itemID: 12, typeID: 1000, categoryID: 9, locationID: 1, flagID: 199, singleton: 1 }); // a CCP blueprint in Data Storage
  put({ itemID: 13, typeID: 991601, categoryID: 9, locationID: 1, flagID: 199, singleton: 1 }); // the mod's blueprint in Data Storage
  put({ itemID: 14, typeID: 991001, locationID: 1, flagID: 5, singleton: 1 }); // a chip in the cargo hold
  put({ itemID: 15, typeID: 28827, locationID: 14, flagID: 4, quantity: 3 }); // crystals on the chip
  put({ itemID: 16, typeID: 991100, locationID: 1, flagID: 11, singleton: 1 }); // a fitted extension
  put({ itemID: 20, typeID: 991001, locationID: 60003760, flagID: 4, singleton: 1 }); // a chip in a hangar
  put({ itemID: 21, typeID: 19730, locationID: 20, flagID: 4, quantity: 2 });
  put({ itemID: 30, typeID: 991000, locationID: 30000142, flagID: 0, singleton: 1 }); // a datacore in space
  put({ itemID: 31, typeID: 56708, locationID: 30, flagID: 4, quantity: 9 });
  put({ itemID: 40, typeID: 34, locationID: 1, flagID: 5, quantity: 100 }); // tritanium, left alone
  db.prepare("INSERT INTO industryBlueprintState (key, json) VALUES (?, ?)").run(`records${SEP}13`, "{}");
  db.prepare("INSERT INTO industryBlueprintState (key, json) VALUES (?, ?)").run(`records${SEP}12`, "{}");
  db.prepare("INSERT INTO industryJobs (key, json) VALUES (?, ?)").run(`jobs${SEP}1`, JSON.stringify({ jobID: 1, blueprintID: 13, blueprintTypeID: 991601, productTypeID: 991101 }));
  db.prepare("INSERT INTO industryJobs (key, json) VALUES (?, ?)").run(`jobs${SEP}2`, JSON.stringify({ jobID: 2, blueprintID: 12, blueprintTypeID: 1000, productTypeID: 1001 }));
  const where = (itemID) => {
    const row = db.prepare("SELECT json FROM items WHERE key = ?").get(String(itemID));
    if (!row) return "gone";
    const item = JSON.parse(row.json);
    return `${item.locationID}/${item.flagID}`;
  };
  const keys = (name) => db.prepare(`SELECT key FROM ${name} ORDER BY key`).all().map((row) => row.key.replace(SEP, ":"));
  let backups = 0;
  const result = purge({ db, backup: () => { backups += 1; }, log: () => {} });
  assert.strictEqual(backups, 1);
  assert.strictEqual(where(11), "1/5", "logs go to the cargo hold");
  assert.strictEqual(where(12), "1/5", "a CCP blueprint goes to the cargo hold");
  for (const id of [13, 14, 16, 20, 30]) assert.strictEqual(where(id), "gone", `the mod's item ${id} stays`);
  assert.strictEqual(where(15), "1/5", "what a chip in the hold carried lies in the hold");
  assert.strictEqual(where(21), "60003760/4", "what a chip in a hangar carried lies in the hangar");
  assert.strictEqual(where(31), "gone", "what a datacore in space held is lost with it");
  assert.strictEqual(where(40), "1/5");
  assert.deepStrictEqual(keys("industryBlueprintState"), ["records:12"]);
  assert.deepStrictEqual(keys("industryJobs"), ["jobs:2"]);
  assert.match(result.message, /2 stacks of data moved from the Data Storage of 1 ship to its cargo hold\. 2 stacks of data were taken off data chips and left where the chips lay\. 5 stacks of the mod's own chips, extensions, datacores and blueprints were taken out of the game, along with 1 industry job that used them, .* 1 stack of data in Starship Datacores in space was lost with them\./);
  const again = purge({ db, backup: () => { backups += 1; }, log: () => {} });
  assert.strictEqual(again.message, "Reverie's Data left nothing in the saved game to tidy.");
  assert.strictEqual(backups, 1, "a second run writes nothing");
  db.close();
});

(async () => {
  for (const [name, fn] of afterLoop) {
    try { await fn(); console.log(`ok    ${name}`); } catch (error) {
      failures += 1;
      console.log(`FAIL  ${name}\n      ${String(error && error.stack || error).split("\n").join("\n      ")}`);
    }
  }
  // The node_modules links go first, as links, so the clean removal never reaches into the
  // source. REVERIE_TEST_KEEP=1 leaves the install for a look.
  let linksGone = process.env.REVERIE_TEST_KEEP !== "1";
  if (!linksGone) console.log(`--    kept ${root}`);
  else {
    for (const dir of ["server/node_modules", "node_modules"]) {
      const link = path.join(root, ...dir.split("/"));
      try {
        if (!fs.lstatSync(link).isSymbolicLink()) continue;
        try { fs.rmdirSync(link); } catch (_) { fs.unlinkSync(link); }
      } catch (error) {
        if (error.code !== "ENOENT") { linksGone = false; console.log(`--    left ${root} in place: ${dir} could not be unlinked (${error.message})`); }
      }
    }
  }
  if (linksGone) { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { /* temp */ } }
  console.log(failures ? `${failures} failed` : "all passed");
  process.exitCode = failures ? 1 : 0;
})();
