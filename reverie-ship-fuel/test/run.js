"use strict";

// Offline test for Reverie's Ship Fuel:
//
//   node mods/reverie-ship-fuel/test/run.js ["<EveJS root>"]
//
// The layer is built from the tree's static tables (nothing is written into the tree), and the burn
// runs against an item store held in memory, with its reactor record in a temporary folder.

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const MOD = path.resolve(__dirname, "..");
const root = path.resolve(process.argv[2] || path.join(MOD, "..", ".."));
process.env.REVERIE_REPO_ROOT = root;

let failures = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`ok    ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${name}\n      ${String(error && error.stack || error).split("\n").join("\n      ")}`);
  }
}

const reverie = JSON.parse(fs.readFileSync(path.join(MOD, "reverie.json"), "utf8"));
const inClaim = (kind, id) => (reverie.claims[kind] || []).some((item) => (Array.isArray(item) ? id >= item[0] && id <= item[1] : id === item));
const catalog = require(path.join(MOD, "defs", "catalog"));
const layer = require(path.join(MOD, "defs", "layer"));

// ---- The layer -------------------------------------------------------------------------

let built = null;
test("the layer builds from the static tables", () => {
  const compose = require(path.join(root, "mods", "reverie-core", "client", "compose"));
  const tables = compose.createTables();
  built = layer.build({ ...tables, mod: { id: catalog.MOD_ID }, layers: { types: [] } });
  assert.ok(built.types.length >= 40);
});

test("every type and message is inside the mod's claims, and no ID is used twice", () => {
  const seen = new Set();
  for (const type of built.types) {
    assert.ok(inClaim("types", type.typeID), `type ${type.typeID}`);
    assert.ok(!seen.has(type.typeID), `type ${type.typeID} twice`);
    seen.add(type.typeID);
  }
  for (const id of Object.keys(built.messages)) assert.ok(inClaim("messages", Number(id)), `message ${id}`);
});

test("the seven new fuels have their grade's volume, and Pressurized fuels keep their race", () => {
  for (const fuel of catalog.NEW_FUELS) {
    const type = built.types.find((row) => row.typeID === fuel.typeID);
    assert.ok(type, fuel.name);
    assert.strictEqual(type.client.volume, catalog.gradeOf(fuel.grade).volume);
    assert.strictEqual(Number(type.row.groupID), catalog.ICE_PRODUCT_GROUP_ID, `${fuel.name} fits the fuel bay`);
    if (fuel.isotope) assert.strictEqual(type.row.raceID, fuel.isotope.raceID);
    assert.strictEqual(built.messages[String(type.client.typeNameID)], fuel.name);
  }
});

test("each feedstock cracks per portion of 100 into fuel", () => {
  for (const feedstock of catalog.FEEDSTOCKS) {
    const type = built.types.find((row) => row.typeID === feedstock.typeID);
    assert.strictEqual(type.client.portionSize, 100);
    const entry = built.materials.find((row) => row.typeID === feedstock.typeID);
    assert.ok(entry && entry.materials.length === feedstock.cracksInto.length);
    assert.ok(entry.materials.every((m) => catalog.fuelTable().has(m.materialTypeID)), "cracks only into fuel");
  }
});

test("blueprints and formulas: four Pressurized, eight per gas line, nine fullerites and the scoop", () => {
  assert.strictEqual(built.blueprints.length, 4 + 8 + 8 + 9 + 1);
  const reactions = built.blueprints.filter((bp) => bp.definition.activities.reaction);
  assert.strictEqual(reactions.length, 8);
  for (const bp of reactions) assert.strictEqual(bp.definition.productTypeID, catalog.TYPE.cytoFeedstock);
  const makers = new Map();
  for (const bp of built.blueprints) makers.set(bp.definition.productTypeID, (makers.get(bp.definition.productTypeID) || 0) + 1);
  assert.strictEqual(makers.get(catalog.TYPE.mykoFeedstock), 8);
  assert.strictEqual(makers.get(catalog.TYPE.fulleriteFeedstock), 9);
});

test("ice mining lasers and the scoop have no fitting limit", () => {
  for (const typeID of catalog.ICE_LASERS) {
    const edit = built.typeEdits.find((row) => row.typeID === typeID);
    assert.ok(edit, `laser ${typeID}`);
    assert.deepStrictEqual(edit.dogma.removeAttributes, [1298, 1302]);
  }
  const scoop = built.types.find((row) => row.typeID === catalog.SCOOP.typeID);
  assert.strictEqual(scoop.dogma.attributes["1298"], undefined);
  assert.strictEqual(scoop.dogma.attributes["1302"], undefined);
  assert.strictEqual(scoop.dogma.attributes["77"], 1000);
});

