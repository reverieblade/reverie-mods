"use strict";

// Offline test for Reverie's Field Assemblers and Deployables:
//
//   node mods/reverie-field-assemblers/test/run.js ["<EveJS root>"]
//
// The layer is built from the tree's static tables (nothing is written into the tree), and the
// refinery, the assemblers and the processing modules run against an item store held in memory,
// with their records in a temporary folder.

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
const layer = require(path.join(MOD, "defs", "layer"));

// ---- The layer -------------------------------------------------------------------------

let built = null;
test("the layer builds from the static tables", () => {
  const compose = require(path.join(root, "mods", "reverie-core", "client", "compose"));
  const tables = compose.createTables();
  built = layer.build({ ...tables, mod: { id: layer.MOD_ID }, layers: { types: [] }, require: () => null, contributions: () => [] });
  assert.ok(built.types.length >= 2);
});

test("every type and message is inside the mod's claims", () => {
  for (const type of built.types) assert.ok(inClaim("types", type.typeID), `type ${type.typeID}`);
  for (const id of Object.keys(built.messages)) assert.ok(inClaim("messages", Number(id)), `message ${id}`);
});

test("the refinery is a Mobile Depot with a 30,000 m³ bay", () => {
  const refinery = built.types.find((type) => type.typeID === 987000);
  assert.ok(refinery);
  assert.strictEqual(Number(refinery.row.groupID), 1246);
  assert.strictEqual(Number(refinery.row.categoryID), 22);
  assert.strictEqual(refinery.row.capacity, 30000);
  assert.strictEqual(refinery.client.capacity, 30000);
  assert.strictEqual(built.messages[String(refinery.client.typeNameID)], "Mobile Field Refinery");
});

test("the blueprint makes the refinery from three times the depot's materials", () => {
  const blueprint = built.blueprints.find((entry) => entry.blueprintTypeID === 987500);
  assert.ok(blueprint);
  const manufacturing = blueprint.definition.activities.manufacturing;
  assert.deepStrictEqual(manufacturing.products.map((product) => Number(product.typeID)), [987000]);
  const compose = require(path.join(root, "mods", "reverie-core", "client", "compose"));
  const depot = compose.createTables().blueprint(33517).activities.manufacturing.materials;
  for (const material of depot) {
    const ours = manufacturing.materials.find((row) => Number(row.typeID) === Number(material.typeID));
    assert.strictEqual(Number(ours.quantity), Math.max(1, Math.round(Number(material.quantity) * 3)));
  }
  assert.ok(built.marketStock.some((row) => row.typeID === 987500 && row.like === 33517));
});

test("the description reads without a colon or semicolon pivot", () => {
  const text = built.messages[String(layer.MESSAGE.type + 1)];
  assert.ok(!/[;]/.test(text));
  assert.ok(!/\w: [a-z]/.test(text));
});

// ---- The refinery --------------------------------------------------------------------

const REFINERY = 900001;
const OWNER = 140000099;
const CLEAR_ICICLE = 16262;
const VELDSPAR = 1230;
const HELIUM = 16274;
const HEAVY_WATER = 16272;
const TRITANIUM = 34;
const ALLOY = 11725;
const CONDENSATE = 986404;

const TYPES = {
  [CONDENSATE]: { typeID: CONDENSATE, name: "Volatile Condensate Fuel", volume: 0.075, groupID: 423 },
  [CLEAR_ICICLE]: { typeID: CLEAR_ICICLE, name: "Clear Icicle", volume: 1000, groupID: 465 },
  [VELDSPAR]: { typeID: VELDSPAR, name: "Veldspar", volume: 0.1, groupID: 462 },
  [HELIUM]: { typeID: HELIUM, name: "Helium Isotopes", volume: 0.03, groupID: 423 },
  [HEAVY_WATER]: { typeID: HEAVY_WATER, name: "Heavy Water", volume: 0.4, groupID: 423 },
  [TRITANIUM]: { typeID: TRITANIUM, name: "Tritanium", volume: 0.01, groupID: 18 },
  [ALLOY]: { typeID: ALLOY, name: "Plush Compound", volume: 0.01, groupID: 355 },
  987000: { typeID: 987000, name: "Mobile Field Refinery", volume: 100, capacity: 30000, groupID: 1246 },
};
const PROFILES = {
  [CLEAR_ICICLE]: { reprocessingFamily: "ice", portionSize: 1, isRefinable: true, groupID: 465 },
  [VELDSPAR]: { reprocessingFamily: "ore", portionSize: 100, isRefinable: true, groupID: 462 },
  [ALLOY]: { reprocessingFamily: "general", portionSize: 1, isRefinable: false, groupID: 355 },
  // A fuel with a profile the refinery would take, to show fuel is burned, never refined.
  [CONDENSATE]: { reprocessingFamily: "ice", portionSize: 1, isRefinable: true, groupID: 423 },
};
const MATERIALS = {
  [CLEAR_ICICLE]: [{ materialTypeID: HELIUM, quantity: 414 }, { materialTypeID: HEAVY_WATER, quantity: 69 }],
  [VELDSPAR]: [{ materialTypeID: TRITANIUM, quantity: 400 }],
  [ALLOY]: [{ materialTypeID: TRITANIUM, quantity: 3 }],
  [CONDENSATE]: [{ materialTypeID: HELIUM, quantity: 1 }],
};

function makeWorld() {
  const items = new Map();
  let nextID = 1;
  const told = [];
  const depot = { active: true, reinforced: false, ownerID: OWNER, depotID: REFINERY };
  items.set(REFINERY, { itemID: REFINERY, typeID: 987000, ownerID: OWNER, locationID: 30000001, flagID: 0, singleton: 1, quantity: -1 });
  const put = (typeID, quantity, flagID = 5) => {
    const itemID = nextID++;
    items.set(itemID, { itemID, typeID, ownerID: OWNER, locationID: REFINERY, flagID, singleton: 0, stacksize: quantity, quantity });
    return itemID;
  };
  const held = (typeID) => [...items.values()].filter((item) => item.locationID === REFINERY && item.typeID === typeID)
    .reduce((sum, item) => sum + item.stacksize, 0);
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const modules = {
    "services/inventory/itemStore": {
      findItemById: (id) => (items.has(id) ? clone(items.get(id)) : null),
      listItemsMatching: (predicate) => [...items.values()].filter(predicate).map(clone),
      listContainerItems: (owner, locationID) => [...items.values()].filter((item) => item.locationID === locationID).map(clone),
      consumeInventoryItemQuantity: (id, quantity) => {
        const item = items.get(id);
        if (!item || item.stacksize < quantity) return { success: false };
        item.stacksize -= quantity;
        item.quantity = item.stacksize;
        if (item.stacksize === 0) items.delete(id);
        return { success: true, data: { changes: [{ item: clone(item) }] } };
      },
      grantItemsToOwnerLocation: (owner, locationID, flagID, entries) => {
        const changes = [];
        for (const entry of entries) {
          const typeID = Number(entry.itemType.typeID || entry.itemType);
          const existing = [...items.values()].find((item) => item.locationID === locationID && item.flagID === flagID && item.typeID === typeID && !item.singleton);
          if (existing) { existing.stacksize += entry.quantity; existing.quantity = existing.stacksize; changes.push({ item: clone(existing) }); }
          else changes.push({ item: clone(items.get(put(typeID, entry.quantity, flagID))) });
        }
        return { success: true, data: { changes } };
      },
    },
    "services/ship/mobileDepotRuntime": { getMobileDepotStateFromItem: () => ({ ...depot }) },
    "services/inventory/itemTypeRegistry": { resolveItemByTypeID: (id) => TYPES[id] || null },
    "services/reprocessing/reprocessingStaticData": {
      getReprocessingProfile: (id) => PROFILES[id] || null,
      getTypeMaterials: (id) => MATERIALS[id] || [],
    },
    "services/reprocessing/reprocessingRuntime": { getReprocessingYieldForType: (context) => context.stationRecord.reprocessingEfficiency },
    "services/skills/skillState": { getCachedCharacterSkillMap: () => new Map() },
    "services/character/characterState": { getCharacterRecord: () => ({}) },
    "services/chat/sessionRegistry": {
      findSessionByCharacterID: () => ({ characterID: OWNER, sendNotification: (name, _, args) => told.push(args[1].entries[0][1]) }),
    },
    "services/chat/commands/commandInventorySync": { syncInventoryChangesToSession: () => {} },
  };
  const services = {};
  return { items, put, held, told, depot, services, host: { require: (target) => modules[target], use: (name) => services[name] || null, log: () => {} } };
}

function freshRefinery(world) {
  const refinery = require(path.join(MOD, "server", "lib", "refinery"));
  const shared = refinery._shared;
  shared.records = null;
  shared.dir = null;
  shared.known = new Set();
  shared.lastScanMs = 0;
  shared.recent = [];
  refinery.bind(world.host);
  refinery.setDir(fs.mkdtempSync(path.join(os.tmpdir(), "reverie-deployables-")));
  return refinery;
}

const HOUR = 3_600_000;

test("ice refines at 50% with fuel burned per hour of work, and the fraction carried over", () => {
  const world = makeWorld();
  const refinery = freshRefinery(world);
  world.put(CLEAR_ICICLE, 3);
  world.put(HELIUM, 10);
  const t0 = 1_000_000_000;
  refinery.tick(t0);
  assert.strictEqual(world.held(CLEAR_ICICLE), 3, "nothing is refined before time has passed");
  refinery.tick(t0 + HOUR);
  assert.strictEqual(world.held(CLEAR_ICICLE), 0);
  // 3 × 1,000 m³ at 40,000 m³/h is 4.5 minutes of work, 7.5 isotopes: 7 now, 0.5 owed.
  assert.strictEqual(world.held(HELIUM), 10 - 7 + Math.floor(414 * 3 * 0.5));
  assert.strictEqual(world.held(HEAVY_WATER), Math.floor(69 * 3 * 0.5));
  assert.strictEqual(refinery.status().refineries[String(REFINERY)].fuelOwed, 0.5);
});

test("time is earned by volume: one unit of ice needs 90 seconds", () => {
  const world = makeWorld();
  const refinery = freshRefinery(world);
  world.put(CLEAR_ICICLE, 5);
  world.put(HELIUM, 100);
  const t0 = 2_000_000_000;
  refinery.tick(t0);
  refinery.tick(t0 + 60_000);
  assert.strictEqual(world.held(CLEAR_ICICLE), 5);
  refinery.tick(t0 + 90_000);
  assert.strictEqual(world.held(CLEAR_ICICLE), 4);
});

test("without isotopes it stops, and the owner hears it once", () => {
  const world = makeWorld();
  const refinery = freshRefinery(world);
  world.put(CLEAR_ICICLE, 10);
  const fuel = world.put(HELIUM, 3);
  const t0 = 3_000_000_000;
  refinery.tick(t0);
  refinery.tick(t0 + 90_000);
  assert.strictEqual(world.held(CLEAR_ICICLE), 9, "3 isotopes pay for one unit (2.5)");
  // Take the products' isotopes away too, so only half an isotope's credit is left.
  for (const item of [...world.items.values()]) if (item.typeID === HELIUM) world.items.delete(item.itemID);
  refinery.tick(t0 + 180_000);
  refinery.tick(t0 + 270_000);
  assert.strictEqual(world.held(CLEAR_ICICLE), 9);
  assert.strictEqual(refinery.status().refineries[String(REFINERY)].status, "fuel");
  assert.strictEqual(world.told.filter((text) => /run out of isotopes/.test(text)).length, 1);
  assert.ok(fuel);
});

test("out of isotopes it stays stopped through short ticks, and says so once", () => {
  const world = makeWorld();
  const refinery = freshRefinery(world);
  world.put(CLEAR_ICICLE, 4);
  world.put(HELIUM, 3);
  const t0 = 3_500_000_000;
  refinery.tick(t0);
  refinery.tick(t0 + 90_000);
  for (const item of [...world.items.values()]) if (item.typeID === HELIUM) world.items.delete(item.itemID);
  for (let step = 1; step <= 60; step += 1) {
    refinery.tick(t0 + 90_000 + step * 10_000);
    assert.strictEqual(refinery.status().refineries[String(REFINERY)].status, "fuel", `still out of fuel after ${step} ticks`);
  }
  assert.strictEqual(world.told.filter((text) => /run out of isotopes/.test(text)).length, 1);
  world.put(HELIUM, 10);
  refinery.tick(t0 + 800_000);
  refinery.tick(t0 + 890_000);
  assert.ok(world.held(CLEAR_ICICLE) < 3, "isotopes put back let it go on");
});

// Reverie's Ship Fuel's service, with the energy its catalogue gives each grade.
const shipFuelService = () => ({
  fuels: () => [
    { typeID: HELIUM, grade: 1, gj: 100, volume: 0.03, bonus: 0 },
    { typeID: CONDENSATE, grade: 3, gj: 225, volume: 0.075, bonus: 0.12 },
  ],
  isFuel: (typeID) => typeID === HELIUM || typeID === CONDENSATE,
});

test("with Ship Fuel it burns ship fuel by its energy, never refines it, and carries the fraction", () => {
  const world = makeWorld();
  world.services["ship-fuel"] = shipFuelService();
  const refinery = freshRefinery(world);
  world.put(CLEAR_ICICLE, 3);
  world.put(CONDENSATE, 4);
  const t0 = 3_700_000_000;
  refinery.tick(t0);
  refinery.tick(t0 + HOUR);
  assert.strictEqual(world.held(CLEAR_ICICLE), 0);
  // 7.5 isotopes of work: three units of condensate pay 6.75, and 0.75 is owed.
  assert.strictEqual(world.held(CONDENSATE), 1, "the condensate is burned, not refined");
  assert.strictEqual(refinery.status().refineries[String(REFINERY)].fuelOwed, 0.75);
  assert.strictEqual(world.held(HELIUM), Math.floor(414 * 3 * 0.5), "the helium is all from the ice");
});

