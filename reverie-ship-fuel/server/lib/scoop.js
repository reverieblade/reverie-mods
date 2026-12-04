"use strict";

// Fuel Scoop I (ported from Scarlet's shipSystems/fuelScoop.js). By Dogma it is an ice mining
// laser, so the game's own activation runs first and this adds the scoop's refusals to it. Each
// cycle cuts the module's mining amount of ice off the chunk, which depletes as it would for any
// laser, and keeps a share of the isotopes in that ice: into the fuel bay first, then the cargo
// hold. The rest of the ice is lost.
//
// It needs nothing beyond what the game exports: miningRuntime's activation and cycle (patched in
// server/index.js), its storage snapshot (_testing), the mining state, and the scene's targets.
// Mission and AIR tutorial rocks keep their own custody and are refused.

const catalog = require("../../defs/catalog");
const settings = () => require("./settings");

const CARGO_FLAG = 5;
const ISOTOPE_VOLUME = catalog.gradeOf(1).volume;
const ISOTOPE_IDS = new Set(catalog.ISOTOPES.map((iso) => iso.typeID));

let game = { require: null, log: () => {} };
function bind(next) { game = { ...game, ...next }; }
const need = (target) => game.require(target);

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};
const toNumber = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const isScoopType = (typeID) => toInt(typeID) === catalog.SCOOP.typeID;
const isScoopModule = (moduleItem) => Boolean(moduleItem) && isScoopType(moduleItem.typeID);
const isScoopEffectState = (effectState) => Boolean(effectState) && isScoopType(effectState.typeID);

function share() {
  return Math.min(1, Math.max(0, settings().number("scoopSharePercent", catalog.SCOOP.isotopeShare * 100) / 100));
}

function nameOf(typeID) {
  try {
    const type = need("services/inventory/itemTypeRegistry").resolveItemByTypeID(toInt(typeID));
    return (type && type.name) || catalog.SCOOP.name;
  } catch (_) {
    return catalog.SCOOP.name;
  }
}

function tell(entity, text) {
  const session = entity && entity.session;
  if (!session || typeof session.sendNotification !== "function" || session._playerBotActor === true) return;
  try {
    session.sendNotification("OnRemoteMessage", "clientID", ["CustomNotify", { type: "dict", entries: [["notify", text]] }]);
  } catch (_) { /* no client */ }
}

// What a unit of the chunk's ice holds: { isotopeTypeID, perUnit } or null.
function iceIsotope(mineableState) {
  if (!mineableState || String(mineableState.yieldKind || "") !== "ice") return null;
  let materials = [];
  try { materials = need("services/reprocessing/reprocessingStaticData").getTypeMaterials(toInt(mineableState.yieldTypeID)) || []; } catch (_) { materials = []; }
  const row = materials.find((material) => ISOTOPE_IDS.has(toInt(material.materialTypeID)));
  const perUnit = row ? Math.max(0, toInt(row.quantity)) : 0;
  return perUnit > 0 ? { isotopeTypeID: toInt(row.materialTypeID), perUnit } : null;
}

function ownCustody(targetEntity) {
  if (!targetEntity || targetEntity.dungeonMaterializedMiningRock !== true) return false;
  try { if (need("services/mining/airMiningSettlement").isAirRock(targetEntity)) return true; } catch (_) { /* not there */ }
  try { if (need("services/dungeon/missionMiningSettlement").isMissionRock(targetEntity)) return true; } catch (_) { /* not there */ }
  return false;
}

