"use strict";

// Reverie Salvage: reclamation warheads at work (reclamationMissiles.js).
//
// server/index.js hands each reclamation missile's hit to begin(). Straight
// after the scene's Evolve pass the warhead reserves its share of the wreck
// (wreckCutting.reserveCapture: the HP, the alloys and the salvage parts it
// will bring back) and starts its work time. A timer every second shows the
// wreck's damage climbing as the warheads on it work, and when a warhead's
// time is up it leaves the haul in a Reclamation Canister beside the wreck for
// the pilot to collect. Nothing goes to the ship (the user's ruling, 2026-12-07),
// and a pilot's warheads on one wreck fill one canister while it is in space.
// When the last warhead on a wreck with no hull left is done, the wreck
// goes (wreckCutting.finishWreck leaves its cargo in a container).
//
// Hot reload: the captures in progress live on globalThis, so a reload of the
// mod keeps them, and the timer requires this file afresh on every tick.
// server/index.js stops the timer in dispose and starts it again in init. A
// server restart loses the captures in progress; their share was reserved on
// the wreck, so it is gone, as a survey probe lost in flight is.

const { number } = require("./game");

const STATE = Symbol.for("reverie.salvage.captures");
const TICK_MS = 1000;

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

function state() {
  if (!globalThis[STATE]) globalThis[STATE] = { captures: [], timer: null, nextID: 1 };
  return globalThis[STATE];
}

const cutting = () => require("./wreckCutting");
const missiles = () => require("./reclamationMissiles");

function log() {
  try {
    return require("./game").game("utils/logger");
  } catch (_) {
    return console;
  }
}

function characterOf(entity) {
  if (!entity) return 0;
  return toInt(entity.session && entity.session.characterID ? entity.session.characterID : entity.characterID ?? entity.pilotCharacterID);
}

// The client's look (client/scripts/salvage.py, "capture look"): every pilot in the system is told
// when a warhead takes hold of a wreck and when it lets go, and a client with the wreck on its grid
// draws the warhead at work. size is the missile class's scale in the Missile Rework's look.
const NOTIFY_EVENT = "OnReverieSalvageCapture";
const CLASS_SIZES = Object.freeze({ rocket: 0.4, light: 0.55, heavyAssault: 0.75, heavy: 1, cruise: 1.3, torpedo: 1.6 });

function announce(scene, body) {
  const sessions = scene && scene.sessions instanceof Map ? [...scene.sessions.values()] : [];
  if (!sessions.length) return 0;
  const text = JSON.stringify(body);
  let sent = 0;
  for (const session of sessions) {
    if (!session || typeof session.sendNotification !== "function") continue;
    try {
      session.sendNotification(NOTIFY_EVENT, "clientID", [text]);
      sent += 1;
    } catch (_) {
      // a session closing as we send
    }
  }
  return sent;
}

function lookOf(capture, chargeKey) {
  const entry = missiles().ALL.find((candidate) => candidate.key === chargeKey) || null;
  const parentKey = entry ? entry.parent || entry.key : "heavy";
  return {
    event: "start", captureID: capture.id, wreckID: capture.wreckID, shipID: capture.shipID,
    seconds: Math.max(0, (capture.endMs - capture.startMs) / 1000),
    size: CLASS_SIZES[parentKey] || 1, style: (entry && entry.style) || "standard",
  };
}

function notify(session, text) {
  if (!session || typeof session.sendNotification !== "function") return;
  session.sendNotification("OnRemoteMessage", "clientID", [
    "CustomNotify", { type: "dict", entries: [["notify", text]] },
  ]);
}

// ---------------------------------------------------------------------------
// The timer.

function ensureTimer() {
  const s = state();
  if (s.timer || !s.captures.length) return;
  s.timer = setInterval(() => {
    try {
      require(__filename).tick();
    } catch (error) {
      log().warn(`[ReclamationCaptures] tick failed: ${error && error.stack ? error.stack : error}`);
    }
  }, TICK_MS);
  if (typeof s.timer.unref === "function") s.timer.unref();
}

function stopTimer() {
  const s = state();
  if (s.timer) clearInterval(s.timer);
  s.timer = null;
}

// ---------------------------------------------------------------------------
// A hit.

// hit: { scene, sourceShipID, characterID, targetID, profile }. Called inside
// the Evolve pass; the work starts straight after it.
function begin(hit) {
  setImmediate(() => {
    try {
      start(hit, Date.now());
    } catch (error) {
      log().warn(`[ReclamationCaptures] capture on wreck ${hit && hit.targetID} failed: ${error && error.stack ? error.stack : error}`);
    }
  });
}

