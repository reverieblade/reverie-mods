"use strict";

// What happens to a ship's Data Storage when the ship is destroyed (doc/REVERIE_DATA.md, "Ship
// loss"). Ported from the Scarlet build's inventory/dataStorageRouting.js.
//
// One roll per ship (setting datacoreChance, 50%) decides the whole bay. On a hit everything in
// it goes into a Starship Datacore, a container left in space beside the wreck. Otherwise all of
// it is destroyed. The roll overrides the game's roll for each item both ways, so the killmail's
// dropped and destroyed counts for Data Storage items are the per-item roll's.
//
// The game's resolver rolls each item on its own, then calls deathItemCustody.moveToLoot for the
// units it dropped and destroyItem for the rest, so one stack can see both calls, and the durable
// path passes the item as it was before the loss began. Both wrappers therefore act on the item
// as it is now: the first call for an item settles the whole stack by the ship's roll, and a
// later call finds it gone from Data Storage and does nothing. A loss that leaves no wreck (a
// pod, an abyssal pocket) is never routed, so its destroy-everything rule holds.

const crypto = require("crypto");
const { game, number, log, toInt } = require("./game");
const family = require("./family");
const rules = require("./rules");
const moves = require("./moves");

const WRECK_GROUP_ID = 186;
const KEEP_MS = 10 * 60 * 1000;
const SCOPE_FIELDS = [
  "airNpeOwnerCharacterID", "airNpeOperationID", "airNpeInstanceID", "abyssalRunID",
  "evejsAbyssalInstanceID", "evejsAbyssalPocketInstanceID", "abyssalRoomIndex",
  "evejsAbyssalRoomIndex", "dungeonSiteID", "dungeonSiteInstanceID",
];
// Marks a command this file sends to the custody functions itself, so the wrappers let it by.
const DIRECT = "reverieDataDirect";

// Kept across a hot reload of the mod, so a loss in progress keeps its roll.
const STATE = Symbol.for("reverie-data.loss");
const state = () => (globalThis[STATE] = globalThis[STATE] || { rolls: new Map(), settled: new Map() });

const store = () => game("services/inventory/itemStore");
const custody = () => game("services/inventory/deathItemCustody");
const settledResult = () => ({ success: true, data: { changes: [] } });
const opToken = (operationID) => crypto.createHash("sha256").update(String(operationID || "death")).digest("hex").slice(0, 24);

// Items this loss has already settled. The resolver looks an item up again by ID after
// moveToLoot, so without this its destroyItem would find the stack in the datacore and destroy
// it there.
const settledKey = (command) => `${command && command.operationID}:${toInt(command && command.item && command.item.itemID)}`;
function markSettled(command, result) {
  if (result && result.success !== false) state().settled.set(settledKey(command), Date.now());
  return result;
}
function alreadySettled(command) {
  const now = Date.now();
  const settled = state().settled;
  for (const [key, at] of settled) if (now - at > KEEP_MS) settled.delete(key);
  return Boolean(command && command.operationID && settled.has(settledKey(command)));
}

// The item as it is now while it is still in the Data Storage of the ship it was in when the
// call was made; null once an earlier call for this loss has moved or destroyed it.
function liveDataStorageItem(item) {
  const live = item && store().findItemById(toInt(item.itemID));
  return live && rules.inDataStorage(live) && toInt(live.locationID) === toInt(item.locationID) ? live : null;
}

function dropChance() {
  return number("datacoreChance", 50, 0, 100) / 100;
}

// One roll for each ship loss, the same for every item in its Data Storage. Seeded by the loss's
// operation ID and the ship, so a replayed loss rolls the same way.
function lossRoll(operationID, shipID) {
  const key = `${operationID}:${shipID}`;
  const now = Date.now();
  const rolls = state().rolls;
  for (const [k, roll] of rolls) if (now - roll.at > KEEP_MS) rolls.delete(k);
  if (!rolls.has(key)) {
    const hash = crypto.createHash("sha256").update(`datacore:${key}`).digest();
    rolls.set(key, { keep: hash.readUInt32BE(0) / 0x100000000 < dropChance(), datacoreID: 0, wreckID: 0, shipID: toInt(shipID), at: now });
  }
  return rolls.get(key);
}

