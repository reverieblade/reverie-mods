"use strict";

// Offline test of Reverie's Exploration against a clean EveJS:
//
//   node mods/reverie-exploration/test/run.js "<EveJS root>"      (or REVERIE_TEST_EVEJS)
//
// Builds a throwaway install in the temp folder from that EveJS (its server/src copied, its
// node_modules linked, nothing of it changed), copies the core, Holds and Bays, Data and this mod
// into it, enables them with the core's own CLI, and runs a pilot's surveys (workflow.js, type
// layer on from boot). The removal purge is then checked here against a small database shaped
// like the saved game.

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const MOD = path.resolve(__dirname, "..");
const MOD_ID = "reverie-exploration";
const NEEDS = ["reverie-core", "reverie-holds", "reverie-data"];
const source = path.resolve(process.argv[2] || process.env.REVERIE_TEST_EVEJS || "");
if (!process.argv[2] && !process.env.REVERIE_TEST_EVEJS) {
  console.error("Name a clean EveJS root: node mods/reverie-exploration/test/run.js \"D:/path/to/EveJS\"");
  process.exit(2);
}
if (!fs.existsSync(path.join(source, "server", "src"))) {
  console.error(`${source} has no server/src`);
  process.exit(2);
}
if (fs.existsSync(path.join(source, "server", "src", "services", "shipSystems", "surveyProbes.js"))) {
  console.error(`${source} already has survey probes in its own files; give a clean EveJS`);
  process.exit(2);
}
for (const id of NEEDS) {
  if (!fs.existsSync(path.join(MOD, "..", id, "reverie.json"))) {
    console.error(`${id} must sit beside this mod`);
    process.exit(2);
  }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), "reverie-exploration-test-"));
function step(text) { console.log(`--    ${text}`); }

