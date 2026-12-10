"use strict";

// The rules a move of data follows (doc/REVERIE_DATA.md, "Moves"). Ported from the Scarlet
// build's inventory/dataStorageRouting.js.
//
// Holds and Bays already does the part every bay shares: Data Storage is a bay it knows
// (server/index.js, addBay), so it sizes the bay, refuses anything that is not data, and sends
// data moved into the cargo hold to Data Storage instead, docked or in space, because the bay is
// exclusive. What is left is here:
//
//   bayMove         data is refused in every other hold of a ship (the ship maintenance bay
//                   takes ships, so it is never asked)
//   moveInvariant   a chip takes only data, a Starship Datacore takes nothing and does not move,
//                   data goes into no other container aboard a ship, and a container that holds
//                   data does not come aboard
//   scoop           a Starship Datacore cannot be scooped
//   afterLoot       an emptied Starship Datacore leaves space, as an emptied jetcan does
//   asCargo         the broker's four "is this a ship bay" checks read a fixed list of flags, so
//                   for flag 199 each is asked as if it were the cargo hold

const { game, log, toInt } = require("./game");
const family = require("./family");
const rules = require("./rules");

const SHIP_HANGAR_FLAG = 90;
const SHIP_CATEGORY_ID = 6;
const CELESTIAL_CATEGORY_ID = 2;

const TEXT = Object.freeze({
  elsewhere: "Data can only be carried in your ship's Data Storage or on a data chip.",
  noRoom: "Your ship's Data Storage has no room for this. Data can only be carried there or on a data chip.",
  chip: "Only data can be stored on a data chip.",
  notData: "Only data, such as survey data, navigation logs, Sleeper and Triglavian data or blueprints, can be stored in Data Storage.",
  intoDatacore: "Data in a Starship Datacore can be moved into your ship's Data Storage or onto a data chip, but nothing can be put back into it.",
  containerData: "This container holds data, which can only be carried in your ship's Data Storage or on a data chip. Take the data out before bringing the container aboard.",
  moveDatacore: "The Starship Datacore is too badly damaged to be moved or scooped, but its data can be taken into your ship's Data Storage or onto a data chip.",
});

const store = () => game("services/inventory/itemStore");

function refuse(notify) {
  game("common/machoErrors").throwWrappedUserError("CustomNotify", { notify });
}

// The answer for a move into a hold of a ship, after the game and Holds and Bays have had their
// say: undefined keeps their answer.
function bayMove(result, session, shipRecord, item, destination) {
  if (!result || result.success !== true) return undefined;
  if (!shipRecord || !item || !destination || toInt(destination.locationID) !== toInt(shipRecord.itemID)) return undefined;
  const flagID = toInt(destination.flagID);
  if (flagID === family.DATA_STORAGE_FLAG || flagID === SHIP_HANGAR_FLAG || !rules.isData(item)) return undefined;
  const aboard = toInt(item.locationID) === toInt(shipRecord.itemID);
  return { success: false, errorMsg: "SHIP_BAY_ITEM_NOT_ALLOWED", userMessage: aboard ? TEXT.elsewhere : TEXT.noRoom };
}

// A destination that is a ship, or a container aboard one.
function carriesAboardShip(target) {
  if (!target) return false;
  if (toInt(target.categoryID) === SHIP_CATEGORY_ID) return true;
  const holder = store().findItemById(toInt(target.locationID));
  return Boolean(holder && toInt(holder.categoryID) === SHIP_CATEGORY_ID);
}

// Whether a container (or a container inside it, two levels down) holds data. Chips are the one
// container allowed to carry data, so their contents do not count.
function holdsData(containerID, depth = 0) {
  if (depth > 2) return false;
  for (const inner of store().listContainerItems(null, toInt(containerID), null) || []) {
    if (rules.isData(inner)) return true;
    if (!family.isChip(inner.typeID) && holdsData(inner.itemID, depth + 1)) return true;
  }
  return false;
}

