"use strict";

// Reverie's Ship Fuel, server side (doc/REVERIE_SHIP_FUEL.md, README.md). Everything the mod
// changes in the game is declared here:
//
//   burn         a patch on the scene's passive capacitor step measures what each pilot's reactor
//                puts into the capacitor and burns fuel for it (lib/burn.js)
//   bonus        a postfix on the active ship modifiers adds the burning grade's recharge bonus, or
//                the dry penalty, as a Dogma modifier on capacitor recharge time
//   scoop        the mining runtime's activation and cycle, for Fuel Scoop I (lib/scoop.js)
//   wrecks       isotopes and fuel blocks in NPC loot (lib/loot.js)
//   bay          a Ship Maintenance Bay takes a ship that has fuel in its fuel bay
//   service      "ship-fuel" for other mods (Wingmen) and bots
//   report       ReverieShipFuelReport on dynamicItemService, the reactor's state for the pilot's
//                ship, which the client agent reads in tests
//   flames       ReverieShipFuelFlames on dynamicItemService, the fuel each ship in the caller's
//                system burns and the colour of every fuel, which client/scripts/flame.py paints
//                the thrusters with (lib/flame.js)
//
// Hot reload: `node mods/reverie-core/cli.js reload reverie-ship-fuel`. Reactor banks are on disk
// (_local/reverie-ship-fuel/reactors.json) and shared through globalThis, so a reload keeps them.
// Settings are read by mtime, so an edit to preferences.json applies at the next settle.

const path = require("path");
const catalog = require("../defs/catalog");

const lib = (name) => require(`./lib/${name}`);
const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

const TIMER_KEY = Symbol.for("reverie.shipFuel.saveTimer");
const INSTALLED = Symbol.for("reverie.shipFuel.calls");

// ---------------------------------------------------------------------------
// Patches on exported game functions.

function patchBurn(api) {
  // The scene copies this method onto its prototype when space/runtime.js loads, so the wrapped
  // export is the one every scene runs. ctx.thisArg is the scene.
  api.patch("space/runtime/scene/tick", "settlePassiveCapacitorForTick", {
    prefix(ctx, [entity]) {
      if (!entity || entity.kind !== "ship") return undefined;
      ctx.state.before = Number.isFinite(Number(entity.capacitorChargeRatio)) ? Math.min(1, Math.max(0, Number(entity.capacitorChargeRatio))) : 1;
      return undefined;
    },
    postfix(ctx, result, [entity]) {
      if (!entity || entity.kind !== "ship") return undefined;
      try {
        lib("burn").afterSettle(ctx.thisArg, entity, ctx.state.before);
      } catch (error) {
        api.log.warn(`burn failed for ship ${entity.itemID}: ${error && error.stack || error}`);
      }
      return undefined;
    },
  });
  api.patch("space/runtime/activeShipModifiers", "collectEntityActiveShipAttributeModifierEntries", {
    postfix(ctx, entries, [entity]) {
      if (!Array.isArray(entries)) return undefined;
      let extra = [];
      try { extra = lib("burn").modifierEntries(entity); } catch (error) { api.log.warn(`fuel modifier failed: ${error.message}`); }
      if (!extra.length) return undefined;
      entries.push(...extra);
      return entries;
    },
  });
}

function patchScoop(api) {
  // The game sorts mining modules into ore, ice and gas by the words in their names, and "Fuel
  // Scoop I" has none of them, so the scoop is put in the ice family here.
  api.patch("services/mining/miningDogma", "buildMiningModuleSnapshot", {
    postfix(ctx, snapshot, [options]) {
      if (!snapshot || !lib("scoop").isScoopModule(options && options.moduleItem)) return undefined;
      snapshot.family = "ice";
      return snapshot;
    },
  });
  api.patch("services/mining/miningRuntime", "resolveMiningActivation", {
    postfix(ctx, result, [scene, entity, moduleItem, , options]) {
      if (!lib("scoop").isScoopModule(moduleItem)) return undefined;
      return lib("scoop").checkActivation(scene, entity, options || {}, result);
    },
  });
  api.patch("services/mining/miningRuntime", "executeMiningCycle", {
    prefix(ctx, [scene, entity, effectState, cycleBoundaryMs, options]) {
      if (!scene || !entity || !effectState || !lib("scoop").isScoopEffectState(effectState)) return undefined;
      return api.skip(lib("scoop").executeCycle(scene, entity, effectState, cycleBoundaryMs, options || {}));
    },
  });
}

