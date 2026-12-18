"use strict";

// Reverie's Mining, server side (doc/REVERIE_MINING.md).
//
// Every rock of ore is made of parts: its ore, traces of planetary materials as trace ores
// (defs/catalog.js), and now and then a little of one of CCP's higher moon ores. An asteroid
// belt is planned as a whole when the game builds it (lib/belts.js, lib/rocks.js): it holds one
// to three trace ores, each spread thinly through many rocks, gathered into a few, or both, and a
// rock whose largest part is a trace ore is that trace ore from the start. Other rocks are made
// up one at a time (lib/traces.js).
//
// The mod stands behind the game's mining cycle (services/mining/miningRuntime
// .executeMiningCycle), which belts, ore anomalies and moon chunks all go through. A cycle cuts
// the laser's volume from the whole rock: the rock's own ore comes out at its share of the cut,
// through the cycle's efficiency, and the pilot gets the other parts of the same cut beside it.
// Reverie's Holds places them: the mining hold where the ship has one, cargo otherwise. What does
// not fit is lost with the ore's dust. Ice keeps its traces on top of the ice, as in 0.1.0.
//
// The trace ores come from the mod's type layer, so the mod changes nothing until the layer is
// in the game (a client patch with the mod installed) and says so once in the log.
//
// Left alone: NPC miners, the AIR tutorial's rocks and mission rocks (their own settlement owns
// them), gas, and any type server/ores.json does not list.
//
// Everything is looked up at the call and the data is read by mtime, so the mod reloads on a
// running server and an edit to the weights or the settings applies at the next cycle. A belt
// that is already built keeps the rocks it has; new belts follow the new settings.

const settings = require("./lib/settings");
const traces = require("./lib/traces");
const belts = require("./lib/belts");
const rocks = require("./lib/rocks");
const catalog = require("../defs/catalog");

const RUNTIME = "services/mining/miningRuntime";
const STATE = "services/mining/miningRuntimeState";
const AIR = "services/mining/airMiningSettlement";
const TYPES = "services/inventory/itemTypeRegistry";
const ASTEROIDS = "space/asteroids/asteroidService";
const WORLD = "space/worldData";
const CONFIG = "config";

const WORMHOLE_SYSTEMS = [31000000, 32000000];

let host = null;
let stats = null;
let layerMissingLogged = false;
let rerunning = false;

// True when the game knows the trace ores, which it does once the mod's type layer is applied.
function layerActive() {
  try {
    const registry = host.require(TYPES);
    return Boolean(registry && registry.resolveItemByTypeID(catalog.TYPE_BASE));
  } catch (_) {
    return false;
  }
}

function resolveType(typeID) {
  try {
    return host.require(TYPES).resolveItemByTypeID(typeID) || null;
  } catch (_) {
    return null;
  }
}

// Units of each material, as units of the trace ore that holds it.
function asOres(entries) {
  const out = [];
  for (const { typeID, quantity } of entries) {
    const ore = catalog.byMaterialTypeID.get(typeID);
    if (ore && quantity > 0) out.push({ typeID: ore.typeID, quantity });
  }
  return out;
}

function freshStats() {
  return { since: Date.now(), cycles: 0, takenOver: 0, units: {}, lost: {} };
}

// _local/reverie-mining/stats.json: what the mod has handed out since it started, written at
// most once a minute, for anyone checking a running server.
let savedAt = 0;
function saveStats(force = false) {
  if (!host || !host.stateDir || !stats || (!force && Date.now() - savedAt < 60000)) return;
  savedAt = Date.now();
  try {
    const fs = require("fs");
    const path = require("path");
    fs.writeFileSync(path.join(host.stateDir(), "stats.json"), `${JSON.stringify({ ...stats, savedAt: new Date(savedAt).toISOString() }, null, 1)}\n`);
  } catch (error) {
    host.log.warn(`the stats file could not be written: ${error && error.message}`);
  }
}

function config() {
  return settings.current();
}

function systemOf(scene) {
  return Math.trunc(Number(scene && (scene.systemID || scene.solarSystemID))) || 0;
}

// "high", "low", "null" or "wormhole", as EVE rounds a system's security.
function securityOf(systemID) {
  if (systemID >= WORMHOLE_SYSTEMS[0] && systemID < WORMHOLE_SYSTEMS[1]) return "wormhole";
  let security = 0;
  try {
    const system = host.require(WORLD).getSolarSystemByID(systemID);
    security = Number(system && (system.securityStatus ?? system.security)) || 0;
  } catch (_) { /* no world data: null-sec */ }
  const rounded = Math.round(security * 10) / 10;
  if (rounded >= 0.5) return "high";
  if (rounded > 0) return "low";
  return "null";
}