test("with Ship Fuel the least worth burns first, and an overpaying unit leaves credit", () => {
  const world = makeWorld();
  world.services["ship-fuel"] = shipFuelService();
  const refinery = freshRefinery(world);
  world.put(CLEAR_ICICLE, 3);
  world.put(HELIUM, 2);
  world.put(CONDENSATE, 5);
  const t0 = 3_800_000_000;
  refinery.tick(t0);
  refinery.tick(t0 + HOUR);
  // 7.5 owed: two isotopes (2), two condensate (4.5), then a third for the last 1.0, which leaves 1.25 credit.
  assert.strictEqual(world.held(CONDENSATE), 2);
  assert.strictEqual(refinery.status().refineries[String(REFINERY)].fuelOwed, -1.25);
  assert.strictEqual(world.held(HELIUM), Math.floor(414 * 3 * 0.5));
});

test("with Ship Fuel the window counts fuel by its energy and gives the burn in GJ", () => {
  const world = makeWorld();
  world.services["ship-fuel"] = shipFuelService();
  const refinery = freshRefinery(world);
  world.put(VELDSPAR, 1000);
  world.put(CONDENSATE, 20);
  world.put(HELIUM, 5);
  const t0 = 3_900_000_000;
  refinery.tick(t0);
  const seen = refinery.view(REFINERY, OWNER, t0);
  assert.deepStrictEqual(seen.fuel.map((row) => [row.typeID, row.quantity, row.isotopesEach]), [[HELIUM, 5, 1], [CONDENSATE, 20, 2.25]]);
  assert.deepStrictEqual(seen.inputs.map((row) => row.typeID), [VELDSPAR]);
  assert.strictEqual(seen.gjPerHour, 10000);
  assert.strictEqual(seen.burnsShipFuel, true);
  // 50 isotopes' worth at 100 an hour lasts half an hour.
  assert.strictEqual(seen.fuelSeconds, 1800);
  world.services["ship-fuel"] = null;
  const plain = refinery.view(REFINERY, OWNER, t0);
  assert.strictEqual(plain.gjPerHour, null);
  assert.strictEqual(plain.burnsShipFuel, false);
});

test("with Ship Fuel a dry refinery says it is out of fuel", () => {
  const world = makeWorld();
  world.services["ship-fuel"] = shipFuelService();
  const refinery = freshRefinery(world);
  world.put(CLEAR_ICICLE, 10);
  world.put(CONDENSATE, 2);
  const t0 = 3_950_000_000;
  refinery.tick(t0);
  refinery.tick(t0 + 90_000);
  assert.strictEqual(world.held(CLEAR_ICICLE), 9, "one condensate (2.25) and 0.25 owed pay for one unit (2.5)");
  for (const item of [...world.items.values()]) if (item.typeID === HELIUM || item.typeID === CONDENSATE) world.items.delete(item.itemID);
  refinery.tick(t0 + 180_000);
  assert.strictEqual(refinery.status().refineries[String(REFINERY)].status, "fuel");
  assert.strictEqual(world.told.filter((text) => /has run out of fuel and stopped refining/.test(text)).length, 1);
  assert.strictEqual(refinery.view(REFINERY, OWNER, t0 + 180_000).statusText, "Out of fuel");
});

test("ore goes in whole portions and the remainder stays", () => {
  const world = makeWorld();
  const refinery = freshRefinery(world);
  world.put(VELDSPAR, 250, 5);
  world.put(HELIUM, 5);
  const t0 = 4_000_000_000;
  refinery.tick(t0);
  refinery.tick(t0 + HOUR);
  assert.strictEqual(world.held(VELDSPAR), 50);
  assert.strictEqual(world.held(TRITANIUM), 400);
});

test("alloys refine though the game marks them not refinable", () => {
  const world = makeWorld();
  const refinery = freshRefinery(world);
  world.put(ALLOY, 10);
  world.put(HELIUM, 5);
  const t0 = 5_000_000_000;
  refinery.tick(t0);
  refinery.tick(t0 + HOUR);
  assert.strictEqual(world.held(ALLOY), 0);
  assert.strictEqual(world.held(TRITANIUM), Math.floor(3 * 10 * 0.5));
});

test("a refinery that is still activating or reinforced does nothing and banks no time", () => {
  const world = makeWorld();
  const refinery = freshRefinery(world);
  world.put(CLEAR_ICICLE, 2);
  world.put(HELIUM, 50);
  world.depot.active = false;
  const t0 = 6_000_000_000;
  refinery.tick(t0);
  refinery.tick(t0 + HOUR);
  assert.strictEqual(world.held(CLEAR_ICICLE), 2);
  world.depot.active = true;
  world.depot.reinforced = true;
  refinery.tick(t0 + 2 * HOUR);
  assert.strictEqual(world.held(CLEAR_ICICLE), 2);
  world.depot.reinforced = false;
  refinery.tick(t0 + 2 * HOUR + 60_000);
  assert.strictEqual(world.held(CLEAR_ICICLE), 2, "a minute after reinforcement is less than a unit's 90 seconds");
});

test("a scooped refinery is forgotten", () => {
  const world = makeWorld();
  const refinery = freshRefinery(world);
  const t0 = 7_000_000_000;
  refinery.tick(t0);
  assert.ok(refinery.status().known.includes(REFINERY));
  world.items.get(REFINERY).flagID = 5;
  world.items.get(REFINERY).locationID = 1234;
  refinery.tick(t0 + 10_000);
  assert.ok(!refinery.status().known.includes(REFINERY));
});

test("the window sees input, fuel, output, cargo, time left and progress", () => {
  const world = makeWorld();
  const refinery = freshRefinery(world);
  world.put(VELDSPAR, 1000);
  world.put(HELIUM, 50);
  world.put(TRITANIUM, 7);
  const t0 = 8_000_000_000;
  refinery.tick(t0);
  let seen = refinery.view(REFINERY, OWNER, t0);
  assert.deepStrictEqual(seen.inputs.map((row) => [row.typeID, row.quantity]), [[VELDSPAR, 1000]]);
  assert.deepStrictEqual(seen.fuel.map((row) => [row.typeID, row.quantity]), [[HELIUM, 50]]);
  assert.deepStrictEqual(seen.outputs.map((row) => [row.typeID, row.quantity]), [[TRITANIUM, 7]]);
  assert.deepStrictEqual(seen.inputs[0].products, [{ typeID: TRITANIUM, name: "Tritanium", quantity: Math.floor(400 * 10 * 0.5) }]);
  assert.strictEqual(seen.current.typeID, VELDSPAR);
  assert.strictEqual(seen.capacity, 30000);
  assert.ok(Math.abs(seen.used - (100 + 1.5 + 0.07)) < 1e-9);
  // 100 m³ of Veldspar at 40,000 m³/h is 9 seconds; 50 isotopes at 100/h last 30 minutes.
  assert.strictEqual(seen.inputSeconds, 9);
  assert.strictEqual(seen.fuelSeconds, 1800);
  assert.strictEqual(seen.secondsLeft, 9);
  assert.strictEqual(seen.progress, 0);
  refinery.tick(t0 + 4_500);
  seen = refinery.view(REFINERY, OWNER, t0 + 4_500);
  assert.strictEqual(seen.inputs[0].quantity, 500);
  assert.strictEqual(seen.progress, 0.5, "half the load is refined");
  assert.throws(() => refinery.view(REFINERY, OWNER + 1, t0), refinery.Refusal, "another pilot cannot look");
});

test("Stop holds the refinery with nothing banked, and Start lets it go on", () => {
  const world = makeWorld();
  const refinery = freshRefinery(world);
  world.put(CLEAR_ICICLE, 5);
  world.put(HELIUM, 100);
  const t0 = 9_000_000_000;
  refinery.tick(t0);
  const stopped = refinery.setRunning(REFINERY, OWNER, false);
  assert.strictEqual(stopped.running, false);
  assert.strictEqual(stopped.status, "stopped");
  const record = refinery.status().refineries[String(REFINERY)];
  record.lastMs = t0;
  refinery.tick(t0 + HOUR);
  assert.strictEqual(world.held(CLEAR_ICICLE), 5);
  assert.strictEqual(refinery.status().refineries[String(REFINERY)].status, "stopped");
  assert.strictEqual(world.told.length, 0, "stopping by hand sends no notice");
  const started = refinery.setRunning(REFINERY, OWNER, true);
  assert.strictEqual(started.running, true);
  refinery.status().refineries[String(REFINERY)].lastMs = t0 + HOUR;
  refinery.tick(t0 + HOUR + 90_000);
  assert.strictEqual(world.held(CLEAR_ICICLE), 4);
});

test("fractions of a product carry to the next batch, so ten small batches give what one large one would", () => {
  const world = makeWorld();
  const refinery = freshRefinery(world);
  world.put(CLEAR_ICICLE, 10);
  world.put(HELIUM, 1000);
  const t0 = 9_500_000_000;
  refinery.tick(t0);
  for (let step = 1; step <= 10; step += 1) refinery.tick(t0 + step * 90_000);
  assert.strictEqual(world.held(CLEAR_ICICLE), 0, "one unit a batch");
  // 69 × 0.5 is 34.5 a unit: flooring each batch would give 340.
  assert.strictEqual(world.held(HEAVY_WATER), Math.floor(69 * 10 * 0.5));
});

test("products land in the cargo flag the window shows, whatever flag the input sat in", () => {
  const world = makeWorld();
  const refinery = freshRefinery(world);
  world.put(VELDSPAR, 100, 4);
  world.put(HELIUM, 5, 4);
  const t0 = 9_800_000_000;
  refinery.tick(t0);
  refinery.tick(t0 + HOUR);
  const made = [...world.items.values()].filter((item) => item.typeID === TRITANIUM);
  assert.deepStrictEqual(made.map((item) => item.flagID), [5]);
  assert.strictEqual(made[0].stacksize, 200, "one portion at 50%");
});

test("a refused refinery launch is explained in words, and other depots keep the game's own reply", () => {
  const world = makeWorld();
  const refinery = freshRefinery(world);
  const STOCK_DEPOT = 777;
  world.items.set(STOCK_DEPOT, { itemID: STOCK_DEPOT, typeID: 33474, ownerID: OWNER, locationID: 1, flagID: 5, singleton: 1, quantity: -1 });
  assert.strictEqual(refinery.launchRefusal(REFINERY, "MOBILE_DEPOT_TOO_CLOSE_TO_STATION_OR_STARGATE"),
    "You cannot launch the Mobile Field Refinery within 50 km of a station or stargate.");
  assert.strictEqual(refinery.launchRefusal(STOCK_DEPOT, "MOBILE_DEPOT_TOO_CLOSE_TO_STATION_OR_STARGATE"), "");
  assert.strictEqual(refinery.launchRefusal(REFINERY, "SOMETHING_ELSE"), "");
  const index = require(path.join(MOD, "server", "index"));
  let spec = null;
  index._testing.patchRefineryLaunch({ patch: (target, name, given) => {
    assert.strictEqual(`${target}#${name}`, "services/ship/mobileDepotRuntime#launchMobileDepotFromShip");
    spec = given;
  } });
  const refused = { success: false, errorMsg: "MOBILE_DEPOT_TOO_CLOSE_TO_DEPOT" };
  const out = spec.postfix({}, refused, [{}, REFINERY, {}]);
  assert.deepStrictEqual(out.userError, { message: "CustomNotify",
    values: { notify: "You cannot launch the Mobile Field Refinery within 6 km of a Mobile Depot." } });
  assert.strictEqual(out.errorMsg, "MOBILE_DEPOT_TOO_CLOSE_TO_DEPOT", "the code stays for the server's log");
  assert.strictEqual(spec.postfix({}, refused, [{}, STOCK_DEPOT, {}]), undefined);
  assert.strictEqual(spec.postfix({}, { success: true, data: {} }, [{}, REFINERY, {}]), undefined);
});

test("the mod's deployables can be launched close together, while a game depot still keeps them apart", () => {
  const index = require(path.join(MOD, "server", "index"));
  const SHIP = 600001;
  const OTHER_SHIP = 600002;
  const LAUNCHING = 700001;
  const STOCK_DEPOT = 777;
  const items = { [LAUNCHING]: { itemID: LAUNCHING, typeID: 987002 }, [STOCK_DEPOT]: { itemID: STOCK_DEPOT, typeID: 33474 } };
  const specs = {};
  const api = {
    patch: (target, name, given) => { specs[`${target}#${name}`] = given; },
    require: () => ({ findItemById: (itemID) => items[itemID] || null }),
    skip: (value) => ({ skipped: value }),
  };
  index._testing.patchRefineryLaunch(api);
  index._testing.patchLaunchSpacing(api);
  const launch = specs["services/ship/mobileDepotRuntime#launchMobileDepotFromShip"];
  const interact = specs["space/destiny/identity/interactionScope#canEntitiesInteractLocally"];
  const ship = { itemID: SHIP };
  const near = (typeID, itemID = 800000 + typeID) => interact.prefix({}, [ship, { itemID, typeID }]);
  assert.strictEqual(near(987000), undefined, "nothing changes outside a launch");
  launch.prefix({}, [{ _space: { shipID: SHIP } }, LAUNCHING, {}]);
  assert.deepStrictEqual(near(987000), { skipped: false }, "a Mobile Field Refinery nearby does not block");
  assert.deepStrictEqual(near(987003), { skipped: false }, "nor does another planetary deployable");
  assert.strictEqual(near(33474), undefined, "a game Mobile Depot is still checked");
  assert.strictEqual(near(987002, LAUNCHING), undefined, "the launched structure itself is left alone");
  assert.strictEqual(interact.prefix({}, [{ itemID: OTHER_SHIP }, { itemID: 1, typeID: 987000 }]), undefined, "other ships are left alone");
  launch.postfix({}, { success: true, data: {} }, [{}, LAUNCHING, {}]);
  assert.strictEqual(near(987000), undefined, "the launch's end clears it");
  launch.prefix({}, [{ _space: { shipID: SHIP } }, STOCK_DEPOT, {}]);
  assert.strictEqual(near(987000), undefined, "a game depot's launch keeps the rule");
  launch.postfix({}, { success: true, data: {} }, [{}, STOCK_DEPOT, {}]);
});