function patchLoot(api) {
  api.patch("space/npc/npcLoot", "rollNpcLootEntries", {
    postfix(ctx, entries, [, options]) {
      if (!Array.isArray(entries) || !lib("settings").flag("wreckFuel", true) || !lib("settings").flag("enabled", true)) return undefined;
      const opts = options || {};
      const source = { ...(opts.source || {}) };
      const registry = api.require("services/inventory/itemTypeRegistry");
      if (toInt(source.npcTypeID) > 0 && (!source.npcTypeName || !source.npcGroupName)) {
        const npcType = registry.resolveItemByTypeID(toInt(source.npcTypeID));
        if (npcType) {
          source.npcTypeName = source.npcTypeName || npcType.name;
          source.npcGroupName = source.npcGroupName || npcType.groupName;
        }
      }
      const drops = lib("loot").rollFuel(source, opts.random || source.random || Math.random);
      if (!drops.length) return undefined;
      const out = [...entries];
      for (const drop of drops) {
        const itemType = registry.resolveItemByTypeID(drop.typeID);
        if (!itemType) continue;
        out.push({ itemType, typeID: itemType.typeID, name: itemType.name, quantity: drop.quantity, singleton: 0 });
      }
      return out;
    },
  });
}

// A Ship Maintenance Bay refuses a ship carrying anything but a short list of items, and the
// list has no fuel. Fuel in the ship's fuel bay is part of the ship, so the check leaves it out.
function patchMaintenanceBay(api) {
  const notFuelBay = (contents) => (Array.isArray(contents)
    ? contents.filter((item) => toInt(item && item.flagID) !== catalog.FUEL_BAY_FLAG)
    : contents);
  api.patch("services/inventory/shipMaintenanceBayInventory", "validateShipMaintenanceBayContents", {
    prefix(ctx, args) {
      if (lib("settings").flag("enabled", true)) args[0] = notFuelBay(args[0]);
      return undefined;
    },
  });
  // validateShipMaintenanceBayItem calls the check above from inside its own file, which the
  // wrapper does not see, so its contents are filtered on the way in as well.
  api.patch("services/inventory/shipMaintenanceBayInventory", "validateShipMaintenanceBayItem", {
    prefix(ctx, args) {
      if (!lib("settings").flag("enabled", true)) return undefined;
      const options = args[2];
      if (options && Array.isArray(options.contents)) args[2] = { ...options, contents: notFuelBay(options.contents) };
      return undefined;
    },
  });
}

// ---------------------------------------------------------------------------
// The service other mods and bots use.

function provideService(api) {
  api.provide("ship-fuel", "1.0.0", {
    // [{ typeID, grade, gj, volume, bonus }] for every fuel a reactor burns.
    fuels: () => [...lib("burn").fuels().values()].map((row) => ({ ...row })),
    isFuel: (typeID) => lib("burn").fuels().has(toInt(typeID)),
    // The isotope of a race (raceID 1, 2, 4, 8), the fuel a new hull of that race starts with.
    isotopeOfRace: (raceID) => {
      const iso = catalog.ISOTOPES.find((row) => row.raceID === toInt(raceID));
      return iso ? iso.typeID : null;
    },
    fuelBayFlag: catalog.FUEL_BAY_FLAG,
    // The reactor's state for a ship: grade burning, banks, units in the bay by grade, GJ burned.
    report: (shipID) => lib("burn").report(shipID),
    scoopTypeID: catalog.SCOOP.typeID,
  });
}

// ---------------------------------------------------------------------------
// ReverieShipFuelReport: the reactor of the caller's ship, as JSON text.

let unwrap = (value) => value;
const characterOf = (session) => toInt(session && (session.characterID || session.charid));
const shipOf = (session) => toInt(session && (session.shipID || session.shipid || (session._space && session._space.shipID)));

