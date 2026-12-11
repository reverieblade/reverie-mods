"use strict";

// Runs inside the test install (test/run.js) in a process started with REVERIE_TYPE_LAYER=server,
// so the type layer is on from boot as on a trial server. One pilot's Rifter goes through the
// game's own code: it has Data Storage, an extension makes it larger, data moved aboard lands
// there and is refused in the cargo hold, a chip in the hold takes data and nothing else, the
// data service places data in the bay and then on chips, a lost ship leaves a Starship Datacore
// or nothing by one roll, NPCs drop extensions, and the buy orders name the right kinds.

const assert = require("assert");
const path = require("path");

const core = globalThis[Symbol.for("reverie.core")];
const game = (relative) => require(core.paths.resolveTarget(relative));
const own = (name) => require(path.join(__dirname, "..", "server", "lib", name));

let failures = 0;
let stopped = false;
function check(name, fn) {
  if (stopped) { console.log(`--    skipped: ${name}`); return; }
  try { fn(); console.log(`ok    ${name}`); } catch (error) {
    failures += 1;
    stopped = true; // each step needs the one before it
    console.log(`FAIL  ${name}\n      ${String(error && error.stack || error).split("\n").join("\n      ")}`);
  }
}

const RIFTER = 587;
const HERON = 605;
const TRITANIUM = 34;
const NAV_LOGS = 56708;
const CRYSTALS = 28827;
const COMM_LOGS = 19730;
const SOME_BLUEPRINT = 691; // Rifter Blueprint
const SMALL_CONTAINER = 3297;
const CARGO = 5;
const HANGAR = 4;
const LOW_SLOT = 11;
const HIGH_SLOT = 27;
const CHARACTER_ID = 140000915;
const STATION_ID = 60003760;
const SYSTEM_ID = 30000142;

const family = own("family");
const rules = own("rules");
const moves = own("moves");
const DATA = family.DATA_STORAGE_FLAG;
const SMALL_EXTENSION = family.extensions().find((v) => v.size === "small" && v.tier === "t1");
const SMALL_CHIP = family.chips()[0];

const registry = game("services/inventory/itemTypeRegistry");
const itemStore = game("services/inventory/itemStore");
const fittingRuntime = game("_secondary/fitting/fittingRuntime");
const liveFitting = game("services/fitting/liveFittingState");
const holds = core.services.use("holds", "1.1");
const data = core.services.use("data", "1");
const InvBroker = game("services/inventory/invBrokerService");
// The broker's methods, without its constructor's asset safety and observer work.
const broker = Object.create(InvBroker.prototype);
broker._boundContexts = new Map();

let ship = null;
const session = { characterID: CHARACTER_ID, charid: CHARACTER_ID, userid: 1, stationid: STATION_ID, stationID: STATION_ID,
  solarsystemid2: SYSTEM_ID, currentBoundObjectID: "cargo", sendNotification() {} };

const refresh = () => {
  ship = itemStore.findItemById(ship.itemID);
  fittingRuntime.invalidateShipFittingSnapshot(CHARACTER_ID, ship.itemID);
  fittingRuntime.invalidateShipFittingSnapshot(0, ship.itemID);
};
const inFlag = (flag, typeID, of = ship) => (itemStore.listContainerItems(null, of.itemID, flag) || [])
  .filter((item) => typeID === undefined || Number(item.typeID) === typeID)
  .reduce((sum, item) => sum + (Number(item.singleton) === 1 ? 1 : Number(item.stacksize ?? item.quantity ?? 0)), 0);
