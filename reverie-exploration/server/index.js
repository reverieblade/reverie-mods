"use strict";

// Reverie's Exploration, server side (README.md, doc/REVERIE_EXPLORATION.md). Everything the mod
// changes in the game is declared here:
//
//   probes     the finish of our survey probes: the game's survey probe tick is replaced, so a
//              probe of ours that reaches the end of its flight records a survey (lib/probes.js,
//              lib/surveys.js, lib/places.js) and every other probe goes on to the game
//   launcher   the Expedition Survey Probe Launcher fires Core Scanner Probes through the game's
//              scanner probe launch, and refuses combat probes (lib/launcher.js)
//   loot       survey probes and the launcher in NPC loot, less often than ammunition (lib/loot.js)
//   calls      what the client's Survey Log, probe window and overview ask for, as calls on the
//              game's dynamicItemService that answer in JSON:
//                ReverieExplorationLog(limit?)      the pilot's reports, newest first
//                ReverieExplorationReport(id)       one report
//                ReverieExplorationProbe(probeID)   what a probe in flight will survey
//                ReverieExplorationSurveyed()       the objects surveyed in the pilot's system
//                ReverieExplorationStellarLog()     the Stellar Log's front page (lib/stellarLog.js)
//                ReverieExplorationStellarSystem(systemID)   one system's page
//                ReverieExplorationCatalogue()      the kinds the pilot has surveyed
//              and a push, OnReverieExploration, after each survey
//
// The survey data is stored through Reverie's Data ("data" service). Reverie Core has NPC
// stations bid for it in every system (the type layer's `marketBids` names the six kinds and
// their prices) and sells the launcher and four probes at school stations (`marketStock`).
//
// Hot reload: `node mods/reverie-core/cli.js reload reverie-exploration` drops the mod's files and
// declares all of this again. Settings (preferences.json, server/defaults.json) are read again
// whenever they change.

const fs = require("fs");
const path = require("path");

const lib = (name) => require(`./lib/${name}`);
const INSTALLED = Symbol.for("reverie.exploration.calls");
const API_KEY = Symbol.for("reverie.exploration.api");
const MODULE_OPERATION = "services/dogma/dogmaService/moduleOperation";
const PROBE_RUNTIME = "services/exploration/probes/surveyProbeRuntime";

const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

// This repository's own build already has all of this in its game files.
function hasLocalBuild(api) {
  return fs.existsSync(path.join(api.paths.srcRoot, "services", "shipSystems", "surveyProbes.js"));
}

// ---------------------------------------------------------------------------- calls for the client

let unwrap = (value) => value;
const arg = (args, index) => unwrap(Array.isArray(args) ? args[index] : undefined);
const characterOf = (session) => toInt(session && (session.characterID || session.charid));
const systemOf = (session) => toInt(session && (session.solarsystemid2 || session.solarsystemid));
const CALLS = Object.freeze({
  Handle_ReverieExplorationLog: (args, session) => lib("surveyLog").list(characterOf(session), { limit: toInt(arg(args, 0)) || 200 }),
  Handle_ReverieExplorationReport: (args, session) => lib("surveyLog").entry(characterOf(session), String(arg(args, 0) || "")),
  Handle_ReverieExplorationProbe: (args, session) => lib("surveys").destinationOf(characterOf(session), toInt(arg(args, 0))),
  Handle_ReverieExplorationSurveyed: (args, session) => ({ systemID: systemOf(session), surveyed: lib("surveys").surveyedItems(characterOf(session), systemOf(session)) }),
  Handle_ReverieExplorationStellarLog: (args, session) => lib("stellarLog").list(characterOf(session)),
  Handle_ReverieExplorationStellarSystem: (args, session) => lib("stellarLog").system(characterOf(session), toInt(arg(args, 0))),
  Handle_ReverieExplorationCatalogue: (args, session) => lib("stellarLog").catalogue(characterOf(session)),
});