test("ships get a fuel bay of at least 5 m³, and no bay shrinks", () => {
  const bays = built.typeEdits.filter((row) => row.dogma && row.dogma.setAttributes && row.dogma.setAttributes[1549]);
  assert.ok(bays.length > 300, `${bays.length} hulls`);
  for (const edit of bays) assert.ok(edit.dogma.setAttributes[1549] >= 5);
  // A Rifter: 2.5 hours of its peak recharge in isotopes.
  const rifter = bays.find((row) => row.typeID === 587);
  assert.ok(rifter && rifter.dogma.setAttributes[1549] >= 5 && rifter.dogma.setAttributes[1549] <= 30);
});

test("player-facing text has no colon or semicolon pivots", () => {
  for (const [id, value] of Object.entries(built.messages)) {
    assert.ok(!/[;]/.test(value), `message ${id} has a semicolon: ${value}`);
    assert.ok(!/\w: [a-z]/.test(value), `message ${id} has a colon pivot: ${value}`);
  }
});

// ---- The burn --------------------------------------------------------------------------

function fakeGame() {
  let nextItemID = 1000;
  const items = new Map();
  const add = (typeID, quantity, flagID = catalog.FUEL_BAY_FLAG, locationID = 9001) => {
    const item = { itemID: nextItemID += 1, typeID, stacksize: quantity, quantity, singleton: 0, flagID, locationID, ownerID: 1 };
    items.set(item.itemID, item);
    return item;
  };
  const modules = {
    "services/inventory/itemStore": {
      findItemById: (id) => (id === 9001 ? { itemID: 9001, typeID: 587, ownerID: 1 } : items.get(id) || null),
      listContainerItems: (owner, locationID, flagID) => [...items.values()].filter((i) => i.locationID === locationID && (flagID == null || i.flagID === flagID)).map((i) => ({ ...i })),
      consumeInventoryItemQuantity: (id, n) => {
        const item = items.get(id);
        if (!item || item.stacksize < n) return { success: false };
        item.stacksize -= n;
        item.quantity = item.stacksize;
        if (item.stacksize <= 0) items.delete(id);
        return { success: true, data: { changes: [{ item: { ...item } }] } };
      },
      grantItemsToCharacterLocation: (owner, locationID, flagID, entries) => {
        for (const entry of entries) add(entry.itemType.typeID, entry.quantity, flagID, locationID);
        return { success: true, data: { changes: [] } };
      },
    },
    "services/character/characterState": { syncInventoryItemForSession: () => {} },
    "space/runtime/entityCapacitor": { getEntityCapacitorRatio: (entity) => entity.capacitorChargeRatio },
    "services/inventory/itemTypeRegistry": { resolveItemByTypeID: (typeID) => ({ typeID, raceID: typeID === 587 ? 2 : null }) },
    "services/fitting/liveFittingState": { getTypeAttributeValue: () => 0 },
  };
  return { items, add, require: (target) => { if (!modules[target]) throw new Error(`no fake ${target}`); return modules[target]; } };
}

const burn = require(path.join(MOD, "server", "lib", "burn"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "reverie-ship-fuel-"));
const units = (game, typeID) => [...game.items.values()].filter((i) => i.typeID === typeID).reduce((s, i) => s + i.stacksize, 0);
const ship = () => ({ kind: "ship", itemID: 9001, typeID: 587, characterID: 1, capacitorCapacity: 300, capacitorRechargeRate: 150000, capacitorChargeRatio: 0.5, velocity: { x: 0, y: 0, z: 0 }, maxVelocity: 300 });
const scene = { refreshed: 0, refreshShipEntityDerivedState() { this.refreshed += 1; } };

function freshBurn() {
  const game = fakeGame();
  burn.bind({ require: game.require, log: () => {} });
  burn._testing.shared.chambers = {};
  burn.setDir(path.join(tmp, String(Math.random())));
  return game;
}

test("a reactor burns the best grade first and banks what is left of a unit", () => {
  const game = freshBurn();
  game.add(16274, 10); // T1 helium
  game.add(catalog.TYPE.distillate, 2); // T4
  const entity = ship();
  entity.__reverieFuelPending = 50;
  const out = burn.settle(scene, entity, 1000);
  assert.strictEqual(out.grade, 4);
  assert.strictEqual(units(game, catalog.TYPE.distillate), 1);
  assert.strictEqual(units(game, 16274), 10);
  const chamber = burn.chamberOf(9001, false);
  assert.ok(Math.abs(chamber.banks[4] - (338 - 50)) < 1e-6);
});