const grantTo = (locationID, flag, typeID, quantity, options) => {
  const granted = itemStore.grantItemToCharacterLocation(CHARACTER_ID, locationID, flag, typeID, quantity, options);
  assert.ok(granted && granted.success, `no ${typeID} at ${locationID}/${flag}: ${granted && granted.errorMsg}`);
  return granted.data.items[0];
};
const emptyFlag = (flag) => {
  for (const item of itemStore.listContainerItems(null, ship.itemID, flag) || []) itemStore.removeInventoryItem(item.itemID);
  refresh();
};
const fit = (typeID, flagID) => {
  const item = grantTo(ship.itemID, flagID, typeID, 1, { singleton: 1 });
  const updated = itemStore.updateInventoryItem(item.itemID, (row) => ({ ...row, singleton: 1, moduleState: { online: true } }));
  assert.ok(updated && updated.success, `${typeID} not onlined`);
  refresh();
  return itemStore.findItemById(item.itemID);
};
// The user error a guard throws, as its text.
const refusalOf = (fn) => {
  try { fn(); } catch (error) {
    return JSON.stringify(error && (error.machoErrorResponse || error.payload || error.args || error.message || error));
  }
  return null;
};
const capacity = (of = ship) => holds.capacity(of, DATA, { characterID: CHARACTER_ID });
const windowCapacity = () => Object.fromEntries(
  broker._calculateCapacity(session, { kind: "shipInventory", inventoryID: ship.itemID, flagID: DATA }, DATA).args.entries).capacity;
const validate = (item, flagID) => broker._validateShipBayMove(session, ship, item, { locationID: ship.itemID, flagID });
const each = (typeID) => Number(registry.resolveItemByTypeID(typeID).volume);

check("the mods are loaded, the layer is on, and Data Storage is a bay of Holds and Bays", () => {
  assert.ok(core.typeLayer.status().active, core.typeLayer.status().reason);
  const states = Object.fromEntries(core.status().mods.map((mod) => [mod.id, mod.state]));
  for (const id of ["reverie-holds", "reverie-data"]) assert.ok(["patched", "running"].includes(states[id]), `${id} is ${states[id]}`);
  assert.deepStrictEqual(core.patcher.status().problems, []);
  const bay = holds.bays().find((entry) => entry.flag === DATA);
  assert.deepStrictEqual(bay && { key: bay.key, mod: bay.mod, exclusive: bay.exclusive }, { key: "data", mod: "reverie-data", exclusive: true });
  assert.strictEqual(holds.bayName(DATA), "Data Storage");
  assert.strictEqual(data.flag, DATA);
});

check("the chips, the datacore and the extensions are server types, and the layer carries the client's part", () => {
  const chip = registry.resolveItemByTypeID(SMALL_CHIP.typeID);
  assert.strictEqual(chip && chip.name, "Small Data Chip");
  assert.strictEqual(Number(chip.capacity), 2);
  assert.strictEqual(Number(chip.volume), 0.5);
  assert.strictEqual(registry.resolveItemByTypeID(family.DATACORE_TYPE_ID).name, "Starship Datacore");
  const extension = registry.resolveItemByTypeID(SMALL_EXTENSION.typeID);
  assert.strictEqual(extension && extension.name, "Small Data Storage Extension I");
  const attributes = liveFitting.getTypeDogmaAttributes(SMALL_EXTENSION.typeID) || {};
  assert.strictEqual(Number(attributes[family.ATTR.dataStorageAdded]), 12);
  const layer = own("game").layerData();
  assert.ok(layer, "the mod's client data is not in the layer");
  assert.strictEqual(layer.flag, DATA);
  assert.deepStrictEqual(layer.problems || [], []);
  for (const typeID of [NAV_LOGS, CRYSTALS, COMM_LOGS]) assert.ok(String(typeID) in layer.market, `${typeID} is not in the list of data that can be sold`);
  assert.ok(!(String(SMALL_CHIP.typeID) in layer.market), "a chip is listed as data");
  const holdsLayer = core.typeLayer.layer().clientData["reverie-holds"];
  const clientBay = (holdsLayer.customBays || []).find((entry) => entry.flag === DATA);
  assert.deepStrictEqual(clientBay && [clientBay.invType, clientBay.name, clientBay.openLabel], ["ShipDataStorage", "Data Storage", "Open Data Storage"]);
});

