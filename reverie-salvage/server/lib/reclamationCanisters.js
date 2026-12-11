"use strict";

// An emptied Reclamation Canister leaves space at once, the way an emptied Cargo Container does.
//
// The game removes an empty jetcan in jettisonRuntime.maybeExpireEmptySpaceContainer, and only a
// plain Cargo Container (type 23) passes its test. A canister is a type of the mod's own, so it
// stayed in space, empty, until its two hours ran out. expireIfEmpty does for a canister what the
// game does for a jetcan: the item leaves the inventory, the pilot's client is told, and the ball
// leaves the scene with the jetcan's own destruction effect.
//
// server/index.js calls it wherever the game calls its own check (a postfix on
// maybeExpireEmptySpaceContainer), and after every move out of a container through the inventory
// broker, which is the path a pilot's looting takes and the one that a live reload reaches.

const { game } = require("./game");

const JETCAN_DESTRUCTION_EFFECT_ID = 3;
const REMOVED_JUNK_LOCATION_ID = 10;
const SPACE_FLAG_ID = 0;

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

const canisterTypeID = () => require("./reclamationMissiles").CANISTER.typeID;

function isCanisterRecord(item) {
  return Boolean(item) && toInt(item.typeID) === canisterTypeID() && toInt(item.flagID) === SPACE_FLAG_ID;
}

function sceneOf(session, systemID, containerID) {
  const spaceRuntime = game("space/runtime");
  const own = session && typeof spaceRuntime.getSceneForSession === "function" ? spaceRuntime.getSceneForSession(session) : null;
  if (own && typeof own.getEntityByID === "function" && own.getEntityByID(containerID)) return own;
  if (typeof spaceRuntime.findSceneContainingDynamicEntity === "function") {
    const holding = spaceRuntime.findSceneContainingDynamicEntity(containerID);
    if (holding) return holding;
  }
  return own;
}

// -> true when the canister was empty and has been removed.
function expireIfEmpty(session, containerID, log = null) {
  const id = toInt(containerID);
  if (id <= 0) return false;
  const itemStore = game("services/inventory/itemStore");
  const container = itemStore.findItemById(id);
  if (!isCanisterRecord(container)) return false;
  if ((itemStore.listContainerItems(null, id, null) || []).length > 0) return false;

  const systemID = toInt(container.locationID);
  const custody = game("services/inventory/itemCustody");
  const removed = custody.transfer({
    items: { itemID: id },
    from: custody.custodyRef.inSpace(toInt(container.ownerID), systemID),
    to: custody.custodyRef.void(),
    reason: custody.CUSTODY_REASON.JETCAN_EMPTY_REMOVE,
    actor: toInt(session && session.characterID) || null,
    idempotencyKey: `reverie-canister-empty-remove:${id}`,
    options: { removeContents: false },
  });
  if (!removed || !removed.success) {
    if (log) log.warn(`[ReclamationCanisters] could not remove empty canister ${id}: ${removed && removed.errorMsg}`);
    return false;
  }

  if (session) {
    try {
      const characterState = game("services/character/characterState");
      for (const change of (removed.data && removed.data.changes) || []) {
        if (!change || change.removed !== true || !change.previousData) continue;
        const gone = { ...change.previousData, locationID: REMOVED_JUNK_LOCATION_ID, flagID: 0, quantity: -1, stacksize: 1, singleton: 1, clientCustomInfo: null };
        characterState.emitItemsChangedForSession(session, gone, change.previousData, { idType: "charid" });
      }
    } catch (error) {
      if (log) log.warn(`[ReclamationCanisters] canister ${id} removed, its pilot not told: ${error && error.message}`);
    }
  }

  if (systemID > 0) {
    const scene = sceneOf(session, systemID, id);
    const descriptor = scene && scene.sceneDescriptor ? scene.sceneDescriptor : systemID;
    game("space/runtime").removeDynamicEntity(descriptor, id, {
      sceneDescriptor: (scene && scene.sceneDescriptor) || undefined,
      terminalDestructionEffectID: JETCAN_DESTRUCTION_EFFECT_ID,
      persistSpaceState: false,
    });
  }
  return true;
}

// Empty canisters already in the loaded scenes, removed in one pass. The mod runs it when it
// loads, so a live reload clears the canisters that were emptied before this rule existed. At a
// server start no scene is loaded yet, and an old empty canister goes when its two hours run out.
// -> how many were removed.
function sweep(log = null) {
  const scenes = game("space/runtime").scenes;
  if (!scenes || typeof scenes.values !== "function") return 0;
  const typeID = canisterTypeID();
  let removed = 0;
  for (const scene of [...scenes.values()]) {
    const entities = scene && scene.dynamicEntities;
    if (!entities || typeof entities.values !== "function") continue;
    for (const entity of [...entities.values()]) {
      if (toInt(entity && entity.typeID) !== typeID) continue;
      try {
        if (expireIfEmpty(null, entity.itemID, log)) removed += 1;
      } catch (error) {
        if (log) log.warn(`[ReclamationCanisters] sweep of canister ${entity.itemID}: ${error && error.message}`);
      }
    }
  }
  return removed;
}

module.exports = { expireIfEmpty, isCanisterRecord, sweep };