test("plasma injected mid-burn takes over, then the reactor falls back to its bank", () => {
  const game = freshBurn();
  game.add(catalog.TYPE.distillate, 1);
  const entity = ship();
  entity.__reverieFuelPending = 100;
  burn.settle(scene, entity, 1000);
  game.add(catalog.TYPE.plasma, 1); // T5, 506 GJ, the largest bonus
  entity.__reverieFuelPending = 10;
  assert.strictEqual(burn.settle(scene, entity, 2000).grade, 5);
  entity.__reverieFuelPending = 496; // the rest of the plasma unit
  const out = burn.settle(scene, entity, 3000);
  assert.strictEqual(out.grade, 4, "back to the distillate left in its bank");
  assert.ok(Math.abs(burn.chamberOf(9001, false).banks[4] - 238) < 1e-6);
});

test("a ship with nothing left runs dry, and the modifier slows its recharge", () => {
  const game = freshBurn();
  game.add(16274, 1);
  const entity = ship();
  entity.__reverieFuelPending = 150;
  const out = burn.settle(scene, entity, 1000);
  assert.strictEqual(out.dry, true);
  assert.ok(Math.abs(out.deficitGJ - 50) < 1e-6);
  const [entry] = burn.modifierEntries(entity);
  assert.strictEqual(entry.modifiedAttributeID, 55);
  assert.strictEqual(entry.operation, 6);
  assert.ok(Math.abs(entry.value - 900) < 1e-6, "10% recharge is a 900% longer recharge time");
});

test("the burning grade's bonus is a shorter recharge time", () => {
  const game = freshBurn();
  game.add(catalog.TYPE.plasma, 1);
  const entity = ship();
  entity.__reverieFuelPending = 1;
  burn.settle(scene, entity, 1000);
  const [entry] = burn.modifierEntries(entity);
  const bonus = 0.26;
  assert.ok(Math.abs(entry.value - (-(bonus / (1 + bonus)) * 100)) < 1e-9);
  assert.ok(Math.abs(1 / (1 + entry.value / 100) - 1.26) < 1e-9, "recharge rate times 1.26");
});

test("a ship seen for the first time with an empty bay starts full of its race's isotope", () => {
  const game = freshBurn();
  game.require("services/fitting/liveFittingState").getTypeAttributeValue = () => 15;
  const entity = ship();
  entity.__reverieFuelPending = 0;
  burn.settle(scene, entity, 1000);
  assert.strictEqual(units(game, 17889), 500, "a Rifter is Minmatar, so hydrogen: 15 m³ / 0.03");
});

test("native NPCs and add-on bots in their own hulls burn nothing; a Wingmen craft does", () => {
  const cfg = burn.config();
  const npc = { ...ship(), nativeNpc: true };
  assert.strictEqual(burn._testing.isPilotShip(npc, cfg), false);
  freshBurn();
  const botOwnHull = { ...ship(), session: { _playerBotActor: true } }; // the hull's owner is character 1
  assert.strictEqual(burn._testing.isPilotShip(botOwnHull, cfg), false);
  const wingman = { ...ship(), characterID: 77, session: { _playerBotActor: true } };
  assert.strictEqual(burn._testing.isPilotShip(wingman, cfg), true);
});

test("afterSettle measures recharge plus idle load and settles on its interval", () => {
  const game = freshBurn();
  game.add(16274, 100);
  const entity = ship();
  const tickScene = { ...scene, _activeTickSequence: 1, _activeTickDeltaSeconds: 0.1, _activeTickNowMs: 10_000 };
  entity.capacitorChargeRatio = 0.6;
  burn.afterSettle(tickScene, entity, 0.5); // +30 GJ, and the first call settles at once
  const chamber = burn.chamberOf(9001, false);
  const peak = catalog.peakRecharge(300, 150000);
  assert.ok(Math.abs(chamber.burnedGJ - (30 + peak * 0.03 * 0.1)) < 1e-6);
});

// ---- Thruster colours ----------------------------------------------------------------------

const flame = require(path.join(MOD, "server", "lib", "flame"));