check("what is data: logs, crystals, Sleeper and Triglavian records and blueprints, and nothing else", () => {
  for (const typeID of [NAV_LOGS, CRYSTALS, COMM_LOGS, 2900, 30744, SOME_BLUEPRINT, SMALL_EXTENSION.typeID + 500]) {
    if (!registry.resolveItemByTypeID(typeID)) continue;
    assert.strictEqual(data.isData(typeID), true, `${typeID} is not data`);
  }
  assert.strictEqual(registry.resolveItemByTypeID(NAV_LOGS) && data.isData(NAV_LOGS), true);
  for (const typeID of [TRITANIUM, RIFTER, SMALL_CHIP.typeID, SMALL_EXTENSION.typeID]) assert.strictEqual(data.isData(typeID), false, `${typeID} is data`);
  data.register("test-mod", { types: [TRITANIUM], bids: { [TRITANIUM]: 7 } });
  assert.strictEqual(data.isData(TRITANIUM), true);
  assert.strictEqual(rules.partnerBids().get(TRITANIUM), 7);
  data.unregister("test-mod");
  assert.strictEqual(data.isData(TRITANIUM), false);
});

check("a Rifter has 6 m3 of Data Storage and a Heron 50, and the window shows it", () => {
  const wrote = game("gameStore/index").write("characters", `/${CHARACTER_ID}`, {
    characterID: CHARACTER_ID, characterName: "Data Pilot", stationID: STATION_ID, solarSystemID: SYSTEM_ID,
  });
  assert.ok(wrote && wrote.success !== false, `no pilot: ${wrote && wrote.errorMsg}`);
  const spawn = (typeID) => {
    const spawned = itemStore.spawnShipInStationHangar(CHARACTER_ID, STATION_ID, registry.resolveItemByTypeID(typeID));
    assert.ok(spawned && spawned.success, `no ship ${typeID}: ${spawned && spawned.errorMsg}`);
    return spawned.data;
  };
  ship = spawn(RIFTER);
  session.shipid = ship.itemID;
  session.shipID = ship.itemID;
  broker._boundContexts.set("cargo", { kind: "shipInventory", inventoryID: ship.itemID, flagID: CARGO });
  assert.strictEqual(capacity(), 6);
  assert.strictEqual(windowCapacity(), 6);
  assert.strictEqual(capacity(spawn(HERON)), 50);
  assert.strictEqual(data.driveSize(670), 0, "a capsule has Data Storage");
});

check("a Small Data Storage Extension I in a low slot adds 12 m3 while online", () => {
  const module = fit(SMALL_EXTENSION.typeID, LOW_SLOT);
  assert.strictEqual(capacity(), 18);
  assert.strictEqual(windowCapacity(), 18);
  itemStore.updateInventoryItem(module.itemID, (item) => ({ ...item, moduleState: { online: false } }));
  refresh();
  assert.strictEqual(capacity(), 6);
  itemStore.updateInventoryItem(module.itemID, (item) => ({ ...item, moduleState: { online: true } }));
  refresh();
  const high = fit(SMALL_EXTENSION.typeID, HIGH_SLOT);
  assert.strictEqual(capacity(), 18, "an extension in a high slot counted");
  itemStore.removeInventoryItem(high.itemID);
  refresh();
});

check("the bay takes data and refuses the rest, and no other hold takes data", () => {
  const logs = grantTo(STATION_ID, HANGAR, NAV_LOGS, 5);
  const ore = grantTo(STATION_ID, HANGAR, TRITANIUM, 5);
  assert.deepStrictEqual(validate(logs, DATA), { success: true });
  assert.deepStrictEqual(validate(ore, DATA), { success: false, errorMsg: "SHIP_BAY_ITEM_NOT_ALLOWED", userMessage: moves.TEXT.notData });
  assert.deepStrictEqual(validate(ore, CARGO), { success: true });
  // From outside the ship the pilot is told the bay is full; from the bay itself, where data goes.
  assert.deepStrictEqual(validate(logs, CARGO), { success: false, errorMsg: "SHIP_BAY_ITEM_NOT_ALLOWED", userMessage: moves.TEXT.noRoom });
  const aboard = grantTo(ship.itemID, DATA, NAV_LOGS, 1);
  assert.deepStrictEqual(validate(aboard, CARGO), { success: false, errorMsg: "SHIP_BAY_ITEM_NOT_ALLOWED", userMessage: moves.TEXT.elsewhere });
  itemStore.removeInventoryItem(aboard.itemID);
  for (const item of [logs, ore]) itemStore.removeInventoryItem(item.itemID);
});