// ---- The planetary deployables -------------------------------------------------------------

const AQUEOUS = 2268;
const WATER = 3645;
const PLASMOIDS = 2389;
const SUPERCONDUCTORS = 9838;
Object.assign(TYPES, {
  [AQUEOUS]: { typeID: AQUEOUS, name: "Aqueous Liquids", volume: 0.005, groupID: 1032 },
  [WATER]: { typeID: WATER, name: "Water", volume: 0.19, groupID: 1042 },
  [PLASMOIDS]: { typeID: PLASMOIDS, name: "Plasmoids", volume: 0.19, groupID: 1042 },
  [SUPERCONDUCTORS]: { typeID: SUPERCONDUCTORS, name: "Superconductors", volume: 0.75, groupID: 1034 },
  987001: { typeID: 987001, name: "Mobile Planetary Refinery", volume: 250, capacity: 10000, groupID: 1246 },
  987002: { typeID: 987002, name: "Mobile Planetary Factory", volume: 400, capacity: 10000, groupID: 1246 },
});
const SCHEMATIC_WATER = 121;
const SCHEMATIC_SUPERCONDUCTORS = 65;

function planetaryWorld(typeID = 987001, { mining = true } = {}) {
  const world = makeWorld();
  world.items.get(REFINERY).typeID = typeID;
  if (mining) world.services["mining-traces"] = { makeup: () => null };
  freshRefinery(world);
  const planetary = require(path.join(MOD, "server", "lib", "planetary"));
  const shared = planetary._shared;
  shared.records = null;
  shared.dir = null;
  shared.known = new Set();
  shared.lastScanMs = 0;
  shared.recent = [];
  planetary.setDir(fs.mkdtempSync(path.join(os.tmpdir(), "reverie-planetary-")));
  return { world, planetary };
}
const MINUTE = 60_000;

