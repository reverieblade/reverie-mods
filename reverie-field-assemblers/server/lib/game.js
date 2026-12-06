"use strict";

// The game as the mod's server half sees it: the modules it looks up (always where they are used,
// so a hot reload of either side reaches the other), sessions, notices to the pilot, inventory
// sync, and a can beside the ship for what fits nowhere else. server/index.js binds the host at
// init; tests bind a fake one.

const HOST = Symbol.for("reverie.fieldAssemblers.host");

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString("en-US");

function bind(host) {
  globalThis[HOST] = host;
}
function host() {
  const bound = globalThis[HOST];
  if (!bound) throw new Error("reverie-field-assemblers is not bound to the server yet");
  return bound;
}
const need = (target) => host().require(target);
function use(name, version) {
  try {
    const bound = globalThis[HOST];
    return bound && typeof bound.use === "function" ? bound.use(name, version) || null : null;
  } catch (_) {
    return null;
  }
}
function warn(message) {
  try { host().log.warn(message); } catch (_) { /* no log */ }
}
function info(message) {
  try { host().log.info(message); } catch (_) { /* no log */ }
}

const itemStore = () => need("services/inventory/itemStore");
const typeRegistry = () => need("services/inventory/itemTypeRegistry");

function typeOf(typeID) {
  try { return typeRegistry().resolveItemByTypeID(toInt(typeID)) || null; } catch (_) { return null; }
}
const typeName = (typeID) => (typeOf(typeID) || {}).name || `type ${typeID}`;
const unitVolume = (typeID) => Math.max(0, Number((typeOf(typeID) || {}).volume) || 0);
const quantityOf = (item) => (toInt(item && item.singleton) > 0 ? 1 : Math.max(0, toInt(item && item.stacksize, 0), toInt(item && item.quantity, 0)));
const findItem = (itemID) => {
  try { return itemStore().findItemById(toInt(itemID)) || null; } catch (_) { return null; }
};

// "a", "a and b", "a, b and c".
function joinList(words) {
  const list = (words || []).filter(Boolean).map(String);
  return list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : (list[0] || "");
}

