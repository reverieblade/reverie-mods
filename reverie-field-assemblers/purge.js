"use strict";
// Run by Reverie Core when the launcher removes this mod (reverie.json "purge", core lib/purge.js),
// with the game server stopped. Core has copied the save before the first write, and every write
// here goes in one transaction.
//
// Once the mod's type layer is gone, the client no longer knows the mod's types, and one unknown
// item leaves a whole hangar window empty. So, as doc/REVERIE.md asks of every purge:
//
// 1. A blueprint loaded into a field assembler sits in its ship under flag 152, where no window
//    shows it. Each one that is not the mod's own goes back to the ship's cargo hold, or to the
//    hangar when the ship is docked and its cargo hold is full.
// 2. The mod's own items (the assemblers, processing modules, the refinery and their blueprints,
//    the claimed types) are taken out of the game wherever they are, with the blueprints' industry
//    records and the industry jobs that used or made them.
// 3. Whatever is inside one of those items (the ore, minerals and isotopes in a refinery) would be
//    left in a container that no longer exists, so it goes where the container was: the same
//    station hangar, the cargo hold of the same ship, or, for a refinery out in space, its owner's
//    hangar at the nearest station in that system.
// 4. A ship that had a module with a bay fitted (the Drone Field Assembler's drone bay, the Ice
//    Centrifuge's fuel bay, the Field Reprocessor's mineral hold, all through Reverie's Holds and
//    Bays) keeps only the bay its hull was built with. What that bay cannot hold goes to the cargo
//    hold, or to the hangar when the ship is docked and its cargo hold is full. Bay extensions
//    from Holds and Bays are not counted, since the saved game's tables do not know them, so a
//    ship with one may see more moved than it needed.
//
// In a Scarlet tree the assemblers and processing modules are Scarlet's own and stay, and only the
// refinery types are the mod's. Whole items move, so no new item ID is made. A second run finds
// nothing to do.

const fs = require("fs");
const path = require("path");

const LOADED_FLAG = 152;
const CARGO_FLAG = 5;
const HANGAR_FLAG = 4;
const STRUCTURE_CATEGORY_ID = 65;
const SEP = String.fromCharCode(31);
const REFINERY_TYPES = [[987000, 987999]];
const FIELD_TYPES = [[994000, 994007], [994500, 994507], [995000, 995000], [995002, 995002], [995500, 995500], [995502, 995502]];
const SHIP_CATEGORY_ID = 6;
// The rack slots (low 11-18, mid 19-26, high 27-34): a module there gives its ship its bay.
const FITTED_FLAGS = [11, 34];
// The bays the modules carry through Reverie's Holds and Bays, with the hull attribute that gives
// a hull its own bay of that kind.
const BAYS = Object.freeze({
  drone: { flag: 87, attributeID: 283, name: "drone bays" },
  fuel: { flag: 133, attributeID: 1549, name: "fuel bays" },
  mineral: { flag: 136, attributeID: 1558, name: "mineral holds" },
});
const BAY_OF_TYPE = (() => {
  const catalog = require("./defs/catalog");
  const out = new Map();
  for (const kind of catalog.kinds()) if (kind.droneBay) out.set(kind.typeID, "drone");
  for (const row of catalog.PROCESSING) if (row.bay && BAYS[row.bay.kind]) out.set(row.typeID, row.bay.kind);
  return out;
})();

function scarletTree() {
  try {
    const paths = require(path.join(__dirname, "..", "reverie-core", "lib", "paths"));
    return fs.existsSync(path.join(paths.srcRoot, "services", "shipSystems", "fieldAssembler.js"));
  } catch (_) {
    return false;
  }
}

const isStation = (id) => id >= 60000000 && id < 64000000;
const quantityOf = (item) => (Number(item.singleton) ? 1 : Math.max(0, Number(item.quantity != null ? item.quantity : item.stacksize) || 0));
const volumeOf = (item, types) => {
  const own = Number(item.volume);
  const unit = Number.isFinite(own) ? own : Number((types.get(Number(item.typeID)) || {}).volume) || 0;
  return unit * quantityOf(item);
};
const parse = (row) => { try { return JSON.parse(row.json); } catch (error) { return null; } };
const hasObject = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ? AND type IN ('table', 'view')").get(name));
const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