test("a planetary refinery waits for Reverie's Mining, and says so in its window", () => {
  const { world, planetary } = planetaryWorld(987001, { mining: false });
  world.put(AQUEOUS, 3000);
  world.put(HELIUM, 10);
  planetary.setSchematic(REFINERY, OWNER, SCHEMATIC_WATER);
  planetary.tick(1_000_000_000);
  planetary.tick(1_000_000_000 + HOUR);
  assert.strictEqual(world.held(AQUEOUS), 3000);
  const view = planetary.view(REFINERY, OWNER);
  assert.strictEqual(view.available, false);
  assert.strictEqual(view.status, "unavailable");
  assert.ok(/Reverie's Mining/.test(view.message));
});

test("with no schematic chosen it does nothing, and the window offers the fifteen basic schematics", () => {
  const { world, planetary } = planetaryWorld();
  world.put(AQUEOUS, 3000);
  world.put(HELIUM, 10);
  planetary.tick(1_000_000_000);
  planetary.tick(1_000_000_000 + HOUR);
  assert.strictEqual(world.held(AQUEOUS), 3000);
  const view = planetary.view(REFINERY, OWNER);
  assert.strictEqual(view.status, "idle");
  assert.strictEqual(view.schematics.length, 15);
  assert.ok(view.schematics.every((row) => row.tier === 1));
});

test("a cycle turns 3,000 Aqueous Liquids into 20 Water every thirty minutes and burns five isotopes", () => {
  const { world, planetary } = planetaryWorld();
  world.put(AQUEOUS, 7000);
  world.put(HELIUM, 12);
  const t0 = 1_000_000_000;
  planetary.setSchematic(REFINERY, OWNER, SCHEMATIC_WATER);
  planetary.tick(t0);
  planetary.tick(t0 + 29 * MINUTE);
  assert.strictEqual(world.held(WATER), 0, "nothing before the cycle ends");
  assert.strictEqual(world.held(AQUEOUS), 7000, "inputs stay in the bay until the cycle ends");
  planetary.tick(t0 + 30 * MINUTE);
  assert.strictEqual(world.held(WATER), 20);
  assert.strictEqual(world.held(AQUEOUS), 4000);
  assert.strictEqual(world.held(HELIUM), 7);
  planetary.tick(t0 + 60 * MINUTE);
  assert.strictEqual(world.held(WATER), 40);
  assert.strictEqual(world.held(AQUEOUS), 1000);
  assert.strictEqual(world.held(HELIUM), 2);
  planetary.tick(t0 + 90 * MINUTE);
  assert.strictEqual(world.held(WATER), 40, "1,000 units are not a cycle");
  assert.strictEqual(planetary.status().structures[String(REFINERY)].status, "input");
  assert.strictEqual(world.told.filter((text) => /Mobile Planetary Refinery has used up the materials/.test(text)).length, 1);
});

test("out of fuel the cycle's clock holds, and runs on when isotopes are added", () => {
  const { world, planetary } = planetaryWorld();
  world.put(AQUEOUS, 6000);
  world.put(HELIUM, 5);
  const t0 = 1_000_000_000;
  planetary.setSchematic(REFINERY, OWNER, SCHEMATIC_WATER);
  planetary.tick(t0);
  planetary.tick(t0 + 30 * MINUTE);
  assert.strictEqual(world.held(WATER), 20);
  planetary.tick(t0 + 31 * MINUTE);
  assert.strictEqual(planetary.status().structures[String(REFINERY)].status, "fuel");
  assert.strictEqual(world.told.filter((text) => /has run out of isotopes and stopped/.test(text)).length, 1);
  planetary.tick(t0 + 50 * MINUTE);
  world.put(HELIUM, 5);
  // The tick at 51 minutes finds fuel and counts the minute since the last tick, so the clock
  // runs again from 50 minutes.
  planetary.tick(t0 + 51 * MINUTE);
  planetary.tick(t0 + 79 * MINUTE);
  assert.strictEqual(world.held(WATER), 20, "the time spent without fuel does not count");
  planetary.tick(t0 + 80 * MINUTE);
  assert.strictEqual(world.held(WATER), 40);
});

test("a planetary factory runs a two-input schematic and refuses a basic one", () => {
  const { world, planetary } = planetaryWorld(987002);
  world.put(PLASMOIDS, 80);
  world.put(WATER, 85);
  world.put(HELIUM, 100);
  assert.throws(() => planetary.setSchematic(REFINERY, OWNER, SCHEMATIC_WATER), /cannot run that schematic/);
  const view = planetary.setSchematic(REFINERY, OWNER, SCHEMATIC_SUPERCONDUCTORS);
  assert.strictEqual(view.schematic.name, "Superconductors");
  assert.strictEqual(view.cyclesInBay, 2);
  assert.deepStrictEqual(view.schematic.inputs.map((row) => [row.typeID, row.quantity, row.held]), [[PLASMOIDS, 40, 80], [WATER, 40, 85]]);
  const t0 = 1_000_000_000;
  planetary.tick(t0);
  planetary.tick(t0 + HOUR);
  planetary.tick(t0 + 2 * HOUR);
  assert.strictEqual(world.held(SUPERCONDUCTORS), 10);
  assert.strictEqual(world.held(WATER), 5);
  assert.strictEqual(world.held(HELIUM), 70, "15 isotopes an hour");
});

test("the window counts the cycle's progress and how long the inputs and fuel last", () => {
  const { world, planetary } = planetaryWorld();
  world.put(AQUEOUS, 9000);
  world.put(HELIUM, 20);
  world.put(TRITANIUM, 5);
  const t0 = Date.now();
  planetary.setSchematic(REFINERY, OWNER, SCHEMATIC_WATER);
  planetary.tick(t0);
  planetary.tick(t0 + 10 * MINUTE);
  const view = planetary.view(REFINERY, OWNER, t0 + 10 * MINUTE);
  assert.strictEqual(view.cycleSeconds, 1800);
  assert.strictEqual(view.progressSeconds, 600);
  assert.strictEqual(view.cyclesInBay, 3);
  assert.strictEqual(view.inputSeconds, 3 * 1800 - 600);
  assert.strictEqual(view.fuelSeconds, 2 * 3600);
  assert.deepStrictEqual(view.other.map((row) => row.typeID), [TRITANIUM]);
  assert.deepStrictEqual(view.fuel.map((row) => row.typeID), [HELIUM]);
  assert.strictEqual(view.status, "working");
});

test("a new schematic starts the clock again, and Stop holds it", () => {
  const { world, planetary } = planetaryWorld();
  world.put(AQUEOUS, 3000);
  world.put(HELIUM, 20);
  const t0 = 1_000_000_000;
  planetary.setSchematic(REFINERY, OWNER, SCHEMATIC_WATER);
  planetary.tick(t0);
  planetary.tick(t0 + 20 * MINUTE);
  assert.strictEqual(Math.round(planetary.status().structures[String(REFINERY)].progressSeconds), 1200);
  planetary._shared.records[String(REFINERY)].lastMs = t0 + 20 * MINUTE;
  planetary.setRunning(REFINERY, OWNER, false);
  planetary._shared.records[String(REFINERY)].lastMs = t0 + 20 * MINUTE;
  planetary.tick(t0 + 60 * MINUTE);
  assert.strictEqual(world.held(WATER), 0, "a stopped refinery makes nothing");
  assert.strictEqual(planetary.status().structures[String(REFINERY)].status, "stopped");
  planetary.setSchematic(REFINERY, OWNER, 122);
  assert.strictEqual(planetary.status().structures[String(REFINERY)].progressSeconds, 0);
});

test("someone else's planetary refinery is not shown", () => {
  const { planetary } = planetaryWorld();
  assert.throws(() => planetary.view(REFINERY, OWNER + 1), /Only the pilot who launched/);
});

// ---- The layer outside Scarlet -----------------------------------------------------------

const catalog = require(path.join(MOD, "defs", "catalog"));
let full = null;
test("outside Scarlet the layer builds eight assemblers, two processing modules and the refinery", () => {
  const compose = require(path.join(root, "mods", "reverie-core", "client", "compose"));
  const tables = compose.createTables();
  const hide = (id) => Number(id) >= 994000 && Number(id) <= 995999;
  full = layer.build({
    ...tables, itemType: (id) => (hide(id) ? null : tables.itemType(id)), blueprint: (id) => (hide(id) ? null : tables.blueprint(id)),
    mod: { id: layer.MOD_ID }, layers: { types: [] }, require: () => null, contributions: () => [], scarletFiles: {},
  });
  const ids = full.types.map((type) => type.typeID);
  for (const kind of catalog.kinds()) {
    assert.ok(ids.includes(kind.typeID), `assembler ${kind.typeID}`);
    assert.ok(ids.includes(kind.blueprintTypeID), `blueprint ${kind.blueprintTypeID}`);
  }
  for (const id of [995000, 995500, 995002, 995502, 987000, 987500]) assert.ok(ids.includes(id), `type ${id}`);
  assert.deepStrictEqual(full.clientData.assemblers.scarlet, { assemblers: false, processing: false });
  const reactor = full.clientData.assemblers.kinds.find((kind) => kind.typeID === 994007);
  assert.strictEqual(reactor.activity, "reaction");
});

test("everything the full layer adds is inside the mod's claims", () => {
  for (const type of full.types) assert.ok(inClaim("types", type.typeID), `type ${type.typeID}`);
  for (const group of full.groups || []) assert.ok(inClaim("groups", group.groupID), `group ${group.groupID}`);
  for (const attribute of full.attributes || []) assert.ok(inClaim("attributes", attribute.attributeID), `attribute ${attribute.attributeID}`);
  for (const mg of full.marketGroups || []) assert.ok(inClaim("marketGroups", mg.marketGroupID), `market group ${mg.marketGroupID}`);
  for (const id of Object.keys(full.messages)) assert.ok(inClaim("messages", Number(id)), `message ${id}`);
});

test("Holds is handed the drone bay, the fuel bay and the mineral hold", () => {
  const bays = full.contributes["reverie-holds"].moduleBays.map((row) => `${row.typeID}:${row.bay}`);
  assert.deepStrictEqual(bays.sort(), ["994001:drone", "995000:fuel", "995002:mineral"]);
});

test("no description pivots on a colon or semicolon", () => {
  for (const type of full.types) {
    const text = full.messages[String(type.client && type.client.descriptionID)];
    if (!text) continue;
    assert.ok(!/;/.test(text), `${type.typeID} has a semicolon`);
    assert.ok(!/\w: [a-z]/.test(text), `${type.typeID} has a colon pivot`);
  }
});

test("in a Scarlet tree only the deployables are the mod's", () => {
  const compose = require(path.join(root, "mods", "reverie-core", "client", "compose"));
  const tables = compose.createTables();
  const scarlet = layer.build({ ...tables, mod: { id: layer.MOD_ID }, layers: { types: [] }, require: () => null, contributions: () => [],
    scarletFiles: { assemblers: true, processing: true } });
  assert.deepStrictEqual(scarlet.types.map((type) => type.typeID).sort(), [987000, 987001, 987002, 987003, 987004, 987005, 987500, 987501, 987502, 987503, 987504, 987505]);
  assert.strictEqual((scarlet.groups || []).length, 0);
});

// ---- The planetary deployables in the layer ------------------------------------------------

function planetaryLayer(withMining) {
  const compose = require(path.join(root, "mods", "reverie-core", "client", "compose"));
  const tables = compose.createTables();
  return layer.build({ ...tables, mod: { id: layer.MOD_ID }, layers: { types: [] }, contributions: () => [],
    require: (id) => (withMining && id === "reverie-mining" ? { id } : null) });
}

test("without Reverie's Mining the planetary deployables stay in the layer, unpublished and unsold", () => {
  const out = planetaryLayer(false);
  for (const typeID of [987001, 987002, 987003, 987501, 987502, 987503]) {
    const type = out.types.find((row) => row.typeID === typeID);
    assert.ok(type, `type ${typeID}`);
    assert.strictEqual(type.client.published, false);
    assert.strictEqual(type.client.marketGroupID, null);
    assert.ok(!out.marketStock.some((row) => row.typeID === typeID), `${typeID} is not sold`);
  }
  assert.ok(out.marketStock.some((row) => row.typeID === 987500), "the Mobile Field Refinery's blueprint is still sold");
  assert.ok(out.marketStock.some((row) => row.typeID === 987000 && row.like === 33517 && row.basePrice === 210000), "the Mobile Field Refinery is still sold where its blueprint is");
});

test("with Reverie's Mining they are published, sold, and wear starbase models at their own size", () => {
  const out = planetaryLayer(true);
  const expect = { 987001: [2300, 120, "Mobile Planetary Refinery"], 987002: [2377, 150, "Mobile Planetary Factory"], 987003: [2366, 200, "Mobile High-Tech Assembly Plant"] };
  for (const [typeID, [graphicID, radius, name]] of Object.entries(expect)) {
    const type = out.types.find((row) => row.typeID === Number(typeID));
    assert.strictEqual(type.client.published, true);
    assert.strictEqual(type.client.graphicID, graphicID);
    assert.strictEqual(type.client.radius, radius);
    assert.strictEqual(type.row.radius, radius);
    assert.strictEqual(Number(type.row.groupID), 1246, "a Mobile Depot type, so the depot runtime launches it");
    assert.strictEqual(out.messages[String(type.client.typeNameID)], name);
    const text = out.messages[String(type.client.descriptionID)];
    assert.ok(!/(^|[.:] )It /m.test(text), `${typeID} has a sentence starting with It`);
    assert.ok(!/;/.test(text) && !/\w: [a-z]/.test(text), `${typeID} pivots on a colon or semicolon`);
    assert.ok(out.marketStock.some((row) => row.typeID === Number(typeID) + 500), `blueprint of ${typeID} is sold`);
    const stock = out.marketStock.find((row) => row.typeID === Number(typeID));
    assert.ok(stock && stock.like === 33517, `${typeID} is sold where its blueprint is`);
    assert.ok(stock.basePrice > 0 && stock.basePrice === type.row.basePrice && stock.basePrice === type.client.basePrice, `${typeID} has its own base price`);
    const blueprint = out.blueprints.find((row) => row.blueprintTypeID === Number(typeID) + 500);
    assert.deepStrictEqual(blueprint.definition.activities.manufacturing.products.map((row) => Number(row.typeID)), [Number(typeID)]);
    const client = out.clientData.deployables.find((row) => row.typeID === Number(typeID));
    assert.ok(client.modelScale > 0.05 && client.modelScale < 0.5, `model scale ${client.modelScale}`);
    assert.strictEqual(out.clientData.spaceComponents[typeID], 33474);
  }
});

test("the schematics are CCP's 68, each with its facility's numbers", () => {
  const schematics = require(path.join(MOD, "defs", "schematics.json"));
  assert.strictEqual(schematics.length, 68);
  const by = (facility) => schematics.filter((row) => row.facility === facility);
  assert.strictEqual(by("basic").length, 15);
  assert.strictEqual(by("advanced").length, 45);
  assert.strictEqual(by("hightech").length, 8);
  for (const row of by("basic")) assert.ok(row.cycleTime === 1800 && row.output.quantity === 20 && row.inputs[0].quantity === 3000, row.name);
  const water = schematics.find((row) => row.name === "Water");
  assert.deepStrictEqual([water.output.typeID, water.inputs[0].typeID], [3645, 2268]);
});

// ---- The manufacturing deployables in the layer --------------------------------------------

test("the Mobile Manufacturing Plant and the Mobile Shipyard are published and sold, with or without Mining", () => {
  for (const withMining of [false, true]) {
    const out = planetaryLayer(withMining);
    const expect = { 987004: [2301, 160, "Mobile Manufacturing Plant", "plant"], 987005: [2625, 450, "Mobile Shipyard", "shipyard"] };
    for (const [typeID, [graphicID, radius, name, role]] of Object.entries(expect)) {
      const type = out.types.find((row) => row.typeID === Number(typeID));
      assert.strictEqual(type.client.published, true);
      assert.strictEqual(type.client.graphicID, graphicID);
      assert.strictEqual(type.row.radius, radius);
      assert.strictEqual(Number(type.row.groupID), 1246, "a Mobile Depot type, so the depot runtime launches it");
      assert.strictEqual(out.messages[String(type.client.typeNameID)], name);
      const text = out.messages[String(type.client.descriptionID)];
      assert.ok(/Automatically decays if abandoned for thirty days\./.test(text), `${typeID} keeps the depot's thirty days`);
      assert.ok(!/(^|[.:] )It /m.test(text), `${typeID} has a sentence starting with It`);
      assert.ok(!/;/.test(text) && !/\w: [a-z]/.test(text), `${typeID} pivots on a colon or semicolon`);
      assert.ok(out.marketStock.some((row) => row.typeID === Number(typeID) + 500), `blueprint of ${typeID} is sold`);
      assert.ok(out.marketStock.some((row) => row.typeID === Number(typeID) && row.like === 33517), `${typeID} is sold where its blueprint is`);
      const blueprint = out.blueprints.find((row) => row.blueprintTypeID === Number(typeID) + 500);
      assert.deepStrictEqual(blueprint.definition.activities.manufacturing.products.map((row) => Number(row.typeID)), [Number(typeID)]);
      assert.ok(blueprint.definition.activities.manufacturing.materials.length > 0, `${typeID} has materials, so it reprocesses`);
      const client = out.clientData.deployables.find((row) => row.typeID === Number(typeID));
      assert.strictEqual(client.role, role);
      assert.strictEqual(client.radius, radius);
      assert.ok(client.modelScale > 0.05 && client.modelScale < 0.5, `model scale ${client.modelScale}`);
      assert.strictEqual(out.clientData.spaceComponents[typeID], 33474);
    }
  }
});

// ---- The manufacturing deployables ---------------------------------------------------------

const PLANT = 987004;
const YARD = 987005;
const RIFTER = 587;
const RIFTER_BLUEPRINT = 691;
const ARBALEST = 501;
const ARBALEST_BLUEPRINT = 810;
const PYERITE = 35;
const ORCA = 28606;
const ORCA_BLUEPRINT = 28607;
Object.assign(TYPES, {
  [PLANT]: { typeID: PLANT, name: "Mobile Manufacturing Plant", volume: 500, capacity: 30000, groupID: 1246, radius: 160 },
  [YARD]: { typeID: YARD, name: "Mobile Shipyard", volume: 1000, capacity: 60000, groupID: 1246, radius: 450 },
  [RIFTER]: { typeID: RIFTER, name: "Rifter", volume: 27289, groupID: 25, categoryID: 6, radius: 31 },
  [RIFTER_BLUEPRINT]: { typeID: RIFTER_BLUEPRINT, name: "Rifter Blueprint", volume: 0.01, groupID: 105, categoryID: 9 },
  [ARBALEST]: { typeID: ARBALEST, name: "Arbalest Compact Light Missile Launcher", volume: 5, groupID: 509, categoryID: 7 },
  [ARBALEST_BLUEPRINT]: { typeID: ARBALEST_BLUEPRINT, name: "Arbalest Blueprint", volume: 0.01, groupID: 136, categoryID: 9 },
  [PYERITE]: { typeID: PYERITE, name: "Pyerite", volume: 0.01, groupID: 18 },
  [ORCA]: { typeID: ORCA, name: "Orca", volume: 10000000, groupID: 883, categoryID: 6, radius: 550 },
  [ORCA_BLUEPRINT]: { typeID: ORCA_BLUEPRINT, name: "Orca Blueprint", volume: 0.01, groupID: 945, categoryID: 9 },
});
const BLUEPRINT_DEFS = {
  [RIFTER_BLUEPRINT]: { activities: { manufacturing: { time: 6000, products: [{ typeID: RIFTER, quantity: 1 }], materials: [{ typeID: TRITANIUM, quantity: 1000 }, { typeID: PYERITE, quantity: 400 }] } } },
  [ARBALEST_BLUEPRINT]: { activities: { manufacturing: { time: 2000, products: [{ typeID: ARBALEST, quantity: 1 }], materials: [{ typeID: TRITANIUM, quantity: 100 }] } } },
  [ORCA_BLUEPRINT]: { activities: { manufacturing: { time: 60000, products: [{ typeID: ORCA, quantity: 1 }], materials: [{ typeID: TRITANIUM, quantity: 10 }] } } },
};

function industryWorld(typeID) {
  const world = makeWorld();
  world.items.get(REFINERY).typeID = typeID;
  world.items.get(REFINERY).spaceState = { position: { x: 1000, y: 0, z: 0 } };
  freshRefinery(world);
  const blueprintStates = new Map();
  const launched = [];
  const store = world.host.require("services/inventory/itemStore");
  store.removeInventoryItem = (id) => {
    const item = world.items.get(id);
    world.items.delete(id);
    return { success: true, data: { changes: item ? [{ item }] : [] } };
  };
  store.createSpaceItemForCharacter = (ownerID, systemID, type, options) => {
    const itemID = 800000 + launched.length;
    world.items.set(itemID, { itemID, typeID: type.typeID, ownerID, locationID: systemID, flagID: 0, singleton: 1, quantity: -1, categoryID: 6 });
    launched.push({ itemID, typeID: type.typeID, ownerID, systemID, position: options.position });
    return { success: true, data: world.items.get(itemID), changes: [] };
  };
  const extra = {
    "services/industry/industryRuntimeState": {
      getBlueprintState: (id) => blueprintStates.get(id) || null,
      buildManufacturingMaterials: (def, runs, me) => def.activities.manufacturing.materials.map((m) => ({ typeID: m.typeID, quantity: Math.max(runs, Math.ceil(m.quantity * runs * (1 - me / 100))) })),
      updateBlueprintState: (id, fn) => blueprintStates.set(id, fn(blueprintStates.get(id))),
      removeBlueprintState: (id) => blueprintStates.delete(id),
    },
    "services/industry/industryStaticData": { getBlueprintDefinitionByTypeID: (id) => BLUEPRINT_DEFS[id] || null },
    "services/industry/industryJobSpeed": { resolveIndustryJobTimeFactor: () => 1 },
    "space/runtime": {
      ensureScene: () => ({ systemID: 30000001, getEntityByID: () => null }),
      spawnDynamicInventoryEntity: () => ({ success: true }),
    },
  };
  const base = world.host.require;
  world.host.require = (target) => extra[target] || base(target);
  const blueprint = (typeID, state) => {
    const itemID = world.put(typeID, 1);
    const item = world.items.get(itemID);
    item.categoryID = 9;
    if (state) { item.singleton = 1; blueprintStates.set(itemID, { original: false, materialEfficiency: 0, timeEfficiency: 0, ...state }); }
    return itemID;
  };
  const manufacturing = require(path.join(MOD, "server", "lib", "manufacturing"));
  const shared = manufacturing._shared;
  shared.records = null;
  shared.dir = null;
  shared.known = new Set();
  shared.lastScanMs = 0;
  shared.recent = [];
  manufacturing.setDir(fs.mkdtempSync(path.join(os.tmpdir(), "reverie-manufacturing-")));
  return { world, manufacturing, blueprint, blueprintStates, launched };
}

test("the plant builds whole runs from a blueprint in its bay, and a copy is used up", () => {
  const { world, manufacturing, blueprint } = industryWorld(PLANT);
  const copy = blueprint(ARBALEST_BLUEPRINT, { runsRemaining: 2 });
  world.put(TRITANIUM, 250);
  world.put(HELIUM, 20);
  const view = manufacturing.setBlueprint(REFINERY, OWNER, copy);
  // 2,000 seconds x 0.15 is five minutes a run.
  assert.strictEqual(view.blueprint.buildSeconds, 300);
  assert.strictEqual(view.blueprint.runsInBay, 2);
  const t0 = 1_000_000_000;
  manufacturing.tick(t0);
  manufacturing.tick(t0 + 4 * MINUTE);
  assert.strictEqual(world.held(ARBALEST), 0, "nothing before the run ends");
  assert.strictEqual(world.held(TRITANIUM), 250, "materials stay in the bay until the run ends");
  manufacturing.tick(t0 + 5 * MINUTE);
  assert.strictEqual(world.held(ARBALEST), 1);
  assert.strictEqual(world.held(TRITANIUM), 150);
  manufacturing.tick(t0 + 10 * MINUTE);
  assert.strictEqual(world.held(ARBALEST), 2);
  assert.ok(!world.items.has(copy), "the copy's last run used it up");
  assert.strictEqual(manufacturing.status().structures[String(REFINERY)].status, "idle");
  assert.ok(world.told.some((text) => /has used its last run/.test(text)));
});

test("the plant refuses a ship blueprint, and the yard refuses a module and a capital ship", () => {
  const plant = industryWorld(PLANT);
  const rifter = plant.blueprint(RIFTER_BLUEPRINT);
  assert.throws(() => plant.manufacturing.setBlueprint(REFINERY, OWNER, rifter), /Ships are built at a Mobile Shipyard/);
  const yard = industryWorld(YARD);
  const arbalest = yard.blueprint(ARBALEST_BLUEPRINT);
  const orca = yard.blueprint(ORCA_BLUEPRINT);
  assert.throws(() => yard.manufacturing.setBlueprint(REFINERY, OWNER, arbalest), /builds only ships/);
  assert.throws(() => yard.manufacturing.setBlueprint(REFINERY, OWNER, orca), /too small to build the Orca/);
  const view = yard.manufacturing.view(REFINERY, OWNER);
  assert.deepStrictEqual(view.refused.map((row) => row.typeID).sort(), [ARBALEST_BLUEPRINT, ORCA_BLUEPRINT].sort());
  assert.strictEqual(view.blueprints.length, 0);
});

test("the yard builds a ship as far as its materials go, waits, and goes on when more arrive", () => {
  const { world, manufacturing, blueprint, launched } = industryWorld(YARD);
  const original = blueprint(RIFTER_BLUEPRINT);
  world.put(TRITANIUM, 500);
  world.put(PYERITE, 400);
  world.put(HELIUM, 100);
  manufacturing.setBlueprint(REFINERY, OWNER, original);
  // 6,000 seconds x 0.15 is fifteen minutes for the ship.
  const t0 = 1_000_000_000;
  manufacturing.tick(t0);
  manufacturing.tick(t0 + 3 * MINUTE);
  let record = manufacturing.status().structures[String(REFINERY)];
  assert.ok(Math.abs(record.progress - 0.2) < 1e-6, `progress ${record.progress}`);
  assert.strictEqual(world.held(TRITANIUM), 300, "a fifth of the tritanium is in the hull");
  assert.strictEqual(world.held(PYERITE), 320);
  assert.deepStrictEqual(manufacturing.hulls([REFINERY]).hulls[String(REFINERY)].typeID, RIFTER);
  manufacturing.tick(t0 + 10 * MINUTE);
  record = manufacturing.status().structures[String(REFINERY)];
  assert.ok(Math.abs(record.progress - 0.5) < 1e-6, "half the tritanium is half a ship");
  assert.strictEqual(record.status, "input");
  assert.strictEqual(world.held(TRITANIUM), 0);
  assert.ok(world.told.some((text) => /has used up its materials and is waiting for more/.test(text)));
  world.put(TRITANIUM, 500);
  manufacturing.tick(t0 + 11 * MINUTE);
  manufacturing.tick(t0 + 20 * MINUTE);
  assert.strictEqual(launched.length, 1, "the ship is launched");
  assert.strictEqual(launched[0].typeID, RIFTER);
  assert.strictEqual(launched[0].ownerID, OWNER);
  assert.deepStrictEqual(launched[0].position, { x: 1000 + 450 + 31 + 150, y: 0, z: 0 }, "beside the yard, where the client drew the hull");
  record = manufacturing.status().structures[String(REFINERY)];
  assert.strictEqual(record.progress, 0);
  assert.deepStrictEqual(record.consumed, {});
  assert.strictEqual(world.held(PYERITE), 0);
  assert.ok(world.items.has(original), "an original stays in the bay");
  assert.ok(world.told.some((text) => /has finished the Rifter and launched it into space/.test(text)));
  // Fifteen minutes at 20 isotopes an hour.
  assert.strictEqual(world.held(HELIUM), 95);
});

test("the yard stops without fuel part way and keeps its progress", () => {
  const { world, manufacturing, blueprint } = industryWorld(YARD);
  manufacturing.setBlueprint(REFINERY, OWNER, blueprint(RIFTER_BLUEPRINT));
  world.put(TRITANIUM, 1000);
  world.put(PYERITE, 400);
  world.put(HELIUM, 2);
  const t0 = 1_000_000_000;
  manufacturing.tick(t0);
  manufacturing.tick(t0 + 10 * MINUTE);
  const record = manufacturing.status().structures[String(REFINERY)];
  // Two isotopes at 20 an hour are six minutes of work.
  assert.ok(Math.abs(record.progress - 0.4) < 1e-6, `progress ${record.progress}`);
  manufacturing.tick(t0 + 11 * MINUTE);
  assert.strictEqual(manufacturing.status().structures[String(REFINERY)].status, "fuel");
  assert.ok(Math.abs(manufacturing.status().structures[String(REFINERY)].progress - 0.4) < 1e-6);
});

test("another blueprint or a scoop gives back what the ship under way had taken", () => {
  const { world, manufacturing, blueprint } = industryWorld(YARD);
  const first = blueprint(RIFTER_BLUEPRINT);
  const second = blueprint(RIFTER_BLUEPRINT, { runsRemaining: 1 });
  world.put(TRITANIUM, 1000);
  world.put(PYERITE, 400);
  world.put(HELIUM, 100);
  manufacturing.setBlueprint(REFINERY, OWNER, first);
  const t0 = 1_000_000_000;
  manufacturing.tick(t0);
  manufacturing.tick(t0 + 6 * MINUTE);
  assert.strictEqual(world.held(TRITANIUM), 600);
  const view = manufacturing.setBlueprint(REFINERY, OWNER, second);
  assert.strictEqual(view.progress, 0);
  assert.strictEqual(world.held(TRITANIUM), 1000);
  assert.strictEqual(world.held(PYERITE), 400);
  manufacturing.tick(t0 + 7 * MINUTE);
  manufacturing.tick(t0 + 10 * MINUTE);
  assert.strictEqual(world.held(TRITANIUM), 800);
  manufacturing.beforeScoop(REFINERY, OWNER + 1);
  assert.strictEqual(world.held(TRITANIUM), 800, "someone else's scoop changes nothing");
  manufacturing.beforeScoop(REFINERY, OWNER);
  assert.strictEqual(world.held(TRITANIUM), 1000);
  assert.strictEqual(manufacturing.hulls([REFINERY]).hulls[String(REFINERY)], undefined, "no hull once the materials are back");
});

test("the window lists the blueprints in the bay, the ready ones first", () => {
  const { world, manufacturing, blueprint } = industryWorld(PLANT);
  blueprint(ARBALEST_BLUEPRINT);
  world.put(HELIUM, 5);
  let view = manufacturing.view(REFINERY, OWNER);
  assert.strictEqual(view.blueprints[0].ready, false);
  assert.strictEqual(view.status, "starting");
  world.put(TRITANIUM, 100);
  view = manufacturing.view(REFINERY, OWNER);
  assert.strictEqual(view.blueprints[0].ready, true);
  assert.deepStrictEqual(view.blueprints[0].materials.map((m) => [m.typeID, m.quantity, m.held]), [[TRITANIUM, 100, 100]]);
  assert.ok(!view.other.some((row) => row.typeID === ARBALEST_BLUEPRINT), "the blueprint is not listed with the cargo");
  assert.throws(() => manufacturing.view(REFINERY, OWNER + 1), /Only the pilot who launched/);
});

// ---- The assemblers ----------------------------------------------------------------------

const PILOT = 140000100;
const SHIP = 800001;
const MODULE = 800002;
const BPC_FEW = 800010;
const BPC_MANY = 800011;
const AMMO_BP = 1136; // a stand-in blueprint typeID for the fake world
const AMMO = 178;
const FORMULA = 46166;
const POLYMER = 30310;
const SYSTEM = 30000142;

function makeGame() {
  const items = new Map();
  const bpState = new Map();
  let nextID = 900000;
  let now = 1_000_000;
  const told = [];
  const uses = {}; // other mods' services, by name
  const effects = new Map();
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const types = {
    [AMMO_BP]: { typeID: AMMO_BP, name: "Phased Plasma S Blueprint", groupID: 166, categoryID: 9, volume: 0.01 },
    [AMMO]: { typeID: AMMO, name: "Phased Plasma S", groupID: 83, categoryID: 8, volume: 0.0025 },
    [FORMULA]: { typeID: FORMULA, name: "Test Polymer Reaction Formula", groupID: 1888, categoryID: 9, volume: 0.01 },
    [POLYMER]: { typeID: POLYMER, name: "Test Polymer", groupID: 428, categoryID: 4, volume: 1 },
    34: { typeID: 34, name: "Tritanium", groupID: 18, categoryID: 4, volume: 0.01 },
    994000: { typeID: 994000, name: "Munitions Field Assembler", groupID: 990052, categoryID: 7, volume: 5 },
    994007: { typeID: 994007, name: "Field Reactor", groupID: 990052, categoryID: 7, volume: 5 },
    16262: { typeID: 16262, name: "Clear Icicle", groupID: 465, categoryID: 25, volume: 1000 },
    16274: { typeID: 16274, name: "Helium Isotopes", groupID: 423, categoryID: 4, volume: 0.03 },
    11725: { typeID: 11725, name: "Plush Compound", groupID: 355, categoryID: 4, volume: 0.01 },
    2488: { typeID: 2488, name: "Warrior I", groupID: 100, categoryID: 18, volume: 5 },
  };
  const definitions = {
    [AMMO_BP]: { blueprintTypeID: AMMO_BP, activities: { manufacturing: { time: 600, products: [{ typeID: AMMO, quantity: 100 }], materials: [{ typeID: 34, quantity: 1000 }] } } },
    [FORMULA]: { blueprintTypeID: FORMULA, activities: { reaction: { time: 3600, products: [{ typeID: POLYMER, quantity: 200 }], materials: [{ typeID: 34, quantity: 500 }] } } },
  };
  const put = (fields) => {
    const itemID = fields.itemID || nextID++;
    items.set(itemID, { ownerID: PILOT, singleton: 0, ...fields, itemID });
    return itemID;
  };
  const held = (typeID, flagID) => [...items.values()]
    .filter((item) => item.locationID === SHIP && item.typeID === typeID && (flagID === undefined || item.flagID === flagID))
    .reduce((sum, item) => sum + (item.singleton ? 1 : item.stacksize), 0);
  const grant = (owner, locationID, flagID, entries) => {
    const changes = [];
    for (const entry of entries) {
      const typeID = Number((entry.itemType && entry.itemType.typeID) || entry.itemType);
      const existing = [...items.values()].find((item) => item.locationID === locationID && item.flagID === flagID && item.typeID === typeID && !item.singleton);
      if (existing) { existing.stacksize += entry.quantity; changes.push({ item: clone(existing) }); continue; }
      const t = types[typeID] || {};
      const id = put({ typeID, groupID: t.groupID, categoryID: t.categoryID, locationID, flagID, stacksize: entry.quantity, quantity: entry.quantity });
      changes.push({ item: clone(items.get(id)) });
    }
    return { success: true, data: { changes } };
  };
  const session = { characterID: PILOT, shipID: SHIP, solarsystemid2: SYSTEM, sendNotification: (n, _, args) => told.push(args[1].entries[0][1]) };
  const entity = { itemID: SHIP, activeModuleEffects: effects, position: { x: 0, y: 0, z: 0 } };
  const scene = { systemID: SYSTEM, getEntityByID: (id) => (id === SHIP ? entity : null), getCurrentSimTimeMs: () => now,
    hasQueuedDogmaEvent: () => false, finalizeGenericModuleDeactivation: (s, id) => effects.delete(id) };
  const modules = {
    "services/inventory/itemStore": {
      findItemById: (id) => (items.has(Number(id)) ? clone(items.get(Number(id))) : null),
      listCharacterItems: (owner, options) => [...items.values()].filter((item) => item.ownerID === owner
        && (options.locationID === undefined || item.locationID === options.locationID)
        && (options.flagID === undefined || item.flagID === options.flagID)).map(clone),
      moveItemToLocation: (id, locationID, flagID) => {
        const item = items.get(Number(id));
        if (!item) return { success: false };
        item.locationID = locationID;
        item.flagID = flagID;
        return { success: true, data: { changes: [{ item: clone(item) }] } };
      },
      takeItemTypeFromCharacterLocation: (owner, locationID, flagID, typeID, quantity) => {
        let need = quantity;
        for (const item of [...items.values()]) {
          if (need <= 0) break;
          if (item.locationID !== locationID || item.flagID !== flagID || item.typeID !== typeID) continue;
          const n = Math.min(need, item.stacksize);
          item.stacksize -= n;
          need -= n;
          if (item.stacksize === 0) items.delete(item.itemID);
        }
        return need > 0 ? { success: false } : { success: true, data: { changes: [] } };
      },
      grantItemsToCharacterLocation: grant,
      removeInventoryItem: (id) => { items.delete(Number(id)); return { success: true, data: { changes: [] } }; },
      ITEM_FLAGS: { HANGAR: 4 },
    },
    "services/inventory/itemTypeRegistry": { resolveItemByTypeID: (id) => types[id] || null, resolveItemByName: () => ({ success: false }) },
    "services/industry/industryRuntimeState": {
      getBlueprintState: (id) => bpState.get(Number(id)) || null,
      updateBlueprintState: (id, fn) => bpState.set(Number(id), fn(bpState.get(Number(id)))),
      removeBlueprintState: (id) => bpState.delete(Number(id)),
      buildManufacturingMaterials: (def, runs, me) => def.activities.manufacturing.materials
        .map((m) => ({ typeID: m.typeID, quantity: Math.max(runs, Math.ceil(m.quantity * runs * (1 - me / 100))) })),
    },
    "services/industry/industryParityHelpers": {
      buildIndustryActivityMaterials: (def, activityID, runs) => def.activities.reaction.materials.map((m) => ({ typeID: m.typeID, quantity: m.quantity * runs })),
    },
    "services/industry/industryStaticData": { getBlueprintDefinitionByTypeID: (id) => definitions[id] || null },
    "services/industry/industryJobSpeed": { resolveIndustryJobTimeFactor: () => 1 },
    "_secondary/fitting/fittingRuntime": { getShipFittingSnapshot: () => ({ resourceState: { cargoCapacity: 10000 } }) },
    "services/inventory/specialShipHoldRegistry": { SPECIAL_SHIP_HOLD_FLAGS: [], getSpecialShipHoldCapacity: () => 0, isSpecialShipHoldItemAllowed: () => false },
    "services/inventory/fuelBayInventory": { getFuelBayCapacity: () => 500, isFuelBayCompatibleItem: (type) => type.groupID === 423 },
    "services/mining/miningInventory": { getShipHoldCapacityByFlag: () => 0, isItemTypeAllowedInHoldFlag: () => false },
    "services/chat/sessionRegistry": { findSessionByCharacterID: (id) => (id === PILOT ? session : null), getSessions: () => [session] },
    "services/chat/commands/commandInventorySync": { syncInventoryChangesToSession: () => {} },
    "space/runtime": { scenes: new Map([[SYSTEM, scene]]) },
    "space/runtime/entityCapacitor": { getEntityCapacitorAmount: () => 1000 },
    "services/reprocessing/reprocessingStaticData": {
      getTypeMaterials: (id) => ({ 16262: [{ materialTypeID: 16274, quantity: 400 }], 11725: [{ materialTypeID: 34, quantity: 300 }] })[id] || [],
    },
    "services/reprocessing/reprocessingRuntime": { getReprocessingYieldForType: (context) => context.stationRecord.reprocessingEfficiency },
    "services/skills/skillState": { getCachedCharacterSkillMap: () => new Map() },
    "services/character/characterState": { getCharacterRecord: () => ({}) },
  };
  put({ itemID: SHIP, typeID: 587, categoryID: 6, locationID: SYSTEM, flagID: 0, singleton: 1 });
  put({ itemID: MODULE, typeID: 994000, groupID: 990052, categoryID: 7, locationID: SHIP, flagID: 19, singleton: 1 });
  const service = {
    _resolveAmmoCallShipID: () => SHIP,
    _expandGroupedModuleIDs: (shipID, raw) => (Array.isArray(raw) ? raw : [raw]),
    _resolveAmmoLocationID: (id) => id,
    _assertAmmoPlaceInReach: () => {},
    _normalizeActivationEffectName: (raw) => String(raw || ""),
    _throwCustomNotifyUserError: (message) => { throw new Error(message); },
  };
  const game = require(path.join(MOD, "server", "lib", "game"));
  game.bind({ require: (target) => { if (!modules[target]) throw new Error(`no fake ${target}`); return modules[target]; }, use: (name) => uses[name] || null, log: { warn: () => {}, info: () => {} } });
  // The dogma table's record for the modules' effect, which every analyzer shares.
  const sharedRecord = { effectID: 2858, name: "surveyScan", isWarpSafe: false };
  return {
    items, bpState, put, held, told, effects, session, service, modules, sharedRecord, types, uses,
    advance: (ms) => { now += ms; },
    now: () => now,
    activate: (moduleID) => effects.set(moduleID, { moduleID, typeID: items.get(moduleID).typeID, groupID: items.get(moduleID).groupID, durationMs: 10000, capNeed: 20, effectRecord: { ...sharedRecord } }),
  };
}

function freshAssembler(dir) {
  const assembler = require(path.join(MOD, "server", "lib", "assembler"));
  const shared = assembler._shared();
  shared.dir = null;
  shared.loaded = null;
  shared.builds = new Map();
  shared.orphans = [];
  assembler.setDir(dir || fs.mkdtempSync(path.join(os.tmpdir(), "reverie-field-assemblers-")));
  return assembler;
}

function loadTwoCopies(g) {
  g.put({ itemID: BPC_MANY, typeID: AMMO_BP, groupID: 166, categoryID: 9, locationID: SHIP, flagID: 5, singleton: 2 });
  g.put({ itemID: BPC_FEW, typeID: AMMO_BP, groupID: 166, categoryID: 9, locationID: SHIP, flagID: 199, singleton: 2 });
  g.bpState.set(BPC_MANY, { materialEfficiency: 10, timeEfficiency: 20, original: false, runsRemaining: 9 });
  g.bpState.set(BPC_FEW, { materialEfficiency: 0, timeEfficiency: 0, original: false, runsRemaining: 2 });
}

test("loading takes the copy with the fewest runs into flag 152 and remembers its bay", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  loadTwoCopies(g);
  assert.strictEqual(assembler.handleLoad(g.service, [SHIP, [MODULE], [BPC_MANY, BPC_FEW], SHIP], g.session), true);
  assert.strictEqual(g.items.get(BPC_FEW).flagID, 152);
  assert.strictEqual(g.items.get(BPC_MANY).flagID, 5);
  const record = assembler.loadedMap().get(MODULE);
  assert.strictEqual(record.blueprintItemID, BPC_FEW);
  assert.strictEqual(record.fromFlag, 199);
  assert.ok(/has been loaded with the Phased Plasma S Blueprint \(a copy with 2 runs left/.test(g.told.pop()));
});

test("loading over a loaded blueprint returns the first and says where it went", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  loadTwoCopies(g);
  assembler.handleLoad(g.service, [SHIP, [MODULE], [BPC_FEW], SHIP], g.session);
  assembler.handleLoad(g.service, [SHIP, [MODULE], [BPC_MANY], SHIP], g.session);
  assert.strictEqual(g.items.get(BPC_FEW).flagID, 199);
  assert.strictEqual(g.items.get(BPC_MANY).flagID, 152);
  assert.ok(/has been loaded with the Phased Plasma S Blueprint \(a copy with 9 runs left.*\), and the Phased Plasma S Blueprint it held has been returned to your .+\. Activate the module to begin\.$/.test(g.told.pop()));
});

