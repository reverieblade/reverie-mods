"use strict";

// Reverie's Field Ammunition, server side (doc/REVERIE_AMMO.md).
//
//   calls      the client's Ammunition Workbench talks to dynamicItemService through four calls
//              this mod adds to it (ReverieAmmoBench, ReverieAmmoLoad, ReverieAmmoClear,
//              ReverieAmmoLearn), each returning JSON text
//   service    "field-ammo": recipe(key, context), which the Munitions Field Assembler asks at the
//              start of every job (reverie-field-assemblers, lib/assembler.js "designs")
//   wrecks     now and then an NPC's wreck holds an ammunition schematic (lib/drops.js)
//   salvage    and more rarely a successful salvage turns one up
//   trade      the roaming traders deal in schematics and bots sell the ones they loot, as with
//              Reverie's Field Modifications (where those files exist)
//
// Everything is looked up at the call, the settings and the pilots' file are read by mtime, and
// dispose() takes the calls off again, so the mod reloads on a running server.

const path = require("path");

const lib = (name) => require(`./lib/${name}`);
const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

let unwrap = (value) => value;
function arg(args, index) {
  const plain = unwrap(Array.isArray(args) ? args[index] : undefined);
  return Buffer.isBuffer(plain) ? plain.toString("utf8") : plain;
}
function jsonArg(args, index) {
  const value = arg(args, index);
  if (!value || typeof value !== "string") return null;
  try { return JSON.parse(value); } catch (_) { return null; }
}

const CALLS = Object.freeze({
  Handle_ReverieAmmoBench: (bench, args, session) => bench.view(toInt(arg(args, 0)), jsonArg(args, 1), session),
  Handle_ReverieAmmoLoad: (bench, args, session) => bench.load(toInt(arg(args, 0)), jsonArg(args, 1), session),
  Handle_ReverieAmmoClear: (bench, args, session) => bench.clear(toInt(arg(args, 0)), session),
  Handle_ReverieAmmoLearn: (bench, args, session) => bench.learn(toInt(arg(args, 0)), session),
});
const INSTALLED = Symbol.for("reverie.fieldAmmo.calls");