function installCalls(api) {
  const ServiceClass = api.require("services/dogma/dynamicItemService");
  try { unwrap = api.require("services/_shared/serviceHelpers").unwrapMarshalValue; } catch (_) { unwrap = (value) => value; }
  for (const [name, call] of Object.entries(CALLS)) {
    ServiceClass.prototype[name] = function reverieExplorationCall(args, session) {
      try {
        return JSON.stringify({ ok: true, ...call(args, session) });
      } catch (error) {
        api.log.error(`${name} failed: ${(error && error.stack) || error}`);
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

function patchProbes(api) {
  api.replace(PROBE_RUNTIME, "tickScene", function tickScene(original, scene, nowMs) {
    return lib("probes").tick(original, scene, nowMs);
  });
}

function patchLauncher(api) {
  api.replace(MODULE_OPERATION, "_resolveValidatedSurveyProbeLaunchContext", function resolveContext(original, session, moduleID) {
    return lib("launcher").resolveContext(this, original, session, moduleID);
  });
  api.replace(MODULE_OPERATION, "_launchSurveyProbeFromContext", function launchFromContext(original, session, context) {
    return lib("launcher").launchFromContext(this, original, session, context);
  });
  api.replace(MODULE_OPERATION, "_throwProbeLaunchUserError", function throwProbeLaunchError(original, code, moduleItem) {
    return lib("launcher").throwProbeLaunchError(original, code, moduleItem);
  });
  api.patch(MODULE_OPERATION, "Handle_LoadAmmo", {
    prefix(ctx, args) {
      if (lib("launcher").refuseLoad(args[0], args[1], unwrap)) return api.skip(null);
      return undefined;
    },
  });
}

// Probes and the launcher in NPC loot (lib/loot.js).
function patchLoot(api) {
  api.patch("space/npc/npcLoot", "rollNpcLootEntries", {
    postfix(ctx, entries, [lootTable, options]) {
      if (!Array.isArray(entries)) return undefined;
      if (!lootTable || lootTable.disableRandomLoot === true ||
          (Math.trunc(Number(lootTable.minEntries ?? 1)) === 0 && Math.trunc(Number(lootTable.maxEntries ?? 1)) === 0)) return undefined;
      const opts = options || {};
      const source = opts.source || {};
      // The game's own random source, so a seeded roll replays; a seed of our own beside the
      // table's, so this roll is not the table's first draw.
      const rng = api.require("common/random");
      const random = opts.random || source.random ||
        (source.seed !== undefined && source.seed !== null ? rng.createRng(`${source.seed}:reverie-exploration`) : rng.random);
      const registry = api.require("services/inventory/itemTypeRegistry");
      const added = [];
      for (const drop of lib("loot").roll({ random })) {
        const itemType = registry.resolveItemByTypeID(drop.typeID);
        if (itemType) added.push({ itemType, typeID: itemType.typeID, name: itemType.name, quantity: drop.quantity, singleton: 0 });
      }
      return added.length ? [...entries, ...added] : undefined;
    },
  });
}

// What other mods may ask and hear (doc/REVERIE_EXPLORATION.md "The exploration service").
function provideService(api) {
  api.provide("exploration", "1.0.0", {
    // Calls listener(event) after each new survey: { characterID, systemID, subject, kind, name,
    // probe, dataTypeID, units, first, newKinds, systemComplete }. One listener per mod ID, so a
    // mod that asks again replaces its own. -> a function that removes it.
    onSurvey: (modID, listener) => lib("surveys").onSurvey(modID, listener),
    // The pilot's survey of a place, or null: subject keys are planet:<itemID>, star:<itemID>,
    // belt:<itemID>, ice:<itemID>, gas:<itemID>, gas:site<siteID> and fix.
    surveyOf: (characterID, systemID, subjectKey) => lib("surveys").surveyOf(characterID, systemID, subjectKey) || null,
    // The item IDs the pilot has surveyed in a system.
    surveyedItems: (characterID, systemID) => lib("surveys").surveyedItems(characterID, systemID),
  });
}

function patches(api) {
  if (hasLocalBuild(api)) {
    api.log.warn("this build already has survey probes in its own files (services/shipSystems/surveyProbes.js); the mod stays idle");
    return;
  }
  globalThis[API_KEY] = api;
  patchProbes(api);
  patchLauncher(api);
  patchLoot(api);
  provideService(api);
}

function init(api) {
  if (hasLocalBuild(api)) return;
  globalThis[API_KEY] = api;
  installCalls(api);
  if (!lib("game").layerData()) {
    api.log.warn("the type layer is off, so the server knows none of the survey probes or their data; patch the client through the launcher to turn it on");
  }
}

function dispose() {
  removeCalls();
}

module.exports = { patches, init, dispose, _testing: { hasLocalBuild, CALLS } };