test("unloading puts the blueprint back in the bay it came from", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  loadTwoCopies(g);
  assembler.handleLoad(g.service, [SHIP, [MODULE], [BPC_FEW], SHIP], g.session);
  assert.strictEqual(assembler.handleUnload(g.service, [SHIP, [MODULE], SHIP], g.session), true);
  assert.strictEqual(g.items.get(BPC_FEW).flagID, 199);
  assert.strictEqual(assembler.loadedMap().size, 0);
});

test("with Reverie's Data, a blueprint loaded from the hangar is unloaded into Data Storage", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  const HANGAR_PLACE = 60000361;
  g.put({ itemID: 800030, typeID: AMMO_BP, groupID: 166, categoryID: 9, locationID: HANGAR_PLACE, flagID: 4, singleton: 2 });
  g.bpState.set(800030, { materialEfficiency: 0, timeEfficiency: 0, original: false, runsRemaining: 3 });
  assembler.handleLoad(g.service, [SHIP, [MODULE], [800030], HANGAR_PLACE], g.session);
  assert.strictEqual(g.items.get(800030).flagID, 152);
  // Without the data service the blueprint goes to the cargo hold, as before.
  assert.strictEqual(assembler.returnFlagOf(assembler.loadedMap().get(MODULE), g.items.get(800030)), 5);
  g.uses.data = { flag: 199, isData: (item) => Number(item && item.categoryID) === 9 };
  try {
    assert.strictEqual(assembler.handleUnload(g.service, [SHIP, [MODULE], SHIP], g.session), true);
    assert.strictEqual(g.items.get(800030).locationID, SHIP);
    assert.strictEqual(g.items.get(800030).flagID, 199);
  } finally {
    delete g.uses.data;
  }
});