function depsFor(scene) {
  let quantityScale = 0.08;
  try {
    quantityScale = Number(host.require(CONFIG).miningBeltQuantityScale) || 0.08;
  } catch (_) { /* the game's default */ }
  return {
    config: config(),
    data: settings.data(),
    stamp: settings.stamp(),
    resolveType,
    securityOf,
    quantityScale,
    stateOf: (rockID) => host.require(STATE).getMineableState(scene, rockID),
  };
}

// The rock as the scanner and the grant see it, or null when it carries nothing by rule.
function rockFor(scene, targetID) {
  const id = Math.trunc(Number(targetID)) || 0;
  if (!host || !scene || id <= 0) return null;
  const target = typeof scene.getEntityByID === "function" ? scene.getEntityByID(id) : null;
  if (!target) return null;
  if (target.dungeonMaterializedMiningRock === true) return null;
  try {
    const air = host.require(AIR);
    if (air && typeof air.isAirRock === "function" && air.isAirRock(target)) return null;
  } catch (_) { /* no AIR settlement in this build */ }
  const state = host.require(STATE).getMineableState(scene, id);
  if (!state || (state.yieldKind !== "ore" && state.yieldKind !== "ice")) return null;
  return {
    rockID: id,
    typeID: Math.trunc(Number(state.yieldTypeID)) || 0,
    quantity: Math.max(0, Number(state.originalQuantity) || 0),
    unitVolume: Math.max(0, Number(state.unitVolume) || 0),
    kind: state.yieldKind,
    entity: target,
    state,
  };
}

// Ice: the 0.1.0 traces, on top of the ice.
function iceMakeupOf(rock) {
  return rock && rock.kind === "ice" ? traces.makeup(rock, settings.data(), config()) : null;
}

// Ore: the rock's parts.
function compositionOf(scene, rock) {
  if (!rock || rock.kind !== "ore") return null;
  return rocks.makeupFor(scene, rock.entity, rock.state, depsFor(scene));
}

function characterOf(entity) {
  const session = entity && entity.session;
  return Math.trunc(Number(
    (session && (session.characterID || session.charid)) || (entity && (entity.characterID || entity.pilotCharacterID)),
  )) || 0;
}

function tally(bucket, entries) {
  for (const { typeID, quantity } of entries) bucket[typeID] = (bucket[typeID] || 0) + quantity;
}

function unitVolumesOf(makeup) {
  const out = new Map();
  for (const part of makeup.parts) {
    const record = resolveType(part.typeID);
    const volume = Number(record && record.volume);
    if (volume > 0) out.set(part.typeID, volume);
  }
  return out;
}

// The rest of the cut after a cycle that took ore.
function entriesFor(rock, taken, random) {
  if (rock.kind === "ice") {
    return asOres(traces.unitsFor(rock.makeup, taken * rock.unitVolume, config(), random, catalog.MATERIAL_PER_UNIT));
  }
  return belts.unitsWith(rock.makeup, rock.typeID, taken, unitVolumesOf(rock.makeup), random);
}

// After a cycle: the other parts of what the laser cut, into the ship.
function grantFor(rock, entity, result, random = Math.random) {
  const data = result && result.success === true ? result.data : null;
  if (!data || data.duplicate || data.dryCycle || !rock.makeup) return null;
  const taken = Math.max(0, Number(data.transferredQuantity) || 0);
  if (taken <= 0 || Number(data.yieldTypeID) !== rock.typeID) return null;
  if (!layerActive()) {
    if (!layerMissingLogged) {
      layerMissingLogged = true;
      host.log.warn("the trace ores are not in the game yet, so rocks hand out nothing; apply the client patch with this mod installed");
    }
    return null;
  }
  const entries = entriesFor(rock, taken, random);
  if (!entries.length) return { entries, placed: [], left: [] };
  const holds = host.use("holds", "1.1");
  if (!holds) return null;
  const shipID = Math.trunc(Number(entity.itemID)) || 0;
  const outcome = holds.grant(shipID, entries, { characterID: characterOf(entity) || undefined, session: entity.session || undefined, purpose: "mining traces" });
  if (stats) {
    stats.cycles += 1;
    tally(stats.units, outcome.placed || []);
    tally(stats.lost, outcome.left || []);
    stats.last = {
      at: Date.now(), characterID: characterOf(entity), rockID: rock.rockID, typeID: rock.typeID, mined: taken,
      parts: rock.kind === "ore" ? rock.makeup.parts.map((part) => ({ typeID: part.typeID, kind: part.kind, share: Number(part.share.toFixed(4)) })) : undefined,
      placed: outcome.placed || [], left: outcome.left || [],
    };
    saveStats();
  }
  return { entries, placed: outcome.placed || [], left: outcome.left || [] };
}

function isNpc(entity) {
  return Boolean(entity && entity.kind === "ship" && entity.nativeNpc === true);
}