check("the broker's fixed lists treat flag 199 as a hold of the ship", () => {
  assert.strictEqual(broker._isInventoryBindFlag(DATA), true);
  assert.strictEqual(broker._isAutoFitRequested(DATA, true), false);
  assert.strictEqual(broker._isAutoFitRequested(0, true), true, "the check for other flags changed");
  assert.strictEqual(broker._isInventoryDestinationInsideActiveShip(session, { locationID: ship.itemID, flagID: DATA }), true);
});

check("data dragged from the hangar onto the cargo hold lands in Data Storage while docked, and the rest in cargo", () => {
  const logs = grantTo(STATION_ID, HANGAR, NAV_LOGS, 5);
  const ore = grantTo(STATION_ID, HANGAR, TRITANIUM, 5);
  broker.Handle_Add([logs.itemID, STATION_ID], session, { flag: CARGO });
  broker.Handle_Add([ore.itemID, STATION_ID], session, { flag: CARGO });
  refresh();
  assert.strictEqual(inFlag(DATA, NAV_LOGS), 5, "the logs are not in Data Storage");
  assert.strictEqual(inFlag(CARGO, NAV_LOGS), 0);
  assert.strictEqual(inFlag(CARGO, TRITANIUM), 5);
  // Several at once.
  const crystals = grantTo(STATION_ID, HANGAR, CRYSTALS, 2);
  const moreOre = grantTo(STATION_ID, HANGAR, TRITANIUM, 3);
  broker.Handle_MultiAdd([[crystals.itemID, moreOre.itemID], STATION_ID], session, { flag: CARGO });
  refresh();
  assert.strictEqual(inFlag(DATA, CRYSTALS), 2);
  assert.strictEqual(inFlag(CARGO, CRYSTALS), 0);
  assert.strictEqual(inFlag(CARGO, TRITANIUM), 8);
});

check("a stack too large for Data Storage is refused and stays in the hangar", () => {
  const room = capacity() - holds.used(ship, DATA);
  const tooMany = Math.floor(room / each(NAV_LOGS)) + 50;
  const logs = grantTo(STATION_ID, HANGAR, NAV_LOGS, tooMany);
  const refusal = refusalOf(() => broker.Handle_Add([logs.itemID, STATION_ID], session, { flag: CARGO }));
  const after = itemStore.findItemById(logs.itemID);
  assert.strictEqual(Number(after.locationID), STATION_ID, `the stack moved (${refusal})`);
  assert.strictEqual(inFlag(CARGO, NAV_LOGS), 0);
  itemStore.removeInventoryItem(logs.itemID);
});