function datacoreType() {
  try { return game("services/inventory/itemTypeRegistry").resolveItemByTypeID(family.DATACORE_TYPE_ID) || null; } catch (_) { return null; }
}

// The Starship Datacore beside this wreck for this loss, made on first use. It is a container in
// space of its own, like a jetcan, because a container inside a wreck cannot be opened. 0 while
// the type is not known to the server (the data then goes loose into the wreck) or when it cannot
// be made. It is made through item custody with a key for this loss, as the wreck is, so a loss
// replayed after a restart gets the same datacore back; every option comes from the wreck (its
// place, times, loot rights and instance scope) so the replay's fingerprint matches.
function datacoreIn(roll, wreckID, ownerID, operationID) {
  if (roll.datacoreID && store().findItemById(roll.datacoreID)) return roll.datacoreID;
  const type = datacoreType();
  if (!type) return 0;
  const wreck = store().findItemById(toInt(wreckID));
  const systemID = toInt(wreck && wreck.locationID);
  const at = wreck && wreck.spaceState && wreck.spaceState.position;
  if (!systemID || !at) return 0;
  const angle = (toInt(wreckID) % 360) * Math.PI / 180;
  const position = { x: Number(at.x) + Math.cos(angle) * 350, y: Number(at.y) + 60, z: Number(at.z) + Math.sin(angle) * 350 };
  const options = {
    itemName: type.name, position, targetPoint: { ...position },
    velocity: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 }, mode: "STOP", speedFraction: 0,
    createdAtMs: Number(wreck.createdAtMs) || Number(wreck.spaceState.createdAtMs) || null,
    expiresAtMs: Number(wreck.expiresAtMs) || null,
    transient: wreck.transient === true,
  };
  if (typeof wreck.customInfo === "string" && wreck.customInfo) options.customInfo = wreck.customInfo;
  for (const field of SCOPE_FIELDS) if (wreck[field] !== undefined && wreck[field] !== null) options[field] = wreck[field];
  let created = null;
  try {
    const itemCustody = game("services/inventory/itemCustody");
    created = itemCustody.transfer({
      to: itemCustody.custodyRef.inSpace(toInt(ownerID), systemID), actor: toInt(ownerID),
      reason: itemCustody.CUSTODY_REASON.DEATH_DEBRIS_CREATE,
      items: { typeID: type.typeID, quantity: 1, options },
      idempotencyKey: `death:${opToken(operationID)}:datacore:${roll.shipID}`,
    });
  } catch (error) {
    created = { success: false, errorMsg: error.message };
  }
  const data = created && created.success ? created.data || {} : {};
  roll.datacoreID = toInt((data.item && data.item.itemID) || (data.receipt && data.receipt.resultData && data.receipt.resultData.itemIDs && data.receipt.resultData.itemIDs[0]));
  if (!roll.datacoreID || !store().findItemById(roll.datacoreID)) {
    log().warn(`[reverie-data] could not make a Starship Datacore beside wreck ${wreckID}: ${(created && created.errorMsg) || "no item"}`);
    roll.datacoreID = 0;
    return 0;
  }
  try {
    const runtime = game("space/runtime");
    const scene = (typeof runtime.findSceneContainingDynamicEntity === "function" &&
      (runtime.findSceneContainingDynamicEntity(toInt(wreckID)) || runtime.findSceneContainingDynamicEntity(toInt(roll.shipID)))) || null;
    const shown = runtime.spawnDynamicInventoryEntity(systemID, roll.datacoreID, scene ? { sceneDescriptor: scene.sceneDescriptor } : {});
    if (!shown || shown.success !== true) log().warn(`[reverie-data] Starship Datacore ${roll.datacoreID} not shown in space: ${(shown && shown.errorMsg) || "unknown"}`);
  } catch (error) {
    log().warn(`[reverie-data] Starship Datacore ${roll.datacoreID} not shown in space: ${error.message}`);
  }
  return roll.datacoreID;
}