function duration(ms) {
  const unit =(n, name) => `${n} ${name}${n === 1 ? "" : "s"}`;
  const s = Math.max(1, Math.round(Number(ms) / 1000));
  if (s < 60) return unit(s, "second");
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${unit(m, "minute")} ${unit(s % 60, "second")}` : unit(m, "minute");
  const h = Math.floor(m / 60);
  return m % 60 ? `${unit(h, "hour")} ${unit(m % 60, "minute")}` : unit(h, "hour");
}

// ---------------------------------------------------------------------------- sessions

function sessionOf(characterID) {
  const id = toInt(characterID);
  if (id <= 0) return null;
  try {
    const registry = need("services/chat/sessionRegistry");
    if (typeof registry.findSessionByCharacterID === "function") return registry.findSessionByCharacterID(id) || null;
    return (registry.getSessions() || []).find((session) => session && toInt(session.characterID) === id) || null;
  } catch (_) {
    return null;
  }
}
const characterOf = (session) => toInt(session && (session.characterID || session.charid));
const shipOfSession = (session) => toInt(session && (session.shipID || session.shipid));
const isDocked = (session) => toInt(session && (session.stationid || session.stationID || session.structureid || session.structureID), 0) > 0;

// The pilot's ship in space: { session, scene, entity }, or null.
function inSpace(session, shipID) {
  if (!session || shipOfSession(session) !== toInt(shipID)) return null;
  const systemID = toInt(session.solarsystemid2 || session.solarsystemid, 0);
  let scene = null;
  try { scene = need("space/runtime").scenes.get(systemID) || null; } catch (_) { scene = null; }
  const entity = scene && typeof scene.getEntityByID === "function" ? scene.getEntityByID(toInt(shipID)) : null;
  return entity ? { session, scene, entity } : null;
}
function effectStateOf(spot, moduleID) {
  const effects = spot && spot.entity && spot.entity.activeModuleEffects;
  return effects instanceof Map ? effects.get(toInt(moduleID)) || null : null;
}

// Warp start stops every running effect whose record is not warp-safe, and it reads the effect
// state's own copy of the record first (moduleEffectShutdown.js, shipCloak.js), so a field module
// keeps running through warp once that copy says so. The copy is replaced, never changed in place,
// in case a build shares it with the dogma table.
function keepThroughWarp(effectState) {
  if (!effectState || typeof effectState !== "object") return;
  const record = effectState.effectRecord;
  if (record && typeof record === "object") {
    if (record.isWarpSafe !== true) effectState.effectRecord = { ...record, isWarpSafe: true };
  } else {
    effectState.isWarpSafe = true;
  }
}

// A notice in the corner of the pilot's screen. Bots have no screen.
function tell(session, text) {
  if (!session || typeof session.sendNotification !== "function" || session._playerBotActor === true) return;
  try {
    session.sendNotification("OnRemoteMessage", "clientID", ["CustomNotify", { type: "dict", entries: [["notify", text]] }]);
  } catch (_) { /* no client */ }
}

const changesOf = (result) => (result && result.data && Array.isArray(result.data.changes) ? result.data.changes : []);
function sync(session, changes) {
  if (!session || !Array.isArray(changes) || !changes.length) return;
  try { need("services/chat/commands/commandInventorySync").syncInventoryChangesToSession(session, changes); } catch (_) { /* best effort */ }
}

// Fitting flags: low, mid and high slots, rigs, subsystems.
function isFittedFlag(flagID) {
  const flag = toInt(flagID);
  return (flag >= 11 && flag <= 34) || (flag >= 92 && flag <= 99) || (flag >= 125 && flag <= 132);
}

// ---------------------------------------------------------------------------- a can beside the ship

// Puts entries ([{ typeID, quantity }]) in a new cargo container beside the ship. -> its itemID or 0.
function dropCan(spot, characterID, entries) {
  if (!spot || !spot.scene || !spot.entity) return 0;
  const list = (entries || []).filter((entry) => entry && toInt(entry.quantity) > 0);
  if (!list.length) return 0;
  const { scene, entity } = spot;
  const store = itemStore();
  let containerType = null;
  try {
    const lookup = typeRegistry().resolveItemByName("Cargo Container");
    containerType = lookup && lookup.success ? lookup.match : null;
  } catch (_) { containerType = null; }
  if (!containerType) return 0;
  const radius = Math.max(50, Number(entity.radius) || 50);
  const base = entity.position || { x: 0, y: 0, z: 0 };
  const position = { x: Number(base.x) + radius + 250, y: Number(base.y), z: Number(base.z) };
  const now = scene.getCurrentSimTimeMs();
  let scope = {};
  try { scope = need("space/destiny/identity/interactionScope").buildChildEntityScopeMetadata(entity) || {}; } catch (_) { scope = {}; }
  let lifetime = 2 * 60 * 60 * 1000;
  try { lifetime = need("services/inventory/spaceDebrisState").getSpaceDebrisLifetimeMs(); } catch (_) { /* default */ }
  const created = store.createSpaceItemForOwner(characterID, toInt(scene.systemID), containerType, {
    ...scope, position, velocity: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 }, targetPoint: { ...position },
    mode: "STOP", speedFraction: 0, createdAtMs: now, expiresAtMs: now + lifetime, launcherID: toInt(entity.itemID),
  });
  if (!created || !created.success || !created.data) return 0;
  const containerID = toInt(created.data.itemID);
  const granted = store.grantItemsToCharacterLocation(characterID, containerID, store.ITEM_FLAGS.HANGAR,
    list.map((entry) => ({ itemType: typeOf(entry.typeID) || toInt(entry.typeID), quantity: toInt(entry.quantity) })));
  if (!granted || !granted.success) {
    try { store.removeInventoryItem(containerID, { removeContents: true }); } catch (_) { /* best effort */ }
    return 0;
  }
  let spawned = null;
  try {
    spawned = need("space/runtime").spawnDynamicInventoryEntity(scene.sceneDescriptor || scene.systemID, containerID, {
      sceneDescriptor: scene.sceneDescriptor || undefined, broadcast: true, broadcastOptions: { freshAcquire: true },
    });
  } catch (_) { spawned = null; }
  if (!spawned || !spawned.success) {
    try { store.removeInventoryItem(containerID, { removeContents: true }); } catch (_) { /* best effort */ }
    return 0;
  }
  return containerID;
}

module.exports = {
  toInt, fmt, bind, need, use, warn, info, itemStore, typeRegistry, typeOf, typeName, unitVolume, quantityOf, findItem,
  duration, joinList, sessionOf, characterOf, shipOfSession, isDocked, inSpace, effectStateOf, keepThroughWarp, tell, changesOf, sync,
  isFittedFlag, dropCan,
};