test("every fuel has a flame colour with its largest channel at 1", () => {
  const colours = flame.colours();
  for (const typeID of catalog.fuelTable().keys()) {
    const colour = colours[typeID];
    assert.ok(Array.isArray(colour) && colour.length === 4, `fuel ${typeID} has no colour`);
    assert.strictEqual(Math.max(colour[0], colour[1], colour[2]), 1);
    assert.ok(colour[3] >= 1);
  }
  assert.deepStrictEqual(colours[catalog.TYPE.pressurized].slice(0, 3), colours[16274].slice(0, 3), "Pressurized Helium burns in helium's colour");
});

test("every fuel above the isotopes burns with a gradient, and the isotopes with one colour", () => {
  const gradients = flame.gradients();
  for (const [typeID, fuel] of catalog.fuelTable()) {
    const gradient = gradients[typeID];
    if (fuel.grade <= 1) { assert.strictEqual(gradient, undefined, `isotope ${typeID} has a gradient`); continue; }
    assert.ok(gradient && gradient.stops.length >= 2, `fuel ${typeID} has no gradient`);
    for (const stop of gradient.stops) {
      assert.strictEqual(stop.length, 3);
      assert.ok(stop.every((c) => c >= 0 && c <= 1), `fuel ${typeID} has a colour stop outside 0..1`);
    }
    assert.ok(gradient.fade > 0 && gradient.level > 0 && gradient.span > 0 && gradient.span <= 1);
  }
  const scene = { dynamicEntities: new Map() };
  assert.deepStrictEqual(Object.keys(flame.report(scene).gradients).sort(), Object.keys(gradients).sort());
});

test("the settle records the fuel type that burns, and it follows the bay", () => {
  const game = freshBurn();
  game.add(17888, 10); // nitrogen
  const entity = ship();
  entity.__reverieFuelPending = 20;
  burn.settle(scene, entity, 1000);
  assert.strictEqual(burn.chamberOf(9001, false).fuelTypeID, 17888);
  game.add(catalog.TYPE.plasma, 1);
  entity.__reverieFuelPending = 1;
  burn.settle(scene, entity, 2000);
  assert.strictEqual(burn.chamberOf(9001, false).fuelTypeID, catalog.TYPE.plasma, "the best grade in the bay burns next");
  assert.strictEqual(burn.report(9001).fuelTypeID, catalog.TYPE.plasma);
});

test("a fuel taken out of the bay burns until its loaded unit is spent, then the next fuel, then none", () => {
  const game = freshBurn();
  const plasma = game.add(catalog.TYPE.plasma, 2);
  const distillate = game.add(catalog.TYPE.distillate, 1);
  const entity = ship();
  const typeAfter = (pending, now) => {
    entity.__reverieFuelPending = pending;
    burn.settle(scene, entity, now);
    return burn.chamberOf(9001, false).fuelTypeID;
  };
  assert.strictEqual(typeAfter(10, 1000), catalog.TYPE.plasma);
  game.items.delete(plasma.itemID); // the pilot moves the rest of the plasma to cargo
  assert.strictEqual(typeAfter(10, 2000), catalog.TYPE.plasma, "the loaded unit still burns");
  assert.strictEqual(typeAfter(486, 3000), catalog.TYPE.distillate, "the plasma is spent, so the distillate in the bay is next");
  game.items.delete(distillate.itemID);
  assert.strictEqual(typeAfter(400, 4000), 0, "a dry ship burns no fuel type");
  assert.strictEqual(burn.report(9001).dry, true);
});

test("the flame report lists pilots' ships with their fuel, a dry ship with 0, and no NPC", () => {
  const game = freshBurn();
  game.add(17887, 10); // oxygen
  const entity = ship();
  entity.__reverieFuelPending = 5;
  burn.settle(scene, entity, 1000);
  const npc = { ...ship(), itemID: 9002, nativeNpc: true };
  const flameScene = { dynamicEntities: new Map([[9001, entity], [9002, npc]]) };
  const answer = flame.report(flameScene);
  assert.strictEqual(answer.enabled, true);
  assert.deepStrictEqual(answer.ships, { 9001: 17887 });
  assert.ok(answer.tint > 0 && answer.tint <= 1);
  for (const item of [...game.items.values()]) game.items.delete(item.itemID);
  burn.chamberOf(9001, false).banks = {};
  entity.__reverieFuelPending = 5;
  burn.settle(scene, entity, 2000);
  assert.deepStrictEqual(flame.report(flameScene).ships, { 9001: 0 });
  assert.deepStrictEqual(flame.report(null).ships, {});
});

// ---- Loot and the scoop ------------------------------------------------------------------

const loot = require(path.join(MOD, "server", "lib", "loot"));