module.exports = function purge({ db, table, backup, log }) {
  // Looked up on the export, so the offline test can run a Scarlet repo as a plain EveJS tree.
  const scarlet = module.exports.scarletTree();
  const ranges = scarlet ? REFINERY_TYPES : REFINERY_TYPES.concat(FIELD_TYPES);
  const isModType = (typeID) => ranges.some(([low, high]) => Number(typeID) >= low && Number(typeID) <= high);
  const types = new Map((table("itemTypes").types || []).map((row) => [Number(row.typeID), row]));

  const read = db.prepare("SELECT json(json) AS json FROM items WHERE key = ?");
  const itemByID = (id) => {
    const row = read.get(String(id));
    return row ? parse(row) : null;
  };
  const structureIDs = new Set();
  if (hasObject(db, "structures")) {
    const row = db.prepare("SELECT json(json) AS json FROM structures WHERE key = 'structures'").get();
    const list = (row && parse(row)) || [];
    for (const entry of Array.isArray(list) ? list : Object.values(list)) {
      if (entry && entry.structureID && !entry.destroyedAt) structureIDs.add(Number(entry.structureID));
    }
  }
  const isStructure = (id) => {
    if (structureIDs.has(id)) return true;
    const host = itemByID(id);
    return Boolean(host && Number(host.categoryID) === STRUCTURE_CATEGORY_ID);
  };

  // An item taken out of a ship goes to its cargo hold, or to the hangar when the ship is docked
  // and its cargo hold is full. A ship in space takes it in cargo even past the hold's size, so
  // nothing is lost.
  const inFlag = db.prepare("SELECT json(json) AS json FROM items WHERE CAST(json_extract(json, '$.locationID') AS INTEGER) = ? AND CAST(json_extract(json, '$.flagID') AS INTEGER) = ?");
  const cargoUsed = new Map();
  const placeFromShip = (item, ship) => {
    const shipID = Number(ship.itemID);
    if (!cargoUsed.has(shipID)) {
      cargoUsed.set(shipID, inFlag.all(shipID, CARGO_FLAG).map(parse).filter(Boolean).reduce((sum, row) => sum + volumeOf(row, types), 0));
    }
    const location = Number(ship.locationID);
    const docked = isStation(location) || isStructure(location);
    const cargoSize = Number((types.get(Number(ship.typeID)) || {}).capacity) || 0;
    const volume = volumeOf(item, types);
    if (!docked || cargoUsed.get(shipID) + volume <= cargoSize + 1e-9) {
      cargoUsed.set(shipID, cargoUsed.get(shipID) + volume);
      return { item, locationID: shipID, flagID: CARGO_FLAG, to: "cargo", ship };
    }
    return { item, locationID: location, flagID: HANGAR_FLAG, to: "hangar", ship, ownerID: Number(ship.ownerID) };
  };

  // 1. Loaded blueprints, back to cargo (Scarlet's own assemblers keep theirs).
  const moves = [];
  if (!scarlet) {
    const loaded = db.prepare("SELECT json(json) AS json FROM items WHERE json_extract(json, '$.flagID') = ?").all(LOADED_FLAG)
      .map(parse).filter((item) => item && !isModType(item.typeID));
    for (const item of loaded) {
      const ship = itemByID(Number(item.locationID));
      if (ship) moves.push(placeFromShip(item, ship));
    }
  }

  // 2. The mod's own items, their blueprint records and their industry jobs.
  const doomed = [];
  for (const [low, high] of ranges) {
    for (const row of db.prepare("SELECT key, json(json) AS json FROM items WHERE CAST(json_extract(json, '$.typeID') AS INTEGER) BETWEEN ? AND ?").all(low, high)) {
      const item = parse(row);
      if (item) doomed.push({ key: row.key, item });
    }
  }
  const doomedIDs = new Set(doomed.map((row) => Number(row.item.itemID)));

  // 3. The contents of the mod's items, to where the item was.
  const doomedByID = new Map(doomed.map((row) => [Number(row.item.itemID), row.item]));
  const stations = (() => {
    try {
      const data = table("stations");
      return Array.isArray(data) ? data : (data.stations || []);
    } catch (_) {
      return [];
    }
  })();
  const nearestStation = (systemID, position) => {
    const here = stations.filter((station) => Number(station.solarSystemID) === systemID);
    if (!here.length) return null;
    const at = position || { x: 0, y: 0, z: 0 };
    const away = (station) => {
      const p = station.position || {};
      return ((Number(p.x) || 0) - at.x) ** 2 + ((Number(p.y) || 0) - at.y) ** 2 + ((Number(p.z) || 0) - at.z) ** 2;
    };
    return here.reduce((best, station) => (away(station) < away(best) ? station : best));
  };
  // Where the contents of `container` go: climbs out of any other removed item first.
  const homeFor = (container) => {
    let outer = container;
    while (doomedByID.has(Number(outer.locationID))) outer = doomedByID.get(Number(outer.locationID));
    const location = Number(outer.locationID);
    if (isStation(location) || isStructure(location)) return { locationID: location, flagID: HANGAR_FLAG, to: "hangar" };
    const host = itemByID(location);
    if (host) return { locationID: location, flagID: CARGO_FLAG, to: "cargo" };
    const state = outer.spaceState || {};
    const station = nearestStation(Number(state.systemID) || location, state.position);
    return station ? { locationID: Number(station.stationID), flagID: HANGAR_FLAG, to: "station", stationName: station.stationName } : null;
  };
  const rescued = [];
  const stranded = [];
  if (doomedIDs.size) {
    const inside = db.prepare("SELECT json(json) AS json FROM items WHERE CAST(json_extract(json, '$.locationID') AS INTEGER) = ?");
    for (const container of doomedByID.values()) {
      for (const item of inside.all(Number(container.itemID)).map(parse).filter(Boolean)) {
        if (doomedIDs.has(Number(item.itemID))) continue;
        const home = homeFor(container);
        if (!home) { stranded.push({ item, container }); continue; }
        rescued.push({ item, container, ...home, ownerID: Number(item.ownerID) || Number(container.ownerID) });
      }
    }
  }

  // 4. Bays the removed modules gave their ships: each ship keeps only the bay its hull was built
  //    with, and what that bay cannot hold leaves it, the smaller stacks staying first.
  const bayMoves = [];
  if (!scarlet) {
    const dogma = (() => { try { return table("typeDogma").typesByTypeID || {}; } catch (_) { return {}; } })();
    const hullBay = (typeID, attributeID) => Number(((dogma[String(typeID)] || {}).attributes || {})[String(attributeID)]) || 0;
    const lost = new Map(); // shipID -> Set of bay keys
    for (const fitted of doomedByID.values()) {
      const bay = BAY_OF_TYPE.get(Number(fitted.typeID));
      const flag = Number(fitted.flagID);
      if (!bay || flag < FITTED_FLAGS[0] || flag > FITTED_FLAGS[1]) continue;
      const shipID = Number(fitted.locationID);
      if (!lost.has(shipID)) lost.set(shipID, new Set());
      lost.get(shipID).add(bay);
    }
    const moving = new Set(moves.concat(rescued).map((move) => Number(move.item.itemID)));
    for (const [shipID, bays] of lost) {
      const ship = itemByID(shipID);
      if (!ship || Number(ship.categoryID) !== SHIP_CATEGORY_ID) continue;
      for (const key of bays) {
        const { flag, attributeID } = BAYS[key];
        const items = inFlag.all(shipID, flag).map(parse)
          .filter((item) => item && !doomedIDs.has(Number(item.itemID)) && !moving.has(Number(item.itemID)))
          .sort((a, b) => (volumeOf(a, types) - volumeOf(b, types)) || (Number(a.itemID) - Number(b.itemID)));
        let room = hullBay(Number(ship.typeID), attributeID);
        for (const item of items) {
          const volume = volumeOf(item, types);
          if (volume <= room + 1e-9) { room -= volume; continue; }
          bayMoves.push({ ...placeFromShip(item, ship), bay: key });
        }
      }
    }
  }

  const blueprintKeys = hasObject(db, "industryBlueprintState")
    ? db.prepare("SELECT key FROM industryBlueprintState WHERE substr(key, 1, 8) = ?").all(`records${SEP}`)
      .map((row) => row.key).filter((key) => doomedIDs.has(Number(key.slice(8))))
    : [];
  const jobKeys = hasObject(db, "industryJobs")
    ? db.prepare("SELECT key, json(json) AS json FROM industryJobs WHERE substr(key, 1, 5) = ?").all(`jobs${SEP}`)
      .filter((row) => {
        const job = parse(row);
        return job && (isModType(job.blueprintTypeID) || isModType(job.productTypeID) || doomedIDs.has(Number(job.blueprintID)));
      }).map((row) => row.key)
    : [];

  if (!moves.length && !bayMoves.length && !doomed.length && !blueprintKeys.length && !jobKeys.length) {
    return { message: "Reverie's Field Assemblers and Deployables left nothing in the saved game to tidy." };
  }
  backup();
  const write = db.prepare("INSERT INTO items (key, json) VALUES (?, ?)");
  const dropItem = db.prepare("DELETE FROM items WHERE key = ?");
  const dropBlueprint = blueprintKeys.length ? db.prepare("DELETE FROM industryBlueprintState WHERE key = ?") : null;
  const dropJob = jobKeys.length ? db.prepare("DELETE FROM industryJobs WHERE key = ?") : null;
  db.transaction(() => {
    for (const move of moves.concat(rescued, bayMoves)) {
      const next = { ...move.item, locationID: move.locationID, flagID: move.flagID };
      if (move.ownerID) next.ownerID = move.ownerID;
      write.run(String(move.item.itemID), JSON.stringify(next));
    }
    for (const row of doomed) dropItem.run(row.key);
    for (const key of blueprintKeys) dropBlueprint.run(key);
    for (const key of jobKeys) dropJob.run(key);
  })();

  for (const move of moves) log(`loaded blueprint ${move.item.itemID} (type ${move.item.typeID}) from ship ${move.ship.itemID} to its ${move.to}`);
  for (const row of doomed) log(`removed item ${row.item.itemID} (type ${row.item.typeID} x${quantityOf(row.item)}) at ${row.item.locationID} flag ${row.item.flagID}`);
  for (const key of jobKeys) log(`removed industry job ${key.slice(5)}`);
  for (const move of rescued) log(`item ${move.item.itemID} (type ${move.item.typeID} x${quantityOf(move.item)}) from ${move.container.itemID} to ${move.locationID} flag ${move.flagID}`);
  for (const move of bayMoves) log(`item ${move.item.itemID} (type ${move.item.typeID} x${quantityOf(move.item)}) out of the ${move.bay} bay of ship ${move.ship.itemID} to its ${move.to}`);
  for (const { item, container } of stranded) log(`item ${item.itemID} (type ${item.typeID}) in ${container.itemID} at ${container.locationID} has no station to go to and was left in place`);

  const sentences = [];
  if (moves.length) {
    const ships = new Set(moves.map((move) => Number(move.ship.itemID))).size;
    const toHangar = moves.filter((move) => move.to === "hangar").length;
    const where = toHangar ? (toHangar === moves.length ? "station hangars" : "cargo holds and station hangars") : "cargo holds";
    sentences.push(`${plural(moves.length, "blueprint", "blueprints")} loaded in the field assemblers of ${plural(ships, "ship", "ships")} ${moves.length === 1 ? "was" : "were"} moved to ${where}.`);
  }
  if (!doomed.length && jobKeys.length) {
    sentences.push(`${plural(jobKeys.length, "industry job", "industry jobs")} that used the mod's blueprints ${jobKeys.length === 1 ? "was" : "were"} taken out of the game.`);
  } else if (doomed.length) {
    const jobs = jobKeys.length ? `, along with ${plural(jobKeys.length, "industry job", "industry jobs")} that used them` : "";
    const verb = doomed.length === 1 ? "was" : "were";
    const what = scarlet ? "Mobile Field Refineries and their blueprints" : "field modules, refineries and their blueprints";
    sentences.push(`${plural(doomed.length, "stack", "stacks")} of the mod's ${what} ${verb} taken out of the game${jobs}, since the game no longer knows those items.`);
  }
  const toStation = rescued.filter((move) => move.to === "station");
  if (toStation.length) {
    const names = [...new Set(toStation.map((move) => move.stationName).filter(Boolean))];
    const where = names.length === 1 ? `your hangar at ${names[0]}` : "your hangar at the nearest station to each refinery";
    sentences.push(`What was in the refineries out in space (${plural(toStation.length, "stack", "stacks")}) was moved to ${where}.`);
  }
  if (rescued.length > toStation.length) {
    const n = rescued.length - toStation.length;
    sentences.push(`${plural(n, "stack", "stacks")} kept in the mod's items ${n === 1 ? "was" : "were"} moved to the hangar or cargo hold the item was in.`);
  }
  if (bayMoves.length) {
    const ships = new Set(bayMoves.map((move) => Number(move.ship.itemID))).size;
    const kinds = [...new Set(bayMoves.map((move) => move.bay))].map((key) => BAYS[key].name);
    const bayList = kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} and ${kinds[kinds.length - 1]}` : kinds[0];
    const toHangar = bayMoves.filter((move) => move.to === "hangar").length;
    const where = toHangar ? (toHangar === bayMoves.length ? "station hangars" : "cargo holds and station hangars") : "cargo holds";
    sentences.push(`${plural(bayMoves.length, "stack", "stacks")} no longer fit in the ${bayList} that the removed modules gave ${plural(ships, "ship", "ships")}, and ${bayMoves.length === 1 ? "it was" : "they were"} moved to ${where}.`);
  }
  if (stranded.length) {
    sentences.push(`${plural(stranded.length, "stack", "stacks")} in a refinery with no station in its system could not be moved, and the helper's log lists them.`);
  }
  return { message: sentences.join(" ") };
};
module.exports.scarletTree = scarletTree;
