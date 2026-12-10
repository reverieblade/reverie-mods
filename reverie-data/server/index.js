"use strict";

// Reverie's Data, server side (README.md, doc/REVERIE_DATA.md). Everything the mod changes in
// the game is declared here:
//
//   bay        Data Storage, a bay on every ship (flag 199), added through Holds and Bays, which
//              sizes it, shows it, refuses what is not data and sends data moved aboard to it
//   moves      data is refused in every other hold, chips take only data, a Starship Datacore
//              gives up its data and nothing else (lib/moves.js)
//   loss       one roll per lost ship keeps its Data Storage in a Starship Datacore beside the
//              wreck or destroys it (lib/loss.js)
//   loot       Data Storage Extensions in NPC loot (lib/loot.js)
//   bids       the kinds of data no station bids for, and their prices, handed to Reverie Core,
//              which writes the buy orders (lib/bids.js)
//   service    "data" for other mods: what counts as data, naming more of it with the price
//              stations bid, and placing data aboard with the overflow written to chips
//
// Hot reload: `node mods/reverie-core/cli.js reload reverie-data` drops the mod's files and
// declares all of this again. Settings (preferences.json, server/defaults.json) are read again
// whenever they change.

const fs = require("fs");
const path = require("path");

const lib = (name) => require(`./lib/${name}`);
const MOD_ID = "reverie-data";
const BROKER = "services/inventory/invBrokerService";

// This repository's own build already has all of this in its game files.
function hasLocalBuild(api) {
  return fs.existsSync(path.join(api.paths.srcRoot, "services", "inventory", "dataStorage.js"));
}

function patchMoves(api) {
  const moves = () => lib("moves");
  api.patch(BROKER, "prototype._validateShipBayMove", {
    postfix(ctx, result, [session, shipRecord, item, destination]) {
      return moves().bayMove(result, session, shipRecord, item, destination);
    },
  });
  // These three must be able to refuse, and only a replacement's error reaches the pilot.
  api.replace(BROKER, "prototype._ensureItemMoveInvariant", function moveInvariant(original, ...args) {
    return lib("moves").moveInvariant.call(this, original, ...args);
  });
  api.replace("services/ship/shipService", "prototype.Handle_Scoop", function scoop(original, ...args) {
    return lib("moves").scoop.call(this, original, ...args);
  });
  api.replace("services/ship/shipService", "prototype.Handle_ScoopToFleetHangar", function scoopToFleetHangar(original, ...args) {
    return lib("moves").scoop.call(this, original, ...args);
  });
  api.patch(BROKER, "prototype._maybeCompleteMaterializedDungeonSitesForSources", {
    postfix(ctx, result, [, sourceContainerIDs]) {
      moves().afterLoot(sourceContainerIDs);
      return undefined;
    },
  });
  // The broker's fixed lists of ship flags do not hold 199, so each check is asked as if the
  // move were into the cargo hold.
  api.patch(BROKER, "prototype._isAutoFitRequested", { prefix(ctx, args) { args[0] = moves().asCargo(args[0]); } });
  api.patch(BROKER, "prototype._isInventoryBindFlag", { prefix(ctx, args) { args[0] = moves().asCargo(args[0]); } });
  api.patch(BROKER, "prototype._isInventoryDestinationInsideActiveShip", { prefix(ctx, args) { args[1] = moves().asCargoDestination(args[1]); } });
  api.patch(BROKER, "prototype._resolveInventoryItemShipDestinationOwnerID", { prefix(ctx, args) { args[2] = moves().asCargoDestination(args[2]); } });
}

function patchLoss(api) {
  api.replace("services/inventory/deathItemCustody", "moveToLoot", function moveToLoot(original, command) {
    return lib("loss").moveToLoot(original, command);
  });
  api.replace("services/inventory/deathItemCustody", "destroyItem", function destroyItem(original, command) {
    return lib("loss").destroyItem(original, command);
  });
}