step(`building a test install in ${root}`);
fs.cpSync(path.join(source, "server", "src"), path.join(root, "server", "src"), { recursive: true });
for (const file of ["package.json", "index.js", "bootstrap.js"]) {
  if (fs.existsSync(path.join(source, "server", file))) fs.copyFileSync(path.join(source, "server", file), path.join(root, "server", file));
}
// The site templates are a large table that the game only reads, so they are linked when the
// EveJS has them, and the checks of found sites are skipped when it has not.
const LINKS = ["server/node_modules", "node_modules", "_local/gameStore/data/dungeonAuthority", "_local/gameStore/data/dungeonClientContent"];
for (const dir of LINKS) {
  const from = path.join(source, ...dir.split("/"));
  if (!fs.existsSync(from)) continue;
  fs.mkdirSync(path.dirname(path.join(root, ...dir.split("/"))), { recursive: true });
  fs.symlinkSync(fs.realpathSync(from), path.join(root, ...dir.split("/")), "junction");
}
if (fs.existsSync(path.join(source, "package.json"))) fs.copyFileSync(path.join(source, "package.json"), path.join(root, "package.json"));
for (const rel of ["tools/DatabaseCreator", "tools/ClientDungeonCompiler"]) {
  const from = path.join(source, ...rel.split("/"));
  if (fs.existsSync(from)) fs.cpSync(from, path.join(root, ...rel.split("/")), { recursive: true });
}
for (const table of ["itemTypes", "typeDogma", "shipTypes", "skillTypes", "industryBlueprints", "reprocessingStatic", "stations",
  "solarSystems", "celestials", "asteroidBelts", "movementAttributes"]) {
  const from = path.join(source, "_local", "gameStore", "data", table);
  if (fs.existsSync(from)) fs.cpSync(from, path.join(root, "_local", "gameStore", "data", table), { recursive: true });
}
for (const id of [...NEEDS, MOD_ID]) {
  const from = path.resolve(MOD, "..", id);
  fs.cpSync(from, path.join(root, "mods", id), { recursive: true,
    filter: (src) => path.basename(src) !== "preferences.json" && (id === MOD_ID || src !== path.join(from, "test")) });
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
  const out = spawnSync(process.execPath, ["-r", path.join(root, "mods", "reverie-core", "loader.js"), path.join(root, "mods", MOD_ID, "test", script)], {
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

check("the core, Holds and Bays, Data and the mod enable with no errors", () => {
  for (const id of [...NEEDS, MOD_ID]) {
    const out = cli("enable", id);
    assert.strictEqual(out.status, 0, out.stdout + out.stderr);
    assert.doesNotMatch(out.stdout, /[1-9]\d* errors/, out.stdout);
  }
});

function waitOutLease() {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, STORE_LEASE_MS + 1000);
}

check("the type layer composes with the mod's types, icons, market group and stock (composeLayer.js)", () => runInGame("composeLayer.js"));

check("a pilot surveys a system once and is paid in survey data (workflow.js)", () => {
  waitOutLease(); // composeLayer.js's
  runInGame("workflow.js", { REVERIE_TYPE_LAYER: "server" });
});

check("a worker thread loads and reloads the mod without opening the game store (workerLoad.js)", () => {
  runInGame("workerLoad.js", { REVERIE_ROLE: "worker", REVERIE_TYPE_LAYER: "server" });
});

const Database = require(require.resolve("better-sqlite3", { paths: [path.join(root, "server")] }));

// The removal purge, against a small save shaped like EveJS's: `items` is a view whose inserts
// are upserts.
check("removal takes the mod's own items out and moves loaded scanner probes to the cargo hold", () => {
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
  put({ itemID: 10, typeID: 997200, locationID: 1, flagID: 27, singleton: 1 }); // a fitted launcher
  put({ itemID: 11, typeID: 30013, categoryID: 8, locationID: 1, flagID: 27, quantity: 8 }); // core probes loaded in it
  put({ itemID: 12, typeID: 997200, locationID: 1, flagID: 28, singleton: 1 }); // a second launcher
  put({ itemID: 13, typeID: 997000, categoryID: 8, locationID: 1, flagID: 28, quantity: 5 }); // survey probes loaded in it
  put({ itemID: 14, typeID: 997100, locationID: 1, flagID: 199, quantity: 40 }); // survey data in Data Storage
  put({ itemID: 15, typeID: 997500, categoryID: 9, locationID: 60003760, flagID: 4, singleton: 1 }); // a blueprint
  put({ itemID: 16, typeID: 997003, categoryID: 8, locationID: 30000142, flagID: 0, singleton: 1 }); // a probe in space
  put({ itemID: 17, typeID: 2488, locationID: 1, flagID: 87, quantity: 2 }); // drones, left alone
  put({ itemID: 18, typeID: 56708, locationID: 1, flagID: 199, quantity: 4 }); // other data, left to Reverie's Data
  put({ itemID: 19, typeID: 1000, categoryID: 9, locationID: 60003760, flagID: 4, singleton: 1 }); // a CCP blueprint
  db.prepare("INSERT INTO industryBlueprintState (key, json) VALUES (?, ?)").run(`records${SEP}15`, "{}");
  db.prepare("INSERT INTO industryBlueprintState (key, json) VALUES (?, ?)").run(`records${SEP}19`, "{}");
  db.prepare("INSERT INTO industryJobs (key, json) VALUES (?, ?)").run(`jobs${SEP}1`, JSON.stringify({ jobID: 1, blueprintID: 15, blueprintTypeID: 997500, productTypeID: 997000 }));
  db.prepare("INSERT INTO industryJobs (key, json) VALUES (?, ?)").run(`jobs${SEP}2`, JSON.stringify({ jobID: 2, blueprintID: 19, blueprintTypeID: 1000, productTypeID: 1001 }));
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
  for (const id of [10, 12, 13, 14, 15, 16]) assert.strictEqual(where(id), "gone", `the mod's item ${id} stays`);
  assert.strictEqual(where(11), "1/5", "loaded scanner probes go to the cargo hold");
  assert.strictEqual(where(17), "1/87");
  assert.strictEqual(where(18), "1/199");
  assert.strictEqual(where(19), "60003760/4");
  assert.deepStrictEqual(keys("industryBlueprintState"), ["records:19"]);
  assert.deepStrictEqual(keys("industryJobs"), ["jobs:2"]);
  assert.strictEqual(result.message, "6 stacks of the mod's own probes, survey data, launchers and blueprints were taken out of the game, along with 1 industry job that used them, "
    + "since the game no longer knows those items. 1 stack of scanner probes loaded in a launcher from the mod moved to the cargo hold. Each pilot's survey record is kept.");
  const again = purge({ db, backup: () => { backups += 1; }, log: () => {} });
  assert.strictEqual(again.message, "Reverie's Exploration left nothing in the saved game to tidy.");
  assert.strictEqual(backups, 1, "a second run writes nothing");
  db.close();
});

// The links go first, as links, so the clean removal never reaches into the source.
// REVERIE_TEST_KEEP=1 leaves the install for a look.
let linksGone = process.env.REVERIE_TEST_KEEP !== "1";
if (!linksGone) console.log(`--    kept ${root}`);
else {
  for (const dir of LINKS) {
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