test("wreck sizes come from the NPC's group, and drones and containers carry no fuel", () => {
  const size = loot._testing.classifySize;
  assert.strictEqual(size("Asteroid Angel Cartel Frigate", "Gistii Hijacker"), "frigate");
  assert.strictEqual(size("Asteroid Guristas BattleCruiser", "Pith Ascriber"), "battlecruiser");
  assert.strictEqual(size("Asteroid Serpentis Battleship", "Core Lord"), "battleship");
  assert.strictEqual(size("Rogue Drone Swarm", "Infester"), null);
  assert.strictEqual(size("Cargo Container", "Container"), null);
});

test("a cruiser wreck leaves its people's isotope, a share of a cruiser's bay", () => {
  const random = () => 0.01; // fuel always, a 15% bay, and blocks too
  const drops = loot.rollFuel({ npcGroupName: "Asteroid Guristas Cruiser", npcTypeName: "Pithum Nullifier", factionName: "Guristas Pirates" }, random);
  const iso = drops.find((d) => d.typeID === 17888);
  assert.ok(iso, "guristas burn nitrogen");
  const bayUnits = catalog.fuelBayCapacity(7.5) / 0.03;
  assert.ok(iso.quantity >= Math.floor(bayUnits * 0.15) && iso.quantity <= Math.ceil(bayUnits * 0.16));
  assert.ok(drops.find((d) => d.typeID === 4051), "nitrogen fuel blocks");
});

const scoop = require(path.join(MOD, "server", "lib", "scoop"));
test("a scoop cuts one unit of ice a cycle, and a second by chance with a bonus", () => {
  assert.strictEqual(scoop._testing.unitsCut(1000, 1, 1000, 50, () => 0.99), 1);
  assert.strictEqual(scoop._testing.unitsCut(1250, 1, 1000, 50, () => 0.1), 2);
  assert.strictEqual(scoop._testing.unitsCut(1250, 1, 1000, 50, () => 0.5), 1);
  assert.strictEqual(scoop._testing.unitsCut(1000, 1, 1000, 0, () => 0), 0);
});