function patchLoot(api) {
  api.patch("space/npc/npcLoot", "rollNpcLootEntries", {
    postfix(ctx, entries, [lootTable, options]) {
      if (!Array.isArray(entries)) return undefined;
      if (!lootTable || lootTable.disableRandomLoot === true ||
          (Math.trunc(Number(lootTable.minEntries ?? 1)) === 0 && Math.trunc(Number(lootTable.maxEntries ?? 1)) === 0)) return undefined;
      const opts = options || {};
      const source = { ...(opts.source || {}) };
      // The game's own random source, so a seeded roll replays; a seed of our own beside the
      // table's, so this roll is not the table's first draw.
      const rng = api.require("common/random");
      source.random = opts.random || source.random ||
        (source.seed !== undefined && source.seed !== null ? rng.createRng(`${source.seed}:${MOD_ID}`) : rng.random);
      const registry = api.require("services/inventory/itemTypeRegistry");
      if (Number(source.npcTypeID) > 0 && (!source.npcTypeName || !source.npcGroupName)) {
        const npcType = registry.resolveItemByTypeID(Math.trunc(Number(source.npcTypeID)));
        if (npcType) {
          source.npcTypeName = source.npcTypeName || npcType.name;
          source.npcGroupName = source.npcGroupName || npcType.groupName;
        }
      }
      const drop = lib("loot").rollExtension(source);
      const itemType = drop ? registry.resolveItemByTypeID(drop.typeID) : null;
      if (!itemType) return undefined;
      return [...entries, { itemType, typeID: itemType.typeID, name: itemType.name, quantity: drop.quantity, singleton: 0 }];
    },
  });
}

// Data Storage is a bay of Holds and Bays' (GUIDE.md there). It is exclusive: on a ship that has
// one, data moved aboard goes there and nowhere else.
function addBay(api, holds) {
  const family = lib("family");
  holds.addBay({
    mod: MOD_ID,
    key: "data",
    flag: family.DATA_STORAGE_FLAG,
    name: "Data Storage",
    exclusive: true,
    size: { base: (shipTypeID) => lib("rules").driveSize(shipTypeID), moduleAttribute: family.ATTR.dataStorageAdded, slots: "low" },
    accepts: { test: (type) => lib("rules").isData(type) },
    refusal: lib("moves").TEXT.notData,
  });
}

function provideService(api) {
  const rules = () => lib("rules");
  api.provide("data", "1.0.0", {
    flag: lib("family").DATA_STORAGE_FLAG,
    // What counts as data.
    isData: (itemOrTypeID) => rules().isData(itemOrTypeID),
    // Names more data while the server runs: { types, groups, bids }. bids is { typeID: price }
    // or [{ typeID, price }], the ISK a unit NPC stations pay. A mod's type layer can say the
    // same with `contributes: { "reverie-data": { types, groups, bids } }`.
    register: (modID, entry) => {
      rules().register(modID, entry);
      lib("bids").sync(`register ${modID}`).catch(() => { /* kept in its status */ });
    },
    unregister: (modID) => {
      rules().unregister(modID);
      lib("bids").sync(`unregister ${modID}`).catch(() => { /* kept in its status */ });
    },
    // m3 of Data Storage a hull is built with.
    driveSize: (shipTypeID) => rules().driveSize(shipTypeID),
    // Puts units of a kind of data aboard: Data Storage first, then data chips in the cargo
    // hold. -> { stored, onChips, left }.
    grant: (ship, typeID, units, options) => lib("grant").grant(api.use("holds"), ship, typeID, units, options),
    chipsWithRoom: (shipID) => rules().chipsWithRoom(shipID),
    // The buy orders' last sync, for a status page.
    bids: () => lib("bids").status(),
  });
}

function patches(api) {
  if (hasLocalBuild(api)) {
    api.log.warn("this build already has Data Storage in its own files (services/inventory/dataStorage.js); the mod stays idle");
    return;
  }
  api.when("holds", "1.1.0", (holds) => addBay(api, holds));
  patchMoves(api);
  patchLoss(api);
  patchLoot(api);
  provideService(api);
}

function init(api) {
  if (hasLocalBuild(api)) return;
  if (!lib("game").layerData()) {
    api.log.warn("the type layer is off, so the server knows none of the data chips or extensions; patch the client through the launcher to turn it on");
  }
  lib("bids").sync("start").catch(() => { /* kept in its status */ });
  lib("bids").watch();
}

function dispose() {
  lib("bids").stop();
}

module.exports = { patches, init, dispose, _testing: { hasLocalBuild } };
