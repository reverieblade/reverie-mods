"use strict";

// Reverie's Field Modifications, server side (doc/REVERIE_MODIFICATIONS.md, README.md).
//
//   calls      the client's modification window talks to dynamicItemService through six calls
//              this mod adds to it (ReverieModInfo, ReverieModApply, ReverieModLearn,
//              ReverieModBook, ReverieModAttributes, ReverieModMine), each answered as JSON text
//   market     a modified module cannot be put up for sale (PlaceMultiSellOrder refuses it);
//              contracts, direct trades and corporation hangars take it as any other item
//   retired    mutaplasmids no longer mutate (CreateDynamicItem refuses) and stop dropping from
//              NPC wrecks and abyssal caches; abyssal modules already made keep working
//   drops      NPC wrecks now and then hold a schematic, by the NPC's rank, hull and theme, or by
//              the depth of a generated system (lib/drops.js, catalogue.json "drops")
//   finds      the weave's rolled finds come out as modules already modified with schematics,
//              not as abyssal modules, while mutaplasmids are retired (lib/finds.js)
//
// Hot reload: `node mods/reverie-core/cli.js reload reverie-modifications` drops the mod's
// files and declares all of this again. The catalogue (server/catalogue.json) and the switches
// are read again when their files change, so a balance change needs no reload at all.

const path = require("path");

const lib = (name) => require(`./lib/${name}`);
const toInt = (value, fallback = 0) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : fallback;
};

const MUTAPLASMID_GROUP_ID = 1964;
const CALLS = Object.freeze({
  Handle_ReverieModInfo: (service, args, session) => service.info(arg(args, 0), session),
  Handle_ReverieModApply: (service, args, session) => service.apply(arg(args, 0), String(arg(args, 1) || ""), arg(args, 2), arg(args, 3), session),
  Handle_ReverieModLearn: (service, args, session) => service.learn(arg(args, 0), session),
  Handle_ReverieModBook: (service, args, session) => service.book(session),
  Handle_ReverieModAttributes: (service, args) => service.attributes(listArg(args, 0)),
  Handle_ReverieModMine: (service, args, session) => service.mine(session),
});
const INSTALLED = Symbol.for("reverie.modifications.calls");

let unwrap = (value) => value;
function arg(args, index) {
  const value = Array.isArray(args) ? args[index] : undefined;
  const plain = unwrap(value);
  if (Buffer.isBuffer(plain)) return plain.toString("utf8");
  return plain;
}
function listArg(args, index) {
  const value = arg(args, index);
  if (Array.isArray(value)) return value.map((entry) => toInt(unwrap(entry)));
  if (value && typeof value === "object" && Array.isArray(value.items)) return value.items.map((entry) => toInt(unwrap(entry)));
  return [];
}

// What lib/game.js needs from the game, looked up at each call.
function gameBindings(api) {
  const need = (target) => api.require(target);
  let groupNames = null;
  return {
    itemStore: () => need("services/inventory/itemStore"),
    get flags() { return need("services/inventory/itemStore").ITEM_FLAGS; },
    type: (typeID) => need("services/inventory/itemTypeRegistry").resolveItemByTypeID(toInt(typeID)),
    // An item still in an NPC wreck lives in the wreck store until it is looted.
    wreckItem(itemID) {
      try { return need("space/npc/nativeNpcStore").getNativeWreckItem(toInt(itemID)) || null; } catch (_) { return null; }
    },
    listTypes: () => need("services/inventory/itemTypeRegistry").listItemTypes() || [],
    baseAttributes: (typeID) => need("services/fitting/liveFittingState").getTypeDogmaAttributes(toInt(typeID)) || {},
    isFittingFlag: (flagID) => need("services/fitting/liveFittingState").isShipFittingFlag(toInt(flagID)),
    isOnline: (item) => need("services/fitting/liveFittingState").isEffectivelyOnlineModule(item),
    // A pilot's level in a skill, as the game counts it for requirements (expert systems
    // included); 0 when the pilot does not have it. The cached map is shared, so it is only read.
    skillLevel(characterID, skillTypeID) {
      const record = need("services/skills/skillState").getCachedCharacterSkillMap(toInt(characterID)).get(toInt(skillTypeID));
      if (!record) return 0;
      const level = Number(record.effectiveSkillLevel ?? record.trainedSkillLevel ?? record.skillLevel);
      return Number.isFinite(level) ? Math.max(0, Math.trunc(level)) : 0;
    },
    groupName(groupID) {
      if (!groupNames) {
        groupNames = new Map();
        for (const row of need("services/inventory/itemTypeRegistry").listItemTypes() || []) {
          if (row && row.groupID && row.groupName && !groupNames.has(toInt(row.groupID))) groupNames.set(toInt(row.groupID), row.groupName);
        }
      }
      return groupNames.get(toInt(groupID)) || "";
    },
    sync(session, changes) {
      if (!session || !Array.isArray(changes) || !changes.length) return;
      try {
        need("services/chat/commands/commandInventorySync").syncInventoryChangesToSession(session, changes);
      } catch (error) {
        api.log.warn(`could not tell the client about ${changes.length} item changes: ${error && error.message}`);
      }
    },
    log: (message) => api.log.warn(message),
  };
}