let chip = null;
check("a data chip in the hold takes data and nothing else, and no other container aboard takes data", () => {
  chip = grantTo(ship.itemID, CARGO, SMALL_CHIP.typeID, 1, { singleton: 1 });
  const box = grantTo(ship.itemID, CARGO, SMALL_CONTAINER, 1, { singleton: 1 });
  const logs = itemStore.listContainerItems(null, ship.itemID, DATA).find((item) => Number(item.typeID) === NAV_LOGS);
  const ore = itemStore.listContainerItems(null, ship.itemID, CARGO).find((item) => Number(item.typeID) === TRITANIUM);
  const invariant = (item, locationID, flagID = HANGAR) => refusalOf(() => broker._ensureItemMoveInvariant({ item, sourceKind: "inventory" }, { locationID, flagID }));
  assert.strictEqual(moves.invariantRefusal({ item: logs }, { locationID: chip.itemID, flagID: HANGAR }), null);
  assert.strictEqual(moves.invariantRefusal({ item: ore }, { locationID: chip.itemID, flagID: HANGAR }), moves.TEXT.chip);
  assert.strictEqual(moves.invariantRefusal({ item: logs }, { locationID: box.itemID, flagID: HANGAR }), moves.TEXT.elsewhere);
  assert.strictEqual(moves.invariantRefusal({ item: ore }, { locationID: box.itemID, flagID: HANGAR }), null);
  assert.match(invariant(ore, chip.itemID) || "", /Only data can be stored on a data chip/);
  // A container that holds data does not come aboard; a chip that holds data does.
  const hangarBox = grantTo(STATION_ID, HANGAR, SMALL_CONTAINER, 1, { singleton: 1 });
  grantTo(hangarBox.itemID, HANGAR, COMM_LOGS, 1);
  assert.strictEqual(moves.invariantRefusal({ item: itemStore.findItemById(hangarBox.itemID) }, { locationID: ship.itemID, flagID: CARGO }), moves.TEXT.containerData);
  const hangarChip = grantTo(STATION_ID, HANGAR, SMALL_CHIP.typeID, 1, { singleton: 1 });
  grantTo(hangarChip.itemID, HANGAR, COMM_LOGS, 1);
  assert.strictEqual(moves.invariantRefusal({ item: itemStore.findItemById(hangarChip.itemID) }, { locationID: ship.itemID, flagID: CARGO }), null);
  itemStore.removeInventoryItem(box.itemID);
});

check("the data service fills Data Storage first, then chips in the hold, and hands back the rest", () => {
  emptyFlag(DATA);
  const fits = Math.floor(capacity() / each(NAV_LOGS) + 1e-6);
  const onChip = Math.floor(SMALL_CHIP.capacity / each(NAV_LOGS) + 1e-6);
  const result = data.grant(ship, NAV_LOGS, fits + onChip + 4, { characterID: CHARACTER_ID });
  assert.deepStrictEqual(result, { stored: fits + onChip, onChips: onChip, left: 4 });
  assert.strictEqual(inFlag(DATA, NAV_LOGS), fits);
  assert.strictEqual(inFlag(null, NAV_LOGS, chip), onChip);
  assert.deepStrictEqual(data.chipsWithRoom(ship.itemID).map((entry) => entry.chip.itemID).includes(chip.itemID), SMALL_CHIP.capacity - onChip * each(NAV_LOGS) > 1e-6);
});

// A wreck in space beside which the datacore is made.
function makeWreck() {
  let wreckType = null;
  for (let typeID = 26468; typeID < 27100 && !wreckType; typeID += 1) {
    const type = registry.resolveItemByTypeID(typeID);
    if (type && Number(type.groupID) === 186) wreckType = type;
  }
  assert.ok(wreckType, "no wreck type found");
  const custody = game("services/inventory/itemCustody");
  const position = { x: 1000, y: 2000, z: 3000 };
  const made = custody.transfer({
    to: custody.custodyRef.inSpace(CHARACTER_ID, SYSTEM_ID), actor: CHARACTER_ID,
    reason: custody.CUSTODY_REASON.DEATH_DEBRIS_CREATE,
    items: { typeID: wreckType.typeID, quantity: 1, options: { itemName: wreckType.name, position, launcherID: ship.itemID } },
    idempotencyKey: `test:wreck:${Date.now()}:${Math.random()}`,
  });
  assert.ok(made && made.success, `no wreck: ${made && made.errorMsg}`);
  const wreckID = Number((made.data.item && made.data.item.itemID) || made.data.receipt.resultData.itemIDs[0]);
  assert.ok(itemStore.findItemById(wreckID), "the wreck is not in the store");
  return wreckID;
}