test("a blueprint for another kind is refused", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  g.put({ itemID: 800020, typeID: FORMULA, groupID: 1888, categoryID: 9, locationID: SHIP, flagID: 5, singleton: 1 });
  assembler.handleLoad(g.service, [SHIP, [MODULE], [800020], SHIP], g.session);
  assert.strictEqual(g.items.get(800020).flagID, 5);
  assert.ok(/could not be loaded because it does not accept/.test(g.told.pop()));
});

test("an empty assembler will not activate", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  assert.throws(() => assembler.activate(g.service, () => null, [MODULE, "fieldAssembler"], g.session, []), /has no blueprint loaded/);
});

test("a running assembler builds from the holds, delivers, and the copy loses a run", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  loadTwoCopies(g);
  g.put({ typeID: 34, groupID: 18, categoryID: 4, locationID: SHIP, flagID: 5, stacksize: 2500 });
  assembler.handleLoad(g.service, [SHIP, [MODULE], [BPC_MANY], SHIP], g.session);
  g.activate(MODULE);
  assembler.tick();
  // ME 10 makes 900 Tritanium; TE 20 makes 600 s x 0.15 x 0.8 = 72 s.
  assert.strictEqual(g.held(34), 1600);
  const build = assembler.status().builds[0];
  assert.strictEqual(build.buildMs, 72000);
  g.advance(72000);
  assembler.tick();
  assert.strictEqual(g.held(AMMO), 100);
  assert.ok(g.told.some((t) => /has produced 100 .+ and put them in your cargo hold\.$/.test(t)), "the notice names the hold");
  assert.strictEqual(g.bpState.get(BPC_MANY).runsRemaining, 8);
  // The next job starts on the following poll.
  assembler.tick();
  assert.strictEqual(g.held(34), 700);
});

test("stopping the module cancels the job and gives the materials back", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  loadTwoCopies(g);
  g.put({ typeID: 34, groupID: 18, categoryID: 4, locationID: SHIP, flagID: 5, stacksize: 1000 });
  assembler.handleLoad(g.service, [SHIP, [MODULE], [BPC_FEW], SHIP], g.session);
  g.activate(MODULE);
  assembler.tick();
  assert.strictEqual(g.held(34), 0);
  assembler.markStopRequested(g.service, [MODULE, "fieldAssembler"]);
  g.effects.delete(MODULE);
  assembler.tick();
  assert.strictEqual(g.held(34), 1000);
  assert.ok(/job has been cancelled/.test(g.told.pop()));
});

// Another mod's design in place of a blueprint: the job is whatever that mod's service says.
function designSource(g) {
  const asked = [];
  g.uses["test-designs"] = {
    recipe: (key, context) => {
      asked.push({ key, context });
      const tritanium = context.inputs.filter((entry) => entry.typeID === 34).reduce((sum, entry) => sum + entry.quantity, 0);
      if (tritanium < 300) return { ok: false, message: "its design needs 300 Tritanium" };
      return { ok: true, productTypeID: AMMO, quantity: 40, materials: [{ typeID: 34, quantity: 300 }], timeSeconds: 60 };
    },
  };
  return asked;
}
const DESIGN = { source: "test-designs", version: "1", key: "round-a", label: "Round A", productTypeID: AMMO };

test("a design builds what its mod's recipe says, again and again, with no blueprint", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  const asked = designSource(g);
  g.put({ typeID: 34, groupID: 18, categoryID: 4, locationID: SHIP, flagID: 5, stacksize: 700 });
  assert.deepStrictEqual(assembler.setDesign(MODULE, PILOT, DESIGN, g.session), { ok: true, message: "" });
  const shown = assembler.view(SHIP, PILOT).modules[String(MODULE)];
  assert.strictEqual(shown.design, true);
  assert.strictEqual(shown.name, "Round A");
  g.activate(MODULE);
  assembler.tick();
  assert.strictEqual(asked[0].key, "round-a");
  assert.strictEqual(asked[0].context.characterID, PILOT);
  assert.strictEqual(g.held(34), 400);
  assert.strictEqual(assembler.status().builds[0].buildMs, 60000);
  g.advance(60000);
  assembler.tick();
  assert.strictEqual(g.held(AMMO), 40);
  assembler.tick();
  assert.strictEqual(g.held(34), 100, "the next batch starts");
  g.advance(60000);
  assembler.tick();
  assembler.tick();
  assert.strictEqual(g.held(AMMO), 80);
  assert.ok(g.told.some((t) => /has stopped because its design needs 300 Tritanium\.$/.test(t)), "the recipe's refusal stops the module");
  assert.ok(assembler.loadedMap().get(MODULE).design, "the design stays loaded");
});

test("a design set to a number of batches builds that many and stops, and builds them again at the next activation", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  designSource(g);
  g.put({ typeID: 34, groupID: 18, categoryID: 4, locationID: SHIP, flagID: 5, stacksize: 2000 });
  assembler.setDesign(MODULE, PILOT, { ...DESIGN, batches: 2 }, g.session);
  assert.strictEqual(assembler.view(SHIP, PILOT).modules[String(MODULE)].batches, 2);
  const run = () => {
    assembler.activate(g.service, () => g.activate(MODULE), [MODULE, "surveyScan"], g.session, []);
    for (let batch = 0; batch < 4; batch += 1) {
      assembler.tick();
      g.advance(60000);
      assembler.tick();
    }
  };
  run();
  assert.strictEqual(g.held(AMMO), 80, "two batches of 40");
  assert.strictEqual(g.held(34), 1400, "no third batch took materials");
  assert.ok(g.told.some((t) => t === "The Munitions Field Assembler has finished the 2 batches of Round A it was set to build."), g.told.join("\n"));
  assert.ok(assembler.loadedMap().get(MODULE).design, "the design stays loaded");
  run();
  assert.strictEqual(g.held(AMMO), 160, "the next activation builds two more");
  assert.strictEqual(g.held(34), 800);
});

test("a design takes the place of a loaded blueprint, which goes back to its bay", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  designSource(g);
  loadTwoCopies(g);
  assembler.handleLoad(g.service, [SHIP, [MODULE], [BPC_FEW], SHIP], g.session);
  assembler.setDesign(MODULE, PILOT, DESIGN, g.session);
  assert.strictEqual(g.items.get(BPC_FEW).flagID, 199);
  assert.ok(assembler.loadedMap().get(MODULE).design);
  // And a blueprint loaded over a design drops the design.
  assembler.handleLoad(g.service, [SHIP, [MODULE], [BPC_MANY], SHIP], g.session);
  assert.strictEqual(assembler.loadedMap().get(MODULE).blueprintItemID, BPC_MANY);
  assert.strictEqual(assembler.loadedMap().get(MODULE).design, undefined);
});

