"use strict";

// The Expedition Survey Probe Launcher also fires Core Scanner Probes.
//
// The game activates a Survey Probe Launcher (group 1226) through two steps of its own
// (services/dogma/dogmaService/moduleOperation.js): it resolves a survey launch before the module
// cycles and launches the survey probe after. server/index.js replaces both, and here they hand a
// launcher of ours that holds Core Scanner Probes to the game's scanner probe launch instead.
// That launch refuses any module outside the scan probe launcher group, so the third replacement
// lets a launcher of ours past that one refusal.
//
// Loading is refused in two cases (a prefix on Handle_LoadAmmo, which tells the pilot why):
//   combat scanner probes, which are scanner probes too but need an Expanded Probe Launcher;
//   survey probes while scanner probes from this launcher are still out, since the game recovers
//   scanner probes into the launcher they came from.

const { game, tryGame, toInt, notify, log } = require("./game");
const family = require("./family");

const store = () => game("services/inventory/itemStore");
const fitting = () => game("services/fitting/liveFittingState");

function typeOf(typeID) {
  try { return game("services/inventory/itemTypeRegistry").resolveItemByTypeID(toInt(typeID)) || null; } catch (_) { return null; }
}
const isOurLauncher = (moduleItem) => Boolean(moduleItem && family.launcherOf(moduleItem.typeID));
function isScannerProbe(typeID) {
  const type = typeOf(typeID);
  return Boolean(type) && toInt(type.groupID) === family.GROUP.scannerProbe;
}
function isCoreScannerProbe(typeID) {
  const type = typeOf(typeID);
  return Boolean(type) && toInt(type.groupID) === family.GROUP.scannerProbe && Number(type.volume) <= family.CORE_SCANNER_PROBE_MAX_VOLUME + 1e-9;
}

function loadedCharge(moduleItem) {
  try { return fitting().getLoadedChargeByFlag(toInt(moduleItem.ownerID), toInt(moduleItem.locationID), toInt(moduleItem.flagID)) || null; } catch (_) { return null; }
}

// Whether this is a launcher of ours with Core Scanner Probes loaded.
function holdsScannerProbes(moduleID) {
  let moduleItem = null;
  try { moduleItem = store().findItemById(toInt(moduleID)); } catch (_) { moduleItem = null; }
  if (!isOurLauncher(moduleItem)) return false;
  const charge = loadedCharge(moduleItem);
  return Boolean(charge) && isCoreScannerProbe(charge.typeID);
}

// _resolveValidatedSurveyProbeLaunchContext(session, moduleID)
function resolveContext(dogma, original, session, moduleID) {
  if (!holdsScannerProbes(moduleID)) return original(session, moduleID);
  const inner = dogma._resolveValidatedProbeLaunchContext(session, moduleID, 1, { launchToCapacity: true });
  return { reverieScannerLaunch: true, inner, moduleItem: inner && inner.moduleItem };
}

// _launchSurveyProbeFromContext(session, context)
function launchFromContext(dogma, original, session, context) {
  if (!context || context.reverieScannerLaunch !== true) return original(session, context);
  return dogma._launchProbesFromContext(session, context.inner);
}

// _throwProbeLaunchUserError(code, moduleItem): the scanner launch's group check, which a
// launcher of ours passes.
function throwProbeLaunchError(original, code, moduleItem) {
  if (String(code || "").trim() === "INVALID_LAUNCHER" && isOurLauncher(moduleItem)) return undefined;
  return original(code, moduleItem);
}

// Whether scanner probes launched from this module are still out in the pilot's system.
function scannerProbesOut(session, moduleItem) {
  try {
    const state = tryGame("services/exploration/probes/probeRuntimeState");
    if (!state || typeof state.getReconnectableCharacterProbes !== "function") return false;
    const characterID = toInt(session && (session.characterID || session.charid));
    const systemID = toInt(session && (session.solarsystemid2 || session.solarsystemid));
    if (!(characterID > 0) || !(systemID > 0)) return false;
    const shipID = toInt(moduleItem.locationID);
    return (state.getReconnectableCharacterProbes(characterID, systemID) || []).some((probe) => probe &&
      toInt(probe.launcherFlagID) === toInt(moduleItem.flagID) && toInt(probe.launchShipID || probe.shipID) === shipID);
  } catch (error) {
    log().warn(`[reverie-exploration] could not read the scanner probes in space: ${error.message}`);
    return false;
  }
}

// Every whole number inside a marshalled argument.
function numbersIn(value, out = []) {
  if (value == null) return out;
  if (typeof value === "number" || typeof value === "bigint") { out.push(toInt(Number(value))); return out; }
  if (Array.isArray(value)) { for (const entry of value) numbersIn(entry, out); return out; }
  if (typeof value === "object") {
    for (const key of ["items", "value", "entries"]) if (value[key] !== undefined) numbersIn(value[key], out);
  }
  return out;
}

const nameOf = (moduleItem) => (typeOf(moduleItem.typeID) || {}).name || "The launcher";

// Before Handle_LoadAmmo(args, session). -> the refusal's words, or null to let the load go on.
function refusalFor(args, session, unwrap) {
  const open = typeof unwrap === "function" ? unwrap : (value) => value;
  const moduleIDs = numbersIn(open(Array.isArray(args) ? args[1] : null)).filter((id) => id > 0);
  const chargeIDs = numbersIn(open(Array.isArray(args) ? args[2] : null)).filter((id) => id > 0);
  if (!moduleIDs.length || !chargeIDs.length) return null;
  const modules = moduleIDs.map((id) => { try { return store().findItemById(id); } catch (_) { return null; } }).filter(isOurLauncher);
  if (!modules.length) return null;
  const chargeTypes = chargeIDs.map((id) => { try { return store().findItemById(id); } catch (_) { return null; } })
    .filter((item) => item && toInt(item.categoryID) === 8).map((item) => toInt(item.typeID));
  if (!chargeTypes.length) return null;
  const moduleItem = modules[0];
  if (chargeTypes.some((typeID) => isScannerProbe(typeID) && !isCoreScannerProbe(typeID))) {
    return `${nameOf(moduleItem)} can launch Core Scanner Probes, but combat scanner probes need an Expanded Probe Launcher.`;
  }
  if (chargeTypes.some((typeID) => family.probeOf(typeID) || !isScannerProbe(typeID)) && scannerProbesOut(session, moduleItem)) {
    return `Your scanner probes are still out. Recover them into ${nameOf(moduleItem)} before loading survey probes.`;
  }
  return null;
}

function refuseLoad(args, session, unwrap) {
  const text = refusalFor(args, session, unwrap);
  if (text) notify(session, text);
  return Boolean(text);
}

module.exports = { resolveContext, launchFromContext, throwProbeLaunchError, refuseLoad, refusalFor, holdsScannerProbes, isCoreScannerProbe, isOurLauncher, numbersIn };