check("a lost ship's Data Storage is kept whole in a Starship Datacore or destroyed whole, by one roll", () => {
  const loss = own("loss");
  const death = game("services/inventory/deathItemCustody");
  let keepOp = null;
  let loseOp = null;
  for (let n = 0; n < 200 && !(keepOp && loseOp); n += 1) {
    const op = `test-loss-${n}`;
    if (loss.lossRoll(op, ship.itemID).keep) keepOp = keepOp || op; else loseOp = loseOp || op;
  }
  assert.ok(keepOp && loseOp, "200 losses rolled the same way at a 50% chance");
  const wreckID = makeWreck();

  // The roll says destroyed: the game dropped the stack, and it is gone all the same.
  emptyFlag(DATA);
  const doomedLogs = grantTo(ship.itemID, DATA, NAV_LOGS, 4);
  const cargoOre = itemStore.listContainerItems(null, ship.itemID, CARGO).find((item) => Number(item.typeID) === TRITANIUM);
  const lost = death.moveToLoot({ item: doomedLogs, lootLocationID: wreckID, quantity: 4, operationID: loseOp, actor: CHARACTER_ID });
  assert.ok(lost && lost.success !== false, `the stack was not settled: ${lost && lost.errorMsg}`);
  assert.strictEqual(itemStore.findItemById(doomedLogs.itemID), null, "a destroyed stack is still there");
  assert.deepStrictEqual(death.destroyItem({ item: doomedLogs, operationID: loseOp, actor: CHARACTER_ID }), { success: true, data: { changes: [] } });
  assert.strictEqual((itemStore.listContainerItems(null, SYSTEM_ID) || []).filter((item) => family.isDatacore(item.typeID)).length, 0, "a datacore was made for nothing");

  // The roll says kept: a dropped stack and a destroyed one both end in the one datacore.
  const keptLogs = grantTo(ship.itemID, DATA, NAV_LOGS, 4);
  const keptCrystals = grantTo(ship.itemID, DATA, CRYSTALS, 2);
  const first = death.moveToLoot({ item: keptLogs, lootLocationID: wreckID, quantity: 2, operationID: keepOp, actor: CHARACTER_ID });
  assert.ok(first && first.success !== false, `the stack was not kept: ${first && first.errorMsg}`);
  const second = death.destroyItem({ item: keptCrystals, operationID: keepOp, actor: CHARACTER_ID });
  assert.ok(second && second.success !== false, `the second stack was not kept: ${second && second.errorMsg}`);
  const datacores = (itemStore.listContainerItems(null, SYSTEM_ID) || []).filter((item) => family.isDatacore(item.typeID));
  assert.strictEqual(datacores.length, 1);
  const datacore = datacores[0];
  assert.strictEqual(Number(datacore.flagID), 0);
  assert.strictEqual(Number(itemStore.findItemById(keptLogs.itemID).locationID), Number(datacore.itemID));
  assert.strictEqual(Number(itemStore.findItemById(keptLogs.itemID).stacksize ?? itemStore.findItemById(keptLogs.itemID).quantity), 4, "the stack was split");
  assert.strictEqual(Number(itemStore.findItemById(keptCrystals.itemID).locationID), Number(datacore.itemID));
  // The game's second call for the same stack does nothing.
  assert.deepStrictEqual(death.destroyItem({ item: keptLogs, operationID: keepOp, actor: CHARACTER_ID }), { success: true, data: { changes: [] } });
  assert.ok(itemStore.findItemById(keptLogs.itemID), "the kept stack was destroyed by the game's second call");

  // What is not in Data Storage goes the game's own way.
  const usual = death.moveToLoot({ item: cargoOre, lootLocationID: wreckID, quantity: Number(cargoOre.stacksize ?? cargoOre.quantity), operationID: keepOp, actor: CHARACTER_ID });
  assert.ok(usual && usual.success !== false, `cargo did not drop: ${usual && usual.errorMsg}`);
  assert.strictEqual(Number(itemStore.findItemById(cargoOre.itemID).locationID), wreckID);

  // The datacore gives up its data, takes nothing, does not move, and leaves space once empty.
  const inCore = itemStore.findItemById(keptLogs.itemID);
  assert.strictEqual(moves.invariantRefusal({ item: inCore }, { locationID: ship.itemID, flagID: DATA }), null);
  assert.strictEqual(moves.invariantRefusal({ item: itemStore.findItemById(cargoOre.itemID) }, { locationID: datacore.itemID, flagID: HANGAR }), moves.TEXT.intoDatacore);
  assert.strictEqual(moves.invariantRefusal({ item: datacore }, { locationID: ship.itemID, flagID: CARGO }), moves.TEXT.moveDatacore);
  const Ship = game("services/ship/shipService");
  const shipService = Object.create(Ship.prototype);
  assert.match(refusalOf(() => shipService.Handle_Scoop([datacore.itemID], session, null)) || "", /too badly damaged/);
  assert.strictEqual(moves.removeIfEmptyDatacore(datacore.itemID), false, "a datacore with data in it was removed");
  for (const item of itemStore.listContainerItems(null, datacore.itemID, null) || []) itemStore.removeInventoryItem(item.itemID);
  // The test install has no space scene to take it out of, so the game's call is caught here.
  const runtime = game("space/runtime");
  const destroy = runtime.destroyDynamicInventoryEntity;
  assert.strictEqual(typeof destroy, "function");
  const calls = [];
  runtime.destroyDynamicInventoryEntity = (systemID, itemID) => { calls.push([systemID, itemID]); return { success: true }; };
  try { broker._maybeCompleteMaterializedDungeonSitesForSources(session, [datacore.itemID]); } finally { runtime.destroyDynamicInventoryEntity = destroy; }
  assert.deepStrictEqual(calls, [[SYSTEM_ID, Number(datacore.itemID)]], "the empty datacore was not taken out of space");
});

