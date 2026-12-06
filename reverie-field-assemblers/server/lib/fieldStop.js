"use strict";

// How a field module (the assemblers, the centrifuge, the reprocessor) stops itself from its own
// poll. Ported from Scarlet's shipSystems/fieldModuleStop.js.
//
// The client handles a module's OnGodmaShipEffect start and stop in order, but the start spawns
// the button's ring-animation thread, and when the stop is handled before that thread's first
// slice the ring runs for good: the button keeps cycling while the client's effect state is off
// and the server runs nothing. On Tranquility a start and a stop never share a tick, so the
// client never meets this. Here a refusal (no room, nothing loaded) can follow the activation by
// a few milliseconds, which would put both events in one packet. So a stop asked for while the
// start is still in the outgoing queue is put off, and the poll sends it once the start has left
// in its own tick.
//
// The stop is stamped at the current time and finalized directly: the runtime's
// deactivateGenericModule stamps a non-manual immediate stop at the cycle boundary, which also
// sets the reactivation lock up to a whole cycle ahead, and the pilot could not start the module
// again before then.

const game = require("./game");

const PENDING_KEY = "fieldModuleStopPending";
const { toInt } = game;

// Whether this module's activation event is still waiting for the next doPostTick of the
// pilot's scene. Event = ["OnGodmaShipEffect", moduleID, effectID, when, start, active, ...].
function startStillQueued(spot, moduleID) {
  const scene = spot && spot.scene;
  if (!scene || typeof scene.hasQueuedDogmaEvent !== "function") return false;
  const id = toInt(moduleID);
  try {
    return scene.hasQueuedDogmaEvent(spot.session, (event) => Array.isArray(event)
      && event[0] === "OnGodmaShipEffect" && toInt(event[1]) === id && toInt(event[4]) === 1);
  } catch (_) {
    return false;
  }
}

function finalizeNow(spot, moduleID, reason) {
  const { session, scene } = spot;
  const id = toInt(moduleID);
  if (scene && typeof scene.finalizeGenericModuleDeactivation === "function" && typeof scene.getCurrentSimTimeMs === "function") {
    return scene.finalizeGenericModuleDeactivation(session, id, { reason, nowMs: scene.getCurrentSimTimeMs() });
  }
  return game.need("space/runtime").deactivateGenericModule(session, id, { reason, deferUntilCycle: false });
}

// Stops the module now, or marks the effect state so the poll stops it on its next pass when the
// activation has not gone out yet. -> true when the stop was sent, false when it was put off.
function stopModule(spot, moduleID, effectState, reason) {
  if (!spot || !spot.session) return false;
  if (effectState && typeof effectState === "object" && startStillQueued(spot, moduleID)) {
    effectState[PENDING_KEY] = reason || true;
    return false;
  }
  try {
    finalizeNow(spot, moduleID, reason);
  } catch (_) { /* already stopped */ }
  return true;
}

// The poll calls this first for every active effect of its kind: a stop put off earlier goes out
// as soon as the start has left. -> true when a stop is pending or was just sent, so the poll does
// nothing else with this module.
function settlePendingStop(spot, moduleID, effectState, reason) {
  if (!effectState || !effectState[PENDING_KEY]) return false;
  if (stopModule(spot, moduleID, effectState, reason)) delete effectState[PENDING_KEY];
  return true;
}

module.exports = { PENDING_KEY, startStillQueued, stopModule, settlePendingStop };