function installCalls(api) {
  const ServiceClass = api.require("services/dogma/dynamicItemService");
  try { unwrap = api.require("services/_shared/serviceHelpers").unwrapMarshalValue; } catch (_) { unwrap = (value) => value; }
  ServiceClass.prototype.Handle_ReverieShipFuelReport = function reverieShipFuelReport(args, session) {
    try {
      const asked = toInt(unwrap(Array.isArray(args) ? args[0] : 0));
      const shipID = asked > 0 ? asked : shipOf(session);
      const out = { ok: true, characterID: characterOf(session), ...lib("burn").report(shipID) };
      out.scoop = lib("scoop").lastCycle.shipID === shipID ? { ...lib("scoop").lastCycle } : null;
      out.space = shipInSpace(api, session, shipID);
      return JSON.stringify(out);
    } catch (error) {
      api.log.error(`ReverieShipFuelReport failed: ${error && error.stack || error}`);
      return JSON.stringify({ ok: false, message: String(error && error.message || error) });
    }
  };
  // The fuel every burning ship in the caller's solar system burns, and the colour of each fuel,
  // for the thruster colours (lib/flame.js). The client asks every few seconds while in space.
  ServiceClass.prototype.Handle_ReverieShipFuelFlames = function reverieShipFuelFlames(args, session) {
    try {
      const scene = session && session._space ? api.require("space/runtime").getSceneForSession(session) : null;
      return JSON.stringify(lib("flame").report(scene));
    } catch (error) {
      api.log.error(`ReverieShipFuelFlames failed: ${error && error.stack || error}`);
      return JSON.stringify({ ok: false, message: String(error && error.message || error) });
    }
  };
  globalThis[INSTALLED] = ServiceClass;
}

// The ship as the server's scene has it, when it is in space: its capacitor recharge time and the
// fuel modifier on it, so a test can tell the server's numbers from what the client shows.
function shipInSpace(api, session, shipID) {
  try {
    const scene = session && session._space ? api.require("space/runtime").getSceneForSession(session) : null;
    const entity = scene && typeof scene.getEntityByID === "function" ? scene.getEntityByID(shipID) : null;
    if (!entity) return null;
    const attributes = (entity.passiveDerivedState && entity.passiveDerivedState.attributes) || {};
    return {
      rechargeMs: Number(attributes[55] ?? entity.capacitorRechargeRate) || 0,
      modifiers: lib("burn").modifierEntries(entity).map((entry) => entry.value),
      inGameModifiers: api.require("space/runtime/activeShipModifiers")
        .collectEntityActiveShipAttributeModifierEntries(entity, Date.now())
        .filter((entry) => String(entry && entry.modifierSourceKey || "").startsWith("reverie-ship-fuel")).length,
    };
  } catch (error) {
    return { error: String(error && error.message || error) };
  }
}

function removeCalls() {
  const ServiceClass = globalThis[INSTALLED];
  if (!ServiceClass) return;
  delete ServiceClass.prototype.Handle_ReverieShipFuelReport;
  delete ServiceClass.prototype.Handle_ReverieShipFuelFlames;
  globalThis[INSTALLED] = null;
}

// ---------------------------------------------------------------------------

function patches(api) {
  patchBurn(api);
  patchScoop(api);
  patchLoot(api);
  patchMaintenanceBay(api);
  provideService(api);
}

function init(api) {
  const bound = { require: (target) => api.require(target), log: (message) => api.log.warn(message) };
  lib("burn").bind(bound);
  lib("burn").setDir(api.stateDir());
  lib("scoop").bind(bound);
  installCalls(api);
  // The burn saves as it settles; this catches a ship that stopped settling (docked, logged off).
  if (globalThis[TIMER_KEY]) clearInterval(globalThis[TIMER_KEY]);
  const timer = setInterval(() => {
    try { lib("burn").save(Date.now()); } catch (error) { api.log.warn(`reactor save failed: ${error.message}`); }
  }, 30000);
  if (typeof timer.unref === "function") timer.unref();
  globalThis[TIMER_KEY] = timer;
  const cfg = lib("burn").config();
  api.log.info(`reactors ${cfg.enabled ? "on" : "off"}, enforcement ${cfg.enforce ? "on" : "off"}, ` +
    `grade bonuses ${[2, 3, 4, 5].map((g) => `T${g} ${Math.round(cfg.bonus[g] * 100)}%`).join(", ")}`);
}

function dispose() {
  if (globalThis[TIMER_KEY]) clearInterval(globalThis[TIMER_KEY]);
  globalThis[TIMER_KEY] = null;
  removeCalls();
  try { lib("burn").save(Date.now(), true); } catch (_) { /* nothing to save */ }
  for (const name of Object.keys(require.cache)) {
    if (name.startsWith(path.join(__dirname, "lib")) || name.startsWith(path.join(__dirname, "..", "defs"))) delete require.cache[name];
  }
}

module.exports = { patches, init, dispose };