// A CustomNotify error for the client, as the game's own refusals are.
function userError(api, text) {
  try {
    api.require("common/machoErrors").throwWrappedUserError("CustomNotify", { notify: String(text) });
  } catch (error) {
    return error;
  }
  return new Error(String(text));
}

// ---------------------------------------------------------------------------
// The client's calls, added to the live dynamicItemService class. The dispatcher looks a
// Handle_ method up when it is called, so adding and removing them needs no restart.

function installCalls(api) {
  const ServiceClass = api.require("services/dogma/dynamicItemService");
  try { unwrap = api.require("services/_shared/serviceHelpers").unwrapMarshalValue; } catch (_) { unwrap = (value) => value; }
  for (const [name, call] of Object.entries(CALLS)) {
    ServiceClass.prototype[name] = function reverieModCall(args, session) {
      if (lib("settings").current().enabled === false) return JSON.stringify({ ok: false, message: "Module modification is switched off on this server." });
      try {
        const result = call(lib("service"), args, session);
        return JSON.stringify(result && typeof result === "object" && !Array.isArray(result) && result.ok === undefined ? { ok: true, ...result } : result);
      } catch (error) {
        if (error instanceof lib("service").Refusal) return JSON.stringify({ ok: false, message: error.message });
        api.log.error(`${name} failed: ${error && error.stack || error}`);
        return JSON.stringify({ ok: false, message: "The modification could not be completed." });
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

// ---------------------------------------------------------------------------
// The market: a modified module is never put up for sale or sold into a buy order.

function itemIDsIn(value, out = new Set(), depth = 0) {
  if (!value || depth > 8) return out;
  if (Array.isArray(value)) {
    for (const entry of value) itemIDsIn(entry, out, depth + 1);
    return out;
  }
  if (typeof value !== "object") return out;
  if (Array.isArray(value.entries)) {
    for (const pair of value.entries) {
      if (Array.isArray(pair) && pair.length === 2) {
        const key = unwrap(pair[0]);
        if (String(Buffer.isBuffer(key) ? key.toString("utf8") : key) === "itemID") out.add(toInt(unwrap(pair[1])));
        else itemIDsIn(pair[1], out, depth + 1);
      }
    }
  }
  for (const [key, entry] of Object.entries(value)) {
    if (key === "itemID") out.add(toInt(unwrap(entry)));
    else if (entry && typeof entry === "object") itemIDsIn(entry, out, depth + 1);
  }
  return out;
}

function patchMarket(api) {
  api.replace("services/market/marketProxyService", "prototype.Handle_PlaceMultiSellOrder", async function placeMultiSell(original, args, session) {
    if (lib("settings").current().keepOffMarket !== false) {
      const store = api.require("services/inventory/itemStore");
      for (const itemID of itemIDsIn(args && args[0])) {
        const item = itemID > 0 ? store.findItemById(itemID) : null;
        if (item && lib("game").isModified(item)) {
          const type = api.require("services/inventory/itemTypeRegistry").resolveItemByTypeID(toInt(item.typeID));
          throw userError(api, `The ${(type && type.name) || "module"} has been modified, and modified modules cannot be sold on the market. You can still sell it on contract or trade it directly.`);
        }
      }
    }
    return original(args, session);
  });
}

// ---------------------------------------------------------------------------
// Mutaplasmids retired.

function isMutaplasmidEntry(api, entry) {
  if (!entry || typeof entry !== "object") return false;
  const typeID = toInt(entry.typeID || entry.itemTypeID || (entry.itemType && entry.itemType.typeID));
  if (typeID <= 0) return false;
  const groupID = entry.itemType && entry.itemType.groupID
    ? toInt(entry.itemType.groupID)
    : toInt((api.require("services/inventory/itemTypeRegistry").resolveItemByTypeID(typeID) || {}).groupID);
  return groupID === MUTAPLASMID_GROUP_ID;
}

function patchMutaplasmids(api) {
  api.replace("services/dogma/dynamicItemService", "prototype.Handle_CreateDynamicItem", function createDynamicItem(original, args, session) {
    if (lib("settings").current().retireMutaplasmids === false) return original(args, session);
    throw userError(api, "Mutaplasmids no longer work. Modules are now improved with modification schematics, which can be learned and applied from a module's menu.");
  });
  // The abyssal reward resolver is built once by abyssalManagerRuntime when it loads, so this
  // reaches it from the next server start.
  api.patch("abyssal/runtime/abyssalRewardLootResolution", "createAbyssalRewardLootResolution", {
    postfix(ctx, resolver) {
      if (!resolver || typeof resolver !== "object") return undefined;
      const wrapped = { ...resolver };
      for (const [name, fn] of Object.entries(resolver)) {
        if (typeof fn !== "function") continue;
        wrapped[name] = function filteredResolver(...callArgs) {
          const result = fn.apply(this, callArgs);
          if (!Array.isArray(result) || lib("settings").current().retireMutaplasmids === false) return result;
          return result.filter((entry) => !isMutaplasmidEntry(api, entry));
        };
      }
      return wrapped;
    },
  });
}

// ---------------------------------------------------------------------------
// NPC wrecks: mutaplasmids taken out, and now and then a schematic put in (lib/drops.js).

// The depth of a generated system the kill happened in, where the server has them (Scarlet's
// weave); 0 anywhere else, and on a server without generated systems.
function weaveDepthAt(api, siteID) {
  if (!siteID) return 0;
  try {
    const found = api.require("space/generatedSystems").depthAtSite(siteID);
    return found ? toInt(found.depth) : 0;
  } catch (_) {
    return 0;
  }
}

function schematicEntries(api, options) {
  const source = (options && options.source) || {};
  const registry = api.require("services/inventory/itemTypeRegistry");
  const npcType = toInt(source.npcTypeID) > 0 ? registry.resolveItemByTypeID(toInt(source.npcTypeID)) : null;
  const npc = { name: String(source.npcTypeName || (npcType && npcType.name) || ""), groupName: String(source.npcGroupName || (npcType && npcType.groupName) || "") };
  if (!npc.name && !npc.groupName) return [];
  const random = typeof (options && options.random) === "function" ? options.random : Math.random;
  const entries = [];
  for (const drop of lib("drops").rollWreck({ npc, weaveDepth: weaveDepthAt(api, source.siteID), random })) {
    const itemType = registry.resolveItemByTypeID(drop.typeID);
    if (!itemType) continue;
    entries.push({ itemType, typeID: itemType.typeID, name: itemType.name, quantity: drop.quantity, singleton: false });
    api.log.info(`the wreck of a ${npc.name || npc.groupName} holds ${itemType.name}`);
  }
  return entries;
}

function patchWreckLoot(api) {
  api.patch("space/npc/npcLoot", "rollNpcLootEntries", {
    postfix(ctx, entries, args) {
      if (!Array.isArray(entries)) return undefined;
      const settings = lib("settings").current();
      let result = entries;
      if (settings.retireMutaplasmids !== false) result = result.filter((entry) => !isMutaplasmidEntry(api, entry));
      if (settings.enabled !== false) {
        try {
          result = result.concat(schematicEntries(api, args && args[1]));
        } catch (error) {
          api.log.warn(`schematic drop skipped: ${error && error.message}`);
        }
      }
      return result === entries ? undefined : result;
    },
  });
}

// ---------------------------------------------------------------------------
// Site containers (relic and data cans, the weave's derelicts and ruins, data vaults): one roll
// when the site service fills a can, which it does once, with the site content owner (1) and
// the cargo flag. The site service took this function when it loaded, so the patch reaches it
// from the next server start; mission cargo goes through the idempotent grant and is left alone.

const SITE_CONTENT_OWNER_ID = 1;
const CARGO_FLAG = 5;

function securityBand(api, systemID) {
  const id = toInt(systemID);
  if (id >= 31_000_000 && id <= 31_999_999) return "wormhole";
  try {
    const system = api.require("space/worldData").getSolarSystemByID(id);
    const security = Number(system && (system.securityStatus ?? system.security));
    if (!Number.isFinite(security)) return "nullsec";
    return security <= 0 ? "nullsec" : security < 0.45 ? "lowsec" : "highsec";
  } catch (_) {
    return "nullsec";
  }
}

// The containers that have had their roll. Some game paths put items into the same container
// more than once (the AIR tutorial's wreck gets its item again each time it is opened), and each
// container rolls only the first time. Kept on globalThis, so a hot reload keeps it.
const ROLLED_KEY = Symbol.for("reverie.modifications.rolledContainers");
const rolledContainers = globalThis[ROLLED_KEY] || (globalThis[ROLLED_KEY] = new Set());
const ROLLED_LIMIT = 100000;

function firstRoll(containerID) {
  if (rolledContainers.has(containerID)) return false;
  if (rolledContainers.size >= ROLLED_LIMIT) rolledContainers.clear();
  rolledContainers.add(containerID);
  return true;
}

function patchContainers(api) {
  api.patch("services/inventory/itemStore", "grantItemsToOwnerLocation", {
    prefix(ctx, args) {
      if (toInt(args[0]) !== SITE_CONTENT_OWNER_ID || toInt(args[2]) !== CARGO_FLAG) return;
      if (!Array.isArray(args[3]) || !args[3].length || lib("settings").current().enabled === false) return;
      try {
        const store = api.require("services/inventory/itemStore");
        const container = store.findItemById(toInt(args[1]));
        const state = container && container.spaceState;
        if (!state || state.dungeonMaterializedContainer !== true) return;
        if (!firstRoll(toInt(container.itemID))) return;
        const extra = lib("drops").rollContainer({
          band: securityBand(api, state.systemID || container.locationID),
          weaveDepth: weaveDepthAt(api, state.dungeonSiteInstanceID),
        });
        if (!extra.length) return;
        args[3] = args[3].concat(extra.map((drop) => ({ itemType: drop.typeID, quantity: drop.quantity })));
        const names = extra.map((drop) => (lib("catalogue").schematicOf(drop.typeID) || {}).name).join(", ");
        api.log.info(`a ${state.dungeonSiteContentRole || "site"} container holds ${names}`);
      } catch (error) {
        api.log.warn(`schematic for a site container skipped: ${error && error.message}`);
      }
    },
  });
}

// The hull sections that come loose from a weave landmark (weaveLandmarks.js asks
// weaveDerelictMatter what each one holds).
function patchDerelicts(api) {
  api.patch("space/npc/npcLootOverhaul", "weaveDerelictMatter", {
    postfix(ctx, drops, args) {
      if (!Array.isArray(drops) || lib("settings").current().enabled === false) return undefined;
      const extra = lib("drops").rollDerelict({ weaveDepth: args && args[0], random: typeof (args && args[2]) === "function" ? args[2] : Math.random });
      if (!extra.length) return undefined;
      api.log.info(`a hull section at depth ${toInt(args && args[0])} holds ${(lib("catalogue").schematicOf(extra[0].typeID) || {}).name}`);
      return drops.concat(extra.map((drop) => ({ typeID: drop.typeID, quantity: drop.quantity })));
    },
  });
}

// The weave's rolled finds (space/weaveFinds.js, looked up per kill by npcLootOverhaul): while
// mutaplasmids are retired, the module a find was to be made from comes out already modified
// with this mod's schematics (lib/finds.js) instead of as an abyssal module. A find no schematic
// works on is not made at all, since an abyssal module would need a mutaplasmid.
function modifiedFind(api, find, weave, random) {
  const game = lib("game");
  const sourceTypeID = toInt(find && find.sourceTypeID);
  const type = sourceTypeID > 0 ? game.game().type(sourceTypeID) : null;
  if (!type) return null;
  const baseAttrs = game.game().baseAttributes(sourceTypeID);
  const made = lib("finds").modify({ groupID: toInt(type.groupID), baseAttrs, depth: weave && weave.depth, random });
  if (!made) return null;
  const record = made.record;
  const attributes = lib("engine").attributesOf(record, baseAttrs);
  const baseAttributes = {};
  for (const attr of Object.keys(record.deltas)) baseAttributes[attr] = Number(baseAttrs[attr]) || 0;
  const [familyKey, tier] = Object.keys(record.applied).pop().split(":");
  const family = lib("catalogue").family(familyKey);
  const schematic = family && family.schematics[toInt(tier) - 1];
  const customInfo = game.customInfoFor({ typeID: sourceTypeID, customInfo: null }, record, attributes, baseAttributes, schematic ? schematic.typeID : 0, 0);
  const names = Object.keys(record.applied).map((key) => {
    const [k, t] = key.split(":");
    return `${(lib("catalogue").family(k) || {}).name || k} ${lib("catalogue").ROMAN[toInt(t)] || t}`;
  });
  api.log.info(`a weave find at depth ${toInt(weave && weave.depth)} is a ${type.name} modified with ${names.join(", ")}`);
  return { typeID: sourceTypeID, quantity: 1, singleton: true, name: type.name, tier: `tier ${made.tier}`, grade: find.grade, sourceTypeID, customInfo };
}

function patchWeaveFinds(api) {
  api.patch("space/weaveFinds", "drop", {
    postfix(ctx, find, args) {
      if (!find) return undefined;
      const settings = lib("settings").current();
      if (settings.retireMutaplasmids === false || settings.enabled === false) return undefined;
      const random = typeof (args && args[2]) === "function" ? args[2] : Math.random;
      try {
        return modifiedFind(api, find, args && args[0], random);
      } catch (error) {
        api.log.warn(`modified find skipped: ${error && error.message}`);
        return null;
      }
    },
  });
}

// The roaming traders buy schematics from pilots and sell them on in their trade windows, at
// the fair price. Nothing is made for them: what a trader carries, a pilot found and sold it.
function patchTraders(api) {
  api.patch("services/agent/traderAgents", "themeOf", {
    postfix(ctx, theme) {
      if (!theme || typeof theme.trades !== "function") return undefined;
      const trades = theme.trades;
      return { ...theme, trades: (row) => Boolean(row && lib("catalogue").isSchematic(row.typeID)) || trades(row) };
    },
  });
}

// Bots sell the schematics they loot on the market (they never learn them). Their sell loop
// asks npcTradeBuyers.buysType about anything outside its own list of goods.
function patchBotSelling(api) {
  api.patch("services/market/npcTradeBuyers", "buysType", {
    postfix(ctx, result, args) {
      if (result) return undefined;
      return lib("catalogue").isSchematic(args && args[0]) ? true : undefined;
    },
  });
}

// A plain line in the pilot's notifications, as the salvager's own messages are sent.
function notifyPilot(session, text) {
  if (!session || typeof session.sendNotification !== "function") return;
  try {
    session.sendNotification("OnRemoteMessage", "clientID", ["CustomNotify", { type: "dict", entries: [["notify", text]] }]);
  } catch (_) { /* a bot's session has nobody to tell */ }
}

const schematicName = (typeID) => (lib("catalogue").schematicOf(typeID) || {}).name || `schematic ${typeID}`;

// ---------------------------------------------------------------------------
// Salvage: now and then a successful salvage turns up a schematic as well (drops.rollSalvage,
// rates in the catalogue's `drops.salvage`). The wreck and the NPC it came from are read before
// the cycle, since a salvaged wreck is gone afterwards. The schematic goes where the salvage went,
// the ship's cargo hold, or the drone that carries the salvage home.

// The NPC a wreck came from, or null for any wreck that is not an NPC's (a player's ship, a
// panel cut from a hull), which gives no schematic. Only NPC wrecks are native wrecks.
function wreckNpc(api, wreck) {
  if (!wreck || wreck.nativeNpcWreck !== true) return null;
  let sourceTypeID = toInt(wreck.sourceTypeID);
  if (!sourceTypeID) {
    try { sourceTypeID = toInt((api.require("space/npc/nativeNpcStore").getNativeWreck(toInt(wreck.itemID)) || {}).sourceTypeID); } catch (_) { sourceTypeID = 0; }
  }
  const type = sourceTypeID > 0 ? lib("game").game().type(sourceTypeID) : null;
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
    notifyPilot(session, `You also recovered a ${schematicName(drop.typeID)} from the wreck.`);
    api.log.info(`character ${characterID} salvaged ${schematicName(drop.typeID)} from the wreck of ${(npc && npc.name) || "a ship"}`);
  }
}

function patchSalvage(api) {
  api.patch("space/modules/salvagerRuntime", "executeSalvagerCycle", {
    prefix(ctx, args) {
      const input = (args && args[0]) || {};
      const targetID = toInt(input.effectState && input.effectState.targetID);
      if (targetID <= 0 || !input.scene || lib("settings").current().enabled === false) return;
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

// ---------------------------------------------------------------------------
// Reprocessing: each module unit reprocessed has a small chance of giving a schematic for that
// kind of module, its tier by the module's meta group (drops.rollReprocess, rates in the
// catalogue's `drops.reprocess`). It goes to the same place as the minerals. reprocessingService
// takes reprocessItems when it loads, so this reaches station reprocessing from the next start.

function reprocessFinds(api, data, session) {
  const game = lib("game").game();
  const found = [];
  for (const event of data.reprocessedEvents || []) {
    const type = game.type(event.inputTypeID);
    if (!type || toInt(type.categoryID) !== 7) continue;
    const familyKeys = lib("catalogue").familiesForGroup(toInt(type.groupID)).map((family) => family.key);
    const grade = lib("drops").gradeOf(game.baseAttributes(event.inputTypeID));
    for (const drop of lib("drops").rollReprocess({ grade, familyKeys, quantity: event.quantity })) found.push({ drop, from: type.name });
  }
  if (!found.length) return;
  const characterID = toInt(data.context && data.context.characterID);
  const ownerID = toInt(data.outputOwnerID, characterID);
  const locationID = toInt(data.outputLocationID);
  const flagID = toInt(data.outputFlagID);
  if (ownerID <= 0 || locationID <= 0) return;
  const store = api.require("services/inventory/itemStore");
  const granted = store.grantItemsToOwnerLocation(ownerID, locationID, flagID,
    found.map(({ drop }) => ({ itemType: drop.typeID, quantity: drop.quantity })));
  if (!granted || granted.success !== true) {
    api.log.warn(`a schematic from reprocessing could not be placed: ${(granted && granted.errorMsg) || "no result"}`);
    return;
  }
  game.sync(session, (granted.data && granted.data.changes) || []);
  for (const { drop, from } of found) {
    notifyPilot(session, `While reprocessing the ${from}, you recovered a ${schematicName(drop.typeID)}.`);
    api.log.info(`character ${characterID} found ${schematicName(drop.typeID)} reprocessing a ${from}`);
  }
}

function patchReprocess(api) {
  api.patch("services/reprocessing/reprocessingRuntime", "reprocessItems", {
    async: true,
    postfix(ctx, result, args) {
      if (!result || result.success !== true || !result.data || lib("settings").current().enabled === false) return undefined;
      try {
        reprocessFinds(api, result.data, args && args[0]);
      } catch (error) {
        api.log.warn(`schematic from reprocessing skipped: ${error && error.message}`);
      }
      return undefined;
    },
  });
}

// ---------------------------------------------------------------------------

function patches(api) {
  patchMarket(api);
  patchMutaplasmids(api);
  patchWreckLoot(api);
  patchContainers(api);
  patchDerelicts(api);
  patchSalvage(api);
  patchReprocess(api);
  patchWeaveFinds(api);
  patchTraders(api);
  patchBotSelling(api);
}

function init(api) {
  lib("pilots").setDir(api.stateDir());
  lib("game").bind(gameBindings(api));
  // A family whose schematics the type layer does not carry yet never drops.
  lib("drops").setTypeCheck((typeID) => Boolean(lib("game").game().type(typeID)));
  installCalls(api);
  // The families match module groups from the server's own static data (lib/matcher.js).
  lib("catalogue").setWorld(lib("world").create(api));
  const cat = lib("catalogue").current();
  const matched = cat.matched ? `matched to ${lib("catalogue").moduleGroups().length} module groups` : `on their hand groups (${lib("catalogue").matchError() || "no static data"})`;
  api.log.info(`${cat.families.length} modification families with ${cat.byTypeID.size} schematics, ${matched}; mutaplasmids ${lib("settings").current().retireMutaplasmids === false ? "still work" : "are retired"}`);
  // Modified modules whose type changed under them (another mod's type layer, such as the Missile
  // Rework's rate of fire) are worked out again from the type's values now (lib/game.js).
  try {
    const { checked, rebased } = lib("game").rebaseModules();
    if (rebased) api.log.info(`${rebased} of ${checked} modified modules were brought in step with their types' values`);
  } catch (error) {
    api.log.warn(`modified modules were not checked against their types: ${error && error.message}`);
  }
}

function dispose() {
  removeCalls();
  for (const name of Object.keys(require.cache)) {
    if (name.startsWith(path.join(__dirname, "lib"))) delete require.cache[name];
  }
}

module.exports = { patches, init, dispose, gameBindings, itemIDsIn, CALLS };