// Room for isotopes in units: { bay, cargo, total }, or null for a ship with no fuel bay.
function holdRoom(entity) {
  const mining = need("services/mining/miningRuntime");
  const snapshot = mining._testing && typeof mining._testing.getPlayerShipStorageSnapshot === "function"
    ? mining._testing.getPlayerShipStorageSnapshot(entity) : null;
  if (!snapshot || !snapshot.resourceState) return null;
  const bayCapacity = toNumber(need("services/inventory/fuelBayInventory").getFuelBayCapacity(snapshot.resourceState));
  if (!(bayCapacity > 0)) return null;
  const free = (flagID, capacity) => Math.max(0, capacity - toNumber(snapshot.usedByFlag && snapshot.usedByFlag.get(flagID)));
  const units = (m3) => Math.max(0, Math.floor(m3 / ISOTOPE_VOLUME + 1e-6));
  const room = {
    bay: units(free(catalog.FUEL_BAY_FLAG, bayCapacity)),
    cargo: units(free(CARGO_FLAG, toNumber(snapshot.resourceState.cargoCapacity))),
    characterID: toInt(snapshot.characterID),
  };
  room.total = room.bay + room.cargo;
  return room;
}

// After the game's own activation for a scoop: refuse what the scoop cannot work.
// -> a refusal to return instead, or undefined to keep the game's answer.
function checkActivation(scene, entity, options, result) {
  if (!result || result.success !== true) return undefined;
  const targetID = toInt(options && options.targetID);
  const targetEntity = scene.getEntityByID(targetID);
  const mineableState = need("services/mining/miningRuntimeState").getMineableState(scene, targetID);
  const refuse = (errorMsg) => ({ matched: true, success: false, errorMsg });
  if (!mineableState || String(mineableState.yieldKind || "") !== "ice") return refuse("TARGET_INVALID_FOR_MODULE");
  if (!iceIsotope(mineableState)) return refuse("TARGET_INVALID_FOR_MODULE");
  if (ownCustody(targetEntity)) return refuse("TARGET_INVALID_FOR_MODULE");
  const room = holdRoom(entity);
  if (!room) {
    tell(entity, `${nameOf(catalog.SCOOP.typeID)} cannot start because this ship has no fuel bay.`);
    return refuse("UNSUPPORTED_MODULE");
  }
  if (room.total <= 0) {
    tell(entity, `${nameOf(catalog.SCOOP.typeID)} cannot start because the fuel bay and cargo hold are full.`);
    return refuse("UNSUPPORTED_MODULE");
  }
  return undefined;
}

// Units of ice one cycle cuts. The fraction left over is a chance of one more, so a skill bonus of
// +25% gives a second unit one cycle in four.
function unitsCut(amountM3, efficiency, unitVolume, remaining, random = Math.random) {
  const exact = (Math.max(0, amountM3) * efficiency) / Math.max(1e-6, unitVolume);
  let units = Math.floor(exact + 1e-9);
  if (random() < exact - units) units += 1;
  return Math.max(0, Math.min(units, Math.max(0, toInt(remaining))));
}

function grant(entity, characterID, flagID, itemType, quantity) {
  const granted = need("services/inventory/itemStore").grantItemsToCharacterLocation(characterID, toInt(entity.itemID), flagID, [{ itemType, quantity }]);
  if (granted && granted.success && entity.session && entity.session._playerBotActor !== true) {
    const { syncInventoryItemForSession } = need("services/character/characterState");
    for (const change of (granted.data && granted.data.changes) || []) {
      if (change && change.item) syncInventoryItemForSession(entity.session, change.item, change.previousData || {});
    }
  }
  return granted;
}

