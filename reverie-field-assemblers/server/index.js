"use strict";

// Reverie's Field Assemblers and Deployables, server side (doc/REVERIE_FIELD_ASSEMBLERS.md,
// README.md).
//
//   assemblers  the dogma service's LoadAmmo, UnloadAmmo, Activate and Deactivate hand a call that
//               names a field assembler to lib/assembler.js, which parks the blueprint in the ship
//               under flag 152 and builds from the ship's holds while the module runs
//   processing  the Ice Centrifuge and the Field Reprocessor (lib/processing.js)
//   warp        the three module groups may start and keep running in warp, as in Scarlet
//               (shipSystems/fieldModuleWarp.js there)
//   maintenance a loaded blueprint belongs to the ship's fit, so a ship carrying one may still go
//               into a maintenance bay
//   refinery    the Mobile Field Refinery is a Mobile Depot type, so the game's depot runtime does
//               its launching, activation, reinforcement and scooping, and a timer here refines
//   window      ReverieDeployablesRefinery, ReverieDeployablesRefineryRun and
//               ReverieFieldAssemblersState on dynamicItemService answer the login scripts
//
// In a Scarlet tree, which has its own assemblers and processing modules in
// services/shipSystems, those parts stay idle and only the refinery runs.
//
// Hot reload: `node mods/reverie-core/cli.js reload reverie-field-assemblers`. The loaded
// blueprints, the jobs and batches under way and the refinery record are on disk under
// _local/reverie-field-assemblers/ and shared through globalThis, and the timers are replaced.
// Settings are read by mtime, so an edit to preferences.json or server/defaults.json applies at the
// next tick.

const fs = require("fs");
const path = require("path");

const lib = (name) => require(`./lib/${name}`);
const catalog = require("../defs/catalog");

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