check("NPCs drop Data Storage Extensions by their size, more often from Sleepers", () => {
  const loot = own("loot");
  const always = () => 0;
  const never = () => 0.999;
  const drop = loot.rollExtension({ npcTypeName: "Guristas Pillager", npcGroupName: "Asteroid Guristas Frigate", random: always });
  assert.ok(drop && family.isExtension(drop.typeID), `no drop: ${JSON.stringify(drop)}`);
  assert.strictEqual(family.extensionOf(drop.typeID).size, "small");
  assert.strictEqual(loot.rollExtension({ npcTypeName: "Guristas Pillager", npcGroupName: "Asteroid Guristas Frigate", random: never }), null);
  // Through the game's own loot roll.
  const npcLoot = game("space/npc/npcLoot");
  const entries = npcLoot.rollNpcLootEntries({ entries: [], minEntries: 1, maxEntries: 1 },
    { random: always, source: { npcTypeName: "Guristas Pillager", npcGroupName: "Asteroid Guristas Frigate" } });
  assert.ok(Array.isArray(entries) && entries.some((entry) => family.isExtension(entry.typeID)), `no extension in ${JSON.stringify(entries)}`);
  assert.ok(loot.CHANCE.ancient > loot.CHANCE.other);
});

check("the buy orders name every kind of data that can be sold, at the mod's prices, and no blueprint", () => {
  const bids = own("bids");
  const wanted = bids.wantedBids();
  assert.strictEqual(wanted.get(COMM_LOGS), 15000);
  assert.strictEqual(wanted.get(CRYSTALS), 25000);
  assert.strictEqual(wanted.get(2900), 60000);
  assert.ok(wanted.has(NAV_LOGS) || !(Number(registry.resolveItemByTypeID(NAV_LOGS).basePrice) > 0), "navigation logs have a base price and no bid");
  for (const typeID of wanted.keys()) {
    const type = registry.resolveItemByTypeID(typeID);
    assert.notStrictEqual(Number(type.categoryID), 9, `a bid for blueprint ${typeID}`);
    assert.ok(data.isData(typeID) || family.isChip(typeID) || family.isExtension(typeID), `a bid for ${typeID}, which is not data`);
  }
  data.register("test-mod", { types: [TRITANIUM], bids: [{ typeID: TRITANIUM, price: 7 }] });
  assert.strictEqual(bids.wantedBids().get(TRITANIUM), 7);
  data.unregister("test-mod");
});

console.log(failures ? `-- ${failures} failed` : "-- workflow passed");
// The store's writes are flushed by the game's own exit path.
setTimeout(() => process.exit(failures ? 1 : 0), 200);