test("a design survives a restart, and one whose mod is gone stops the module with a reason", () => {
  const g = makeGame();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reverie-field-assemblers-"));
  let assembler = freshAssembler(dir);
  designSource(g);
  assembler.setDesign(MODULE, PILOT, DESIGN, g.session);
  assembler = freshAssembler(dir);
  assert.strictEqual(assembler.loadedMap().get(MODULE).design.key, "round-a");
  delete g.uses["test-designs"];
  g.activate(MODULE);
  assembler.tick();
  assert.ok(/has stopped because its design for Round A can no longer be read\.$/.test(g.told.pop()));
  assert.deepStrictEqual(assembler.clearDesign(MODULE, PILOT, g.session), { ok: true, message: "" });
  assert.strictEqual(assembler.loadedMap().size, 0);
});

test("a job a restart cut off gives its materials back on the first poll", () => {
  const g = makeGame();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reverie-field-assemblers-"));
  let assembler = freshAssembler(dir);
  loadTwoCopies(g);
  g.put({ typeID: 34, groupID: 18, categoryID: 4, locationID: SHIP, flagID: 5, stacksize: 1000 });
  assembler.handleLoad(g.service, [SHIP, [MODULE], [BPC_FEW], SHIP], g.session);
  g.activate(MODULE);
  assembler.tick();
  assert.strictEqual(g.held(34), 0);
  // A new process: nothing on globalThis, the record on disk.
  g.effects.clear();
  assembler = freshAssembler(dir);
  assert.strictEqual(assembler.status().orphans, 1);
  assembler.tick();
  assert.strictEqual(g.held(34), 1000);
  assert.strictEqual(assembler.loadedMap().get(MODULE).blueprintItemID, BPC_FEW, "the blueprint stays loaded");
});

test("the Field Reactor runs a formula that is never used up", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  g.put({ itemID: 800030, typeID: 994007, groupID: 990052, categoryID: 7, locationID: SHIP, flagID: 20, singleton: 1 });
  g.put({ itemID: 800031, typeID: FORMULA, groupID: 1888, categoryID: 9, locationID: SHIP, flagID: 5, singleton: 1 });
  g.put({ typeID: 34, groupID: 18, categoryID: 4, locationID: SHIP, flagID: 5, stacksize: 1000 });
  assembler.handleLoad(g.service, [SHIP, [800030], [800031], SHIP], g.session);
  assert.strictEqual(g.items.get(800031).flagID, 152);
  g.activate(800030);
  assembler.tick();
  assert.strictEqual(g.held(34), 500);
  assert.strictEqual(assembler.status().builds[0].buildMs, 3600 * 1000 * 0.15);
  g.advance(3600 * 1000 * 0.15);
  assembler.tick();
  assert.strictEqual(g.held(POLYMER), 200);
  assert.ok(g.items.has(800031), "the formula is still there");
});

test("the client view names the loaded blueprint and the job under way", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  loadTwoCopies(g);
  g.put({ typeID: 34, groupID: 18, categoryID: 4, locationID: SHIP, flagID: 5, stacksize: 1000 });
  assembler.handleLoad(g.service, [SHIP, [MODULE], [BPC_FEW], SHIP], g.session);
  g.activate(MODULE);
  assembler.tick();
  const view = assembler.view(SHIP, PILOT).modules[String(MODULE)];
  assert.strictEqual(view.blueprintItemID, BPC_FEW);
  assert.strictEqual(view.runsRemaining, 2);
  assert.strictEqual(view.build.productTypeID, AMMO);
  assert.ok(view.build.leftMs > 0 && view.build.leftMs <= view.build.totalMs);
});

// ---- Processing --------------------------------------------------------------------------

function freshProcessing() {
  const processing = require(path.join(MOD, "server", "lib", "processing"));
  const shared = processing._shared();
  shared.dir = null;
  shared.batches = new Map();
  shared.orphans = [];
  processing.setDir(fs.mkdtempSync(path.join(os.tmpdir(), "reverie-field-processing-")));
  return processing;
}

test("the centrifuge spins one unit of ice into isotopes in the fuel bay", () => {
  const g = makeGame();
  const processing = freshProcessing();
  g.put({ itemID: 800040, typeID: 995000, groupID: 990053, categoryID: 7, locationID: SHIP, flagID: 21, singleton: 1 });
  g.put({ typeID: 16262, groupID: 465, categoryID: 25, locationID: SHIP, flagID: 5, stacksize: 2 });
  g.activate(800040);
  processing.tick();
  assert.strictEqual(g.held(16262), 1);
  g.advance(10000);
  processing.tick();
  assert.strictEqual(g.held(16274, 133), 300, "75% of 400 Helium Isotopes in the fuel bay");
  assert.ok(g.told.some((t) => / and put them in your fuel bay\.$/.test(t)), "the notice names the hold");
});

test("lists read with a final 'and'", () => {
  const game = require(path.join(MOD, "server", "lib", "game"));
  assert.strictEqual(game.joinList([]), "");
  assert.strictEqual(game.joinList(["8 Megacyte"]), "8 Megacyte");
  assert.strictEqual(game.joinList(["8 Megacyte", "17 Pure Standard Blue Pill Booster"]), "8 Megacyte and 17 Pure Standard Blue Pill Booster");
  assert.strictEqual(game.joinList(["a", "b", "c"]), "a, b and c");
});

test("a reprocessor batch cut short goes back to its hold", () => {
  const g = makeGame();
  const processing = freshProcessing();
  g.put({ itemID: 800050, typeID: 995002, groupID: 990054, categoryID: 7, locationID: SHIP, flagID: 22, singleton: 1 });
  g.put({ typeID: 11725, groupID: 355, categoryID: 4, locationID: SHIP, flagID: 5, stacksize: 5000 });
  g.activate(800050);
  processing.tick();
  // 20 m³ a cycle at 0.01 m³ a unit.
  assert.strictEqual(g.held(11725), 3000);
  g.session.shipID = 0; // the pilot left the ship
  g.effects.clear();
  processing.tick();
  g.session.shipID = SHIP;
  assert.strictEqual(g.held(11725), 5000);
});

test("the reprocessor takes Metal Scraps, and composite scrap when Salvage names it", () => {
  const g = makeGame();
  const processing = freshProcessing();
  const SCRAPS = 15331;
  const CARBIDE_SCRAP = 992900;
  g.types[SCRAPS] = { typeID: SCRAPS, name: "Metal Scraps", groupID: 526, categoryID: 17, volume: 0.01 };
  g.types[CARBIDE_SCRAP] = { typeID: CARBIDE_SCRAP, name: "Fernite Carbide Scrap", groupID: 526, categoryID: 17, volume: 0.5 };
  const statics = g.modules["services/reprocessing/reprocessingStaticData"];
  const plainMaterials = statics.getTypeMaterials;
  statics.getTypeMaterials = (id) => ({ [SCRAPS]: [{ materialTypeID: 34, quantity: 500 }], [CARBIDE_SCRAP]: [{ materialTypeID: 16673, quantity: 100 }] })[id] || plainMaterials(id);
  assert.ok(processing.alloyMaterials(SCRAPS), "Metal Scraps need no other mod");
  assert.strictEqual(processing.alloyMaterials(CARBIDE_SCRAP), null, "composite scrap needs Salvage");
  g.uses.salvage = { scrapTypeIDs: () => [SCRAPS, 30497, CARBIDE_SCRAP] };
  assert.ok(processing.alloyMaterials(CARBIDE_SCRAP));
  assert.strictEqual(processing.isScrap(34), false);
  g.put({ itemID: 800055, typeID: 995002, groupID: 990054, categoryID: 7, locationID: SHIP, flagID: 22, singleton: 1 });
  g.put({ typeID: CARBIDE_SCRAP, groupID: 526, categoryID: 17, locationID: SHIP, flagID: 5, stacksize: 50 });
  g.activate(800055);
  processing.tick();
  // 20 m³ a cycle at 0.5 m³ a unit.
  assert.strictEqual(g.held(CARBIDE_SCRAP), 10);
  delete g.uses.salvage;
});

test("with Ship Fuel, the reprocessor cracks a fuel polymer in whole portions into the fuel bay", () => {
  const g = makeGame();
  const game = require(path.join(MOD, "server", "lib", "game"));
  const processing = freshProcessing();
  const POLY = 986010;
  const CONDENSATE = 986004;
  g.types[POLY] = { typeID: POLY, name: "Serocin Hydrocarbonate", groupID: 712, categoryID: 4, volume: 0.2 };
  g.types[CONDENSATE] = { typeID: CONDENSATE, name: "Volatile Condensate Fuel", groupID: 423, categoryID: 4, volume: 0.075 };
  const statics = g.modules["services/reprocessing/reprocessingStaticData"];
  const plainMaterials = statics.getTypeMaterials;
  statics.getTypeMaterials = (id) => (id === POLY ? [{ materialTypeID: CONDENSATE, quantity: 100 }, { materialTypeID: 16274, quantity: 10 }] : plainMaterials(id));
  statics.getReprocessingProfile = (id) => (id === POLY ? { portionSize: 100 } : { portionSize: 1 });
  const shipFuel = { isFuel: (id) => [CONDENSATE, 16274].includes(Number(id)) };
  const bind = (withShipFuel) => game.bind({ require: (target) => g.modules[target], use: (name) => (withShipFuel && name === "ship-fuel" ? shipFuel : null), log: { warn: () => {}, info: () => {} } });
  g.put({ itemID: 800060, typeID: 995002, groupID: 990054, categoryID: 7, locationID: SHIP, flagID: 22, singleton: 1 });
  g.put({ typeID: POLY, groupID: 712, categoryID: 4, locationID: SHIP, flagID: 5, stacksize: 250 });
  // The ice the centrifuge takes is never a polymer, even though its isotopes are fuel.
  g.put({ typeID: 16262, groupID: 465, categoryID: 25, locationID: SHIP, flagID: 5, stacksize: 1 });
  try {
    // Without Ship Fuel the polymer is nothing the reprocessor knows.
    bind(false);
    g.activate(800060);
    processing.tick();
    assert.strictEqual(g.held(POLY), 250);
    assert.ok(g.told.some((t) => /no alloys, compounds or scrap in/.test(t)), "the refusal leaves polymers out");
    bind(true);
    assert.strictEqual(processing.polymerMaterials(16262), null);
    g.activate(800060);
    processing.tick();
    // 20 m³ a cycle at 0.2 m³ a unit is one portion of 100.
    assert.strictEqual(g.held(POLY), 150);
    g.advance(10000);
    processing.tick();
    assert.strictEqual(g.held(CONDENSATE, 133), 40, "40% of 100 condensate in the fuel bay");
    assert.strictEqual(g.held(16274, 133), 4);
    assert.ok(g.told.some((t) => t === "The Field Reprocessor I cracked 100 Serocin Hydrocarbonate into 40 Volatile Condensate Fuel and 4 Helium Isotopes and put them in your fuel bay."), g.told.join(" | "));
  } finally {
    makeGame(); // binds the plain fake world again
  }
});

// ---- Which bays ------------------------------------------------------------------------

const storage = require(path.join(MOD, "server", "lib", "storage"));

test("materials come from cargo before the fuel bay", () => {
  const g = makeGame();
  g.put({ typeID: 16274, groupID: 423, categoryID: 4, locationID: SHIP, flagID: 133, stacksize: 150 });
  g.put({ typeID: 16274, groupID: 423, categoryID: 4, locationID: SHIP, flagID: 5, stacksize: 80 });
  const taken = storage.take(SHIP, PILOT, [{ typeID: 16274, quantity: 100 }], g.session);
  assert.ok(taken.success);
  assert.strictEqual(g.held(16274, 5), 0);
  assert.strictEqual(g.held(16274, 133), 130);
  // A cancel puts each part back where it came from.
  storage.giveBack(taken.receipts, PILOT, g.session);
  assert.strictEqual(g.held(16274, 5), 80);
  assert.strictEqual(g.held(16274, 133), 150);
});

test("built drones go to the drone bay while it has room, then cargo", () => {
  const g = makeGame();
  g.modules["_secondary/fitting/fittingRuntime"].getShipFittingSnapshot = () => ({ resourceState: { cargoCapacity: 10000, droneCapacity: 25 } });
  const result = storage.grant(SHIP, PILOT, [{ typeID: 2488, quantity: 7 }], g.session);
  assert.deepStrictEqual(result.left, []);
  assert.strictEqual(g.held(2488, 87), 5);
  assert.strictEqual(g.held(2488, 5), 2);
  // Nothing in the drone bay is ever taken as a material.
  assert.strictEqual(storage.bill(SHIP, PILOT, [{ typeID: 2488, quantity: 3 }]).complete, false);
});

test("with Holds, the fuel bay is asked for last and the drone bay is offered to products", () => {
  const g = makeGame();
  const game = require(path.join(MOD, "server", "lib", "game"));
  const seen = {};
  const holdsStub = {
    bays: () => [
      { flag: 5, priority: 0 }, { flag: 87, priority: 70 }, { flag: 133, priority: 70 }, { flag: 136, priority: 70 },
      { flag: 188, priority: 50 }, { flag: 199, priority: 70 }, { flag: 200, priority: 80 },
    ],
    bayName: () => null,
    materials: (ship, bill, options) => { seen.materials = options.from; return { complete: true, missing: [], freed: {} }; },
    route: (ship, typeID, options) => { seen.route = options.flags; return [{ flag: 5, free: 1000 }]; },
    grant: (ship, entries, options) => { seen.grant = options.flags; return { placed: [], left: [] }; },
  };
  game.bind({ require: (target) => g.modules[target], use: (name) => (name === "holds" ? holdsStub : null), log: { warn: () => {}, info: () => {} } });
  try {
    storage.bill(SHIP, PILOT, [{ typeID: 34, quantity: 1 }]);
    storage.fits(SHIP, PILOT, 2488, 1);
    storage.grant(SHIP, PILOT, [{ typeID: 2488, quantity: 1 }], g.session);
  } finally {
    makeGame(); // binds the plain fake world again
  }
  assert.deepStrictEqual(seen.materials, [200, 136, 188, 5, 133]);
  assert.deepStrictEqual(seen.route, [87]);
  assert.deepStrictEqual(seen.grant, [87]);
});