// The removal purge, against a small save shaped like EveJS's: `items` is a view whose inserts are
// upserts, and Upwell structures live as one array under the key "structures".
const purge = require(path.join(MOD, "purge"));
function fakeSave() {
  const Database = require(require.resolve("better-sqlite3", { paths: [path.join(root, "server")] }));
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE item_rows (key TEXT PRIMARY KEY, json TEXT);
    CREATE VIEW items AS SELECT key, json FROM item_rows;
    CREATE TRIGGER items_upsert INSTEAD OF INSERT ON items BEGIN
      INSERT INTO item_rows (key, json) VALUES (NEW.key, NEW.json) ON CONFLICT(key) DO UPDATE SET json = excluded.json;
    END;
    CREATE TRIGGER items_remove INSTEAD OF DELETE ON items BEGIN DELETE FROM item_rows WHERE key = OLD.key; END;
    CREATE TABLE structures (key TEXT PRIMARY KEY, json TEXT);
    CREATE TABLE industryBlueprintState (key TEXT PRIMARY KEY, json TEXT);
    CREATE TABLE industryJobs (key TEXT PRIMARY KEY, json TEXT);`);
  const SEP = String.fromCharCode(31);
  db.prepare("INSERT INTO industryBlueprintState (key, json) VALUES (?, ?)").run(`records${SEP}71`, JSON.stringify({ itemID: 71, typeID: 986530 }));
  db.prepare("INSERT INTO industryBlueprintState (key, json) VALUES (?, ?)").run(`records${SEP}72`, JSON.stringify({ itemID: 72, typeID: 1000 }));
  db.prepare("INSERT INTO industryJobs (key, json) VALUES (?, ?)").run(`jobs${SEP}1`, JSON.stringify({ jobID: 1, blueprintID: 71, blueprintTypeID: 986530, productTypeID: 986012 }));
  db.prepare("INSERT INTO industryJobs (key, json) VALUES (?, ?)").run(`jobs${SEP}2`, JSON.stringify({ jobID: 2, blueprintID: 72, blueprintTypeID: 1000, productTypeID: 1001 }));
  db.prepare("INSERT INTO structures (key, json) VALUES ('structures', ?)").run(JSON.stringify([
    { structureID: 1030000000005, typeID: 35835 },
    { structureID: 1030000000006, typeID: 35835, destroyedAt: 1796354610573 },
  ]));
  const put = (item) => db.prepare("INSERT INTO items (key, json) VALUES (?, ?)").run(String(item.itemID), JSON.stringify(item));
  // Hull 1 has no fuel bay of CCP's and a 5 m³ hold. Hull 2 has a 3 m³ fuel bay of CCP's.
  const ship = (itemID, locationID, typeID = 1) => put({ itemID, typeID, categoryID: 6, ownerID: 90000001, locationID, flagID: 4, singleton: 1, quantity: -1 });
  const fuel = (itemID, shipID, quantity, typeID = 17889) => put({ itemID, typeID, ownerID: 90000001, locationID: shipID, flagID: 133, singleton: 0, quantity });
  ship(1, 60003760); fuel(11, 1, 100); fuel(12, 1, 20, 986006); fuel(13, 1, 20);
  ship(2, 1030000000005); fuel(21, 2, 100);
  ship(3, 1030000000006); fuel(31, 3, 100);
  ship(4, 30000142); fuel(41, 4, 100);
  put({ itemID: 42, typeID: 986800, ownerID: 90000001, locationID: 4, flagID: 27, singleton: 1, quantity: -1 });
  put({ itemID: 71, typeID: 986530, ownerID: 90000001, locationID: 60003760, flagID: 4, singleton: 1, quantity: -1 });
  put({ itemID: 72, typeID: 1000, ownerID: 90000001, locationID: 60003760, flagID: 4, singleton: 1, quantity: -1 });
  ship(5, 4); fuel(51, 5, 100);
  ship(6, 60003760, 2); fuel(61, 6, 20); fuel(62, 6, 100);
  const types = { types: [{ typeID: 1, capacity: 5 }, { typeID: 2, capacity: 5 }, { typeID: 17889, volume: 0.1 }, { typeID: 986006, volume: 0.1 }] };
  const dogma = { typesByTypeID: { 2: { attributes: { 1549: 3 } } } };
  const table = (name) => (name === "itemTypes" ? types : dogma);
  const where = (itemID) => {
    const row = db.prepare("SELECT json FROM items WHERE key = ?").get(String(itemID));
    if (!row) return "gone";
    const item = JSON.parse(row.json);
    return `${item.locationID}/${item.flagID}`;
  };
  const keys = (name) => db.prepare(`SELECT key FROM ${name} ORDER BY key`).all().map((row) => row.key.replace(SEP, ":"));
  return { db, table, where, keys };
}

test("removal takes out the mod's items and moves CCP fuel to cargo, then to a station or structure hangar", () => {
  const { db, table, where, keys } = fakeSave();
  let backups = 0;
  const result = purge({ db, table, backup: () => { backups += 1; }, log: () => {} });
  assert.strictEqual(backups, 1);
  assert.strictEqual(where(12), "gone", "the mod's fuel leaves the game");
  assert.strictEqual(where(42), "gone", "a fitted Fuel Scoop I leaves the game");
  assert.strictEqual(where(71), "gone", "the mod's blueprint leaves the game");
  assert.strictEqual(where(72), "60003760/4", "a CCP blueprint stays");
  assert.deepStrictEqual(keys("industryBlueprintState"), ["records:72"]);
  assert.deepStrictEqual(keys("industryJobs"), ["jobs:2"]);
  assert.strictEqual(where(13), "1/5", "the smaller stack fits the hold");
  assert.strictEqual(where(11), "60003760/4", "the rest goes to the station hangar");
  assert.strictEqual(where(21), "1030000000005/4", "an Upwell structure is a hangar too");
  assert.strictEqual(where(31), "3/5", "a destroyed structure has no hangar");
  assert.strictEqual(where(41), "4/5", "a ship in space keeps it all in cargo");
  assert.strictEqual(where(51), "5/5", "a ship in another ship's bay keeps it all in cargo");
  assert.strictEqual(where(61), "6/133", "CCP's own bay keeps what fits");
  assert.strictEqual(where(62), "60003760/4");
  assert.match(result.message, /of 6 ships, 4 stacks to cargo holds and 3 stacks to station hangars\. 3 stacks of the mod's own fuels, polymers, blueprints and Fuel Scoop I were taken out of the game, along with 1 industry job that used them,/);
  const again = purge({ db, table, backup: () => { backups += 1; }, log: () => {} });
  assert.strictEqual(again.message, "Reverie's Ship Fuel left nothing in the saved game to tidy.");
  assert.strictEqual(backups, 1, "a second run writes nothing");
  db.close();
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exitCode = failures ? 1 : 0;