function start(hit, nowMs) {
  const { scene, profile } = hit || {};
  if (!scene || !profile) return null;
  const wreck = scene.getEntityByID(toInt(hit.targetID));
  if (!wreck) return null;
  const attacker = scene.getEntityByID(toInt(hit.sourceShipID));
  const reserved = cutting().reserveCapture(scene, attacker, wreck, profile, scene.getCurrentSimTimeMs(), { characterID: hit.characterID });
  if (!reserved || !reserved.success) return null;
  const s = state();
  const wreckID = toInt(wreck.itemID);
  // A warhead that reaches a wreck with nothing left on it has no work to do. The warheads still
  // at work finish the wreck when they are done; with none at work it goes now.
  if (!(reserved.data.hpBefore - reserved.data.hpAfter > 0) && !(reserved.data.entries || []).length) {
    if (!s.captures.some((capture) => capture.wreckID === wreckID)) {
      const done = cutting().finishWreck(scene, wreck, wreckID, scene.getCurrentSimTimeMs());
      if (!done) log().warn(`[ReclamationCaptures] wreck ${wreckID} has nothing left but could not be removed`);
    }
    return null;
  }
  const seconds =Math.max(0, Number(profile.captureSeconds) || 0) * Math.max(0, number("EVEJS_CAPTURE_TIME", 1));
  const capture = {
    id: s.nextID++,
    scene,
    systemID: toInt(scene.systemID),
    wreckID,
    shipID: toInt(hit.sourceShipID),
    characterID: reserved.data.characterID,
    entries: reserved.data.entries,
    hpChunk: Math.max(0, reserved.data.hpBefore - reserved.data.hpAfter),
    position: { ...(wreck.position || {}) },
    radius: Number(wreck.radius) || 0,
    startMs: nowMs,
    endMs: nowMs + seconds * 1000,
  };
  s.captures.push(capture);
  ensureTimer();
  try {
    announce(scene, lookOf(capture, profile.charge));
  } catch (_) {
    // the look is only a look
  }
  return capture;
}

// A wreck whose hull is all reserved while warheads are still working it. The launcher's gate
// (server/index.js) takes no more warheads for it, so a launcher on repeat stops and the wreck
// goes when the last warhead is done.
function usedUp(wreck) {
  const wreckID = toInt(wreck && wreck.itemID);
  if (wreckID <= 0 || !state().captures.some((capture) => capture.wreckID === wreckID)) return false;
  const wreckState = cutting().captureWreckState(wreck);
  return Boolean(wreckState) && wreckState.hpLeft <= 1e-6;
}

// ---------------------------------------------------------------------------
// Every second.

function progressOf(capture, nowMs) {
  const span = capture.endMs - capture.startMs;
  return span > 0 ? Math.max(0, Math.min(1, (nowMs - capture.startMs) / span)) : 1;
}

function wreckKey(capture) {
  return `${capture.systemID}:${capture.wreckID}`;
}

function tick(nowMs = Date.now()) {
  const s = state();
  const finished = s.captures.filter((capture) => nowMs >= capture.endMs);
  s.captures = s.captures.filter((capture) => nowMs < capture.endMs);

  // Each wreck still being worked shows the HP its warheads have not worked through yet.
  const touched = new Map();
  for (const capture of [...s.captures, ...finished]) {
    if (!touched.has(wreckKey(capture))) touched.set(wreckKey(capture), { scene: capture.scene, wreckID: capture.wreckID, working: [] });
    if (nowMs < capture.endMs) touched.get(wreckKey(capture)).working.push(capture);
  }

  const reports = new Map();
  for (const capture of finished) {
    const report = deliver(capture, nowMs);
    if (!report || !report.session) continue;
    const key = toInt(report.characterID) || report.session;
    const sum = reports.get(key) || { session: report.session, warheads: 0, left: 0 };
    sum.warheads += 1;
    sum.left += report.left;
    reports.set(key, sum);
  }
  for (const sum of reports.values()) notify(sum.session, deliveryText(sum));

  for (const touchedWreck of touched.values()) {
    try {
      showWreck(touchedWreck, nowMs);
    } catch (error) {
      log().warn(`[ReclamationCaptures] wreck ${touchedWreck.wreckID}: ${error && error.stack ? error.stack : error}`);
    }
  }

  if (!s.captures.length) stopTimer();
  return { finished: finished.length, working: s.captures.length };
}

