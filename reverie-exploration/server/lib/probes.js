"use strict";

// The finish of our survey probes.
//
// The probes are group 492 charges, so the game's survey probe runtime
// (services/exploration/probes/surveyProbeRuntime.js) launches them from a Survey Probe Launcher:
// it spends the charge, spawns the probe at the ship, flies it along the ship's heading and tells
// the client's moon scan service about it. That runtime would finish them as moon probes.
// server/index.js replaces its tickScene with tick() here, which finishes the probes of ours
// that are due (surveys.js decides what each recorded), hides them from the game's tick, and
// hands every other probe on to the game as before. A probe whose pilot has left the system is
// removed without a survey (the user on 2026-12-10: "probes should not return data if you jump
// out of the system"), so its subject can be surveyed again.

const { tryGame, log, toInt, sessionOf, notify } = require("./game");
const family = require("./family");

const STATE_KEY = Symbol.for("reverie.exploration.probes");
function runtime() {
  if (!globalThis[STATE_KEY]) globalThis[STATE_KEY] = { handled: new Set(), lastError: "" };
  const rt = globalThis[STATE_KEY];
  if (!(rt.seen instanceof Map)) rt.seen = new Map(); // probeID -> when a tick last saw it in flight, ms
  if (!rt.totals) rt.totals = { lost: 0 };
  return rt;
}
const upstream = () => tryGame("services/exploration/probes/surveyProbeRuntime");

// A probe reports to the ship that launched it, and only while that ship is in the system. A
// system nobody is in stops ticking, so a tick that comes this long after the last one that saw
// the probe means its pilot was away too.
const AWAY_GAP_MS = 30_000;

const ownerOf = (probeState) => toInt(probeState.ownerID || probeState.launcherCharacterID);

// Whether the pilot has left the probe's system since it was launched.
function leftBehind(scene, probeState, probeID, nowMs) {
  const rt = runtime();
  const last = rt.seen.get(probeID);
  rt.seen.set(probeID, toInt(nowMs));
  if (rt.seen.size > 500) rt.seen = new Map([...rt.seen].slice(-200));
  if (last > 0 && toInt(nowMs) - last > AWAY_GAP_MS) return true;
  const session = sessionOf(ownerOf(probeState));
  if (!session) return false;
  const here = toInt(probeState.solarSystemID || scene.systemID);
  const at = toInt(session.solarsystemid2 || session.solarsystemid);
  return here > 0 && at > 0 && at !== here;
}

function finish(scene, entity, probeState, lost = false) {
  const rt = runtime();
  const probeID = toInt(probeState.probeID || entity.itemID);
  rt.handled.add(probeID);
  rt.seen.delete(probeID);
  if (rt.handled.size > 500) rt.handled = new Set([...rt.handled].slice(-200));
  const probe = family.probeOf(probeState.typeID || entity.typeID);
  const characterID = ownerOf(probeState);
  const shipID = toInt(probeState.sourceShipID);
  const systemID = toInt(probeState.solarSystemID || scene.systemID);
  if (lost) {
    rt.totals.lost += 1;
    notify(sessionOf(characterID), `The ${probe.name} lost its link to your ship when you left ${require("./places").systemName(systemID)}, and the survey it was making was lost with it.`);
  } else {
    let shipItem = null;
    try { shipItem = tryGame("services/inventory/itemStore").findItemById(shipID); } catch (_) { shipItem = null; }
    try {
      require("./surveys").survey({ session: sessionOf(characterID), characterID, shipID, shipTypeID: toInt(shipItem && shipItem.typeID),
        systemID, scene, probe, origin: probeState.origin, heading: probeState.direction });
    } catch (error) {
      log().warn(`[reverie-exploration] survey of probe ${probeID} failed: ${error.stack || error.message}`);
    }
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
    const lost = leftBehind(scene, probeState, probeID, nowMs);
    if (!lost && (!(probeState.completeAtMs > 0) || toInt(nowMs) < probeState.completeAtMs)) continue;
    finish(scene, entity, probeState, lost);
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