// The wreck a ship left, for a Data Storage item the per-item roll destroyed: the newest item of
// the wreck group whose launcherID is the ship. 0 when there is none, which is the case for every
// loss that destroys everything. Found once per loss.
function wreckOf(roll) {
  if (roll.wreckID) return roll.wreckID;
  try {
    const ship = store().findItemById(roll.shipID);
    const systemID = toInt(ship && (ship.locationID || ship.solarSystemID));
    if (!systemID) return 0;
    const wreck = (store().listContainerItems(null, systemID) || [])
      .filter((item) => toInt(item.launcherID) === roll.shipID && toInt(item.groupID) === WRECK_GROUP_ID)
      .sort((a, b) => toInt(b.itemID) - toInt(a.itemID))[0];
    roll.wreckID = toInt(wreck && wreck.itemID);
    return roll.wreckID;
  } catch (_) {
    return 0;
  }
}

// A datacore is only ever made here, for an item that is being kept, so a ship whose Data Storage
// was empty leaves none. The whole live stack moves at once under a key of its own (the
// resolver's key carries the quantity, and two moves of the same count would share it). If the
// first item cannot be put into a new datacore, it goes loose into the wreck and the empty
// datacore is taken away again.
function keepInDatacore(live, command, roll, wreckID) {
  const fresh = !roll.datacoreID;
  const datacoreID = datacoreIn(roll, wreckID, live.ownerID, command.operationID);
  const quantity = Math.max(1, toInt(live.stacksize ?? live.quantity, 1));
  const moveTo = (lootLocationID) => custody().moveToLoot({
    item: live, lootLocationID, quantity, operationID: command.operationID, actor: command.actor,
    idempotencyKey: `death:${opToken(command.operationID)}:datastorage:${live.itemID}:${lootLocationID}`,
    [DIRECT]: true,
  });
  const result = moveTo(datacoreID || wreckID);
  if (!datacoreID || (result && result.success !== false)) return result;
  log().warn(`[reverie-data] item ${live.itemID} could not go into Starship Datacore ${datacoreID}: ${(result && result.errorMsg) || "unknown"}`);
  if (fresh) {
    moves.removeIfEmptyDatacore(datacoreID);
    roll.datacoreID = 0;
  }
  return moveTo(wreckID);
}

// Replaces deathItemCustody.moveToLoot.
function moveToLoot(original, command = {}) {
  if (!command || command[DIRECT]) return original(command);
  let answer;
  try {
    const item = command.item;
    if (alreadySettled(command)) return settledResult();
    if (rules.inDataStorage(item)) {
      const live = liveDataStorageItem(item);
      if (!live) return settledResult();
      const roll = lossRoll(command.operationID, item.locationID);
      if (!roll.wreckID && toInt(command.lootLocationID)) roll.wreckID = toInt(command.lootLocationID);
      answer = roll.keep
        ? markSettled(command, keepInDatacore(live, command, roll, command.lootLocationID))
        : markSettled(command, custody().destroyItem({ item: live, operationID: command.operationID, actor: command.actor, [DIRECT]: true }));
    }
  } catch (error) {
    answer = undefined;
    log().warn(`[reverie-data] loss rule skipped: ${error.message}`);
  }
  return answer !== undefined ? answer : original(command);
}

// Replaces deathItemCustody.destroyItem.
function destroyItem(original, command = {}) {
  if (!command || command[DIRECT]) return original(command);
  let answer;
  try {
    const item = command.item;
    if (alreadySettled(command)) return settledResult();
    if (command.operationID && rules.inDataStorage(item)) {
      const live = liveDataStorageItem(item);
      if (!live) return settledResult();
      const roll = lossRoll(command.operationID, item.locationID);
      const wreckID = roll.keep ? wreckOf(roll) : 0;
      answer = wreckID
        ? markSettled(command, keepInDatacore(live, command, roll, wreckID))
        : markSettled(command, original({ ...command, item: live }));
    }
  } catch (error) {
    answer = undefined;
    log().warn(`[reverie-data] loss rule skipped: ${error.message}`);
  }
  return answer !== undefined ? answer : original(command);
}

module.exports = { moveToLoot, destroyItem, lossRoll, wreckOf, datacoreIn, dropChance, _state: state };
