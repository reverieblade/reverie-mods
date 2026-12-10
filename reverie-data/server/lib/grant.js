"use strict";

// Puts data a module or a mission makes aboard a ship (the data service's grant). Data Storage
// takes what it has room for, through Holds and Bays, and the rest is written onto data chips
// carried in the cargo hold. What fits nowhere comes back in `left` for the caller.

const { game, log, toInt } = require("./game");
const rules = require("./rules");

function sessionOf(characterID, given) {
  if (given) return given;
  try {
    const sessions = game("services/chat/sessionRegistry");
    return typeof sessions.findSessionByCharacterID === "function" ? sessions.findSessionByCharacterID(toInt(characterID)) || null : null;
  } catch (_) {
    return null;
  }
}

function sync(session, changes) {
  if (!session) return;
  try {
    const character = game("services/character/characterState");
    for (const change of Array.isArray(changes) ? changes : []) {
      if (!change || !change.item) continue;
      character.syncInventoryItemForSession(session, change.item,
        change.previousData || change.previousState || { locationID: 0, flagID: change.item.flagID }, { emitCfgLocation: true });
    }
  } catch (error) {
    log().warn(`[reverie-data] chip contents not sent to the client: ${error.message}`);
  }
}

// -> { stored, onChips, left }: units placed in all, units of those on chips, units left over.
function grant(holds, ship, typeID, units, options = {}) {
  const store = game("services/inventory/itemStore");
  const shipItem = ship && typeof ship === "object" ? ship : store.findItemById(toInt(ship));
  const type = rules.typeOf(toInt(typeID));
  const want = Math.max(0, toInt(units));
  if (!holds || !shipItem || !type || want <= 0) return { stored: 0, onChips: 0, left: want };
  const placed = holds.grant(shipItem, [{ typeID: toInt(type.typeID), quantity: want }], options);
  let stored = (placed.placed || []).reduce((sum, row) => sum + toInt(row.quantity), 0);
  let onChips = 0;
  const each = Math.max(0, Number(type.volume) || 0);
  if (stored < want && each > 0) {
    const ownerID = toInt(shipItem.ownerID);
    const session = sessionOf(options.characterID || ownerID, options.session);
    for (const entry of rules.chipsWithRoom(shipItem.itemID)) {
      const fits = Math.min(want - stored, Math.floor((entry.room + 1e-6) / each));
      if (fits <= 0) continue;
      const result = store.grantItemToCharacterLocation(ownerID, toInt(entry.chip.itemID), rules.CHIP_CONTENTS_FLAG, type, fits);
      if (!result || result.success !== true) {
        log().warn(`[reverie-data] could not write ${fits} of ${type.typeID} onto chip ${entry.chip.itemID}: ${(result && result.errorMsg) || "unknown"}`);
        continue;
      }
      sync(session, result.data && result.data.changes);
      stored += fits;
      onChips += fits;
      if (stored >= want) break;
    }
  }
  return { stored, onChips, left: want - stored };
}

module.exports = { grant };