// The refusal for a move the broker is about to make, or null.
function invariantRefusal(sourceItemDescriptor, destination) {
  const item = sourceItemDescriptor && sourceItemDescriptor.item;
  if (!item || !destination) return null;
  const target = store().findItemById(toInt(destination.locationID));
  const targetType = toInt(target && target.typeID);
  if (family.isDatacore(item.typeID) && toInt(destination.locationID) !== toInt(item.locationID)) return TEXT.moveDatacore;
  if (family.isDatacore(targetType)) return TEXT.intoDatacore;
  if (family.isChip(targetType)) return rules.isData(item) ? null : TEXT.chip;
  if (target && toInt(target.categoryID) !== SHIP_CATEGORY_ID && rules.isData(item)) {
    const holder = store().findItemById(toInt(target.locationID));
    return holder && toInt(holder.categoryID) === SHIP_CATEGORY_ID ? TEXT.elsewhere : null;
  }
  if (toInt(item.categoryID) === CELESTIAL_CATEGORY_ID && toInt(item.singleton) === 1 && !family.isChip(item.typeID) &&
      toInt(destination.locationID) !== toInt(item.locationID) && carriesAboardShip(target) && holdsData(item.itemID)) {
    return TEXT.containerData;
  }
  return null;
}

function moveInvariant(original, sourceItemDescriptor, destination, ...more) {
  let notify = null;
  try {
    notify = invariantRefusal(sourceItemDescriptor, destination);
  } catch (error) {
    notify = null;
    log().warn(`[reverie-data] move check skipped: ${error.message}`);
  }
  if (notify) refuse(notify);
  return original(sourceItemDescriptor, destination, ...more);
}

// ship.Scoop and ScoopToFleetHangar take a container into the hold without passing the move
// check, and the scoop lets any container of the jetcan's group through.
function scoop(original, args, session, ...more) {
  let refused = false;
  try {
    const objectID = typeof this._extractShipId === "function" ? this._extractShipId(args && args.length > 0 ? args[0] : null) : toInt(args && args[0]);
    const item = store().findItemById(toInt(objectID));
    refused = Boolean(item && family.isDatacore(item.typeID));
  } catch (error) {
    log().warn(`[reverie-data] scoop check skipped: ${error.message}`);
  }
  if (refused) refuse(TEXT.moveDatacore);
  return original(args, session, ...more);
}

// A Starship Datacore with nothing left in it goes away. Returns true when one was removed.
function removeIfEmptyDatacore(containerID) {
  const id = toInt(containerID);
  try {
    const datacore = id && store().findItemById(id);
    if (!datacore || !family.isDatacore(datacore.typeID) || toInt(datacore.flagID, -1) !== 0) return false;
    if ((store().listContainerItems(null, id, null) || []).length) return false;
    const runtime = game("space/runtime");
    const scene = typeof runtime.findSceneContainingDynamicEntity === "function" ? runtime.findSceneContainingDynamicEntity(id) : null;
    const removed = runtime.destroyDynamicInventoryEntity(toInt(datacore.locationID), id, scene ? { sceneDescriptor: scene.sceneDescriptor } : {});
    if (removed && removed.success === false) {
      log().warn(`[reverie-data] empty Starship Datacore ${id} left in space: ${removed.errorMsg}`);
      return false;
    }
    return true;
  } catch (error) {
    log().warn(`[reverie-data] empty Starship Datacore ${id} left in space: ${error.message}`);
    return false;
  }
}

function afterLoot(sourceContainerIDs) {
  for (const id of Array.isArray(sourceContainerIDs) ? sourceContainerIDs : []) removeIfEmptyDatacore(id);
}

const asCargo = (flagID) => (flagID !== null && flagID !== undefined && toInt(flagID) === family.DATA_STORAGE_FLAG ? rules.CARGO_FLAG : flagID);
const asCargoDestination = (destination) => (destination && toInt(destination.flagID) === family.DATA_STORAGE_FLAG
  ? { ...destination, flagID: rules.CARGO_FLAG }
  : destination);

module.exports = { TEXT, bayMove, invariantRefusal, moveInvariant, scoop, removeIfEmptyDatacore, afterLoot, asCargo, asCargoDestination };
