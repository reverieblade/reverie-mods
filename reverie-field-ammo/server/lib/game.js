"use strict";

// What the mod needs from the running game, looked up at each call so a reload of either side is
// picked up. index.js binds it in init.

const HOST = Symbol.for("reverie.fieldAmmo.host");

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

function bind(host) {
  globalThis[HOST] = host;
}
function host() {
  const bound = globalThis[HOST];
  if (!bound) throw new Error("reverie-field-ammo is not bound to the server yet");
  return bound;
}
const need = (target) => host().require(target);
function use(name, version) {
  try { return host().use(name, version) || null; } catch (_) { return null; }
}
const warn = (message) => { try { host().log.warn(message); } catch (_) { /* not bound */ } };
const info = (message) => { try { host().log.info(message); } catch (_) { /* not bound */ } };

const itemStore = () => need("services/inventory/itemStore");
const registry = () => need("services/inventory/itemTypeRegistry");
const typeOf = (typeID) => registry().resolveItemByTypeID(toInt(typeID)) || null;
const typeName = (typeID) => (typeOf(typeID) || {}).name || `type ${typeID}`;
const listTypes = () => registry().listItemTypes() || [];
const attributesOf = (typeID) => need("services/fitting/liveFittingState").getTypeDogmaAttributes(toInt(typeID)) || {};
const isFittingFlag = (flagID) => need("services/fitting/liveFittingState").isShipFittingFlag(toInt(flagID));
const findItem = (itemID) => (toInt(itemID) > 0 ? itemStore().findItemById(toInt(itemID)) || null : null);

function sessionInfo(session) {
  return {
    characterID: toInt(session && (session.characterID || session.charid), 0),
    shipID: toInt(session && (session.shipID || session.shipid), 0),
    dockedID: toInt(session && (session.stationid || session.stationID || session.structureid || session.structureID), 0),
  };
}

// Whether the pilot can reach an item to use it up: in a hold of the active ship, or in the
// hangar where the pilot is docked.
function inReach(item, session) {
  const where = sessionInfo(session);
  if (!item || toInt(item.ownerID) !== where.characterID) return false;
  if (where.shipID && toInt(item.locationID) === where.shipID) return !isFittingFlag(item.flagID);
  return Boolean(where.dockedID && toInt(item.locationID) === where.dockedID && toInt(item.flagID) === toInt(itemStore().ITEM_FLAGS.HANGAR));
}

function sync(session, changes) {
  if (!session || !Array.isArray(changes) || !changes.length) return;
  try {
    need("services/chat/commands/commandInventorySync").syncInventoryChangesToSession(session, changes);
  } catch (error) {
    warn(`could not tell the client about ${changes.length} item changes: ${error && error.message}`);
  }
}

// A plain line in the pilot's notifications.
function notify(session, text) {
  if (!session || typeof session.sendNotification !== "function") return;
  try {
    session.sendNotification("OnRemoteMessage", "clientID", ["CustomNotify", { type: "dict", entries: [["notify", text]] }]);
  } catch (_) { /* a bot's session has nobody to tell */ }
}

module.exports = {
  bind, need, use, warn, info, toInt, itemStore, typeOf, typeName, listTypes, attributesOf, isFittingFlag, findItem,
  sessionInfo, inReach, sync, notify,
};
