"use strict";

// The finish of our survey probes.
//
// The probes are group 492 charges, so the game's survey probe runtime
// (services/exploration/probes/surveyProbeRuntime.js) launches them from a Survey Probe Launcher:
// it spends the charge, spawns the probe at the ship, flies it along the ship's heading and tells
// the client's moon scan service about it. That runtime would finish them as moon probes.
// server/index.js replaces its tickScene with tick() here, which finishes the probes of ours
// that are due (surveys.js decides what each recorded), hides them from the game's tick, and
// hands every other probe on to the game as before.

const { tryGame, log, toInt, sessionOf } = require("./game");
const family = require("./family");

const STATE_KEY = Symbol.for("reverie.exploration.probes");
function runtime() {
  if (!globalThis[STATE_KEY]) globalThis[STATE_KEY] = { handled: new Set(), lastError: "" };
  return globalThis[STATE_KEY];
}
const upstream = () => tryGame("services/exploration/probes/surveyProbeRuntime");

function finish(scene, entity, probeState) {
  const rt = runtime();
  const probeID = toInt(probeState.probeID || entity.itemID);
  rt.handled.add(probeID);
  if (rt.handled.size > 500) rt.handled = new Set([...rt.handled].slice(-200));
  const probe = family.probeOf(probeState.typeID || entity.typeID);
  const characterID = toInt(probeState.ownerID || probeState.launcherCharacterID);
  const shipID = toInt(probeState.sourceShipID);
  let shipItem = null;
  try { shipItem = tryGame("services/inventory/itemStore").findItemById(shipID); } catch (_) { shipItem = null; }
  try {
    require("./surveys").survey({ session: sessionOf(characterID), characterID, shipID, shipTypeID: toInt(shipItem && shipItem.typeID),
      systemID: toInt(probeState.solarSystemID || scene.systemID), scene, probe, origin: probeState.origin, heading: probeState.direction });
  } catch (error) {
    log().warn(`[reverie-exploration] survey of probe ${probeID} failed: ${error.stack || error.message}`);
  }
  const game = upstream();
  try { game.notifySurveyProbeRemoval(scene, entity); } catch (_) { /* the client drops it with the ball */ }
  let removed = false;
  try {
    const result = scene.destroyInventoryBackedDynamicEntity(probeID, { suppressSurveyProbeNotification: true });
    removed = Boolean(result && result.success);
  } catch (_) { removed = false; }
  if (!removed) {
    try {
      removed = game.removeSurveyProbe(probeID, probeState.solarSystemID, "survey-complete",
        { sceneDescriptor: scene && scene.sceneDescriptor, suppressSurveyProbeNotification: true });
    } catch (_) { removed = false; }
  }
  if (!removed) log().warn(`[reverie-exploration] probe ${probeID} finished but could not be removed`);
}

// Finishes our probes in this scene that are due. -> the IDs of ours that the game's tick must
// not see this time (finished, but their ball is still there).
function handleScene(scene, nowMs) {
  const rt = runtime();
  const hide = [];
  if (!scene || !(scene.dynamicEntities instanceof Map)) return hide;
  const game = upstream();
  if (!game) return hide;
  for (const [entityID, entity] of [...scene.dynamicEntities]) {
    if (!entity || !family.probeOf(entity.typeID)) continue;
    const probeState = game.getSurveyProbeStateFromSource(entity);
    if (!probeState) continue;
    // A charge the launch did not commit is rolled back by the game's tick.
    if (probeState.chargeConsumed !== true) continue;
    const probeID = toInt(probeState.probeID || entity.itemID);
    if (rt.handled.has(probeID)) { hide.push(entityID); continue; }
    if (!(probeState.completeAtMs > 0) || toInt(nowMs) < probeState.completeAtMs) continue;
    finish(scene, entity, probeState);
    if (scene.dynamicEntities.has(entityID)) hide.push(entityID);
  }
  return hide;
}

// surveyProbeRuntime.tickScene(scene, nowMs)
function tick(original, scene, nowMs = Date.now()) {
  let hide = [];
  try {
    hide = handleScene(scene, nowMs);
  } catch (error) {
    const rt = runtime();
    if (rt.lastError !== error.message) log().warn(`[reverie-exploration] probe tick: ${error.stack || error.message}`);
    rt.lastError = error.message;
  }
  if (!hide.length) return original(scene, nowMs);
  const kept = hide.map((id) => [id, scene.dynamicEntities.get(id)]);
  for (const [id] of kept) scene.dynamicEntities.delete(id);
  try {
    return original(scene, nowMs);
  } finally {
    for (const [id, entity] of kept) if (entity && !scene.dynamicEntities.has(id)) scene.dynamicEntities.set(id, entity);
  }
}

module.exports = { tick, handleScene };