// A wreck the warheads touched: its damage while they work, and gone once the
// last of them is done with a wreck that has no hull left.
function showWreck({ scene, wreckID, working }, nowMs) {
  const entity = scene.getEntityByID(wreckID);
  if (!entity) return;
  const wreckState = cutting().captureWreckState(entity);
  if (!wreckState || !(wreckState.hpMax > 0)) {
    if (!working.length) log().warn(`[ReclamationCaptures] wreck ${wreckID} could not be read after its warheads finished, so it was left in space`);
    return;
  }
  if (!working.length && wreckState.hpLeft <= 1e-6) {
    const done = cutting().finishWreck(scene, entity, wreckID, scene.getCurrentSimTimeMs());
    if (!done) log().warn(`[ReclamationCaptures] wreck ${wreckID} was worked to nothing but could not be removed`);
    return;
  }
  const unworked = working.reduce((sum, capture) => sum + capture.hpChunk * (1 - progressOf(capture, nowMs)), 0);
  const damage = Math.max(0, Math.min(1, 1 - (wreckState.hpLeft + unworked) / wreckState.hpMax));
  const shown = Number(entity.conditionState && entity.conditionState.damage) || 0;
  if (Math.abs(damage - shown) > 0.002) cutting().broadcastDamage(scene, entity, damage);
}

// ---------------------------------------------------------------------------
// The haul.

function units(entries) {
  return (entries || []).reduce((sum, entry) => sum + Math.max(0, toInt(entry.quantity)), 0);
}

// The canister a pilot's warheads already left beside this wreck, while it is still in space.
function canisterKey(capture) {
  return `${wreckKey(capture)}:${capture.characterID}`;
}

function standingCanister(capture) {
  const s = state();
  if (!s.canisters) s.canisters = {};
  const containerID = toInt(s.canisters[canisterKey(capture)]);
  if (!containerID) return 0;
  if (capture.scene.getEntityByID(containerID)) return containerID;
  delete s.canisters[canisterKey(capture)];
  return 0;
}

// The haul never goes to the ship. It is left in a Reclamation Canister beside the wreck for the
// pilot to collect, and every warhead a pilot puts into one wreck fills the same canister while
// that canister is still in space.
function intoCanister(capture, entries) {
  const scene = capture.scene;
  const standing = standingCanister(capture);
  if (standing) {
    const itemStore = require("./game").game("services/inventory/itemStore");
    const granted = itemStore.grantItemsToCharacterLocation(capture.characterID, standing, itemStore.ITEM_FLAGS.HANGAR, entries);
    if (granted && granted.success) return standing;
  }
  const wreck = scene.getEntityByID(capture.wreckID);
  const where = wreck || { position: capture.position, radius: capture.radius };
  const record = { wreckID: capture.wreckID, systemID: capture.systemID, position: capture.position };
  const containerID = cutting().spawnSalvageContainer(scene, where, record, entries, capture.characterID, scene.getCurrentSimTimeMs(),
    { typeID: missiles().CANISTER.typeID });
  if (containerID) state().canisters[canisterKey(capture)] = containerID;
  return containerID;
}

function deliver(capture, nowMs) {
  const scene = capture.scene;
  const ship = scene.getEntityByID(capture.shipID);
  const shipHere = Boolean(ship) && characterOf(ship) === capture.characterID;
  let left = capture.entries || [];
  if (left.length) {
    let containerID = 0;
    try {
      containerID = intoCanister(capture, left);
    } catch (error) {
      log().warn(`[ReclamationCaptures] canister for wreck ${capture.wreckID}: ${error && error.stack ? error.stack : error}`);
    }
    if (!containerID) {
      log().warn(`[ReclamationCaptures] ${units(left)} units from wreck ${capture.wreckID} were lost: no canister`);
      left = [];
    }
  }
  try {
    announce(scene, { event: "end", captureID: capture.id, wreckID: capture.wreckID, shipID: capture.shipID });
  } catch (_) {
    // the look is only a look
  }
  return {
    characterID: capture.characterID,
    session: shipHere ? ship.session || null : null,
    left: units(left),
  };
}

function deliveryText(sum) {
  const warhead = sum.warheads > 1 ? "Your reclamation warheads" : "Your reclamation warhead";
  if (sum.left <= 0) return `${warhead} found nothing on the wreck that could be recovered.`;
  return `${warhead} left ${sum.left} units of salvage in a Reclamation Canister beside the wreck.`;
}

function pending() {
  return state().captures.map(({ scene, ...rest }) => ({ ...rest }));
}

module.exports = { begin, start, tick, usedUp, ensureTimer, stopTimer, pending, _testing: { deliveryText, progressOf, state, lookOf, announce, NOTIFY_EVENT } };