function efficiencyOf(options) {
  const value = Number(options && options.efficiency);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
}

// A cycle that cut too little of the rock's ore to make a whole unit returns "cargo", which
// stops the laser. Such a cycle runs again uncut, and gives no other parts.
function isEmptyCut(result) {
  return Boolean(result && result.success === false && result.stopReason === "cargo" && !result.errorMsg);
}

function takeOverScene(scene) {
  if (!host || !scene || settings.flag("enabled", true) === false || !layerActive()) return;
  try {
    const taken = rocks.takeOver(scene, depsFor(scene));
    if (taken > 0) {
      if (stats) stats.takenOver += taken;
      host.log.info(taken === 1
        ? `1 rock in system ${systemOf(scene)} is a trace ore rock`
        : `${taken} rocks in system ${systemOf(scene)} are trace ore rocks`);
    }
  } catch (error) {
    host.log.warn(`the belts of system ${systemOf(scene)} could not be planned: ${error && error.stack || error}`);
  }
}

function patches(api) {
  // After the game builds a scene's belts and before the mining state reads them.
  for (const name of ["handleSceneCreated", "resetSceneAsteroidFields"]) {
    api.patch(ASTEROIDS, name, {
      postfix(ctx, result, [scene]) {
        if (result && result.success !== false) takeOverScene(scene);
        return undefined;
      },
    });
  }

  // (scene, entity, effectState, cycleBoundaryMs, options)
  api.patch(RUNTIME, "executeMiningCycle", {
    prefix(ctx, args) {
      ctx.state.rock = null;
      if (!host || rerunning || settings.flag("enabled", true) === false) return undefined;
      const [scene, entity, effectState] = args;
      if (!entity || isNpc(entity) || !effectState) return undefined;
      try {
        const rock = rockFor(scene, effectState.targetID);
        if (!rock) return undefined;
        rock.makeup = rock.kind === "ice" ? iceMakeupOf(rock) : compositionOf(scene, rock);
        if (!rock.makeup) return undefined;
        ctx.state.rock = rock;
        const share = rock.kind === "ore" ? rock.makeup.parts[0].share : 1;
        if (share < 0.9999 && layerActive() && host.use("holds", "1.1")) {
          ctx.state.options = args[4];
          args[4] = { ...(args[4] || {}), efficiency: efficiencyOf(args[4]) * share };
          ctx.state.carved = true;
        }
      } catch (error) {
        host.log.warn(`a rock in system ${systemOf(scene)} could not be read: ${error && error.message}`);
      }
      return undefined;
    },
    postfix(ctx, result, args) {
      const rock = ctx.state.rock;
      if (!rock || !host) return undefined;
      if (ctx.state.carved && isEmptyCut(result)) {
        rerunning = true;
        try {
          return host.require(RUNTIME).executeMiningCycle(args[0], args[1], args[2], args[3], ctx.state.options);
        } finally {
          rerunning = false;
        }
      }
      try {
        grantFor(rock, args[1], result);
      } catch (error) {
        host.log.warn(`traces from rock ${rock.rockID} were not handed over: ${error && error.message}`);
      }
      return undefined;
    },
  });
}

function describe(scene, rockID) {
  const rock = rockFor(scene, rockID);
  if (!rock) return null;
  if (rock.kind === "ice") return { kind: "ice", typeID: rock.typeID, traces: iceMakeupOf(rock) };
  const makeup = compositionOf(scene, rock);
  return makeup ? { kind: "ore", typeID: rock.typeID, ...makeup } : null;
}

function provideService(api) {
  // For a scanner, another mod or a GM tool: what a rock is made of, without mining it.
  api.provide("mining-traces", "2.0.0", {
    makeup: (scene, rockID) => describe(scene, rockID),
    stats: () => ({ ...stats, units: { ...stats.units }, lost: { ...stats.lost } }),
  });
}

function init(api) {
  host = { require: (target) => api.require(target), use: (name, version) => api.use(name, version), log: api.log, stateDir: () => api.stateDir() };
  stats = freshStats();
  savedAt = 0;
  layerMissingLogged = false;
  rerunning = false;
  provideService(api);
  const ores = Object.keys(settings.data().ores || {}).length;
  api.log.info(settings.flag("enabled", true) === false
    ? "rocks carry no traces (the mod is switched off)"
    : `${ores} ore and ice types carry traces of planetary materials${layerActive() ? "" : ", which wait for the client patch that adds the trace ores"}`);
}

function dispose() {
  saveStats(true);
  host = null;
  stats = null;
}

module.exports = {
  patches, init, dispose, rockFor, grantFor, describe, asOres, securityOf, takeOverScene,
  _bind: (next) => { host = next; stats = freshStats(); layerMissingLogged = false; rerunning = false; },
};
