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
//   planetary   the Mobile Planetary Refinery, Factory and High-Tech Assembly Plant are depots too,
//               and the same timer runs their schematics (lib/planetary.js) while Reverie's Mining
//               is installed
//   industry    the Mobile Manufacturing Plant and the Mobile Shipyard are depots too, and the same
//               timer runs their blueprints (lib/manufacturing.js). A shipyard's part-built ship
//               goes back to materials in its bay before the yard is scooped
//   window      ReverieDeployablesRefinery, ReverieDeployablesRefineryRun, ReverieDeployablesPlanetary,
//               ReverieDeployablesPlanetaryRun, ReverieDeployablesPlanetarySchematic,
//               ReverieDeployablesIndustry, ReverieDeployablesIndustryRun,
//               ReverieDeployablesIndustryBlueprint, ReverieDeployablesIndustryHulls and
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
// A marshalled list of item IDs from the client, as a plain array.
function listArg(value) {
  const raw = unwrap(value);
  if (Array.isArray(raw)) return raw.map((entry) => unwrap(entry));
  if (raw && Array.isArray(raw.items)) return raw.items.map((entry) => unwrap(entry));
  if (raw && raw.type === "list" && Array.isArray(raw.value)) return raw.value.map((entry) => unwrap(entry));
  return raw === undefined || raw === null ? [] : [raw];
}
const CALLS = Object.freeze({
  Handle_ReverieDeployablesRefinery: { lib: "refinery", fn: (r, args, session) => r.view(arg(args, 0), characterOf(session)) },
  Handle_ReverieDeployablesRefineryRun: { lib: "refinery", fn: (r, args, session) => r.setRunning(arg(args, 0), characterOf(session), Boolean(toInt(arg(args, 1)))) },
  Handle_ReverieDeployablesPlanetary: { lib: "planetary", fn: (p, args, session) => p.view(arg(args, 0), characterOf(session)) },
  Handle_ReverieDeployablesPlanetaryRun: { lib: "planetary", fn: (p, args, session) => p.setRunning(arg(args, 0), characterOf(session), Boolean(toInt(arg(args, 1)))) },
  Handle_ReverieDeployablesPlanetarySchematic: { lib: "planetary", fn: (p, args, session) => p.setSchematic(arg(args, 0), characterOf(session), toInt(arg(args, 1))) },
  Handle_ReverieDeployablesIndustry: { lib: "manufacturing", fn: (m, args, session) => m.view(arg(args, 0), characterOf(session)) },
  Handle_ReverieDeployablesIndustryRun: { lib: "manufacturing", fn: (m, args, session) => m.setRunning(arg(args, 0), characterOf(session), Boolean(toInt(arg(args, 1)))) },
  Handle_ReverieDeployablesIndustryBlueprint: { lib: "manufacturing", fn: (m, args, session) => m.setBlueprint(arg(args, 0), characterOf(session), toInt(arg(args, 1)), session) },
  Handle_ReverieDeployablesIndustryHulls: { lib: "manufacturing", fn: (m, args) => m.hulls(listArg(arg(args, 0))) },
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
//
// The mod's deployables may also be launched as close to one another as their owner likes. The
// depot runtime keeps every Mobile Depot type 6 km from any other, and each blocker it lists
// (collectMobileDepotPlacementBlockers) first has to pass canEntitiesInteractLocally with the
// launching ship. For the length of a launch of one of ours, that check answers false between the
// launching ship and the mod's other deployables, so they are left off the list. Stations,
// stargates, control towers and the game's own Mobile Depots still count, and no other call is
// changed: the answer is only altered for that ship, and never for the item being launched.
const SPACING = Symbol.for("reverie.fieldAssemblers.launchSpacing");
const DEPLOYABLE_TYPE_IDS = new Set(catalog.DEPLOYABLES.map((row) => row.typeID));

function sessionShipID(session) {
  return toInt(session && session._space && session._space.shipID,
    toInt(session && (session.shipID || session.shipid || session.activeShipID)));
}

function patchLaunchSpacing(api) {
  api.patch("space/destiny/identity/interactionScope", "canEntitiesInteractLocally", {
    prefix(ctx, args) {
      const launch = globalThis[SPACING];
      if (!launch) return undefined;
      const [source, target] = args;
      if (!source || !target || toInt(source.itemID) !== launch.shipID) return undefined;
      if (!DEPLOYABLE_TYPE_IDS.has(toInt(target.typeID)) || toInt(target.itemID) === launch.itemID) return undefined;
      return api.skip(false);
    },
  });
}

function patchRefineryLaunch(api) {
  api.patch("services/ship/mobileDepotRuntime", "launchMobileDepotFromShip", {
    prefix(ctx, args) {
      globalThis[SPACING] = null;
      if (!enabled()) return;
      let item = null;
      try { item = api.require("services/inventory/itemStore").findItemById(toInt(args[1])); } catch (_) { return; }
      if (!item || !DEPLOYABLE_TYPE_IDS.has(toInt(item.typeID))) return;
      const shipID = sessionShipID(args[0]);
      if (shipID <= 0) return;
      globalThis[SPACING] = { shipID, itemID: toInt(item.itemID) };
      // The launch runs to its end in one go; this clears the mark even if it throws.
      setImmediate(() => { globalThis[SPACING] = null; });
    },
    postfix(ctx, result, args) {
      globalThis[SPACING] = null;
      if (!result || result.success !== false || result.userError) return undefined;
      const notify = lib("refinery").launchRefusal(args[1], result.errorMsg);
      return notify ? { ...result, userError: { message: "CustomNotify", values: { notify } } } : undefined;
    },
  });
}

// Before a Mobile Shipyard is scooped, the ship under way goes back to materials in its bay, so
// the depot runtime ejects them with the rest of its contents. shipService took the depot
// runtime's scoop functions when it loaded, so the patch is on its two handlers.
function patchShipyardScoop(api) {
  for (const handler of ["Handle_Scoop", "Handle_ScoopToMobileDepotHold"]) {
    api.patch("services/ship/shipService", `prototype.${handler}`, {
      prefix(ctx, args) {
        if (!enabled()) return;
        const raw = Array.isArray(args[0]) ? args[0][0] : undefined;
        const objectID = toInt(unwrap(Array.isArray(raw) ? raw[0] : raw));
        if (objectID <= 0) return;
        try { lib("manufacturing").beforeScoop(objectID, characterOf(args[1])); } catch (error) { api.log.warn(`shipyard scoop: ${error && error.message}`); }
      },
    });
  }
}

function patches(api) {
  patchRefineryLaunch(api);
  patchLaunchSpacing(api);
  patchShipyardScoop(api);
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
  lib("planetary").setDir(api.stateDir());
  lib("manufacturing").setDir(api.stateDir());
  installCalls(api);
  watchShutdown(api);
  const ms = Math.max(1000, toInt(lib("settings").number("tickMs", 10000), 10000));
  // The planetary and manufacturing deployables tick with the refinery, on the same timer.
  startTimer(REFINERY_TIMER, ms, () => {
    lib("refinery").tick();
    lib("planetary").tick();
    lib("manufacturing").tick();
  }, api, "refinery tick");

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
  const planetary = lib("planetary").status();
  api.log.info(`refinery every ${ms} ms, ${refinery.status().known.length} refineries, ${lib("manufacturing").status().known.length} manufacturing deployables and ${planetary.known.length} planetary deployables known${planetary.mining ? "" : " (planetary deployables wait for Reverie's Mining)"}; field modules ${active ? `polled, ${loaded} blueprints loaded` : "left to this build"}`);
}

function dispose() {
  for (const key of [REFINERY_TIMER, FIELD_TIMER]) {
    if (globalThis[key]) clearInterval(globalThis[key]);
    globalThis[key] = null;
  }
  returnWarpSafe();
  removeCalls();
  unwatchShutdown();
  for (const name of ["refinery", "planetary", "manufacturing", "assembler", "processing"]) {
    try { lib(name).save(); } catch (_) { /* nothing to save */ }
  }
  for (const name of Object.keys(require.cache)) {
    if (name.startsWith(path.join(__dirname, "lib")) || name.startsWith(path.join(__dirname, "..", "defs"))) delete require.cache[name];
  }
}

module.exports = { patches, init, dispose, _testing: { scarletBuild, CALLS, listArg, patchShipyardScoop, patchRefineryLaunch, patchLaunchSpacing, serverStopping, watchShutdown, unwatchShutdown, startTimer } };