const REFINERY_TIMER = Symbol.for("reverie.fieldAssemblers.refineryTimer");
const FIELD_TIMER = Symbol.for("reverie.fieldAssemblers.fieldTimer");
const INSTALLED = Symbol.for("reverie.fieldAssemblers.calls");
const LENT = Symbol.for("reverie.fieldAssemblers.lentWarpSafe");
const STOPPING = Symbol.for("reverie.fieldAssemblers.serverStopping");
const SHUTDOWN_WATCH = Symbol.for("reverie.fieldAssemblers.shutdownWatch");
const SHUTDOWN_SIGNALS = Object.freeze(["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]);
const FIELD_POLL_MS = 500;
const WARP_SAFE = new Set(catalog.WARP_SAFE_GROUPS);
const SWITCHED_OFF = "Field assemblers and deployables are switched off on this server.";

const enabled = () => lib("settings").current().enabled !== false;

// Scarlet's own build of these modules (services/shipSystems/fieldAssembler.js and
// fieldCentrifuge.js) runs them itself.
function scarletBuild(api) {
  return Object.values(catalog.SCARLET_FILES).some((rel) => fs.existsSync(path.join(api.paths.srcRoot, ...rel.split("/"))));
}

// ---------------------------------------------------------------------------- calls for the client

let unwrap = (value) => value;
const arg = (args, index) => unwrap(Array.isArray(args) ? args[index] : undefined);
const characterOf = (session) => toInt(session && (session.characterID || session.charid));
const CALLS = Object.freeze({
  Handle_ReverieDeployablesRefinery: { lib: "refinery", fn: (r, args, session) => r.view(arg(args, 0), characterOf(session)) },
  Handle_ReverieDeployablesRefineryRun: { lib: "refinery", fn: (r, args, session) => r.setRunning(arg(args, 0), characterOf(session), Boolean(toInt(arg(args, 1)))) },
  Handle_ReverieFieldAssemblersState: { lib: "assembler", fn: (a, args, session) => a.view(toInt(arg(args, 0)) || toInt(session && (session.shipID || session.shipid)), characterOf(session)) },
});

function installCalls(api) {
  const ServiceClass = api.require("services/dogma/dynamicItemService");
  try { unwrap = api.require("services/_shared/serviceHelpers").unwrapMarshalValue; } catch (_) { unwrap = (value) => value; }
  for (const [name, call] of Object.entries(CALLS)) {
    ServiceClass.prototype[name] = function reverieFieldAssemblersCall(args, session) {
      if (!enabled()) return JSON.stringify({ ok: false, message: SWITCHED_OFF });
      const target = lib(call.lib);
      try {
        return JSON.stringify({ ok: true, ...call.fn(target, args, session) });
      } catch (error) {
        if (target.Refusal && error instanceof target.Refusal) return JSON.stringify({ ok: false, message: error.message });
        api.log.error(`${name} failed: ${error && error.stack || error}`);
        return JSON.stringify({ ok: false, message: "The server did not answer." });
      }
    };
  }
  globalThis[INSTALLED] = ServiceClass;
}

function removeCalls() {
  const ServiceClass = globalThis[INSTALLED];
  if (!ServiceClass) return;
  for (const name of Object.keys(CALLS)) delete ServiceClass.prototype[name];
  globalThis[INSTALLED] = null;
}

// ---------------------------------------------------------------------------- patches

const MODULE_OPERATION = "services/dogma/dogmaService/moduleOperation";

function patchDogma(api) {
  // Each replacement looks the runtime up at call time, so a reload of lib/assembler.js reaches it.
  api.replace(MODULE_OPERATION, "Handle_LoadAmmo", function loadAmmo(original, args, session, ...rest) {
    if (enabled() && lib("assembler").handleLoad(this, args, session)) return null;
    return original(args, session, ...rest);
  });
  api.replace(MODULE_OPERATION, "Handle_UnloadAmmo", function unloadAmmo(original, args, session, ...rest) {
    if (enabled() && lib("assembler").handleUnload(this, args, session)) return null;
    return original(args, session, ...rest);
  });
  api.replace(MODULE_OPERATION, "Handle_Activate", function activate(original, args, session, ...rest) {
    if (!enabled()) return original(args, session, ...rest);
    return lib("assembler").activate(this, original, args, session, rest);
  });
  api.patch(MODULE_OPERATION, "Handle_Deactivate", {
    prefix(ctx, args) {
      lib("assembler").markStopRequested(ctx.thisArg, args[0]);
    },
  });
}

const groupOfModule = (moduleItem) => toInt(moduleItem && moduleItem.groupID);

// The game stops a module at warp start, and refuses one in warp, unless its effect record says
// isWarpSafe (space/runtime/shipCloak.js). Patching shipCloak's own checks does not reach the
// warp-start shutdown, which takes them before the patch lands (a circular require), so the flag
// goes on the record. That record comes from the shared dogma table: for the length of a field
// module's activation the records it can use are lent the flag, and the effect state keeps its own
// copy (scene/modules.js). The field poll marks that copy again on every module already running
// (game.keepThroughWarp), which covers modules started before a reload.
function lendWarpSafe(api, moduleItem, effectName) {
  const resolver = api.require("space/runtime/moduleActivationEffectRecord");
  const typeID = toInt(moduleItem && moduleItem.typeID);
  const records = [resolver.resolveDefaultActivationEffect(typeID)];
  if (effectName) records.push(resolver.resolveEffectByName(typeID, String(effectName)));
  const lent = globalThis[LENT] || (globalThis[LENT] = new Map());
  for (const record of records) {
    if (!record || typeof record !== "object" || record.isWarpSafe === true || lent.has(record)) continue;
    lent.set(record, Object.prototype.hasOwnProperty.call(record, "isWarpSafe") ? { had: true, value: record.isWarpSafe } : { had: false });
    record.isWarpSafe = true;
  }
}

function returnWarpSafe() {
  const lent = globalThis[LENT];
  if (!lent || lent.size === 0) return;
  for (const [record, before] of lent) {
    if (before.had) record.isWarpSafe = before.value;
    else delete record.isWarpSafe;
  }
  lent.clear();
}

function patchWarp(api) {
  api.patch("space/runtime/scene/modules", "activateGenericModule", {
    prefix(ctx, args) {
      returnWarpSafe();
      if (WARP_SAFE.has(groupOfModule(args[1]))) lendWarpSafe(api, args[1], args[2]);
    },
    postfix() {
      returnWarpSafe();
    },
  });
}

// A blueprint loaded into a field assembler sits in the ship under flag 152 and is part of its
// fit, so it never keeps the ship out of a maintenance bay.
function patchMaintenanceBay(api) {
  api.patch("services/inventory/shipMaintenanceBayInventory", "validateShipMaintenanceBayItem", {
    prefix(ctx, args) {
      const options = args[2];
      if (!options || !Array.isArray(options.contents)) return;
      const kept = options.contents.filter((item) => toInt(item && item.flagID) !== catalog.LOADED_FLAG);
      if (kept.length !== options.contents.length) args[2] = { ...options, contents: kept };
    },
  });
}

// A refused refinery launch carries a sentence for the client to show in place of the depot
// runtime's error code (lib/refinery.js launchRefusal). orbitalLaunchRuntime calls the launch
// through the module object, so the patch reaches it, and sends a result's userError to the
// client as it is.
function patchRefineryLaunch(api) {
  api.patch("services/ship/mobileDepotRuntime", "launchMobileDepotFromShip", {
    postfix(ctx, result, args) {
      if (!result || result.success !== false || result.userError) return undefined;
      const notify = lib("refinery").launchRefusal(args[1], result.errorMsg);
      return notify ? { ...result, userError: { message: "CustomNotify", values: { notify } } } : undefined;
    },
  });
}

function patches(api) {
  patchRefineryLaunch(api);
  if (scarletBuild(api)) {
    api.log.warn("this build already runs field assemblers in services/shipSystems; only the Mobile Field Refinery is the mod's");
    return;
  }
  patchDogma(api);
  patchWarp(api);
  patchMaintenanceBay(api);
}

// ---------------------------------------------------------------------------- init

// The refinery's record from before the mod was renamed (reverie-deployables).
function migrateRefineries(api) {
  const dir = api.stateDir();
  const target = path.join(dir, "refineries.json");
  const old = path.join(path.dirname(dir), "reverie-deployables", "refineries.json");
  if (fs.existsSync(target) || !fs.existsSync(old)) return;
  try {
    fs.copyFileSync(old, target);
    api.log.info(`refinery record copied from ${old}`);
  } catch (error) {
    api.log.warn(`could not copy ${old}: ${error && error.message}`);
  }
}

// A server shutdown closes every session before the game store sets its own shutdown flag, so the
// poll would read each pilot as logged off and write their jobs off with their materials (seen in
// the demo on 2026-12-05). The timers stand down from the first shutdown signal instead: the jobs
// stay on disk, and the next start gives their materials back.
function serverStopping(api) {
  if (globalThis[STOPPING] === true) return true;
  try { return api.require("gameStore").isShutdownInProgress() === true; } catch (_) { return false; }
}
function unwatchShutdown() {
  const watch = globalThis[SHUTDOWN_WATCH];
  if (!watch) return;
  for (const signal of watch.signals) {
    try { process.removeListener(signal, watch.listener); } catch (_) { /* gone */ }
  }
  try { if (typeof watch.unhook === "function") watch.unhook(); } catch (_) { /* gone */ }
  globalThis[SHUTDOWN_WATCH] = null;
}
function watchShutdown(api) {
  unwatchShutdown();
  globalThis[STOPPING] = false;
  const listener = () => { globalThis[STOPPING] = true; };
  // Only signals the server already handles, so a process that would die on one still does.
  const signals = SHUTDOWN_SIGNALS.filter((signal) => {
    try {
      if (process.listenerCount(signal) === 0) return false;
      process.prependListener(signal, listener);
      return true;
    } catch (_) {
      return false;
    }
  });
  // A shutdown with no signal (a lost persistence lease) runs the store's hooks too.
  let unhook = null;
  try { unhook = api.require("gameStore").registerShutdownHook("reverie-field-assemblers", listener); } catch (_) { unhook = null; }
  globalThis[SHUTDOWN_WATCH] = { listener, signals, unhook };
}

function startTimer(key, ms, work, api, label) {
  if (globalThis[key]) clearInterval(globalThis[key]);
  let running = false;
  const timer = setInterval(() => {
    if (running || !enabled() || serverStopping(api)) return;
    running = true;
    try { work(); } catch (error) { api.log.warn(`${label} failed: ${error && error.message}`); } finally { running = false; }
  }, ms);
  if (typeof timer.unref === "function") timer.unref();
  globalThis[key] = timer;
}

function provideService(api, active) {
  api.provide("field-modules", "1.1.0", {
    active: () => active,
    kindOf: (typeID) => catalog.kindOf(typeID),
    processingOf: (typeID) => catalog.processingOf(typeID),
    loadedFlag: catalog.LOADED_FLAG,
    view: (shipID, characterID) => lib("assembler").view(shipID, characterID),
    // Since 1.1.0: a design in place of a blueprint (lib/assembler.js "designs"), and what a
    // ship's holds have for a job.
    setDesign: (moduleID, characterID, design, session) => (active
      ? lib("assembler").setDesign(moduleID, characterID, design, session)
      : { ok: false, message: "Field assemblers take no designs on this server." }),
    clearDesign: (moduleID, characterID, session) => lib("assembler").clearDesign(moduleID, characterID, session),
    inputs: (shipID, characterID) => lib("storage").inputs(shipID, characterID),
    typeName: (typeID) => lib("game").typeName(typeID),
    status: () => ({ assemblers: lib("assembler").status(), processing: lib("processing").status() }),
  });
}

function init(api) {
  lib("game").bind({ require: (target) => api.require(target), use: (name, version) => api.use(name, version), log: api.log });
  const refinery = lib("refinery");
  refinery.bind({ require: (target) => api.require(target), use: (name, version) => api.use(name, version), log: (message) => api.log.warn(message) });
  migrateRefineries(api);
  refinery.setDir(api.stateDir());
  installCalls(api);
  watchShutdown(api);
  const ms = Math.max(1000, toInt(lib("settings").number("tickMs", 10000), 10000));
  startTimer(REFINERY_TIMER, ms, () => lib("refinery").tick(), api, "refinery tick");

  const active = !scarletBuild(api);
  if (active) {
    lib("assembler").setDir(api.stateDir());
    lib("processing").setDir(api.stateDir());
    startTimer(FIELD_TIMER, FIELD_POLL_MS, () => {
      returnWarpSafe(); // an activation that threw never reached the postfix
      lib("assembler").tick();
      lib("processing").tick();
    }, api, "field module poll");
  } else if (globalThis[FIELD_TIMER]) {
    clearInterval(globalThis[FIELD_TIMER]);
    globalThis[FIELD_TIMER] = null;
  }
  provideService(api, active);
  const loaded = active ? lib("assembler").loadedMap().size : 0;
  api.log.info(`refinery every ${ms} ms, ${refinery.status().known.length} refineries known; field modules ${active ? `polled, ${loaded} blueprints loaded` : "left to this build"}`);
}

function dispose() {
  for (const key of [REFINERY_TIMER, FIELD_TIMER]) {
    if (globalThis[key]) clearInterval(globalThis[key]);
    globalThis[key] = null;
  }
  returnWarpSafe();
  removeCalls();
  unwatchShutdown();
  for (const name of ["refinery", "assembler", "processing"]) {
    try { lib(name).save(); } catch (_) { /* nothing to save */ }
  }
  for (const name of Object.keys(require.cache)) {
    if (name.startsWith(path.join(__dirname, "lib")) || name.startsWith(path.join(__dirname, "..", "defs"))) delete require.cache[name];
  }
}

module.exports = { patches, init, dispose, _testing: { scarletBuild, CALLS, patchRefineryLaunch, serverStopping, watchShutdown, unwatchShutdown, startTimer } };