// One scoop cycle: cut the ice and keep the share of its isotopes.
function executeCycle(scene, entity, effectState, cycleBoundaryMs, options = {}) {
  const efficiency = Math.min(1, Math.max(0, toNumber(options.efficiency, 1)));
  if (!(efficiency > 0)) return { success: false, stopReason: "cycle" };
  const targetID = toInt(effectState.targetID);
  const targetEntity = scene.getEntityByID(targetID);
  const miningState = need("services/mining/miningRuntimeState");
  const mineableState = miningState.getMineableState(scene, targetID);
  if (!targetEntity || !mineableState || !(mineableState.remainingQuantity > 0)) return { success: false, stopReason: "target" };
  const isotope = iceIsotope(mineableState);
  if (!isotope || ownCustody(targetEntity)) return { success: false, stopReason: "target" };
  if (options.skipLockCheck !== true) {
    const { canEntitiesInteractLocally } = need("space/destiny/identity/interactionScope");
    if (!canEntitiesInteractLocally(entity, targetEntity)) return { success: false, stopReason: "target" };
    const targets = typeof scene.getTargetsForEntity === "function" ? scene.getTargetsForEntity(entity) : [];
    if (!targets.includes(targetID)) return { success: false, stopReason: "target" };
  }
  const prepared = options.preparedCycle || null;
  const snapshot = prepared && prepared.snapshot;
  if (snapshot && typeof scene.getEntitySurfaceDistance === "function" &&
      scene.getEntitySurfaceDistance(entity, targetEntity) > toNumber(snapshot.maxRangeMeters) + 1) {
    return { success: false, stopReason: "range" };
  }
  const room = holdRoom(entity);
  if (!room || room.total <= 0) {
    tell(entity, `${nameOf(effectState.typeID)} has stopped because the fuel bay and cargo hold are full.`);
    return { success: false, stopReason: "cargo" };
  }
  const amount = snapshot && toNumber(snapshot.miningAmountM3) > 0 ? toNumber(snapshot.miningAmountM3) : catalog.SCOOP.miningAmountM3;
  const units = unitsCut(amount, efficiency, toNumber(mineableState.unitVolume, 1000) || 1000, mineableState.remainingQuantity, options.random);
  if (units <= 0) return { success: true, data: { targetID, cut: 0, scooped: 0, transferredQuantity: 0, dryCycle: true } };

  const delta = miningState.applyMiningDelta(scene, targetEntity, units, 0, {
    broadcast: true,
    nowMs: cycleBoundaryMs,
    sourceEntity: entity,
    moduleItem: (prepared && prepared.moduleItem) || { typeID: effectState.typeID, itemID: effectState.moduleID },
    quantityAdded: 0,
    amountWasted: 0,
    amountCritBonus: 0,
    hasRewards: false,
  });
  if (!delta || !delta.success) return { success: false, stopReason: "target" };

  const isotopes = Math.floor(units * isotope.perUnit * share() + 1e-6);
  const toBay = Math.min(isotopes, room.bay);
  const toCargo = Math.min(isotopes - toBay, room.cargo);
  const itemType = need("services/inventory/itemTypeRegistry").resolveItemByTypeID(isotope.isotopeTypeID);
  if (toBay > 0) grant(entity, room.characterID, catalog.FUEL_BAY_FLAG, itemType, toBay);
  if (toCargo > 0) grant(entity, room.characterID, CARGO_FLAG, itemType, toCargo);
  const depleted = Boolean(delta.data && delta.data.depleted);
  const full = toBay + toCargo >= room.total;
  if (full) tell(entity, `${nameOf(effectState.typeID)} has stopped because the fuel bay and cargo hold are full.`);
  const result = {
    success: true,
    data: {
      targetID, cut: units, isotopeTypeID: isotope.isotopeTypeID, scooped: toBay + toCargo, toBay, toCargo,
      lost: isotopes - toBay - toCargo, transferredQuantity: 0, depleted,
      stopReason: depleted ? "target" : full ? "cargo" : null,
    },
  };
  lastCycle.at = Date.now();
  lastCycle.shipID = toInt(entity.itemID);
  lastCycle.data = result.data;
  return result;
}

// The last cycle any scoop ran, for the service's report.
const lastCycle = { at: 0, shipID: 0, data: null };

module.exports = {
  bind, isScoopType, isScoopModule, isScoopEffectState, checkActivation, executeCycle, share, lastCycle,
  _testing: { unitsCut, iceIsotope, holdRoom },
};