// The dispatcher looks a Handle_ method up when it is called, so adding and removing them needs
// no restart.
function installCalls(api) {
  const ServiceClass = api.require("services/dogma/dynamicItemService");
  try { unwrap = api.require("services/_shared/serviceHelpers").unwrapMarshalValue; } catch (_) { unwrap = (value) => value; }
  for (const [name, call] of Object.entries(CALLS)) {
    ServiceClass.prototype[name] = function reverieAmmoCall(args, session) {
      try {
        return JSON.stringify(call(lib("bench"), args, session));
      } catch (error) {
        if (error instanceof lib("bench").Refusal) return JSON.stringify({ ok: false, message: error.message });
        api.log.error(`${name} failed: ${(error && error.stack) || error}`);
        return JSON.stringify({ ok: false, message: "The workbench could not complete that." });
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

// ---------------------------------------------------------------------------- wrecks

function wreckEntries(api, options) {
  const source = (options && options.source) || {};
  const registry = api.require("services/inventory/itemTypeRegistry");
  const npcType = toInt(source.npcTypeID) > 0 ? registry.resolveItemByTypeID(toInt(source.npcTypeID)) : null;
  const npc = { name: String(source.npcTypeName || (npcType && npcType.name) || ""), groupName: String(source.npcGroupName || (npcType && npcType.groupName) || "") };
  if (!npc.name && !npc.groupName) return [];
  const random = typeof (options && options.random) === "function" ? options.random : Math.random;
  const entries = [];
  for (const drop of [...lib("drops").rollWreck({ npc, random }), ...lib("drops").rollRounds({ npc, random })]) {
    const itemType = registry.resolveItemByTypeID(drop.typeID);
    if (!itemType) continue;
    entries.push({ itemType, typeID: itemType.typeID, name: itemType.name, quantity: drop.quantity, singleton: false });
    api.log.info(`the wreck of a ${npc.name || npc.groupName} holds ${drop.quantity > 1 ? `${drop.quantity} ` : ""}${itemType.name}`);
  }
  return entries;
}

function patchWreckLoot(api) {
  api.patch("space/npc/npcLoot", "rollNpcLootEntries", {
    postfix(ctx, entries, args) {
      if (!Array.isArray(entries) || lib("settings").flag("enabled", true) === false) return undefined;
      try {
        const added = wreckEntries(api, args && args[1]);
        return added.length ? entries.concat(added) : undefined;
      } catch (error) {
        api.log.warn(`schematic drop skipped: ${error && error.message}`);
        return undefined;
      }
    },
  });
}

// A designed round is a published charge in the same group as the Tech I round it was made from,
// and the game's loot tables draw from every published charge of a group at equal weight. With
// thousands of designs to a couple of hundred of CCP's charges, nearly every ammunition drop would
// be a design. So no design is in any of those pools, and an NPC carries one only by the mod's own
// occasional roll (lib/drops.js rollRounds). The hook is the text region this mod shares with Reverie's
// Salvage (edits/npcLoot.selectorKind.js), and npcLoot caches each selector's pool, so the pools
// are cleared when the hook goes on or off.
function clearLootPools(api) {
  try {
    const loot = api.require("space/npc/npcLoot");
    if (loot && loot._testing && typeof loot._testing.clearRuleCandidateCache === "function") loot._testing.clearRuleCandidateCache();
  } catch (_) { /* the pools fill by themselves at the next restart */ }
}
function keepRoundsOutOfLoot(api) {
  const { isRound } = require("../defs/catalog");
  api.hooks.on("loot.selectorKind", (value, itemType) => (isRound(toInt(itemType && itemType.typeID)) ? false : undefined), { priority: 100 });
  clearLootPools(api);
  // Said once at load, so the log shows what the pools hold now.
  try {
    const loot = api.require("space/npc/npcLoot");
    const pool = loot && loot._testing && typeof loot._testing.getRuleCandidatePool === "function" ? loot._testing.getRuleCandidatePool({ kind: "ammo" }) : null;
    if (Array.isArray(pool) && api.log) {
      const designs = pool.filter((itemType) => isRound(toInt(itemType && itemType.typeID))).length;
      api.log.info(`the game's ammunition loot pool holds ${pool.length} charges, ${designs} of them designed rounds`);
    }
  } catch (_) { /* only a log line */ }
}

// ---------------------------------------------------------------------------- salvage

// The NPC a wreck came from, or null for any wreck that is not an NPC's.
function wreckNpc(api, wreck) {
  if (!wreck || wreck.nativeNpcWreck !== true) return null;
  let sourceTypeID = toInt(wreck.sourceTypeID);
  if (!sourceTypeID) {
    try { sourceTypeID = toInt((api.require("space/npc/nativeNpcStore").getNativeWreck(toInt(wreck.itemID)) || {}).sourceTypeID); } catch (_) { sourceTypeID = 0; }
  }
  const type = sourceTypeID > 0 ? lib("game").typeOf(sourceTypeID) : null;
  return type ? { name: String(type.name || ""), groupName: String(type.groupName || "") } : null;
}

function salvageFind(api, npc, input) {
  const drops = lib("drops").rollSalvage({ npc });
  if (!drops.length) return;
  const callbacks = input.callbacks || {};
  const entity = input.entity;
  const session = typeof callbacks.resolveSession === "function" ? callbacks.resolveSession(entity) : entity && entity.session;
  const characterID = toInt(
    (typeof callbacks.resolveCharacterID === "function" && callbacks.resolveCharacterID(entity)) ||
    (entity && (entity.characterID || entity.pilotCharacterID)) ||
    (session && (session.characterID || session.charid)),
  );
  const ship = typeof callbacks.getEntityRuntimeShipItem === "function" ? callbacks.getEntityRuntimeShipItem(entity) : null;
  const shipID = toInt(ship && ship.itemID, toInt(entity && entity.itemID));
  const locationID = toInt(callbacks.salvageRewardLocationID, shipID);
  if (characterID <= 0 || locationID <= 0) return;
  const store = api.require("services/inventory/itemStore");
  const granted = store.grantItemsToCharacterLocation(characterID, locationID, store.ITEM_FLAGS.CARGO_HOLD,
    drops.map((drop) => ({ itemType: drop.typeID, quantity: drop.quantity })));
  if (!granted || granted.success !== true) {
    api.log.warn(`a schematic from salvage could not be placed: ${(granted && granted.errorMsg) || "no result"}`);
    return;
  }
  if (session && locationID === shipID) {
    // The same delivery the salvager uses, so the open cargo window and its footer refresh.
    const { emitItemsChangedForSession } = api.require("services/character/characterState");
    for (const change of (granted.data && granted.data.changes) || []) {
      emitItemsChangedForSession(session, change.item, change.previousData || change.previousState || {}, { locationContext: ["Ship", shipID, "ShipCargo"] });
    }
  }
  for (const drop of drops) {
    lib("game").notify(session, `You also recovered a ${drop.name} from the wreck.`);
    api.log.info(`character ${characterID} salvaged ${drop.name} from the wreck of ${(npc && npc.name) || "a ship"}`);
  }
}

function patchSalvage(api) {
  api.patch("space/modules/salvagerRuntime", "executeSalvagerCycle", {
    prefix(ctx, args) {
      const input = (args && args[0]) || {};
      const targetID = toInt(input.effectState && input.effectState.targetID);
      if (targetID <= 0 || !input.scene || lib("settings").flag("enabled", true) === false) return;
      try {
        ctx.state.npc = wreckNpc(api, input.scene.getEntityByID(targetID));
        ctx.state.ready = Boolean(ctx.state.npc);
      } catch (_) { ctx.state.ready = false; }
    },
    postfix(ctx, result, args) {
      const data = result && result.data;
      if (!ctx.state.ready || !data || data.salvaged !== true || data.missionObjective) return undefined;
      try {
        salvageFind(api, ctx.state.npc, (args && args[0]) || {});
      } catch (error) {
        api.log.warn(`schematic from salvage skipped: ${error && error.message}`);
      }
      return undefined;
    },
  });
}

// ---------------------------------------------------------------------------- trade
//
// The same two hooks Reverie's Field Modifications puts on its schematics, so the two kinds are
// bought and sold alike. Neither file is in every EveJS, and a patch on a file that never loads is
// never applied.

const isSchematic = (typeID) => Boolean(lib("bench").schematicOf(typeID));

// The roaming traders buy schematics from pilots and sell them on in their trade windows, at the
// fair price. Nothing is made for them, so what a trader carries is what a pilot found and sold.
function patchTraders(api) {
  api.patch("services/agent/traderAgents", "themeOf", {
    postfix(ctx, theme) {
      if (!theme || typeof theme.trades !== "function") return undefined;
      const trades = theme.trades;
      return { ...theme, trades: (row) => Boolean(row && isSchematic(row.typeID)) || trades(row) };
    },
  });
}

// Bots sell the schematics they loot on the market, since they never learn them. Their sell loop
// asks npcTradeBuyers.buysType about anything outside its own list of goods.
function patchBotSelling(api) {
  api.patch("services/market/npcTradeBuyers", "buysType", {
    postfix(ctx, result, args) {
      if (result) return undefined;
      return isSchematic(args && args[0]) ? true : undefined;
    },
  });
}

// ----------------------------------------------------------------------------

function patches(api) {
  patchWreckLoot(api);
  patchSalvage(api);
  patchTraders(api);
  patchBotSelling(api);
}

function init(api) {
  lib("game").bind({ require: (target) => api.require(target), use: (name, version) => api.use(name, version), log: api.log });
  lib("pilots").setDir(api.stateDir());
  // A schematic drops only once the type layer that carries it is on.
  lib("drops").setTypeCheck((typeID) => Boolean(lib("game").typeOf(typeID)));
  installCalls(api);
  keepRoundsOutOfLoot(api);
  api.provide("field-ammo", "1.0.0", {
    recipe: (key, context) => lib("bench").recipe(key, context),
    knows: (characterID, key) => lib("pilots").knows(characterID, key),
  });
  const catalog = require("../defs/catalog");
  let rounds = 0;
  catalog.eachRound(() => { rounds += 1; });
  const sample = Number(require("../defs/ids.json").rounds["projectile:S:T-MX-1"]);
  const live = Boolean(lib("game").typeOf(sample));
  api.log.info(`${rounds} rounds and ${catalog.schematics().length} schematics; ${live ? "the server has their types" : "their types are not on the server yet (apply Reverie Client Data)"}`);
}

function dispose() {
  removeCalls();
  for (const name of Object.keys(require.cache)) {
    if (name.startsWith(path.join(__dirname, "lib")) || name.startsWith(path.join(__dirname, "..", "defs"))) delete require.cache[name];
  }
}

module.exports = { patches, init, dispose, CALLS, keepRoundsOutOfLoot };