// ---- Warp ------------------------------------------------------------------------------

test("a running assembler's effect says it is warp-safe, and the shared record is left alone", () => {
  const g = makeGame();
  const assembler = freshAssembler();
  loadTwoCopies(g);
  g.put({ typeID: 34, groupID: 18, categoryID: 4, locationID: SHIP, flagID: 5, stacksize: 2500 });
  assembler.handleLoad(g.service, [SHIP, [MODULE], [BPC_MANY], SHIP], g.session);
  g.activate(MODULE);
  assembler.tick();
  assert.strictEqual(g.effects.get(MODULE).effectRecord.isWarpSafe, true);
  assert.strictEqual(g.effects.get(MODULE).effectRecord.name, "surveyScan");
  assert.strictEqual(g.sharedRecord.isWarpSafe, false);
});

test("a running centrifuge and reprocessor say they are warp-safe", () => {
  const g = makeGame();
  const processing = freshProcessing();
  g.put({ itemID: 800040, typeID: 995000, groupID: 990053, categoryID: 7, locationID: SHIP, flagID: 21, singleton: 1 });
  g.put({ itemID: 800050, typeID: 995002, groupID: 990054, categoryID: 7, locationID: SHIP, flagID: 22, singleton: 1 });
  g.put({ typeID: 16262, groupID: 465, categoryID: 25, locationID: SHIP, flagID: 5, stacksize: 2 });
  g.put({ typeID: 11725, groupID: 355, categoryID: 4, locationID: SHIP, flagID: 5, stacksize: 5000 });
  g.activate(800040);
  g.activate(800050);
  processing.tick();
  assert.strictEqual(g.effects.get(800040).effectRecord.isWarpSafe, true);
  assert.strictEqual(g.effects.get(800050).effectRecord.isWarpSafe, true);
  assert.strictEqual(g.sharedRecord.isWarpSafe, false);
});

test("the warp-start shutdown's own test passes a marked effect and stops an unmarked one", () => {
  const game = require(path.join(MOD, "server", "lib", "game"));
  const shipCloak = path.join(root, "server", "src", "space", "runtime", "shipCloak.js");
  if (!fs.existsSync(shipCloak)) return; // no EveJS tree beside the mod
  const { isWarpSafeActiveModuleEffectState } = require(shipCloak);
  const running = { moduleID: 1, effectName: "surveyScan", effectRecord: { effectID: 2858, name: "surveyScan", isWarpSafe: false } };
  assert.strictEqual(isWarpSafeActiveModuleEffectState(running), false);
  game.keepThroughWarp(running);
  assert.strictEqual(isWarpSafeActiveModuleEffectState(running), true);
});

test("job times read as whole words, singular where there is one", () => {
  const game = require(path.join(MOD, "server", "lib", "game"));
  assert.strictEqual(game.duration(1000), "1 second");
  assert.strictEqual(game.duration(45000), "45 seconds");
  assert.strictEqual(game.duration(90000), "1 minute 30 seconds");
  assert.strictEqual(game.duration(61000), "1 minute 1 second");
  assert.strictEqual(game.duration(135000), "2 minutes 15 seconds");
  assert.strictEqual(game.duration(3660000), "1 hour 1 minute");
  assert.strictEqual(game.duration(7200000), "2 hours");
});

// ---- Server shutdown -------------------------------------------------------------------

test("a shutdown signal stops the timers before the sessions close, so no job is written off", () => {
  const index = require(path.join(MOD, "server", "index"));
  const { watchShutdown, unwatchShutdown, serverStopping } = index._testing;
  const hooks = new Map();
  const store = {
    isShutdownInProgress: () => false,
    registerShutdownHook: (name, handler) => { hooks.set(name, handler); return () => hooks.delete(name); },
  };
  const api = { require: (target) => (target === "gameStore" ? store : null) };
  const serverOwn = () => {}; // the server's own handler, which the mod's must run ahead of
  process.on("SIGBREAK", serverOwn);
  try {
    watchShutdown(api);
    assert.strictEqual(serverStopping(api), false);
    assert.strictEqual(process.listeners("SIGBREAK")[0], globalThis[Symbol.for("reverie.fieldAssemblers.shutdownWatch")].listener);
    assert.strictEqual(process.listenerCount("SIGTERM"), 0, "a signal nobody handles is left alone");
    process.emit("SIGBREAK", "SIGBREAK");
    assert.strictEqual(serverStopping(api), true);
    // A reload starts afresh and leaves one listener and one hook.
    watchShutdown(api);
    assert.strictEqual(serverStopping(api), false);
    assert.strictEqual(process.listenerCount("SIGBREAK"), 2);
    assert.strictEqual(hooks.size, 1);
    hooks.get("reverie-field-assemblers")("LEASE_LOST");
    assert.strictEqual(serverStopping(api), true);
  } finally {
    unwatchShutdown();
    globalThis[Symbol.for("reverie.fieldAssemblers.serverStopping")] = false;
    process.removeListener("SIGBREAK", serverOwn);
  }
  assert.strictEqual(process.listenerCount("SIGBREAK"), 0);
  assert.strictEqual(hooks.size, 0);
});

// ---- Removal -------------------------------------------------------------------------------

// The purge, against a small save shaped like EveJS's: `items` is a view whose inserts are upserts.
test("removal moves what was in a refinery in space to its owner's hangar at the nearest station", () => {
  const purge = require(path.join(MOD, "purge"));
  const Database = require(require.resolve("better-sqlite3", { paths: [path.join(root, "server")] }));
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE item_rows (key TEXT PRIMARY KEY, json TEXT);
    CREATE VIEW items AS SELECT key, json FROM item_rows;
    CREATE TRIGGER items_upsert INSTEAD OF INSERT ON items BEGIN
      INSERT INTO item_rows (key, json) VALUES (NEW.key, NEW.json) ON CONFLICT(key) DO UPDATE SET json = excluded.json;
    END;
    CREATE TRIGGER items_remove INSTEAD OF DELETE ON items BEGIN DELETE FROM item_rows WHERE key = OLD.key; END;`);
  const put = (item) => db.prepare("INSERT INTO items (key, json) VALUES (?, ?)").run(String(item.itemID), JSON.stringify(item));
  const refinery = (itemID, systemID, position) => put({ itemID, typeID: 987000, ownerID: 90000001, locationID: systemID, flagID: 0, singleton: 1, quantity: -1, spaceState: { systemID, position } });
  const stack = (itemID, locationID, flagID, typeID, quantity) => put({ itemID, typeID, ownerID: 90000001, locationID, flagID, singleton: 0, quantity });
  // Refinery 1 sits beside the second station in its system; refinery 2 is in a system with none.
  refinery(1, 30000142, { x: 1000, y: 0, z: 0 });
  stack(11, 1, 5, 34, 15999);
  stack(12, 1, 4, 17889, 298);
  refinery(2, 30000999, { x: 0, y: 0, z: 0 });
  stack(21, 2, 5, 1230, 500);
  const stations = { stations: [
    { stationID: 60003760, solarSystemID: 30000142, stationName: "Far Station", position: { x: 9e9, y: 0, z: 0 } },
    { stationID: 60003761, solarSystemID: 30000142, stationName: "Near Station", position: { x: 2000, y: 0, z: 0 } },
  ] };
  const table = (name) => (name === "stations" ? stations : { types: [] });
  const where = (itemID) => {
    const row = db.prepare("SELECT json FROM items WHERE key = ?").get(String(itemID));
    if (!row) return "gone";
    const item = JSON.parse(row.json);
    return `${item.locationID}/${item.flagID}/${item.ownerID}`;
  };
  let backups = 0;
  const lines = [];
  const result = purge({ db, table, backup: () => { backups += 1; }, log: (line) => lines.push(line) });
  assert.strictEqual(backups, 1);
  assert.strictEqual(where(1), "gone");
  assert.strictEqual(where(2), "gone");
  assert.strictEqual(where(11), "60003761/4/90000001", "the minerals go to the nearest station's hangar");
  assert.strictEqual(where(12), "60003761/4/90000001", "the isotopes go too");
  assert.strictEqual(where(21), "2/5/90000001", "with no station in the system the stack is left and logged");
  assert.ok(lines.some((line) => /item 21 .* was left in place/.test(line)));
  assert.match(result.message, /What was in the refineries out in space \(2 stacks\) was moved to your hangar at Near Station\./);
  assert.match(result.message, /1 stack in a refinery with no station in its system could not be moved/);
  const again = purge({ db, table, backup: () => { backups += 1; }, log: () => {} });
  assert.strictEqual(again.message, "Reverie's Field Assemblers and Deployables left nothing in the saved game to tidy.");
  assert.strictEqual(backups, 1, "a second run writes nothing");
  db.close();
});

test("removal moves what no longer fits out of the bays the removed modules gave their ships", () => {
  const purge = require(path.join(MOD, "purge"));
  const Database = require(require.resolve("better-sqlite3", { paths: [path.join(root, "server")] }));
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE item_rows (key TEXT PRIMARY KEY, json TEXT);
    CREATE VIEW items AS SELECT key, json FROM item_rows;
    CREATE TRIGGER items_upsert INSTEAD OF INSERT ON items BEGIN
      INSERT INTO item_rows (key, json) VALUES (NEW.key, NEW.json) ON CONFLICT(key) DO UPDATE SET json = excluded.json;
    END;
    CREATE TRIGGER items_remove INSTEAD OF DELETE ON items BEGIN DELETE FROM item_rows WHERE key = OLD.key; END;`);
  const put = (item) => db.prepare("INSERT INTO items (key, json) VALUES (?, ?)").run(String(item.itemID), JSON.stringify({ ownerID: 90000001, singleton: 0, ...item }));
  const droneAssembler = catalog.kinds().find((kind) => kind.droneBay).typeID;
  // An Orca docked at a station, with a reprocessor and a Drone Field Assembler fitted.
  put({ itemID: 100, typeID: 28606, categoryID: 6, locationID: 60003761, flagID: 4, singleton: 1 });
  put({ itemID: 101, typeID: 995002, categoryID: 7, locationID: 100, flagID: 19, singleton: 1 });
  put({ itemID: 102, typeID: droneAssembler, categoryID: 7, locationID: 100, flagID: 20, singleton: 1 });
  put({ itemID: 110, typeID: 34, locationID: 100, flagID: 136, quantity: 1000 });
  put({ itemID: 111, typeID: 35, locationID: 100, flagID: 136, quantity: 500 });
  put({ itemID: 112, typeID: 2454, locationID: 100, flagID: 87, quantity: 7 });
  // A frigate in space with a centrifuge fitted and more isotopes than its cargo hold takes.
  put({ itemID: 200, typeID: 587, categoryID: 6, locationID: 30000142, flagID: 0, singleton: 1 });
  put({ itemID: 201, typeID: 995000, categoryID: 7, locationID: 200, flagID: 19, singleton: 1 });
  put({ itemID: 210, typeID: 16274, locationID: 200, flagID: 133, quantity: 6000 });
  // A reprocessor carried in cargo gave its ship no bay, so that ship's mineral hold is left alone.
  put({ itemID: 300, typeID: 587, categoryID: 6, locationID: 30000142, flagID: 0, singleton: 1 });
  put({ itemID: 301, typeID: 995002, categoryID: 7, locationID: 300, flagID: 5, singleton: 1 });
  put({ itemID: 310, typeID: 34, locationID: 300, flagID: 136, quantity: 50 });
  const tables = {
    itemTypes: { types: [
      { typeID: 28606, capacity: 30000 }, { typeID: 587, capacity: 135 },
      { typeID: 34, volume: 0.01 }, { typeID: 35, volume: 0.01 }, { typeID: 2454, volume: 5 }, { typeID: 16274, volume: 0.03 },
    ] },
    typeDogma: { typesByTypeID: { 28606: { attributes: { 283: 200 } }, 587: { attributes: {} } } },
    stations: { stations: [] },
  };
  const where = (itemID) => {
    const row = db.prepare("SELECT json FROM items WHERE key = ?").get(String(itemID));
    if (!row) return "gone";
    const item = JSON.parse(row.json);
    return `${item.locationID}/${item.flagID}`;
  };
  const ownCheck = purge.scarletTree;
  purge.scarletTree = () => false; // the repo is a Scarlet tree; this is the plain EveJS case
  let result;
  let again;
  try {
    result = purge({ db, table: (name) => tables[name] || {}, backup: () => {}, log: () => {} });
    again = purge({ db, table: (name) => tables[name] || {}, backup: () => {}, log: () => {} });
  } finally {
    purge.scarletTree = ownCheck;
  }
  assert.strictEqual(where(101), "gone");
  assert.strictEqual(where(110), "100/5", "the Orca has no mineral hold of its own, so the minerals go to cargo");
  assert.strictEqual(where(111), "100/5");
  assert.strictEqual(where(112), "100/87", "the Orca's own drone bay still holds its drones");
  assert.strictEqual(where(210), "200/5", "in space, the cargo hold takes it even past its size");
  assert.strictEqual(where(310), "300/136");
  assert.match(result.message, /3 stacks no longer fit in the mineral holds and fuel bays that the removed modules gave 2 ships, and they were moved to cargo holds\./);
  assert.strictEqual(again.message, "Reverie's Field Assemblers and Deployables left nothing in the saved game to tidy.");
  db.close();
});

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
